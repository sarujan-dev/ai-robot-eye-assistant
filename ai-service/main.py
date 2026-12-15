"""Robot Eye Assistant: internal AI service (speech-to-text and text-to-speech).

Only the Node backend talks to this service. It binds to 127.0.0.1 by default.
"""

import json
import logging
import shutil
import time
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
from chemistry.visual_learning.lesson import LessonError  # noqa: E402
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
        hotwords={"en": s.whisper_hotwords_en, "ta": s.whisper_hotwords_ta, "si": s.whisper_hotwords_si},
    )


log = logging.getLogger("ai-service")


def keep_recording(wav: Path, hint: str, text: str | None, language: str | None) -> None:
    """Testing only (AI_KEEP_RECORDINGS_DIR set, with the user's consent): keep the recording and what Whisper
    heard, to measure accuracy on the user's own voice. Off by default; never sent anywhere."""
    folder = get_settings().keep_recordings_dir
    if not folder:
        return
    try:
        folder = get_settings().resolve(folder)
        folder.mkdir(parents=True, exist_ok=True)
        stem = time.strftime("%Y%m%d-%H%M%S") + f"-{int(time.time() * 1000) % 1000:03d}"
        shutil.copyfile(wav, folder / f"{stem}.wav")
        (folder / f"{stem}.json").write_text(json.dumps({"hint": hint, "heard": text, "language": language}, ensure_ascii=False), encoding="utf-8")
    except OSError as exc:
        log.warning("could not keep recording: %s", exc)


def join_wavs(wavs: list[bytes], gap_ms: int) -> tuple[bytes, list[int], int]:
    """Concatenates WAV files of the same format with a short silence between them; returns the start of each."""
    import io
    import wave

    out = io.BytesIO()
    starts: list[int] = []
    frames_total = 0
    with wave.open(out, "wb") as w:
        params = None
        for i, data in enumerate(wavs):
            with wave.open(io.BytesIO(data)) as r:
                if params is None:
                    params = r.getparams()
                    w.setparams(params)
                elif (r.getnchannels(), r.getsampwidth(), r.getframerate()) != (params.nchannels, params.sampwidth, params.framerate):
                    raise ValueError("segments have different audio formats")
                if i:
                    gap = int(params.framerate * gap_ms / 1000)
                    w.writeframes(b"\x00" * gap * params.sampwidth * params.nchannels)
                    frames_total += gap
                starts.append(round(frames_total * 1000 / params.framerate))
                n = r.getnframes()
                w.writeframes(r.readframes(n))
                frames_total += n
    return out.getvalue(), starts, round(frames_total * 1000 / params.framerate) if params else 0



def robot_voice(voice: str | None) -> str | None:
    """The robot whose voice speaks: older tablet apps sent "male"/"female", which now mean Cara/Mira (both female)."""
    return {"male": "cara", "female": "mira"}.get(voice or "", voice)

class ChemPrepareRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    language: str = "en"
    #: English search phrase from Claude (LOOKUP), used instead of the question for retrieval.
    query: str | None = Field(default=None, max_length=300)
    #: Verified calculation result (after a CALC request), included in the context.
    calculation: dict | None = None
    #: Keep the route of the first round (e.g. "calculation") on follow-up rounds.
    route: Literal["chemistry", "calculation", "unsafe", "tourism", "budget"] | None = None
    #: The backend shows visual lessons (CHEMISTRY_VISUAL_ENABLED): practical questions may get a lesson plan.
    visual: bool = False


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
    #: "tourism" / "budget": checked against that collection (figures must appear in the passages).
    route: Literal["chemistry", "calculation", "unsafe", "tourism", "budget"] | None = None
    #: False on a first attempt: unsupported figures are reported so Claude can be asked once more.
    final: bool = True
    #: Language of the answer ("ta": a Tamil budget answer gets its source line in Tamil).
    language: Literal["en", "ta", "si"] = "en"


class ChemLessonRequest(BaseModel):
    raw: str = Field(min_length=1, max_length=8000)
    template: str = Field(min_length=1, max_length=60)
    level: str | None = Field(default=None, max_length=20)
    question: str = Field(default="", max_length=2000)
    passages: list[ChemPassageRef] = Field(default_factory=list, max_length=20)
    calculation: dict | None = None
    video: dict | None = None


