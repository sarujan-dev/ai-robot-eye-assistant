"""Robot Eye Assistant: internal AI service (speech-to-text and text-to-speech).

Only the Node backend talks to this service. It binds to 127.0.0.1 by default.
"""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from typing import Literal

import uvicorn

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from app.audio.ffmpeg import ffmpeg_available
from app.audio.processor import MAX_INPUT_BYTES, AudioError, AudioProcessor
from app.config.settings import SUPPORTED_LANGUAGES, Settings, get_settings
from app.stt.base import STTError
from app.stt.faster_whisper_stt import FasterWhisperSTT
from app.tts.base import TTSError
from app.tts.piper_tts import MAX_TEXT_CHARS, PiperTTS

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def build_stt(s: Settings) -> FasterWhisperSTT:
    return FasterWhisperSTT(
        s.whisper_model_dir,
        device=s.whisper_device,
        compute_type=s.whisper_compute_type,
        cpu_threads=s.whisper_cpu_threads,
        workers=s.whisper_workers,
        beam_size=s.whisper_beam_size,
        confidence_threshold=s.language_confidence_threshold,
        fallback_language=s.fallback_language,
    )


class SynthesizeRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    language: str
    #: Boy Robot = "male", Girl Robot = "female"; omitted = the language's default voice.
    voice: Literal["male", "female"] | None = None


def create_app(settings: Settings | None = None, *, load_models: bool = True) -> FastAPI:
    s = settings or get_settings()
    stt = build_stt(s)
    processor = AudioProcessor(s.resolve(s.work_dir), s.max_audio_seconds)
    tts = PiperTTS(s.piper_voices, s.piper_gender_voices)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if load_models:
            stt.load()
            tts.load()
        yield

    app = FastAPI(title="Robot Eye AI Service", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.stt = stt
    app.state.tts = tts

    def error(status: int, code: str, message: str) -> JSONResponse:
        return JSONResponse(status_code=status, content={"error": code, "message": message})

    @app.get("/health")
    def health() -> dict[str, object]:
        # Honest readiness: each component reports whether it can actually work.
        return {
            "status": "ok",
            "components": {
                "ffmpeg": ffmpeg_available(),
                "stt": {
                    "ready": stt.is_ready(),
                    "model": f"whisper-{s.whisper_model}",
                    "device": s.whisper_device,
                    "computeType": s.whisper_compute_type,
                    "error": stt.load_error,
                },
                "tts": {
                    lang: {"ready": tts.is_ready(lang), "voice": tts.paths[lang].stem, "robotVoices": tts.voice_info(lang), "error": tts.errors.get(lang)}
                    for lang in SUPPORTED_LANGUAGES
                },
            },
        }

    @app.post("/stt/transcribe")
    def transcribe(file: UploadFile = File(...), language: str = Form("auto")) -> JSONResponse:
        # Sync handler: FastAPI runs it in a worker thread, so the event loop stays free.
        if language not in ("auto", *SUPPORTED_LANGUAGES):
            return error(400, "invalid_language", "Unsupported language.")
        if not stt.is_ready():
            return error(503, "stt_unavailable", "Speech recognition is not available.")
        data = file.file.read(MAX_INPUT_BYTES + 1)
        try:
            prepared = processor.prepare(data)
        except AudioError as exc:
            return error(422, exc.code, exc.message)
        try:
            result = stt.transcribe(prepared.wav_path, None if language == "auto" else language)
        except STTError as exc:
            return error(422 if exc.code == "no_speech" else 503, exc.code, exc.message)
        finally:
            prepared.cleanup()
        return JSONResponse(
            {
                "text": result.text,
                "language": result.language,
                "languageConfidence": result.language_confidence,
                "languageSource": result.language_source,
                "languageCandidates": result.language_candidates,
                "durationSeconds": result.duration_s,
                "timings": {
                    "preprocessMs": prepared.preprocess_ms,
                    "detectMs": result.detect_ms,
                    "transcribeMs": result.transcribe_ms,
                },
            }
        )

    @app.post("/tts/synthesize")
    def synthesize(body: SynthesizeRequest) -> Response:
        if body.language not in SUPPORTED_LANGUAGES:
            return error(400, "invalid_language", "Unsupported language.")
        try:
            speech = tts.synthesize(body.text, body.language, body.voice)
        except TTSError as exc:
            status = 503 if exc.code == "tts_unavailable" else 422 if exc.code in ("empty_text", "text_too_long") else 500
            return error(status, exc.code, exc.message)
        return Response(
            content=speech.wav,
            media_type="audio/wav",
            headers={"X-Audio-Duration-Ms": str(speech.duration_ms), "X-Synth-Ms": str(speech.synth_ms)},
        )

    return app


app = create_app()

if __name__ == "__main__":
    st = get_settings()
    uvicorn.run("main:app", host=st.host, port=st.port, log_level="info")
