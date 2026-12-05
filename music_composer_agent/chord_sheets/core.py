"""Small, editable song-sheet model and dependency-free ChordPro/PDF exports."""

from __future__ import annotations

import re
from dataclasses import dataclass, field


@dataclass(slots=True)
class Chord:
    """A chord symbol positioned before the lyric character at ``position``."""

    name: str
    position: int


@dataclass(slots=True)
class LyricLine:
    text: str = ""
    chords: list[Chord] = field(default_factory=list)


@dataclass(slots=True)
class Section:
    label: str
    lines: list[LyricLine] = field(default_factory=list)


@dataclass(slots=True)
class ChordSheet:
    title: str = "Untitled song"
    key: str = "C"
    tempo: int = 100
    sections: list[Section] = field(default_factory=list)


_DIRECTIVE = re.compile(r"^\{([\w-]+)(?::\s*(.*?))?\}$")
_CHORD = re.compile(r"\[([^\]]+)\]")
_SECTION_DIRECTIVES = {
    "start_of_verse": "Verse",
    "start_of_chorus": "Chorus",
    "start_of_bridge": "Bridge",
    "start_of_pre_chorus": "Pre-Chorus",
    "start_of_intro": "Intro",
    "start_of_outro": "Outro",
    "start_of_interlude": "Interlude",
    "start_of_tag": "Tag",
    "start_of_tab": "Tab",
}


def _section_label(label: str) -> str:
    return label.strip() or "Verse"


def parse_chordpro(source: str) -> ChordSheet:
    """Parse common ChordPro metadata, section markers, and inline chord tags."""
    sheet = ChordSheet()
    current: Section | None = None
    for source_line in source.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = source_line.strip()
        directive = _DIRECTIVE.fullmatch(line)
        if directive:
            name, value = directive[1].lower(), (directive[2] or "").strip()
            if name in ("title", "t"):
                sheet.title = value
            elif name in ("key", "k"):
                sheet.key = value
            elif name in ("tempo", "bpm"):
                try:
                    sheet.tempo = int(float(value))
                except ValueError:
                    pass
            elif name in _SECTION_DIRECTIVES:
                label = value or _SECTION_DIRECTIVES[name]
                current = Section(_section_label(label))
                sheet.sections.append(current)
            elif name in ("comment", "c") and value:
                current = Section(_section_label(value))
                sheet.sections.append(current)
            elif name == "end_of_chorus":
                current = None
            continue

        if not source_line.strip():
            continue
        if current is None:
            current = Section("Verse")
            sheet.sections.append(current)
        text_parts: list[str] = []
        chords: list[Chord] = []
        cursor = 0
        for match in _CHORD.finditer(source_line):
            text_parts.append(source_line[cursor : match.start()])
            position = sum(map(len, text_parts))
            chords.append(Chord(match[1].strip(), position))
            cursor = match.end()
        text_parts.append(source_line[cursor:])
        current.lines.append(LyricLine("".join(text_parts), chords))
    return sheet


def _inline_chords(line: LyricLine) -> str:
    indexed: dict[int, list[tuple[int, Chord]]] = {}
    for index, chord in enumerate(line.chords):
        position = max(0, min(len(line.text), chord.position))
        indexed.setdefault(position, []).append((index, chord))
    output: list[str] = []
    for position in range(len(line.text) + 1):
        for _, chord in sorted(indexed.get(position, []), key=lambda entry: entry[0]):
            output.append(f"[{chord.name}]")
        if position < len(line.text):
            output.append(line.text[position])
    return "".join(output)


def to_chordpro(sheet: ChordSheet) -> str:
    """Serialize a sheet using standard metadata and comment section directives."""
    lines = [
        f"{{title: {sheet.title}}}",
        f"{{key: {sheet.key}}}",
        f"{{tempo: {sheet.tempo}}}",
        "",
    ]
    for section in sheet.sections:
        lines.append(f"{{comment: {section.label}}}")
        lines.extend(_inline_chords(line) for line in section.lines)
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def draft_from_chords(
    title: str, key: str, tempo: int, chords: list[str] | tuple[str, ...]
) -> ChordSheet:
    """Create a lyric-free editable draft, with one chord anchor per blank line."""
    labels = [symbol.strip() for symbol in chords if symbol.strip()]
    lines = [LyricLine("", [Chord(symbol, 0)]) for symbol in labels]
    return ChordSheet(title, key, tempo, [Section("Verse", lines)])


