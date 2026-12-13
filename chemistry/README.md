# Chemistry knowledge base (local RAG)

The robot answers chemistry questions from chemistry books stored **on this laptop**. Claude Code CLI still writes
every answer; the knowledge base gives it the right book passages, and Python does the arithmetic.

## What RAG is

RAG (retrieval-augmented generation) means: before the AI answers, the system **retrieves** the passages of the
reference material that match the question and gives them to the AI, which then **generates** an answer based on
them. No AI model is trained or changed. Adding a book only makes its text searchable.

## How a chemistry question is answered

```
Tablet microphone → backend → Whisper (speech → text)
  → chemistry classifier (Python): general | chemistry | calculation | unsafe
       general → the existing path (Claude directly, web search when needed): unchanged
       chemistry / calculation / unsafe ↓
  → question embedding (multilingual-e5-small, ONNX) → FAISS search → best passages + source and page
  → calculation tools (SymPy / Python) when the question needs a number
  → Claude Code CLI: question + passages + verified calculation + rules (chemistry/ai/chemistry_prompt.md)
       Claude may reply CALC: {...} (ask the tools for a number) or LOOKUP: <English phrase> (search the books again), once each
  → answer validator: citations checked against the passages actually given, the verified number must be stated,
    formulas must be real, written equations must balance; adds one honest "Source: <book>, page N." sentence
  → TTS (English voice of the tablet's robot) → the tablet that asked
```

- **Where it runs:** the classifier, retrieval, calculations and validation run inside the existing Python AI
  service (`ai-service`, port 8001, endpoints `/chem/prepare`, `/chem/calculate`, `/chem/validate`). The backend
  calls them from `backend/src/services/claudeCliAnswerer.ts` via `backend/src/services/chemistry.ts`, before the
  web-search router. Nothing is stored on the tablets.
- **Answers are in English**, even for questions asked in Tamil or Sinhala (a small Tamil/Sinhala → English
  chemistry glossary helps find the English passages, and Claude may ask for an English re-search).
- **Four tablets:** one shared, read-only knowledge base; sessions, conversation history, request ids and audio
  stay per tablet as before. Questions still go through the existing queue one at a time.
- **If the chemistry module is unavailable** (no model, broken index, service error), questions are answered by
  the normal path, so the robot keeps working.

## Contents

| Path | What |
|---|---|
| `documents/school/`, `documents/university/`, `documents/shared/` | Your PDF/TXT/Markdown files (not in git) |
| `rag/` | text extraction (PyMuPDF), chunking, embeddings, FAISS + SQLite store, retrieval, indexer |
| `calculations/` | molar mass, moles, stoichiometry, concentration, pH, equation balancing, units, question parser |
| `router/chemistry_classifier.py` | chemistry / calculation / unsafe / general, topic and level |
| `ai/chemistry_prompt.md` | Claude's instructions for chemistry answers (editable) |
| `ai/answer_generator.py`, `ai/answer_validator.py` | context for Claude; checks on the answer |
| `data/faiss_index/`, `data/metadata/` | the index (`chunks.faiss`) and passages/sources (`knowledge_base.sqlite3`); not in git |
| `scripts/` | `index_documents.py`, `update_knowledge_base.py`, `rebuild_index.py` |
| `tests/` | pytest suite (uses small SAMPLE documents written for the tests, never the real index) |

## Installed now

- **Book:** *Chemistry 2e*, OpenStax (Rice University), 2019, PDF downloaded 2026-12-13 from
  https://openstax.org/details/books/chemistry-2e. Licence **CC BY-NC-SA 4.0**: non-commercial use only, with
  attribution. 1,203 pages; 3 pages without text skipped. Covers most school and first-year university topics.
- **Embedding model:** `intfloat/multilingual-e5-small` (MIT licence), 8-bit ONNX, 118 MB, in
  `models/embeddings/multilingual-e5-small/`. Runs with ONNX Runtime on the CPU; no PyTorch, no internet at
  question time. Understands English, Tamil and Sinhala.
- **Python packages** (in `ai-service/.venv`): `faiss-cpu`, `pymupdf` (AGPL-3.0, used locally to read PDFs),
  `sympy`. Pinned in `ai-service/requirements.txt`.

## Setting up on another laptop

```bash
cd ~/ai-robot-eye-assistant
uv pip install --python ai-service/.venv/bin/python -r ai-service/requirements.txt
ai-service/.venv/bin/python ai-service/scripts/download_models.py embeddings      # 135 MB, once
# put documents into chemistry/documents/<level>/ (see documents/README.md), then:
ai-service/.venv/bin/python chemistry/scripts/index_documents.py
./start.sh                                                                         # or restart it
```

To get the same book again: download the PDF from the OpenStax page above into
`chemistry/documents/university/` and copy its `.meta.json` (see `documents/README.md`).

## Managing documents

| Task | Command (from the project folder) |
|---|---|
| Add a PDF | copy it into `chemistry/documents/<school|university|shared>/`, optionally with `<file>.meta.json`, then run `update_knowledge_base.py` |
| Add/update/remove: index only what changed | `ai-service/.venv/bin/python chemistry/scripts/update_knowledge_base.py` |
| First indexing | `ai-service/.venv/bin/python chemistry/scripts/index_documents.py` (same as update) |
| Rebuild everything (after changing chunk settings, or if the index is reported out of sync) | `ai-service/.venv/bin/python chemistry/scripts/rebuild_index.py` |

