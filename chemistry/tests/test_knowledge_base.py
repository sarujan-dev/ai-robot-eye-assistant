"""Embeddings, FAISS indexing (incremental, duplicates, sync, rebuild), retrieval and concurrency, on SAMPLE documents."""

import shutil
import threading

import numpy as np
import pytest

from chemistry.rag.indexer import update
from chemistry.rag.retrieval_service import KnowledgeBase
from chemistry.rag.vector_store import VectorStore
from chemistry.tests.conftest import needs_model

pytestmark = needs_model


def quiet(_msg):
    pass


def test_embeddings_normalised_and_multilingual(embedder):
    v = embedder.embed(["A covalent bond is a shared pair of electrons.", "The pH measures acidity."], kind="passage")
    assert v.shape == (2, 384) and np.allclose(np.linalg.norm(v, axis=1), 1, atol=1e-4)
    q = embedder.embed(["What is covalent bonding?"], kind="query")[0]
    assert (v @ q)[0] > (v @ q)[1]


def test_index_incremental_duplicates_changes_and_removal(sample_settings, embedder):
    r1 = update(sample_settings, embedder, log=quiet)
    assert len(r1.indexed) == 4 and not r1.errors
    r2 = update(sample_settings, embedder, log=quiet)
    assert not r2.indexed and len(r2.unchanged) == 4  # nothing extracted or embedded again
    docs = sample_settings.docs_path
    (docs / "shared").mkdir(exist_ok=True)
    shutil.copy(docs / "school/atoms.md", docs / "shared/atoms-copy.md")
    r3 = update(sample_settings, embedder, log=quiet)
    assert r3.skipped and "same file" in r3.skipped[0]["reason"]
    (docs / "school/acids.md").write_text("# SAMPLE TEST DOCUMENT: pH (edited)\n\nIndicators such as litmus change colour with pH: red in acid, blue in alkali.", encoding="utf-8")
    r4 = update(sample_settings, embedder, log=quiet)
    assert [d["document"] for d in r4.indexed] == ["school/acids.md"]
    (docs / "university/equilibrium.md").unlink()
    r5 = update(sample_settings, embedder, log=quiet)
    assert r5.removed == ["university/equilibrium.md"]
    store = VectorStore(sample_settings.index_path, sample_settings.metadata_path)
    assert store.check() is None and store.stats()["documents"] == 3
    store.close()


def test_out_of_sync_index_is_detected_and_rebuilt(sample_settings, embedder):
    update(sample_settings, embedder, log=quiet)
    store = VectorStore(sample_settings.index_path, sample_settings.metadata_path)
    store.db.execute("DELETE FROM chunks WHERE id = (SELECT MIN(id) FROM chunks)")
    store.db.commit()
    assert "vectors" in store.check()
    store.close()
    kb = KnowledgeBase(sample_settings, embedder)
    kb.load()
    r = kb.retrieve("What is an atom?")
    assert r.error and not r.passages  # never answers from a mismatched index
    report = update(sample_settings, embedder, log=quiet)  # detects it and rebuilds
    assert len(report.indexed) == 4
    kb2 = KnowledgeBase(sample_settings, embedder)
    kb2.load()
    assert kb2.retrieve("What is an atom?").passages


def test_retrieval_sources_threshold_and_cache(sample_settings, embedder):
    update(sample_settings, embedder, log=quiet)
    kb = KnowledgeBase(sample_settings, embedder)
    kb.load()
    r = kb.retrieve("What is the difference between ionic and covalent bonds?")
    assert r.sufficient and r.passages[0].rel_path == "school/bonding.txt" and r.passages[0].page == 1
    assert r.passages[0].title.startswith("SAMPLE TEST DOCUMENT")
    assert kb.retrieve("What is the difference between ionic and covalent bonds?").cached
    none = kb.retrieve("Who won the football world cup in 2022?")
    assert not none.sufficient and not none.passages


def test_empty_knowledge_base(tmp_path, embedder):
    from chemistry.config import ChemSettings

    s = ChemSettings(documents_dir=tmp_path / "empty", data_dir=tmp_path / "data", embedding_model_dir=ChemSettings().model_path)
    kb = KnowledgeBase(s, embedder)
    kb.load()
    r = kb.retrieve("What is an atom?")
    assert not r.sufficient and r.passages == [] and r.error is None


def test_concurrent_questions_from_four_tablets(sample_settings, embedder):
    update(sample_settings, embedder, log=quiet)
    kb = KnowledgeBase(sample_settings, embedder)
    kb.load()
    questions = {"tablet-1": ("What is an atom?", "school/atoms.md"), "tablet-2": ("Explain covalent bonds", "school/bonding.txt"),
                 "tablet-3": ("What is pH?", "school/acids.md"), "tablet-4": ("Explain chemical equilibrium", "university/equilibrium.md")}
    results: dict[str, list[str]] = {}

    def ask(tablet, q):
        for _ in range(5):
            results.setdefault(tablet, []).append(kb.retrieve(q + " " * _).passages[0].rel_path)

    threads = [threading.Thread(target=ask, args=(t, q)) for t, (q, _) in questions.items()]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    for tablet, (_, expected) in questions.items():
        assert results[tablet] == [expected] * 5