def _pdf_text(value: str) -> str:
    """Encode text for the built-in PDF fonts, using visible replacement for unsupported glyphs."""
    encoded = value.encode("cp1252", errors="replace")
    result = []
    for byte in encoded:
        if byte in (ord("("), ord(")"), ord("\\")):
            result.append("\\" + chr(byte))
        elif byte < 32 or byte > 126:
            result.append(f"\\{byte:03o}")
        else:
            result.append(chr(byte))
    return "".join(result)


def _wrapped_line(line: LyricLine, limit: int = 84) -> list[tuple[str, list[Chord]]]:
    """Wrap a long lyric while retaining each chord's character anchor."""
    if len(line.text) <= limit:
        return [(line.text, list(line.chords))]
    chunks: list[tuple[str, list[Chord]]] = []
    start = 0
    while start < len(line.text):
        end = min(start + limit, len(line.text))
        if end < len(line.text):
            space = line.text.rfind(" ", start + limit // 2, end)
            if space > start:
                end = space
        part = line.text[start:end]
        end_next = end + 1 if end < len(line.text) and line.text[end] == " " else end
        anchors = [
            Chord(chord.name, chord.position - start)
            for chord in line.chords
            if start <= chord.position < end_next
            or (end == len(line.text) and chord.position == end)
        ]
        chunks.append((part, anchors))
        start = end_next
    if not chunks:
        return [("", list(line.chords))]
    return chunks


def _pdf_pages(sheet: ChordSheet) -> list[list[tuple[str, str, list[Chord]]]]:
    """Build page rows as (kind, text, chords), keeping section labels with lyrics."""
    pages: list[list[tuple[str, str, list[Chord]]]] = [[]]
    rows_on_page = 0

    def page_break() -> None:
        nonlocal rows_on_page
        if pages[-1]:
            pages.append([])
            rows_on_page = 0

    for section in sheet.sections:
        if rows_on_page and rows_on_page > 34:
            page_break()
        pages[-1].append(("section", section.label, []))
        rows_on_page += 1
        for line in section.lines:
            for text, chords in _wrapped_line(line):
                if rows_on_page >= 39:
                    page_break()
                    pages[-1].append(("section", section.label + " (continued)", []))
                    rows_on_page += 1
                pages[-1].append(("lyric", text, chords))
                rows_on_page += 1
    return [page for page in pages if page]


def to_pdf(sheet: ChordSheet) -> bytes:
    """Render a clean A4 rehearsal sheet using only the PDF built-in Courier/Helvetica fonts."""
    page_rows = _pdf_pages(sheet) or [[]]
    objects: list[bytes] = []
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(b"")  # filled with the page tree after page objects are allocated
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>")
    page_refs: list[int] = []
    for page_number, rows in enumerate(page_rows, 1):
        commands = ["BT /F2 19 Tf 48 792 Td (" + _pdf_text(sheet.title) + ") Tj ET"]
        meta = f"Key: {sheet.key}    Tempo: {sheet.tempo} BPM"
        commands.append("BT /F1 10 Tf 48 774 Td (" + _pdf_text(meta) + ") Tj ET")
        commands.append("0.65 w 48 762 m 547 762 l S")
        y = 739
        for kind, text, chords in rows:
            if kind == "section":
                y -= 8
                commands.append(
                    f"BT /F2 11 Tf 48 {y} Td (" + _pdf_text(text) + ") Tj ET"
                )
                y -= 16
                continue
            width = 5.4  # Courier glyph advance at 9pt
            for chord in chords:
                x = 48 + max(0, chord.position) * width
                commands.append(
                    f"BT /F2 8.5 Tf {x:.2f} {y + 8} Td (" + _pdf_text(chord.name) + ") Tj ET"
                )
            commands.append(
                f"BT /F3 9 Tf 48 {y} Td (" + _pdf_text(text) + ") Tj ET"
            )
            y -= 16
        footer = f"{sheet.title}  ·  Page {page_number} of {len(page_rows)}"
        commands.append("BT /F1 8 Tf 48 30 Td (" + _pdf_text(footer) + ") Tj ET")
        stream = "\n".join(commands).encode("latin-1")
        stream_id = len(objects) + 1
        objects.append(b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream")
        page_id = len(objects) + 1
        page_refs.append(page_id)
        objects.append(
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
            + b"/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> "
            + f"/Contents {stream_id} 0 R >>".encode()
        )
    kids = " ".join(f"{reference} 0 R" for reference in page_refs)
    objects[1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_refs)} >>".encode()
    output = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for number, item in enumerate(objects, 1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n".encode())
        output.extend(item)
        output.extend(b"\nendobj\n")
    xref_offset = len(output)
    output.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        output.extend(f"{offset:010d} 00000 n \n".encode())
    output.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode()
    )
    return bytes(output)
