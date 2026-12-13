# Chemistry documents (knowledge base source files)

Put chemistry teaching material here. It stays on this laptop; the files are not uploaded anywhere and are not
committed to GitHub.

| Folder | For |
|---|---|
| `school/` | School-level material (atomic structure, bonding, acids and pH, the mole, basic organic chemistry …) |
| `university/` | University-level material (equilibrium, kinetics, thermodynamics, electrochemistry, mechanisms …) |
| `shared/` | Material for both levels (data tables, glossaries) |

Supported: **PDF** (with a text layer), **TXT** and **Markdown** (UTF-8). Scanned PDFs without text are reported
as errors; run them through OCR first.

Only add material you are allowed to use (your own notes, openly licensed books, or with the publisher's
permission).

## Optional metadata file

Next to a document, `<file name>.meta.json` records where it came from. All fields are optional; anything missing
stays empty (nothing is guessed):

```json
{
  "title": "Chemistry 2e",
  "author": "OpenStax, Rice University",
  "topic": "general chemistry",
  "level": "university",
  "source_url": "https://openstax.org/details/books/chemistry-2e",
  "licence": "CC BY-NC-SA 4.0",
  "version": "2e",
  "published": "2019"
}
```

Without it, the PDF's own title/author and the folder (school/university/shared) are used.

## After adding, changing or removing files

```bash
cd ~/ai-robot-eye-assistant
ai-service/.venv/bin/python chemistry/scripts/update_knowledge_base.py
```

See `chemistry/README.md` for details.
