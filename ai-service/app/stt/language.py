"""Language decision for transcription, restricted to the supported languages (ta, en, si).

Whisper's language detection scores ~100 languages. Speech in Tamil or Sinhala is sometimes scored as a
related language (e.g. Malayalam, Hindi), so the decision uses only the three supported languages,
renormalised among themselves. Using Whisper's own detection avoids a separate language-ID model.
"""

from dataclasses import dataclass

from app.config.settings import SUPPORTED_LANGUAGES, Language


@dataclass(frozen=True)
class LanguageDecision:
    language: Language
    #: Probability among the supported languages only (0–1).
    confidence: float
    #: "hint" (the tablet chose a language), "detected", or "fallback" (detection uncertain).
    source: str
    #: Raw Whisper probabilities for the supported languages.
    candidates: dict[str, float]


def choose_language(
    probabilities: dict[str, float],
    hint: str | None,
    threshold: float,
    fallback: Language,
) -> LanguageDecision:
    candidates = {lang: float(probabilities.get(lang, 0.0)) for lang in SUPPORTED_LANGUAGES}

    if hint in SUPPORTED_LANGUAGES:
        total = sum(candidates.values())
        conf = candidates[hint] / total if total > 0 else 0.0  # type: ignore[index]
        return LanguageDecision(hint, conf, "hint", candidates)  # type: ignore[arg-type]

    total = sum(candidates.values())
    if total <= 0:
        return LanguageDecision(fallback, 0.0, "fallback", candidates)

    best: Language = max(candidates, key=lambda k: candidates[k])  # type: ignore[assignment]
    confidence = candidates[best] / total
    if confidence < threshold:
        return LanguageDecision(fallback, confidence, "fallback", candidates)
    return LanguageDecision(best, confidence, "detected", candidates)
