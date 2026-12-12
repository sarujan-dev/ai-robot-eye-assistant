import pytest
from fastapi.testclient import TestClient

from app.config.settings import get_settings
from main import create_app


def unloaded() -> TestClient:
    return TestClient(create_app(load_models=False))


def test_health_lists_a_voice_per_language() -> None:
    with unloaded() as c:
        tts = c.get("/health").json()["components"]["tts"]
    assert set(tts) == {"ta", "en", "si"}
    assert all(v["ready"] is False for v in tts.values())  # not loaded in this test
    assert tts["ta"]["voice"] == "ta_IN-google-medium"


def test_synthesize_503_when_voice_not_loaded() -> None:
    with unloaded() as c:
        res = c.post("/tts/synthesize", json={"text": "Hello", "language": "en"})
    assert res.status_code == 503
    assert res.json()["error"] == "tts_unavailable"


def test_synthesize_validates_input() -> None:
    with unloaded() as c:
        assert c.post("/tts/synthesize", json={"text": "Hello", "language": "fr"}).status_code == 400
        assert c.post("/tts/synthesize", json={"text": "", "language": "en"}).status_code == 422
        assert c.post("/tts/synthesize", json={"text": "x" * 1300, "language": "en"}).status_code == 422


def test_voice_names_cannot_escape_the_voices_folder(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_PIPER_VOICE_EN", "../../etc/passwd")
    get_settings.cache_clear()
    try:
        path = get_settings().piper_voices["en"]
        assert path.parent.name == "piper"
        assert path.name == "passwd.onnx"
    finally:
        get_settings.cache_clear()


voices_present = all(p.is_file() for p in get_settings().piper_voices.values())


@pytest.mark.skipif(not voices_present, reason="Piper voices not downloaded")
@pytest.mark.parametrize(
    ("lang", "text"),
    [("en", "Hello, how are you?"), ("ta", "வணக்கம், எப்படி இருக்கிறீர்கள்?"), ("si", "ආයුබෝවන්, ඔබට කොහොමද?")],
)
def test_real_voices_produce_wav(lang: str, text: str) -> None:
    app = create_app()
    with TestClient(app) as c:  # lifespan loads the models
        res = c.post("/tts/synthesize", json={"text": text, "language": lang})
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/wav"
    assert res.content[:4] == b"RIFF" and res.content[8:12] == b"WAVE"
    assert int(res.headers["x-audio-duration-ms"]) > 500
