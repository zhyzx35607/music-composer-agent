"""Serialize a lead sheet as interchange notation or self-contained artwork."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from html import escape

from .core import DIVISIONS, LeadSheet, pitch_spelling


def _element(
    parent: ET.Element, tag: str, value: object | None = None, **attrs: str
) -> ET.Element:
    element = ET.SubElement(parent, tag, attrs)
    if value is not None:
        element.text = str(value)
    return element


def _harmony(parent: ET.Element, label: str, offset: int) -> None:
    harmony = _element(parent, "harmony")
    if label == "N.C.":
        _element(harmony, "kind", "none", text=label)
        if offset:
            _element(harmony, "offset", offset)
        return
    match = re.fullmatch(r"([A-G])([#b]?)(.*?)(?:/([A-G])([#b]?))?", label)
    root = _element(harmony, "root")
    _element(
        root,
        "root-step",
        match[1] if match else "C",
        **({"text": ""} if not match else {}),
    )
    if match and match[2]:
        _element(root, "root-alter", 1 if match[2] == "#" else -1)
    kinds = {
        "": "major",
        "m": "minor",
        "7": "dominant",
        "maj7": "major-seventh",
        "m7": "minor-seventh",
        "dim": "diminished",
        "dim7": "diminished-seventh",
        "aug": "augmented",
        "sus2": "suspended-second",
        "sus4": "suspended-fourth",
        "6": "major-sixth",
        "9": "dominant-ninth",
        "2": "suspended-second",
    }
    _element(
        harmony, "kind", kinds.get(match[3], "other") if match else "none", text=label
    )
    if match and match[4]:
        bass = _element(harmony, "bass")
        _element(bass, "bass-step", match[4])
        if match[5]:
            _element(bass, "bass-alter", 1 if match[5] == "#" else -1)
    if offset:
        _element(harmony, "offset", offset)


def to_musicxml(sheet: LeadSheet) -> str:
    """Create MusicXML 4.0 with pitched notes, rests, ties and chord symbols."""
    score = ET.Element("score-partwise", version="4.0")
    work = _element(score, "work")
    _element(work, "work-title", sheet.title)
    _element(score, "movement-title", sheet.title)
    identification = _element(score, "identification")
    if sheet.composer:
        _element(identification, "creator", sheet.composer, type="composer")
    encoding = _element(identification, "encoding")
    _element(encoding, "software", "Music Composer Agent")
    miscellaneous = _element(identification, "miscellaneous")
    _element(miscellaneous, "miscellaneous-field", sheet.source, name="source-midi")
    _element(
        miscellaneous, "miscellaneous-field", f"1/{sheet.quantize}", name="quantization"
    )
    parts = _element(score, "part-list")
    part_info = _element(parts, "score-part", id="P1")
    _element(part_info, "part-name", "Melody")
    part = _element(score, "part", id="P1")
    key_alters = dict.fromkeys("CDEFGAB", 0)
    for step in (
        "FCGDAEB"[: sheet.fifths] if sheet.fifths >= 0 else "BEADGCF"[: -sheet.fifths]
    ):
        key_alters[step] = 1 if sheet.fifths >= 0 else -1
    for index, measure in enumerate(sheet.measures):
        xml_measure = _element(part, "measure", number=str(measure.number))
        if index == 0:
            attributes = _element(xml_measure, "attributes")
            _element(attributes, "divisions", DIVISIONS)
            key = _element(attributes, "key")
            _element(key, "fifths", sheet.fifths)
            _element(key, "mode", sheet.mode)
            time = _element(attributes, "time")
            _element(time, "beats", sheet.numerator)
            _element(time, "beat-type", sheet.denominator)
            clef = _element(attributes, "clef")
            _element(clef, "sign", "G")
            _element(clef, "line", 2)
            direction = _element(xml_measure, "direction", placement="above")
            metronome = _element(_element(direction, "direction-type"), "metronome")
            _element(metronome, "beat-unit", "quarter")
            _element(metronome, "per-minute", f"{sheet.tempo:g}")
            _element(direction, "sound", tempo=f"{sheet.tempo:g}")
        if measure.section:
            direction = _element(xml_measure, "direction", placement="above")
            _element(
                _element(direction, "direction-type"), "rehearsal", measure.section
            )
        for offset, chord in measure.chords:
            _harmony(xml_measure, chord, offset)
        accidental_state = {}
        for note in measure.notes:
            xml_note = _element(xml_measure, "note")
            if note.pitch is None:
                _element(xml_note, "rest")
            else:
                step, alter, octave = pitch_spelling(note.pitch, sheet.fifths)
                pitch = _element(xml_note, "pitch")
                _element(pitch, "step", step)
                if alter:
                    _element(pitch, "alter", alter)
                _element(pitch, "octave", octave)
            _element(xml_note, "duration", note.duration)
            if note.tie_stop:
                _element(xml_note, "tie", type="stop")
            if note.tie_start:
                _element(xml_note, "tie", type="start")
            _element(xml_note, "type", note.type)
            if note.dotted:
                _element(xml_note, "dot")
            if note.pitch is not None:
                previous = accidental_state.get((step, octave), key_alters[step])
                if alter != previous and not note.tie_stop:
                    _element(
                        xml_note,
                        "accidental",
                        {-1: "flat", 0: "natural", 1: "sharp"}[alter],
                    )
                accidental_state[step, octave] = alter
            if note.tie_start or note.tie_stop:
                notations = _element(xml_note, "notations")
                if note.tie_stop:
                    _element(notations, "tied", type="stop")
                if note.tie_start:
                    _element(notations, "tied", type="start")
        if index == len(sheet.measures) - 1:
            barline = _element(xml_measure, "barline", location="right")
            _element(barline, "bar-style", "light-heavy")
    ET.indent(score, space="  ")
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        + ET.tostring(score, encoding="unicode")
        + "\n"
    )


def _text(x: float, y: float, text: str, size: int = 12, **attrs: str) -> str:
    options = " ".join(
        f'{key.replace("_", "-")}="{escape(value, quote=True)}"'
        for key, value in attrs.items()
    )
    return (
        f'<text x="{x:g}" y="{y:g}" font-size="{size}" {options}>{escape(text)}</text>'
    )


def _line(x1: float, y1: float, x2: float, y2: float, width: float = 1) -> str:
    return f'<line x1="{x1:g}" y1="{y1:g}" x2="{x2:g}" y2="{y2:g}" stroke="currentColor" stroke-width="{width:g}"/>'


def _clef(x: float, top: float) -> str:
    # A vector treble clef keeps printed output independent of music fonts.
    return (
        f'<path transform="translate({x:g} {top:g})" d="M14 52 C-3 39 2 20 15 12 '
        "C30 1 23 -18 18 -12 C11 -4 25 37 24 49 C23 65 9 66 9 56 "
        "C9 49 18 50 17 56 M18 18 C2 20 3 42 19 42 C35 42 33 22 20 25 "
        'C13 27 12 34 17 36" fill="none" stroke="currentColor" stroke-width="2.3"/>'
    )


def to_svg(sheet: LeadSheet) -> str:
    """Draw scalable sheet music with self-contained notation and print styling."""
    systems = []
    current, occupied = [], 0
    for measure in sheet.measures:
        needed = max(175, len(measure.notes) * 23 + 30)
        if current and occupied + needed > 650:
            systems.append(current)
            current, occupied = [], 0
        current.append((measure, needed))
        occupied += needed
    if current:
        systems.append(current)
    height = max(300, 155 + len(systems) * 155)
    output = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="{height * 210 / 794:g}mm" viewBox="0 0 794 {height}" role="img" aria-labelledby="title description">',
        f'<title id="title">{escape(sheet.title)}</title>',
        f'<desc id="description">Melody lead sheet. {escape(sheet.key)}, {sheet.time_signature}, {sheet.tempo:g} BPM. Source {escape(sheet.source)}.</desc>',
        f"<metadata>{escape(sheet.title)} | {escape(sheet.composer)} | {escape(sheet.source)} | Music Composer Agent</metadata>",
        "<style>@page{size:A4;margin:12mm}svg{background:white;color:#161616}text{font-family:Georgia,serif} @media print{svg{width:100%;height:auto}}</style>",
        f'<rect width="794" height="{height}" fill="white"/>',
        _text(397, 42, sheet.title, 25, text_anchor="middle", font_weight="bold"),
        _text(754, 66, sheet.composer, 12, text_anchor="end"),
        _text(
            40,
            80,
            f"{sheet.key} · {sheet.time_signature} · quarter = {sheet.tempo:g}",
            12,
        ),
    ]
    key_alters = dict.fromkeys("CDEFGAB", 0)
    for step in (
        "FCGDAEB"[: sheet.fifths] if sheet.fifths >= 0 else "BEADGCF"[: -sheet.fifths]
    ):
        key_alters[step] = 1 if sheet.fifths >= 0 else -1
    for row, system in enumerate(systems):
        top = 135 + row * 155
        output.append(_clef(43, top))
        sig_width = abs(sheet.fifths) * 9
        positions = (
            [0, 15, -5, 10, 25, 5, 20]
            if sheet.fifths >= 0
            else [20, 5, 25, 10, 30, 15, 35]
        )
        for index in range(abs(sheet.fifths)):
            output.append(
                _text(
                    78 + index * 9,
                    top + positions[index] + 4,
                    "♯" if sheet.fifths > 0 else "♭",
                    18,
                )
            )
        output.extend(
            [
                _text(
                    85 + sig_width,
                    top + 17,
                    str(sheet.numerator),
                    20,
                    text_anchor="middle",
                ),
                _text(
                    85 + sig_width,
                    top + 37,
                    str(sheet.denominator),
                    20,
                    text_anchor="middle",
                ),
            ]
        )
        left = 102 + sig_width
        budget = 754 - left
        requested = sum(width for _, width in system)
        for measure, requested_width in system:
            width = budget * requested_width / requested
            output.append(
                f'<g id="measure-{measure.number}" data-measure="{measure.number}">'
            )
            output.append(
                _text(left + 2, top - 34, str(measure.number), 10, fill="#666")
            )
            if measure.section:
                output.append(
                    _text(left + 18, top - 34, measure.section, 13, font_weight="bold")
                )
            for staff_line in range(5):
                output.append(
                    _line(
                        left, top + staff_line * 10, left + width, top + staff_line * 10
                    )
                )
            output.extend(
                [
                    _line(left, top, left, top + 40),
                    _line(left + width, top, left + width, top + 40),
                ]
            )
            usable = width - 35

            def x_at(
                offset: int, measure_left: float = left, usable_width: float = usable
            ) -> float:
                return (
                    measure_left + 21 + offset / sheet.measure_duration * usable_width
                )

            for offset, chord in measure.chords:
                output.append(
                    _text(x_at(offset) - 5, top - 13, chord, 13, font_weight="bold")
                )
            accidental_state = {}
            for note in measure.notes:
                x = x_at(note.offset)
                if note.pitch is None:
                    if note.type in ("whole", "half"):
                        y = top + (10 if note.type == "whole" else 15)
                        output.append(
                            f'<rect x="{x - 5:g}" y="{y:g}" width="11" height="5"/>'
                        )
                    elif note.type == "quarter":
                        output.append(
                            f'<path d="M{x + 3:g} {top + 6:g} l-5 9 7 8 -6 8 3 7 -7 -6 5 -10 -7 -7z"/>'
                        )
                    else:
                        output.append(_line(x + 5, top + 12, x - 2, top + 36, 1.7))
                        for flag in range(
                            {"eighth": 1, "16th": 2, "32nd": 3}[note.type]
                        ):
                            y = top + 12 + flag * 6
                            output.append(
                                f'<path d="M{x + 5:g} {y:g} Q{x - 7:g} {y + 9:g} {x - 6:g} {y + 2:g}" fill="none" stroke="currentColor" stroke-width="3"/>'
                            )
                    if note.dotted:
                        output.append(
                            f'<circle cx="{x + 11:g}" cy="{top + 24:g}" r="1.6"/>'
                        )
                    continue
                step, alter, octave = pitch_spelling(note.pitch, sheet.fifths)
                diatonic = octave * 7 + "CDEFGAB".index(step)
                y = top + 40 - (diatonic - (4 * 7 + 2)) * 5
                previous = accidental_state.get((step, octave), key_alters[step])
                if alter != previous and not note.tie_stop:
                    output.append(
                        _text(x - 16, y + 5, {-1: "♭", 0: "♮", 1: "♯"}[alter], 18)
                    )
                accidental_state[step, octave] = alter
                if y > top + 40:
                    for ledger in range(top + 50, int(y) + 1, 10):
                        output.append(_line(x - 9, ledger, x + 9, ledger))
                elif y < top:
                    for ledger in range(top - 10, int(y) - 1, -10):
                        output.append(_line(x - 9, ledger, x + 9, ledger))
                hollow = note.type in ("whole", "half")
                output.append(
                    f'<ellipse cx="{x:g}" cy="{y:g}" rx="5.5" ry="3.7" transform="rotate(-18 {x:g} {y:g})" fill="{"white" if hollow else "currentColor"}" stroke="currentColor" stroke-width="1.4"/>'
                )
                up = y >= top + 20
                stem_x = x + 5 if up else x - 5
                stem_end = y - 29 if up else y + 29
                if note.type != "whole":
                    output.append(_line(stem_x, y, stem_x, stem_end, 1.2))
                    for flag in range(
                        {"eighth": 1, "16th": 2, "32nd": 3}.get(note.type, 0)
                    ):
                        flag_y = stem_end + flag * 6 * (1 if up else -1)
                        direction = 1 if up else -1
                        output.append(
                            f'<path d="M{stem_x:g} {flag_y:g} q12 {8 * direction} 6 {16 * direction}" fill="none" stroke="currentColor" stroke-width="1.8"/>'
                        )
                if note.dotted:
                    output.append(f'<circle cx="{x + 10:g}" cy="{y - 2:g}" r="1.6"/>')
                if note.tie_start:
                    end_x = min(left + width - 2, x_at(note.offset + note.duration) - 4)
                    output.append(
                        f'<path d="M{x + 3:g} {y + 9:g} Q{(x + end_x) / 2:g} {y + 22:g} {end_x:g} {y + 9:g}" fill="none" stroke="currentColor"/>'
                    )
                if note.tie_stop and note.offset == 0:
                    output.append(
                        f'<path d="M{left + 2:g} {y + 9:g} Q{x - 6:g} {y + 21:g} {x - 2:g} {y + 9:g}" fill="none" stroke="currentColor"/>'
                    )
            output.append("</g>")
            left += width
    output.append(
        _text(40, height - 15, f"{sheet.source} · Music Composer Agent", 9, fill="#666")
    )
    output.append("</svg>")
    return "\n".join(output) + "\n"
