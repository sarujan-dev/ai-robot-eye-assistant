from fastapi.testclient import TestClient

from app.config.settings import get_settings
from main import create_app


def client() -> TestClient:
    return TestClient(create_app(load_models=False))


def test_health_reports_components_honestly() -> None:
    with client() as c:
        body = c.get("/health").json()
    assert body["status"] == "ok"
    assert body["components"]["stt"]["ready"] is False  # model not loaded in this test
    assert set(body["components"]["tts"]) == {"ta", "en", "si"}


def test_transcribe_returns_503_when_model_not_loaded() -> None:
    with client() as c:
        res = c.post("/stt/transcribe", files={"file": ("a.webm", b"x" * 100)}, data={"language": "auto"})
    assert res.status_code == 503
    assert res.json()["error"] == "stt_unavailable"


def test_transcribe_rejects_unsupported_language() -> None:
    with client() as c:
        res = c.post("/stt/transcribe", files={"file": ("a.webm", b"x")}, data={"language": "fr"})
    assert res.status_code == 400


def test_docs_are_disabled() -> None:
    with client() as c:
        assert c.get("/docs").status_code == 404
        assert c.get("/openapi.json").status_code == 404


def test_binds_to_localhost_by_default() -> None:
    assert get_settings().host == "127.0.0.1"
