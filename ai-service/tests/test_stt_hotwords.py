from app.stt.faster_whisper_stt import echoes_hotwords
from app.stt.hotwords import HOTWORDS


def test_hint_list_read_back_is_detected():
    assert echoes_hotwords("Batticaloa, Batticaloa, Arugam Bay, Koneswaram, Kumana, Gal Oya, Eastern Province,", HOTWORDS["en"])


def test_real_questions_with_names_are_kept():
    assert not echoes_hotwords("What can I see in Ampara?", HOTWORDS["en"])
    assert not echoes_hotwords("Which is better for a holiday, Trincomalee, Batticaloa or Ampara, and why should I visit them in April?", HOTWORDS["en"])