Each run prints what was indexed, skipped (duplicate files), removed, and every error (unreadable or scanned PDFs,
bad metadata files), then the list of documents in the knowledge base. Exit code 1 means there were errors.

- Unchanged files are not read again (SHA-256 check); a changed file is replaced; a deleted file is removed.
- The same file twice, or the same passage in two files, is stored once.
- The robot keeps answering while indexing runs, and uses the new index from the next question on. No restart.
- Indexing the 1,200-page book takes about 6 minutes on this laptop.

## Settings (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `CHEMISTRY_ENABLED` | `on` | `off`: chemistry questions take the normal path |
| `CHEMISTRY_TIMEOUT_MS` | `5000` | backend → chemistry service timeout per call |
| `CHEM_TOP_K` | `4` | passages given to Claude per question |
| `CHEM_MIN_SCORE` | `0.84` | lowest similarity counted as relevant (0–1). English matches score about 0.85–0.90, unrelated text below 0.80 |
| `CHEM_CHUNK_CHARS` / `CHEM_CHUNK_OVERLAP` | `1200` / `200` | passage size and overlap in characters (rebuild after changing) |
| `CHEM_ENABLED` | `true` | `false`: the AI service does not load the chemistry module |

Restart the stack after changing these (`./start.sh`), except the chunk sizes, which need `rebuild_index.py`.

## Testing

```bash
ai-service/.venv/bin/python -m pytest -q chemistry/tests        # 85 tests: extraction, chunking, embeddings, FAISS,
                                                                # retrieval, classifier, calculations, validator, concurrency
cd backend && npx vitest run tests/chemistry.test.ts            # Claude integration (CALC/LOOKUP, fallback, four tablets)
node scripts/chem-check.mjs                                     # live: spoken questions through the running robot
```

The pytest suite uses SAMPLE documents written for the tests; checks against the real book are in
`scripts/chem-check.mjs` and the measurements below.

## Measured on this laptop (2026-12-13)

Live test `scripts/chem-check.mjs`: questions spoken by the Piper voice, uploaded like a tablet recording, through
the whole running pipeline, with the real *Chemistry 2e* index (2,980 passages).

| Step | Time |
|---|---|
| Chemistry classification | about 1 ms (40 ms for the first question after start) |
| Question embedding | 6–17 ms |
| FAISS search | 1–3 ms |
| Calculation (Python tools) | under 1 ms |
| Answer validation | 5–16 ms |
| Claude Code CLI | 4.0–5.7 s (one round); about 7 s when Claude asks the tools for a number first |
| Whisper (speech → text) | 3–5 s |
| TTS (110–130 word answer) | 2.2–3.4 s |
| **End to end, chemistry question** | **10–12 s** (first run of the day up to 16 s) |
| End to end, general question (unchanged path) | 6.6–7.0 s |

The knowledge base itself adds about 30 ms; the 2–3 s goal is not reachable while Claude, Whisper and TTS each
take seconds. Chemistry answers are longer than small talk (about 110–130 words, roughly 45–60 s of speech).

Results: all 8 example questions answered from the book with cited pages (for example "Source: Chemistry 2e,
pages 33, 74 and 117."); molar mass and moles computed by the tools (18.015 g/mol; 36 g of water = 2.0 mol); the
bomb question refused with safety information; general questions took the normal path. Four tablets at once:
every tablet received the answer to its own question, through the queue one at a time. Speech-recognition limits
seen: the synthetic voice's "isotope" was heard as "a nice it though", "an acid" as "Nacid", and Tamil அமிலம் as
அமைலம்; such questions miss the chemistry keywords and are answered by the normal path instead.

## Troubleshooting

| Problem | Cause / fix |
|---|---|
| Chemistry questions answered without book sources; log `chemistry module unavailable` | The AI service could not load the module: `curl -s http://127.0.0.1:8001/health` shows `components.chemistry.error`. Usually the model is missing (`download_models.py embeddings`) |
| `index out of sync` | The index and its metadata come from different runs (e.g. indexing was interrupted). Run `rebuild_index.py` |
| `no text layer (scanned PDF?)` | OCR the PDF first (e.g. `ocrmypdf in.pdf out.pdf`), then add the new file |
| `another indexing run is in progress` | Wait for it to finish (only one at a time) |
| Robot says the books do not cover a topic | Add material for it, or lower `CHEM_MIN_SCORE` slightly (more, weaker passages) |
| A normal question went to chemistry, or the reverse | Keyword lists in `router/chemistry_classifier.py` (English, Tamil, Sinhala) |
| Server log | `logs/backend.log`, entries `chemistry answer`: route, topic, sources and scores, cited pages, calculation, validator warnings, timings |

## Limits

- Not a guarantee of scientific accuracy. The validator catches what can be checked mechanically (citations,
  stated numbers, formulas, equation balance); explanations still come from Claude and the books.
- Calculation tools cover molar mass, moles/mass/particles/gas volume, reacting masses, limiting reagent, molarity,
  dilution, pH (strong/weak acids and bases at 25 °C), balancing and unit conversion. For other problems the robot
  explains the method and says it cannot verify the number.
- Tamil and Sinhala questions are matched through a small glossary and Claude's English re-search; answers are in
  English.
- Speech recognition errors in chemical names ("sodium chloride" misheard) affect the question before the
  knowledge base sees it.
- The Claude Code CLI uses this laptop's Claude login. Whether that subscription may be used to serve several
  students through this robot depends on Anthropic's current terms for your account type; check them (the
  application only calls the CLI as it already did for general questions).
