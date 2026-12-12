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


def test_robot_voices_are_configured_per_language_and_gender() -> None:
    gv = get_settings().piper_gender_voices
    assert gv[("ta", "male")][1] == 37 and gv[("ta", "female")][1] == 0
    assert ("si", "male") not in gv  # no male Sinhala voice: the default voice is used
    assert all(path.parent.name == "piper" for path, _ in gv.values())


def test_synthesize_rejects_unknown_voice() -> None:
    with unloaded() as c:
        assert c.post("/tts/synthesize", json={"text": "Hello", "language": "en", "voice": "robot"}).status_code == 422


@pytest.mark.skipif(not voices_present, reason="Piper voices not downloaded")
def test_male_and_female_tamil_voices_differ() -> None:
    app = create_app()
    with TestClient(app) as c:
        health = c.get("/health").json()["components"]["tts"]["ta"]["robotVoices"]
        male = c.post("/tts/synthesize", json={"text": "வணக்கம்", "language": "ta", "voice": "male"})
        female = c.post("/tts/synthesize", json={"text": "வணக்கம்", "language": "ta", "voice": "female"})
        fallback = c.post("/tts/synthesize", json={"text": "ආයුබෝවන්", "language": "si", "voice": "male"})
        en_health = c.get("/health").json()["components"]["tts"]["en"]["robotVoices"]
        en_male = c.post("/tts/synthesize", json={"text": "Hello there", "language": "en", "voice": "male"})
        en_female = c.post("/tts/synthesize", json={"text": "Hello there", "language": "en", "voice": "female"})
    assert health == {"male": "ta_IN-google-medium#37", "female": "ta_IN-google-medium#0"}
    assert male.status_code == female.status_code == fallback.status_code == 200
    assert male.content != female.content
    if get_settings().piper_gender_voices[("en", "female")][0].is_file():
        assert en_health == {"male": "en_US-joe-medium", "female": "en_US-ljspeech-medium"}
        assert en_male.status_code == en_female.status_code == 200 and en_male.content != en_female.content
