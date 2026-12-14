# Knowledge collections: Eastern Province Tourism and Sri Lanka National Budget 2027

Two collections beside the chemistry knowledge base. They reuse the chemistry RAG code (`chemistry/rag/`:
chunker, multilingual-e5-small embedder, FAISS + SQLite vector store, indexer) and the same embedding model
in memory. Each collection has its own documents, index and metadata; a question searches one collection only.

| Collection | Folder | Documents | Index |
|---|---|---|---|
| Eastern Province Tourism | `knowledge/tourism/` | the user's three brochure scans (*Enchanted Haven: East Sri Lanka*, Tourism Bureau Eastern Province, 2024), read by OCR | `knowledge/tourism/data/faiss_index/chunks.faiss` + `data/metadata/knowledge_base.sqlite3` |
| Sri Lanka National Budget 2027 | `knowledge/budget2027/` | 5 official PDFs from treasury.gov.lk (see `sources.json`) | `knowledge/budget2027/data/…` |

Documents, OCR caches and indexes stay on the laptop (git-ignored). Each document has a `<file>.meta.json`
(title, publisher, official URL, publication date, status). `sources.json` lists every document looked for,
including ones that are not published or not downloaded; the budget prompt tells Claude which official
documents are missing so it can say so.

## Question flow

```
voice → Whisper → chemistry/service.py prepare()
  ├─ knowledge/router.py: tourism words / Eastern Province places (also misheard: "Batakaloa", Tamil spelling
  │  variants)  → tourism;  budget, allocation, deficit, treasury… (or a budget topic + "2027"/national) → budget
  ├─ otherwise the chemistry classifier (unchanged), then the general path
  ↓ tourism/budget
knowledge/hybrid.py: vector search + BM25 keywords (reciprocal rank fusion) in that collection only
  → numbered passages with document, page, table heading and status → Claude Code CLI (knowledge/prompts/)
  → validation (knowledge/service.py): citations → one "Source:" sentence; every figure in the answer must be in
    the passages: if not, Claude is asked once more; figures still unsupported are removed with their sentence
  → TTS → the asking tablet
```

Web search (the existing official-first search) is used only when the person asks for the latest/current
information, or for tourism questions the brochures do not cover or about changeable facts (fees, opening hours).
Budget questions the official documents do not cover are answered from the documents: the robot says what is
not available rather than quoting news.

Answers are in English (as for chemistry), also for Tamil and Sinhala questions.

## Commands

```bash
ai-service/.venv/bin/python knowledge/scripts/index.py all            # new/changed documents only
ai-service/.venv/bin/python knowledge/scripts/index.py budget --rebuild
ai-service/.venv/bin/python -m pytest -q knowledge/tests             # 41 tests
node scripts/knowledge-check.mjs                                      # live, through the voice pipeline (stack running)
```

Adding a document: put the PDF in `knowledge/<collection>/documents/`, write its `.meta.json` (copy an existing
one; set `version` to its status, e.g. approved/proposed/draft), add it to `sources.json`, run the index script.
The robot switches to the new index at the next question. A newer edition should replace the older file (the
index drops documents whose files are removed). Trilingual PDFs: set `"english_pages_only": true`.

## Document processing

- **Scanned PDFs** (no text layer): RapidOCR (PaddleOCR models, ONNX, local). Each page is read at the most
  confident rotation (the brochure photos are sideways). Missing spaces are repaired with a word-frequency list
  only where every piece is a common word, so place names stay whole. Cached in `<file>.pages.json` (raw and
  repaired text, rotation, confidence) and reused until the PDF changes.
- **Budget Speech** (Sinhala, Tamil and English in one PDF): English pages only (pages 261–366).
- **Tables**: each passage from a table page carries the table title, unit and column years (e.g. "Summary of
  Expenditure by Category | columns: 2025 2026 2027 2028 2029 | Rs.Million").
- **Two-column prose** (Fiscal Position Report): read column by column.

## Limitations

- OCR: some words are misread (e.g. "Aduenture", "over20o bird species"); district map pages give distances
  without context. Brochure facts are as printed in 2024.
- Citizens Budget infographic pages list labels and amounts separately; Claude pairs them by order.
- Not in the collection: the Draft Detailed Budget Estimates 2027 (3 × 390–470 MB, not downloaded), the 2027
  editions of "Key Expenditure Components by Ministry" and the Medium-Term Debt Management Strategy (only 2026
  editions published when checked), and the Appropriation Act 2027 (final vote scheduled 14 December 2026).
  When it is published, add it and mark the other documents' status accordingly.
- Follow-up questions without budget or place words ("and for health?") are not linked to the previous question.
