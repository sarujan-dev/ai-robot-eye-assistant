"""Robot Eye Assistant: internal AI service (speech-to-text and text-to-speech).

Only the Node backend talks to this service. It binds to 127.0.0.1 by default.
"""

import logging
import sys
from collections.abc import AsyncIterator
from pathlib import Path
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

# The chemistry knowledge base lives in ../chemistry (shared with its indexing scripts).
_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.append(str(_ROOT))
from chemistry.config import get_settings as get_chem_settings  # noqa: E402
from chemistry.service import ChemistryService  # noqa: E402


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


class ChemPrepareRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    language: str = "en"
    #: English search phrase from Claude (LOOKUP), used instead of the question for retrieval.
    query: str | None = Field(default=None, max_length=300)
    #: Verified calculation result (after a CALC request), included in the context.
    calculation: dict | None = None
    #: Keep the route of the first round (e.g. "calculation") on follow-up rounds.
    route: Literal["chemistry", "calculation", "unsafe"] | None = None


class ChemCalculateRequest(BaseModel):
    tool: str = Field(min_length=1, max_length=40)
    args: dict = Field(default_factory=dict)


class ChemPassageRef(BaseModel):
    chunkId: int
    title: str = Field(max_length=500)
    page: int = 0


class ChemValidateRequest(BaseModel):
    answer: str = Field(min_length=1, max_length=8000)
    passages: list[ChemPassageRef] = Field(default_factory=list, max_length=20)
    calculation: dict | None = None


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
    chem_settings = get_chem_settings()
    chem = ChemistryService(chem_settings)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if load_models:
            stt.load()
            tts.load()
            if chem_settings.enabled:
                chem.load()
        yield

    app = FastAPI(title="Robot Eye AI Service", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.stt = stt
    app.state.tts = tts
    app.state.chem = chem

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
                "chemistry": chem.health(),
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

    # ── Chemistry knowledge base (sync handlers: run in worker threads; the shared service is read-only) ──
    @app.post("/chem/prepare")
    def chem_prepare(body: ChemPrepareRequest) -> JSONResponse:
        if not chem_settings.enabled or not chem.is_ready():
            return error(503, "chemistry_unavailable", chem.load_error or "The chemistry module is not available.")
        return JSONResponse(chem.prepare(body.question, body.language, body.query, body.calculation, body.route))

    @app.post("/chem/calculate")
    def chem_calculate(body: ChemCalculateRequest) -> JSONResponse:
        return JSONResponse(chem.calculate(body.tool, body.args))

    @app.post("/chem/validate")
    def chem_validate(body: ChemValidateRequest) -> JSONResponse:
        return JSONResponse(chem.validate(body.answer, [p.model_dump() for p in body.passages], body.calculation))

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
