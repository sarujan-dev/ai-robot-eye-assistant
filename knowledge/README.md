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

With the robots Cara and Mira (`ROBOT_TOPICS_ONLY=on`, the default) answers come from the local documents only:
no web search, and anything outside Chemistry, Budget 2027 and Eastern Province tourism gets a short refusal
(see `docs/ROBOTS.md`). With `ROBOT_TOPICS_ONLY=off` (the earlier general assistant) web search (official-first) is
used when the person asks for the latest/current information, or for tourism questions the brochures do not cover
or about changeable facts (fees, opening hours); budget questions stay with the official documents.

Answers are in English (as for chemistry), also for Tamil and Sinhala questions, except **budget questions asked
in Tamil: those are answered in Tamil** (the Appropriation Bill exists in Tamil), with figures as digits exactly as in
the documents, the official Tamil terms, and the source line in Tamil (document titles from `"title_ta"` in each
`.meta.json`). The Tamil voice reads "ரூபா 250,000,000,000" correctly ("25,000 கோடி").

## Commands

```bash
ai-service/.venv/bin/python knowledge/scripts/index.py all            # new/changed documents only
ai-service/.venv/bin/python knowledge/scripts/index.py budget --rebuild
ai-service/.venv/bin/python -m pytest -q knowledge/tests             # 53 tests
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
- **Appropriation Bill 2027, English and Tamil editions** (`knowledge/appropriation.py`, sidecar `"kind":
  "appropriation_bill"` with page ranges): selectable text, no OCR. The Tamil edition's text layer is broken
  (doubled vowel signs, unmapped glyphs); it is read with poppler `pdftotext` and repaired by
  `knowledge/tamil_text.py` (rules checked against the printed pages). The three schedules are read as tables:
  - First Schedule: one passage per ministry/spending unit with its printed recurrent and capital figures, heads and
    programmes, **English and Tamil names together** and both editions' page numbers;
  - Second Schedule (charged expenditure) and Third Schedule (advance account limits): rows with labelled columns.
  The parse must add up to every printed total, and every figure of the two editions is compared (1,103 figures:
  all equal). Equal schedules are indexed once (bilingual) instead of twice; if any figure differed, the Tamil
  document would not be indexed and the difference would be reported. The clauses are indexed in both languages.
  A report per edition is written to `budget2027/data/reports/`. If either edition's file changes, run
  `index.py budget --rebuild` (each edition reads the other).
- **Known differences between documents** (`sources.json` → `known_differences`, checked figure by figure) are
  given to Claude, which then gives both figures with their sources instead of choosing.

## Limitations

- OCR: some words are misread (e.g. "Aduenture", "over20o bird species"); district map pages give distances
  without context. Brochure facts are as printed in 2024.
- Citizens Budget infographic pages list labels and amounts separately; Claude pairs them by order.
- Not in the collection: the Draft Detailed Budget Estimates 2027 (3 × 390–470 MB, not downloaded), the 2027
  editions of "Key Expenditure Components by Ministry" and the Medium-Term Debt Management Strategy (only 2026
  editions published when checked), and the Appropriation Act 2027 (final vote scheduled 14 December 2026).
  When it is published, add it and mark the other documents' status accordingly.
- Follow-up questions without budget or place words ("and for health?") are not linked to the previous question.