class SynthesizeRequest(BaseModel):
    text: str = Field(default="", max_length=MAX_TEXT_CHARS)
    #: Lesson narration, one part per animation step: spoken one after another in one file, with the start
    #: time of each part returned in X-Segment-Starts-Ms (comma-separated), so animation steps follow the voice.
    segments: list[str] | None = Field(default=None, min_length=1, max_length=12)
    language: str
    #: The robot ("cara", "mira"); omitted = the language's default voice. "male"/"female" (older tablet apps)
    #: are accepted and mean Cara/Mira: both robots have female voices.
    voice: Literal["cara", "mira", "male", "female"] | None = None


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
            keep_recording(prepared.wav_path, language, result.text, result.language)
        except STTError as exc:
            keep_recording(prepared.wav_path, language, None, None)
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
        return JSONResponse(chem.prepare(body.question, body.language, body.query, body.calculation, body.route, body.visual))

    @app.post("/chem/calculate")
    def chem_calculate(body: ChemCalculateRequest) -> JSONResponse:
        return JSONResponse(chem.calculate(body.tool, body.args))

    @app.post("/chem/validate")
    def chem_validate(body: ChemValidateRequest) -> JSONResponse:
        return JSONResponse(chem.validate(body.answer, [p.model_dump() for p in body.passages], body.calculation, body.route, body.final, body.language))

    @app.post("/chem/visual/lesson")
    def chem_visual_lesson(body: ChemLessonRequest) -> JSONResponse:
        try:
            out = chem.lesson(body.raw, body.template, body.level, body.question, [p.model_dump() for p in body.passages], body.calculation, body.video)
        except LessonError as exc:
            return error(422, "invalid_lesson", str(exc))
        return JSONResponse(out)

    @app.get("/chem/visual/video/{video_id}")
    def chem_visual_video(video_id: str) -> JSONResponse:
        """Where a ready, verified video is stored, for the backend to stream (never sent to tablets)."""
        v = chem.visual.library.get(video_id)
        path = chem.visual.library.resolve(video_id, v) if v else None
        if not v or not path or v["status"] != "ready" or not v.get("verified") or not chem_settings.video_cache_enabled:
            return error(404, "not_found", "No such video.")
        return JSONResponse({"videoId": video_id, "path": str(path), "sizeBytes": path.stat().st_size, "mimeType": "video/mp4"})

    @app.post("/tts/synthesize")
    def synthesize(body: SynthesizeRequest) -> Response:
        if body.language not in SUPPORTED_LANGUAGES:
            return error(400, "invalid_language", "Unsupported language.")
        parts = [" ".join(x.split()) for x in body.segments] if body.segments else [body.text]
        if sum(len(x) for x in parts) > MAX_TEXT_CHARS:
            return error(422, "text_too_long", "The text is too long to speak.")
        try:
            robot = robot_voice(body.voice)
            speeches = [tts.synthesize(x, body.language, robot) for x in parts]
        except TTSError as exc:
            status = 503 if exc.code == "tts_unavailable" else 422 if exc.code in ("empty_text", "text_too_long") else 500
            return error(status, exc.code, exc.message)
        if len(speeches) == 1:
            speech = speeches[0]
            return Response(
                content=speech.wav,
                media_type="audio/wav",
                headers={"X-Audio-Duration-Ms": str(speech.duration_ms), "X-Synth-Ms": str(speech.synth_ms), "X-Segment-Starts-Ms": "0"},
            )
        wav, starts, duration = join_wavs([sp.wav for sp in speeches], gap_ms=350)
        return Response(
            content=wav,
            media_type="audio/wav",
            headers={"X-Audio-Duration-Ms": str(duration), "X-Synth-Ms": str(sum(sp.synth_ms for sp in speeches)), "X-Segment-Starts-Ms": ",".join(map(str, starts))},
        )

    return app


app = create_app()

if __name__ == "__main__":
    st = get_settings()
    uvicorn.run("main:app", host=st.host, port=st.port, log_level="info")
