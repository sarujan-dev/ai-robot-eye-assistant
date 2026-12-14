"""Downloads speech models into AI_MODELS_DIR (default ../models). Run explicitly; the service never downloads.

    .venv/bin/python scripts/download_models.py whisper small
    .venv/bin/python scripts/download_models.py piper ta_IN-google-medium
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from huggingface_hub import hf_hub_download, snapshot_download  # noqa: E402

from app.config.settings import get_settings  # noqa: E402

# Official CTranslate2 conversions of OpenAI's multilingual Whisper (MIT licence). No English-only models.
WHISPER_REPOS = {
    "base": "Systran/faster-whisper-base",
    "small": "Systran/faster-whisper-small",
    "medium": "Systran/faster-whisper-medium",
    "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
}


# Piper voices (rhasspy/piper-voices). Only voices whose training data allows use beyond non-commercial.
PIPER_VOICES = {
    "en_US-joe-medium": "en/en_US/joe/medium",  # CC0
    "en_US-ljspeech-medium": "en/en_US/ljspeech/medium",  # public domain (LJ Speech), female: Girl Robot English
    "ta_IN-google-medium": "ta/ta_IN/google/medium",  # CC BY-SA 4.0 (OpenSLR 65)
    "si_LK-google-medium": "si/si_LK/google/medium",  # CC BY-SA 4.0 (OpenSLR 30)
}


def download_piper(voice: str) -> None:
    target = (Path(__file__).resolve().parent.parent / get_settings().models_dir / "piper").resolve()
    target.mkdir(parents=True, exist_ok=True)
    folder = PIPER_VOICES[voice]
    for name in (f"{voice}.onnx", f"{voice}.onnx.json", "MODEL_CARD"):
        path = hf_hub_download("rhasspy/piper-voices", f"{folder}/{name}", local_dir=str(target / "_hub"))
        dest = target / (f"{voice}.MODEL_CARD" if name == "MODEL_CARD" else name)
        Path(path).replace(dest)
    print(f"done: {target / voice}.onnx")


#: Chemistry knowledge base embeddings: multilingual-e5-small (MIT licence), 8-bit ONNX (118 MB) + tokenizer.
EMBEDDING_REPO = "intfloat/multilingual-e5-small"
EMBEDDING_FILES = ["model_qint8_avx512_vnni.onnx", "tokenizer.json", "config.json", "special_tokens_map.json", "tokenizer_config.json"]


def download_embeddings() -> None:
    target = (Path(__file__).resolve().parent.parent / get_settings().models_dir / "embeddings" / "multilingual-e5-small").resolve()
    target.mkdir(parents=True, exist_ok=True)
    for name in EMBEDDING_FILES:
        path = hf_hub_download(EMBEDDING_REPO, f"onnx/{name}", local_dir=str(target / "_hub"))
        Path(path).replace(target / name)
    print(f"done: {target}")


def main() -> None:
    if len(sys.argv) == 2 and sys.argv[1] == "embeddings":
        return download_embeddings()
    if len(sys.argv) == 3 and sys.argv[1] == "piper" and sys.argv[2] in PIPER_VOICES:
        return download_piper(sys.argv[2])
    if len(sys.argv) != 3 or sys.argv[1] != "whisper" or sys.argv[2] not in WHISPER_REPOS:
        print(f"usage: download_models.py whisper <{'|'.join(WHISPER_REPOS)}>")
        print(f"       download_models.py piper <{'|'.join(PIPER_VOICES)}>")
        print("       download_models.py embeddings   (chemistry knowledge base)")
        sys.exit(2)
    size = sys.argv[2]
    target = (Path(__file__).resolve().parent.parent / get_settings().models_dir / f"whisper-{size}").resolve()
    target.mkdir(parents=True, exist_ok=True)
    print(f"Downloading {WHISPER_REPOS[size]} -> {target}")
    snapshot_download(repo_id=WHISPER_REPOS[size], local_dir=str(target))
    print("done")


if __name__ == "__main__":
    main()
