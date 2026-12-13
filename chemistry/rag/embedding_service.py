"""Local text embeddings with multilingual-e5-small (ONNX Runtime; no PyTorch, no network).

The model is loaded once and reused. e5 expects the prefixes "query: " for questions and "passage: " for document
text. Vectors are mean-pooled and L2-normalised, so the inner product is the cosine similarity.
"""

from __future__ import annotations

import threading
from pathlib import Path

import numpy as np

MAX_TOKENS = 512
DIM = 384


class EmbeddingError(Exception):
    pass


class Embedder:
    def __init__(self, model_dir: Path, model_file: str, threads: int = 4) -> None:
        self.model_dir = model_dir
        self.model_file = model_file
        self.threads = threads
        self._session = None
        self._tokenizer = None
        self._lock = threading.Lock()
        self.load_error: str | None = None

    def is_ready(self) -> bool:
        return self._session is not None

    def load(self) -> None:
        with self._lock:
            if self._session is not None:
                return
            model = self.model_dir / self.model_file
            tok = self.model_dir / "tokenizer.json"
            if not model.exists() or not tok.exists():
                self.load_error = f"embedding model not found in {self.model_dir} (run ai-service/scripts/download_models.py)"
                raise EmbeddingError(self.load_error)
            import onnxruntime as ort
            from tokenizers import Tokenizer

            tokenizer = Tokenizer.from_file(str(tok))
            tokenizer.enable_truncation(MAX_TOKENS)
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = self.threads
            opts.inter_op_num_threads = 1
            self._session = ort.InferenceSession(str(model), opts, providers=["CPUExecutionProvider"])
            self._tokenizer = tokenizer
            self.load_error = None

    def embed(self, texts: list[str], kind: str = "passage", batch_size: int = 16) -> np.ndarray:
        if kind not in ("query", "passage"):
            raise ValueError("kind must be 'query' or 'passage'")
        if self._session is None:
            self.load()
        assert self._session is not None and self._tokenizer is not None
        out = np.zeros((len(texts), DIM), dtype=np.float32)
        # Similar lengths together: less padding, faster.
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
        for start in range(0, len(order), batch_size):
            idx = order[start : start + batch_size]
            enc = self._tokenizer.encode_batch([f"{kind}: {texts[i]}" for i in idx])
            width = max(len(e.ids) for e in enc)
            ids = np.zeros((len(idx), width), dtype=np.int64)
            mask = np.zeros((len(idx), width), dtype=np.int64)
            for r, e in enumerate(enc):
                ids[r, : len(e.ids)] = e.ids
                mask[r, : len(e.ids)] = 1
            hidden = self._session.run(None, {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)})[0]
            pooled = (hidden * mask[..., None]).sum(1) / np.maximum(mask.sum(1, keepdims=True), 1)
            pooled /= np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)
            out[idx] = pooled.astype(np.float32)
        return out
