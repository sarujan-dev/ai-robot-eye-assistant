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


def test_cara_and_mira_have_female_voices_in_every_language() -> None:
    gv = get_settings().piper_gender_voices
    assert {r for _, r in gv} == {"cara", "mira"}
    assert gv[("ta", "cara")][1] == 0 and gv[("ta", "mira")][1] == 3  # "taf_*" (female) speakers
    assert all(lang in ("en", "ta", "si") for lang, _ in gv)
    names = {f"{path.stem}#{sp}" for path, sp in gv.values()}
    assert not any("joe" in n for n in names)  # the male English voice is never used
    assert all(path.parent.name == "piper" for path, _ in gv.values())
    assert get_settings().piper_voices["en"].stem == "en_US-ljspeech-medium"  # default voice is female too


def test_older_tablet_voice_names_mean_cara_and_mira() -> None:
    from main import robot_voice

    assert robot_voice("male") == "cara" and robot_voice("female") == "mira"
    assert robot_voice("mira") == "mira" and robot_voice(None) is None


def test_synthesize_rejects_unknown_voice() -> None:
    with unloaded() as c:
        assert c.post("/tts/synthesize", json={"text": "Hello", "language": "en", "voice": "robot"}).status_code == 422


@pytest.mark.skipif(not voices_present, reason="Piper voices not downloaded")
def test_cara_and_mira_voices() -> None:
    app = create_app()
    with TestClient(app) as c:
        health = c.get("/health").json()["components"]["tts"]["ta"]["robotVoices"]
        cara = c.post("/tts/synthesize", json={"text": "வணக்கம்", "language": "ta", "voice": "cara"})
        mira = c.post("/tts/synthesize", json={"text": "வணக்கம்", "language": "ta", "voice": "mira"})
        legacy_male = c.post("/tts/synthesize", json={"text": "வணக்கம்", "language": "ta", "voice": "male"})
        en_health = c.get("/health").json()["components"]["tts"]["en"]["robotVoices"]
        en_cara = c.post("/tts/synthesize", json={"text": "Hello there", "language": "en", "voice": "cara"})
    assert health == {"cara": "ta_IN-google-medium#0", "mira": "ta_IN-google-medium#3"}
    assert cara.status_code == mira.status_code == legacy_male.status_code == en_cara.status_code == 200
    assert cara.content != mira.content
    assert en_health == {"cara": "en_US-ljspeech-medium", "mira": "en_US-ljspeech-medium"}


def _wav(ms: int, rate: int = 22050) -> bytes:
    import io
    import wave

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x01\x00" * int(rate * ms / 1000))
    return buf.getvalue()


def test_join_wavs_reports_segment_starts() -> None:
    import io
    import wave

    from main import join_wavs

    data, starts, duration = join_wavs([_wav(1000), _wav(500), _wav(2000)], gap_ms=350)
    assert starts == [0, 1350, 2200] and duration == 4200
    with wave.open(io.BytesIO(data)) as r:
        assert abs(r.getnframes() / r.getframerate() * 1000 - 4200) < 2
    with pytest.raises(ValueError):
        join_wavs([_wav(100), _wav(100, rate=16000)], gap_ms=0)


def test_synthesize_segments_validation() -> None:
    with unloaded() as c:
        assert c.post("/tts/synthesize", json={"segments": ["x" * 700, "y" * 600], "language": "en"}).status_code == 422
        assert c.post("/tts/synthesize", json={"segments": [], "language": "en"}).status_code == 422


@pytest.mark.skipif(not voices_present, reason="Piper voices not downloaded")
def test_real_voice_segments_in_one_file() -> None:
    with TestClient(create_app()) as c:
        res = c.post("/tts/synthesize", json={"segments": ["First, the battery is off.", "Now electricity flows.", "Bubbles form."], "language": "en", "voice": "female"})
    assert res.status_code == 200
    starts = [int(x) for x in res.headers["x-segment-starts-ms"].split(",")]
    assert len(starts) == 3 and starts[0] == 0 and starts[0] < starts[1] < starts[2] < int(res.headers["x-audio-duration-ms"])
