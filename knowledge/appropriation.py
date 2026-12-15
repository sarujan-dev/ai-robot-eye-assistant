"""The Appropriation Bill 2027 (English and Tamil gazette editions): its First Schedule, the allocation to every
ministry and spending unit, is read as a table rather than as page text, so that each passage holds one ministry
with its exact recurrent and capital figures and its heads and programmes.

Both editions are read with poppler's pdftotext (the Tamil one repaired by `knowledge.tamil_text`). Their rows are
matched one by one and every figure is compared; matching rows become ONE bilingual passage (English and Tamil names,
the same figures, both page numbers) instead of two copies, and any figure that differs is reported, never resolved
silently. The parse is checked against the bill's own totals: the ministries' and spending units' figures must add up
to the Schedule's printed "Total" line (a completeness check only: sums are never shown as budget figures).
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from knowledge.tamil_text import pdftotext_pages, repair

DEBUG = False
NUM = r"(?:\d{1,3}(?:,\d{3})+|\d+|-)"
_MARGIN = re.compile(r"^\s*\d{1,2}(?=\s)")  # line numbers printed in the left margin (5, 10, 15 …)

WORDS = {
    "en": {"head": r"Head", "prog": r"Programme", "rec": r"Recurrent", "cap": r"Capital", "made": r"Made up as follows",
           "total": r"Total"},
    "ta": {"head": r"தலைப்பு", "prog": r"நிகழ்ச்சித்திட்டம்", "rec": r"மீண்டுவரும்(?: செலவினம்)?",
           "cap": r"மூலதன(?: செலவினம்)?", "made": r"அமைவு வருமாறு", "total": r"மொத்தம்"},
}
# Page furniture that is not part of any row.
_SKIP = re.compile(
    r"^(Head\s+Recurrent\s+Capital.*|No\.\s+Expenditure.*|Rs\.\s+Rs\..*|தலைப்பு\s+மீண்டுவரும்.*|இல\.\s+செலவினம்.*|ரூபா\s+ரூபா.*|Appropriation|Head|No\.|Rs\.?|FIRST SCHEDULE|ESTIMATE.*|Sums Payable.*|\[sections?.*\]|Expenditure.*|Recurrent\s+Capital|"
    r"ஒதுக்கீடு|ஒதுக்ககீடு|தலைப்பு|இல\.|ரூபா|முதலாம் அட்டவணை|மதிப்பீடு.*|பொதுச் சேவைகளுக்காகக்.*|மீண்டுவரும்|மூலதன|செலவினம்.*|\[.*பிரிவு.*\]|\d{1,3})$")


def _num(s: str) -> str | None:
    return None if s == "-" else s


@dataclass
class Programme:
    number: str
    name: str
    recurrent: str | None
    capital: str | None
    page: int


@dataclass
class HeadRow:
    number: str
    name: str
    page: int
    programmes: list[Programme] = field(default_factory=list)


@dataclass
class Group:
    """A ministry (or the special spending units / other units) with its printed recurrent and capital totals."""
    name: str
    recurrent: str | None
    capital: str | None
    page: int
    heads: list[HeadRow] = field(default_factory=list)


@dataclass
class Schedule:
    groups: list[Group]
    total: tuple[str, str] | None
    total_page: int | None
    pages: list[int]


def _lines(pages: list[str], first: int, last: int, lang: str):
    for n in range(first, last + 1):
        text = pages[n - 1]
        if lang == "ta":
            text = repair(text)
        for raw in text.splitlines():
            line = _MARGIN.sub("", raw).strip()
            line = re.sub(r"\s+(Appropriation|ஒதுக்கீடு|ஒதுக்ககீடு)$", "", line)
            if line:
                yield n, re.sub(r"[ \t]+", " ", line).strip(), raw


def parse_first_schedule(pages: list[str], first: int, last: int, lang: str) -> Schedule:
    w = WORDS[lang]
    head_re = re.compile(rf"^{w['head']}\s+(\d+)\s+(.+?)(?:\s+({NUM})\s+({NUM}))?$")
    prog_re = re.compile(rf"^{w['prog']}\s+(\d{{2}})\s*(.*?)\s+({NUM})\s+({NUM})(?:\s+\d{{1,2}})?$")
    rec_re = re.compile(rf"^{w['rec']}\s+({NUM})(?:\s+\S+)?$")
    cap_re = re.compile(rf"^{w['cap']}\s+({NUM})(?:\s+\S+)?$")
    total_re = re.compile(rf"^{w['total']}\s+({NUM})\s+({NUM})(?:\s+\d{{1,2}})?$")
    # Headings of a block of heads: "Head No. 1 - 25 Special Spending Units", "Head 312 -319 and 321 Provincial Councils".
    special_re = re.compile(rf"^{w['head']}\s+(No\.|இல\.)?\s*\d+\s*-\s*\d+.*$")

    groups: list[Group] = []
    total = None
    total_page = None
    pending: list[str] = []  # text lines that may be the name of the next group (ministry)
    cur_head: HeadRow | None = None
    last_kind = ""
    for page, line, _raw in _lines(pages, first, last, lang):
        if m := total_re.match(line):
            total, total_page = (m.group(1), m.group(2)), page
            break
        if m := rec_re.match(line):
            name = " ".join(pending).strip() or "?"
            groups.append(Group(name, _num(m.group(1)), None, page))
            pending, cur_head, last_kind = [], None, "rec"
            continue
        if m := cap_re.match(line):
            if groups and last_kind == "rec":
                groups[-1].capital = _num(m.group(1))
            last_kind = "cap"
            continue
        if re.match(w["made"], line):
            pending, last_kind = [], "made"
            continue
        if special_re.match(line):
            pending, last_kind = [line], "name"
            continue
        if m := head_re.match(line):
            if not groups:
                groups.append(Group("?", None, None, page))
            cur_head = HeadRow(m.group(1), m.group(2).strip(), page)
            groups[-1].heads.append(cur_head)
            if m.group(3):  # a head printed with its figures on the same line (no programme rows)
                cur_head.programmes.append(Programme("", "", _num(m.group(3)), _num(m.group(4)), page))
            pending, last_kind = [], "head"
            continue
        if m := prog_re.match(line):
            if cur_head is None:
                raise ValueError(f"page {page}: programme row before any head: {line!r}")
            cur_head.programmes.append(Programme(m.group(1), m.group(2).strip(), _num(m.group(3)), _num(m.group(4)), page))
            pending, last_kind = [], "prog"
            continue
        if _SKIP.match(line):
            continue
        # Plain text: the continuation of a wrapped head/programme name, or (part of) the next ministry's name.
        if last_kind == "head" and cur_head is not None and not cur_head.programmes:
            cur_head.name += " " + line
        elif last_kind == "prog" and cur_head is not None and re.match(r"^[a-z(]", line):
            cur_head.programmes[-1].name += " " + line
        else:
            pending.append(line)
            last_kind = "name"
            if DEBUG: print("TEXT", page, repr(line))
    return Schedule(groups, total, total_page, list(range(first, last + 1)))


def _int(s: str | None) -> int:
    return int(s.replace(",", "")) if s else 0


def check_totals(s: Schedule) -> list[str]:
    """Problems found when the rows are added up and compared with the printed totals (empty list: complete)."""
    problems = []
    for g in s.groups:
        rec = sum(_int(p.recurrent) for h in g.heads for p in h.programmes)
        cap = sum(_int(p.capital) for h in g.heads for p in h.programmes)
        if (rec, cap) != (_int(g.recurrent), _int(g.capital)):
            problems.append(f"{g.name} (page {g.page}): rows add up to {rec:,} / {cap:,}, printed {g.recurrent} / {g.capital}")
    if s.total:
        rec = sum(_int(g.recurrent) for g in s.groups)
        cap = sum(_int(g.capital) for g in s.groups)
        if (rec, cap) != (_int(s.total[0]), _int(s.total[1])):
            problems.append(f"groups add up to {rec:,} / {cap:,}, printed Total {s.total[0]} / {s.total[1]}")
    else:
        problems.append("no Total line found")
    return problems


def compare(en: Schedule, ta: Schedule) -> list[str]:
    """Every figure of the English edition against the Tamil one, row by row. Returns the differences."""
    out = []
    if len(en.groups) != len(ta.groups):
        out.append(f"{len(en.groups)} ministries/units in English, {len(ta.groups)} in Tamil")
    for ge, gt in zip(en.groups, ta.groups):
        if (ge.recurrent, ge.capital) != (gt.recurrent, gt.capital):
            out.append(f"{ge.name}: English {ge.recurrent} / {ge.capital} (page {ge.page}), Tamil {gt.recurrent} / {gt.capital} (page {gt.page})")
        if [h.number for h in ge.heads] != [h.number for h in gt.heads]:
            out.append(f"{ge.name}: heads differ: English {[h.number for h in ge.heads]}, Tamil {[h.number for h in gt.heads]}")
            continue
        for he, ht in zip(ge.heads, gt.heads):
            pe = [(p.number, p.recurrent, p.capital) for p in he.programmes]
            pt = [(p.number, p.recurrent, p.capital) for p in ht.programmes]
            if pe != pt:
                out.append(f"Head {he.number} {he.name}: English {pe} (page {he.page}), Tamil {pt} (page {ht.page})")
    if en.total != ta.total:
        out.append(f"Total: English {en.total}, Tamil {ta.total}")
    return out


def _rs(v: str | None) -> str:
    return f"Rs. {v}" if v else "none (-)"


def group_passages(en: Schedule, ta: Schedule | None, ta_title: str | None, max_chars: int = 1100) -> list[tuple[int, str, str]]:
    """(English page, section label, text) per ministry; a long ministry is split by heads, every part
    repeating the ministry name and its printed totals."""
    out = []
    intro = ("Appropriation Bill 2027, First Schedule: allocation to each ministry and spending unit for the financial "
             "year 2027 (budget estimate), recurrent and capital expenditure.")
    for i, g in enumerate(en.groups):
        gt = ta.groups[i] if ta and i < len(ta.groups) else None
        same = gt is not None and (gt.recurrent, gt.capital) == (g.recurrent, g.capital)
        name = g.name + (f" / {gt.name}" if same and gt.name != "?" else "")
        head = (f"{intro}\n{name}: recurrent expenditure {_rs(g.recurrent)}; capital expenditure {_rs(g.capital)} "
                f"(English edition page {g.page}" + (f"; Tamil edition page {gt.page}" if same else "") + ").")
        rows: list[str] = []
        for j, h in enumerate(g.heads):
            ht = gt.heads[j] if same and gt and j < len(gt.heads) and gt.heads[j].number == h.number else None
            hn = f"Head {h.number} {h.name}" + (f" / {ht.name}" if ht else "")
            parts = []
            for p in h.programmes:
                label = f"Programme {p.number} {p.name}".strip() if p.number else "total"
                parts.append(f"{label}: recurrent {_rs(p.recurrent)}, capital {_rs(p.capital)}")
            row = f"{hn}: " + "; ".join(parts) + "."
            while len(head) + len(row) > max_chars - 40 and len(parts) > 1:  # a head with many programmes
                k = max(1, len(parts) // 2)
                rows.append(f"{hn}: " + "; ".join(parts[:k]) + ".")
                parts = parts[k:]
                row = f"{hn} (continued): " + "; ".join(parts) + "."
            rows.append(row)
        chunk = [head, "Made up as follows:"] if rows else [head]
        part = 1
        for r in rows:
            if sum(len(x) + 1 for x in chunk) + len(r) > max_chars and len(chunk) > 2:
                out.append((g.page, g.name if part == 1 else f"{g.name} (part {part})", "\n".join(chunk)))
                part += 1
                chunk = [head, "Made up as follows (continued):"]
            chunk.append(r)
        out.append((g.page, g.name if part == 1 else f"{g.name} (part {part})", "\n".join(chunk)))
    if en.total:
        same_total = ta is not None and ta.total == en.total
        out.append((en.total_page or en.pages[-1], "First Schedule total",
                    f"{intro}\nTotal of the First Schedule (all ministries and spending units): recurrent expenditure "
                    f"{_rs(en.total[0])}; capital expenditure {_rs(en.total[1])} (English edition page {en.total_page}"
                    + (f"; Tamil edition page {ta.total_page}" if same_total else "") + ")."))
    return out


def report(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")


# ── Second and Third Schedules: one row per head / advance-account activity ──
_NUMTOK = re.compile(rf"^{NUM}$")


def _segments(line: str) -> list[tuple[int, str]]:
    """Cells of a pdftotext -layout line: text separated by 2+ spaces, with the column where each starts."""
    return [(m.start(), m.group(0).strip()) for m in re.finditer(r"\S+(?: \S+)*", line.expandtabs(8))]


def _clean_layout_line(raw: str) -> str:
    line = re.sub(r"^ ?\d{1,2}(?=\s)", lambda m: " " * len(m.group(0)), raw.expandtabs(8))  # left-margin numbers
    line = re.sub(r"\s+(Appropriation|ஒதுக்கீடு|ஒதுக்ககீடு)\s*$", "", line)
    return re.sub(r"\s{3,}\d{1,2}\s*$", "", line)  # page number at the right edge


@dataclass
class ChargedRow:  # Second Schedule
    head: str
    unit: str
    authority: str
    programme: str
    recurrent: str | None
    capital: str | None
    total: str | None
    page: int


@dataclass
class AdvanceRow:  # Third Schedule
    srl: str
    unit: str
    item: str
    activity: str
    values: list[str | None]  # I max expenditure, II min receipts, III max debit balance, IV max liabilities
    page: int


def parse_second_schedule(pdf: Path, first: int, last: int) -> tuple[list[ChargedRow], tuple | None]:
    """Read from word positions: each text column's left edge is where most line pieces start on that page, so
    wrapped cells ("Office of the / Parliamentary Commissioner") stay in their own column."""
    import collections

    import pymupdf

    money = re.compile(r"^\d{1,3}(?:,\d{3})+$")
    rows: list[ChargedRow] = []
    total = None
    with pymupdf.open(pdf) as d:
        for n in range(first, last + 1):
            words = d[n - 1].get_text("words")
            lines = collections.defaultdict(list)
            for x0, y0, x1, y1, w, *_ in words:
                lines[round(y1)].append((x0, x1, w))
            pieces = []  # (y, x0, text) runs of words with no wide gap between them
            for y in sorted(lines):
                cur_x, cur, prev = None, [], None
                for x0, x1, w in sorted(lines[y]):
                    if prev is not None and x0 - prev > 6:
                        pieces.append((y, cur_x, " ".join(cur)))
                        cur_x, cur = None, []
                    cur_x = x0 if cur_x is None else cur_x
                    cur.append(w)
                    prev = x1
                if cur:
                    pieces.append((y, cur_x, " ".join(cur)))
            pieces = [p for p in pieces if p[2] not in ("Appropriation", "ஒதுக்கீடு")]
            starts = collections.Counter(round(x / 4) * 4 for _, x, t in pieces if not money.match(t))
            text_cols = sorted(x for x, _c in starts.most_common(3))
            if len(text_cols) < 3:
                continue
            unit_x, auth_x, prog_x = text_cols
            head_x = max((x for x, c in starts.items() if c >= 3 and x < unit_x - 8), default=unit_x - 20)
            # Rows: a head number starts one; its figures sit a little above its baseline (up to 4 points).
            is_head = lambda x, t: abs(x - head_x) <= 6 and re.fullmatch(r"\d{1,3}(?: .*)?", t)
            head_ys = sorted(y for y, x, t in pieces if is_head(x, t))
            grouped = collections.defaultdict(list)
            total_ys = [y for y, x, t in pieces if t == "Total" or t.startswith("Total ")]
            for y, x, t in pieces:
                if any(abs(y - ty) <= 4 for ty in total_ys) and not (t == "Total" or t.startswith("Total ")):
                    continue  # figures of the Total line are read with it below
                if m := re.match(rf"^Total\s+({NUM})\s+({NUM})\s+({NUM})$", t):
                    total = (m.group(1), m.group(2), m.group(3))
                    continue
                if t == "Total":
                    nums_total = sorted((xx, tt) for yy, xx, tt in pieces if abs(yy - y) <= 4 and money.match(tt.split()[0]))
                    flat = [tok for _, tt in nums_total for tok in tt.split()]
                    if len(flat) == 3:
                        total = tuple(flat)
                    continue
                owner = max((h for h in head_ys if h - 4 <= y), default=None)
                if owner is not None:
                    grouped[owner].append((y, x, t))
            for h in head_ys:
                cur_row = ChargedRow("", "", "", "", None, None, None, n)
                nums = []
                for y, x, t in sorted(grouped[h], key=lambda p: (p[0], p[1])):
                    if is_head(x, t) and abs(y - h) < 1:
                        num, _, rest = t.partition(" ")
                        cur_row.head = num
                        if rest:
                            cur_row.unit = rest
                        continue
                    if x < head_x - 6:
                        continue  # margin line numbers
                    if all(money.match(tok) for tok in t.split()):
                        nums += t.split()
                        continue
                    if re.fullmatch(r"\d{1,2}", t):
                        continue  # page number
                    col = "programme" if x >= prog_x - 6 else "authority" if x >= auth_x - 6 else "unit"
                    setattr(cur_row, col, f"{getattr(cur_row, col)} {t}".strip())
                if len(nums) == 3:
                    cur_row.recurrent, cur_row.capital, cur_row.total = nums
                elif len(nums) == 2:  # one of recurrent/capital, then the total; the Total check verifies
                    cur_row.recurrent, cur_row.total = nums
                else:
                    raise ValueError(f"page {n}: {len(nums)} figures in Second Schedule head {cur_row.head}")
                rows.append(cur_row)
            if total:
                break
    for r in rows:
        moved = re.findall(r"Programme \d+-?", r.authority)
        r.authority = re.sub(r"\s*Programme \d+-?\s*", " ", r.authority).strip()
        r.programme = re.sub(r"(Programme \d+)-\s*", r"\1 ", " ".join(moved + [r.programme])).strip()
        r.programme = re.sub(r"\s+", " ", r.programme)
    return rows, total


def parse_third_schedule(pages: list[str], first: int, last: int) -> tuple[list[AdvanceRow], tuple | None]:
    rows: list[AdvanceRow] = []
    total = None
    cur = None
    item_col = None
    for n in range(first, last + 1):
        for raw in pages[n - 1].splitlines():
            line = _clean_layout_line(raw)
            if not line.strip():
                continue
            if m := re.match(rf"^\s*Total\s+({NUM})\s+({NUM})\s+({NUM})\s+({NUM})\s*$", line):
                total = tuple(_num(m.group(i)) for i in range(1, 5))
                break
            if m := re.match(rf"^\s*(\d{{1,3}})\s+(.*?)\s*(\d{{5}})\s+(.*?)\s+({NUM})\s+({NUM})\s+({NUM})\s+({NUM})\s*$", line):
                cur = AdvanceRow(m.group(1), m.group(2).strip(), m.group(3), m.group(4).strip(),
                                 [_num(m.group(i)) for i in range(5, 9)], n)
                item_col = line.index(m.group(3), m.start(2) + len(m.group(2)))
                rows.append(cur)
                continue
            if cur is None or item_col is None:
                continue
            for start, text in _segments(line):
                if re.fullmatch(r"[IV]+|Rs\.|SRL|No\.", text):
                    continue
                if start < item_col - 1:
                    cur.unit = f"{cur.unit} {text}".strip()
                else:
                    cur.activity = f"{cur.activity} {text}".strip()
        if total:
            break
    return rows, total


def check_second(rows: list[ChargedRow], total) -> list[str]:
    out = []
    for r in rows:
        if _int(r.recurrent) + _int(r.capital) != _int(r.total):
            out.append(f"Second Schedule head {r.head} (page {r.page}): recurrent + capital ≠ printed total")
    if not total:
        return out + ["Second Schedule: no Total line"]
    sums = (sum(_int(r.recurrent) for r in rows), sum(_int(r.capital) for r in rows), sum(_int(r.total) for r in rows))
    if sums != tuple(_int(t) for t in total):
        out.append(f"Second Schedule rows add up to {sums}, printed Total {total}")
    return out


def check_third(rows: list[AdvanceRow], total) -> list[str]:
    if not total:
        return ["Third Schedule: no Total line"]
    sums = tuple(sum(_int(r.values[i]) for r in rows) for i in range(4))
    return [] if sums == tuple(_int(t) for t in total) else [f"Third Schedule rows add up to {sums}, printed Total {total}"]


def figures_in(pages: list[str], first: int, last: int, lang: str = "en") -> list[str]:
    """Every money figure printed on these pages, in reading order (margin and page numbers excluded)."""
    out = []
    for n in range(first, last + 1):
        text = repair(pages[n - 1]) if lang == "ta" else pages[n - 1]
        out += re.findall(r"(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])", text)
    return out


# ── Extraction for the indexer ──
SECOND_INTRO = ("Appropriation Bill 2027, Second Schedule (estimate 2027): expenditure of the Government authorised by the "
                "Constitution and other laws and charged on the Consolidated Fund.")
THIRD_INTRO = ("Appropriation Bill 2027, Third Schedule (estimate 2027): limits of advance accounts activities. Columns: "
               "I maximum limit of expenditure; II minimum limit of receipts to be credited; III maximum limit of debit "
               "balance; IV maximum limit of liabilities.")


def pack(intro: str, lines: list[tuple[int, str]], max_chars: int = 1150) -> list[tuple[int, str]]:
    """Rows into passages that the chunker keeps whole (each starts with the intro, so it says what its numbers are)."""
    out, cur, page = [], [], None
    for pg, line in lines:
        if cur and len(intro) + sum(len(x) + 1 for x in cur) + len(line) > max_chars:
            out.append((page, "\n".join([intro] + cur)))
            cur = []
        if not cur:
            page = pg
        cur.append(line)
    if cur:
        out.append((page, "\n".join([intro] + cur)))
    return out


def _sidecar(path: Path) -> dict:
    try:
        return json.loads(path.with_name(path.name + ".meta.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def is_appropriation_bill(path: Path) -> bool:
    return _sidecar(path).get("kind") == "appropriation_bill"


def _rng(meta: dict, key: str) -> tuple[int, int]:
    a, b = meta["pages"][key]
    return int(a), int(b)


def _prose_pages(path: Path, lang: str, first: int, last: int) -> list[tuple[int, str]]:
    from chemistry.rag.text_extractor import _clean

    if lang == "ta":
        pages = pdftotext_pages(path, layout=False)
        return [(n, _clean(repair(pages[n - 1]))) for n in range(first, last + 1)]
    import pymupdf

    with pymupdf.open(path) as d:
        return [(n, _clean(d[n - 1].get_text("text"))) for n in range(first, last + 1)]


def build(path: Path) -> dict:
    """Everything the indexer needs from one edition, plus the comparison report. Raises ValueError when the
    parse is incomplete (rows do not add up to the printed totals): such a document is not indexed."""
    meta = _sidecar(path)
    lang = meta.get("language", "en")
    other_name = meta.get("tamil_edition") if lang == "en" else meta.get("english_edition")
    other_path = path.with_name(other_name) if other_name else None
    other_meta = _sidecar(other_path) if other_path and other_path.exists() else {}
    en_path, ta_path = (path, other_path) if lang == "en" else (other_path, path)
    en_meta, ta_meta = (meta, other_meta) if lang == "en" else (other_meta, meta)
    have_ta = bool(ta_path and ta_path.exists() and ta_meta)
    have_en = bool(en_path and en_path.exists() and en_meta)

    rep: dict = {"document": path.name, "language": lang, "pdf_pages": None, "ocr": False,
                 "text_layer": "selectable text (InDesign); Tamil read with poppler pdftotext and repaired" if lang == "ta" else "selectable text (InDesign)",
                 "problems": [], "differences": [], "pages": {}}
    out_pages: list[tuple[int, str, str | None]] = []

    if have_en:
        en_pages = pdftotext_pages(en_path)
        e1 = parse_first_schedule(en_pages, *_rng(en_meta, "first_schedule"), "en")
        rep["problems"] += [f"English: {x}" for x in check_totals(e1)]
    if have_ta:
        ta_pages = pdftotext_pages(ta_path)
        t1 = parse_first_schedule(ta_pages, *_rng(ta_meta, "first_schedule"), "ta")
        rep["problems"] += [f"Tamil: {x}" for x in check_totals(t1)]
    if have_en and have_ta:
        rep["differences"] += compare(e1, t1)
        fe = figures_in(en_pages, _rng(en_meta, "second_schedule")[0], _rng(en_meta, "third_schedule")[1])
        ft = figures_in(ta_pages, _rng(ta_meta, "second_schedule")[0], _rng(ta_meta, "third_schedule")[1], "ta")
        if fe != ft:
            rep["differences"].append(f"Second/Third Schedules: {len(fe)} figures in English, {len(ft)} in Tamil; "
                                      f"first difference at figure {next((i for i, (a, b) in enumerate(zip(fe, ft)) if a != b), min(len(fe), len(ft)))}")
        rep["figures_compared"] = {
            "first_schedule": sum(2 + 2 * sum(len(h.programmes) for h in g.heads) for g in e1.groups) + 2,
            "second_and_third_schedules": len(fe)}
    if rep["problems"]:
        raise ValueError("; ".join(rep["problems"]))

    my_meta = meta
    a, b = _rng(my_meta, "text")
    for n, text in _prose_pages(path, lang, a, b):
        if len(text.strip()) >= 40:
            out_pages.append((n, text, "Appropriation Bill: clauses" if n > 1 else "Gazette cover"))
    rep["pages"]["text"] = [a, b]

    ta_ok = have_ta and not [d for d in rep["differences"] if not d.startswith("Second/Third")]
    if lang == "en":
        ta_title = ta_meta.get("title") if ta_ok else None
        for page, section, text in group_passages(e1, t1 if ta_ok else None, ta_title):
            out_pages.append((page, text, f"First Schedule: {section}"))
        rows2, total2 = parse_second_schedule(path, *_rng(meta, "second_schedule"))
        rows3, total3 = parse_third_schedule(en_pages, *_rng(meta, "third_schedule"))
        p2, p3 = check_second(rows2, total2), check_third(rows3, total3)
        if p2 or p3:
            raise ValueError("; ".join(p2 + p3))
        same23 = have_ta and not any(d.startswith("Second/Third") for d in rep["differences"])
        tnote = (f" (Tamil edition pages {_rng(ta_meta, 'second_schedule')[0]}-{_rng(ta_meta, 'third_schedule')[1]} give the same figures)"
                 if same23 else "")
        lines2 = [(r.page, f"Head {r.head} {r.unit}, authorised by {r.authority}; {r.programme}: recurrent {_rs(r.recurrent)}; "
                           f"capital {_rs(r.capital)}; total {_rs(r.total)}.") for r in rows2]
        for page, text in pack(SECOND_INTRO + tnote, lines2):
            out_pages.append((page, text, "Second Schedule: charged expenditure"))
        out_pages.append((rows2[-1].page, f"{SECOND_INTRO}{tnote}\nTotal of the Second Schedule: recurrent {_rs(total2[0])}; "
                          f"capital {_rs(total2[1])}; total {_rs(total2[2])}.", "Second Schedule: total"))
        lines3 = []
        for r in rows3:
            v = [_rs(x) for x in r.values]
            lines3.append((r.page, f"{r.srl}. {r.unit}, item {r.item} {r.activity}: I {v[0]}; II {v[1]}; III {v[2]}; IV {v[3]}."))
        for page, text in pack(THIRD_INTRO, lines3):
            out_pages.append((page, text, "Third Schedule: advance account limits"))
        out_pages.append((rows3[-1].page, f"{THIRD_INTRO}\nTotal of the Third Schedule: I {_rs(total3[0])}; II {_rs(total3[1])}; "
                          f"III {_rs(total3[2])}; IV {_rs(total3[3])}.", "Third Schedule: total"))
        rep["first_schedule"] = {"ministries_and_units": len(e1.groups), "heads": sum(len(g.heads) for g in e1.groups),
                                 "programmes": sum(len(h.programmes) for g in e1.groups for h in g.heads),
                                 "total": e1.total, "bilingual": bool(ta_ok)}
        rep["second_schedule"] = {"rows": len(rows2), "total": total2}
        rep["third_schedule"] = {"rows": len(rows3), "total": total3}
        for k in ("first_schedule", "second_schedule", "third_schedule"):
            rep["pages"][k] = list(_rng(meta, k))
    else:
        # The Tamil schedules hold the same rows and figures as the English ones (compared above): they are indexed
        # once, in the English edition's bilingual passages, not a second time here.
        for k in ("first_schedule", "second_schedule", "third_schedule"):
            rep["pages"][k] = list(_rng(meta, k)) + (["merged into the English edition's bilingual passages"] if ta_ok
                                                     else ["NOT merged: figures differ from the English edition"])
        if not ta_ok:
            raise ValueError("Tamil schedules differ from the English edition: " + "; ".join(rep["differences"][:5]))
    import pymupdf

    with pymupdf.open(path) as d:
        rep["pdf_pages"] = d.page_count
    covered = set()
    for v in rep["pages"].values():
        covered |= set(range(int(v[0]), int(v[1]) + 1))
    rep["pages_not_indexed"] = {str(n): meta.get("other_pages", {}).get(str(n), "no reason recorded")
                                for n in range(1, rep["pdf_pages"] + 1) if n not in covered}
    rep["passages_prepared"] = len(out_pages)
    return {"pages": out_pages, "report": rep}
