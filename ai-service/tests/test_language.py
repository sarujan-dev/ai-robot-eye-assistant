from app.stt.language import choose_language


def test_detected_language_among_supported() -> None:
    d = choose_language({"ta": 0.7, "en": 0.1, "si": 0.05, "ml": 0.1}, None, 0.6, "en")
    assert (d.language, d.source) == ("ta", "detected")
    assert d.confidence > 0.8  # renormalised among ta/en/si


def test_unsupported_languages_are_ignored() -> None:
    # Sinhala speech scored mostly as Malayalam/Hindi still resolves to the best supported language.
    d = choose_language({"ml": 0.6, "hi": 0.2, "si": 0.15, "ta": 0.03, "en": 0.02}, None, 0.6, "en")
    assert (d.language, d.source) == ("si", "detected")


def test_uncertain_detection_falls_back() -> None:
    d = choose_language({"ta": 0.35, "si": 0.33, "en": 0.32}, None, 0.6, "en")
    assert (d.language, d.source) == ("en", "fallback")


def test_hint_wins_over_detection() -> None:
    d = choose_language({"en": 0.9, "ta": 0.1}, "si", 0.6, "en")
    assert (d.language, d.source) == ("si", "hint")


def test_no_probabilities_falls_back() -> None:
    d = choose_language({}, None, 0.6, "ta")
    assert (d.language, d.source, d.confidence) == ("ta", "fallback", 0.0)


def test_invalid_hint_is_treated_as_auto() -> None:
    d = choose_language({"en": 0.9}, "fr", 0.6, "ta")
    assert (d.language, d.source) == ("en", "detected")
