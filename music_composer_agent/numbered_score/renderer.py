"""Render Chinese numbered notation as self-contained SVG and print HTML."""

from __future__ import annotations

from html import escape
from typing import Any
from unicodedata import east_asian_width

_PAGE_SIZES = {
    "A3": (1123, 1587, 297, 420),
    "A4": (794, 1123, 210, 297),
    "A5": (559, 794, 148, 210),
    "Letter": (816, 1056, 216, 279),
    "Legal": (816, 1344, 216, 356),
}
_ROW_HEIGHT = 142
_LEFT = 54
_RIGHT = 48
_NOTE_SIZE = 22


def _event_width(event: dict[str, Any]) -> float:
    if event.get("pitch") is None and event.get("duration", 0) >= 2:
        return float(40 + 24 * (int(event["duration"]) - 1))
    width = 40
    if event.get("accidental"):
        width += 11
    if event.get("dotted"):
        width += 8
    width += 12 * {"half": 1, "whole": 3}.get(event.get("type"), 0)
    return float(width)


def _measure_width(measure: dict[str, Any]) -> float:
    return max(100.0, 28 + sum(_event_width(event) for event in measure["events"]))


def _systems(score: dict[str, Any], page_width: int, page_height: int) -> list[list[list[dict[str, Any]]]]:
    available = page_width - _LEFT - _RIGHT
    systems: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    occupied = 0.0
    for measure in score["measures"]:
        width = min(_measure_width(measure), available)
        gap = 12 if current else 0
        if current and occupied + gap + width > available:
            systems.append(current)
            current = []
            occupied = 0.0
            gap = 0
        current.append(measure)
        occupied += gap + width
    if current:
        systems.append(current)

    rows_per_page = max(1, int((page_height - 245) // _ROW_HEIGHT))
    return [
        systems[index : index + rows_per_page]
        for index in range(0, len(systems), rows_per_page)
    ] or [[]]


def _text(x: float, y: float, value: object, size: float, **attrs: str) -> str:
    attributes = " ".join(
        f'{key.replace("_", "-")}="{escape(str(value), quote=True)}"'
        for key, value in attrs.items()
    )
    return (
        f'<text x="{x:g}" y="{y:g}" font-size="{size:g}" '
        f'font-family="sans-serif" {attributes}>{escape(str(value))}</text>'
    )


def _line(x1: float, y1: float, x2: float, y2: float, width: float = 1) -> str:
    return (
        f'<line x1="{x1:g}" y1="{y1:g}" x2="{x2:g}" y2="{y2:g}" '
        f'stroke="#171717" stroke-width="{width:g}"/>'
    )


def _header_text(x: float, y: float, value: str, size: float, available: float, **attrs: str) -> str:
    # SVG does not wrap text. Fit long Chinese titles and track names inside
    # the printable margins without truncating the user's text.
    units = sum(1 if east_asian_width(char) in {"W", "F"} else 0.6 for char in value)
    if units * size > available:
        attrs.update(textLength=f"{available:g}", lengthAdjust="spacingAndGlyphs")
    return _text(x, y, value, size, text_anchor="middle", **attrs)


def _note(
    event: dict[str, Any],
    center: float,
    baseline: float,
    scale: float,
    measure_number: int,
) -> str:
    pitch = event.get("degree")
    accidental = event.get("accidental", "")
    is_rest = pitch is None
    label = "0" if is_rest else str(pitch)
    prefix = {"#": "♯", "b": "♭", "♮": "♮"}.get(accidental, accidental)
    prefix_width = len(prefix) * 14 * scale
    note_type = event.get("type", "quarter")
    rest_beats = int(event.get("duration", 0)) if is_rest and event.get("duration", 0) >= 2 else 1
    duration_lines = 0 if is_rest else {"half": 1, "whole": 3}.get(note_type, 0)
    extension_width = duration_lines * 12 * scale
    digit_center = center + (prefix_width - extension_width) / 2 - (rest_beats - 1) * 12 * scale
    digit_x = digit_center
    output = []

    if prefix:
        # Keep accidentals to the left of the notehead. A left-anchored glyph
        # at this position used to overlap the numbered pitch itself.
        output.append(
            _text(
                digit_center - _NOTE_SIZE * scale / 2 - 2 * scale,
                baseline,
                prefix,
                _NOTE_SIZE * scale,
                text_anchor="end",
            )
        )
    output.append(
        _text(
            digit_x,
            baseline,
            label,
            _NOTE_SIZE * scale,
            text_anchor="middle",
            font_weight="600",
            data_measure=measure_number,
            data_kind="rest" if is_rest else "note",
            data_start=event.get("start", ""),
            data_duration=event.get("duration", ""),
            data_pitch="" if is_rest else event.get("pitch", ""),
            data_degree="" if is_rest else pitch,
            data_accidental=accidental,
            data_octave="" if is_rest else event.get("octave", 4),
            data_tie_start=str(bool(event.get("tie_start"))).lower(),
            data_tie_stop=str(bool(event.get("tie_stop"))).lower(),
        )
    )
    # In numbered notation each beat of a long rest has its own zero;
    # the horizontal extension marks are reserved for sounding notes.
    for beat in range(1, rest_beats):
        output.append(
            _text(digit_x + 24 * beat * scale, baseline, "0", _NOTE_SIZE * scale,
                  text_anchor="middle", font_weight="600")
        )

    octave = event.get("octave", 4)
    if not is_rest and isinstance(octave, (int, float)):
        dot_count = int(abs(octave - 4))
        for dot in range(dot_count):
            cy = baseline - (21 + 8 * dot) * scale if octave > 4 else baseline + (23 + 8 * dot) * scale
            output.append(
                f'<circle cx="{digit_x:g}" cy="{cy:g}" r="2.1" fill="#171717"/>'
            )

    if event.get("dotted") and rest_beats == 1:
        output.append(
            f'<circle cx="{digit_x + (12 + 12 * duration_lines) * scale:g}" cy="{baseline - 8 * scale:g}" '
            f'r="2.5" fill="#171717"/>'
        )

    for bar in range(duration_lines):
        line_start = digit_x + (13 + 12 * bar) * scale
        line_y = baseline - 8 * scale
        output.append(_line(line_start, line_y, line_start + 7 * scale, line_y, 1.6 * scale))

    flags = {"eighth": 1, "16th": 2}.get(note_type, 0)
    for flag in range(flags):
        y = baseline + (9 + 6 * flag) * scale
        output.append(_line(digit_x - 7 * scale, y, digit_x + 7 * scale, y, 1.6 * scale))
    return "".join(output)


def _tie(start_x: float, end_x: float, baseline: float, scale: float, octave: int = 4) -> str:
    if end_x <= start_x + 3 * scale:
        return ""
    middle = (start_x + end_x) / 2
    arch = min(15 * scale, (end_x - start_x) / 5)
    offset = (26 + 8 * max(0, octave - 4)) * scale
    return (
        f'<path d="M {start_x:g} {baseline - offset:g} '
        f'Q {middle:g} {baseline - offset - arch:g} '
        f'{end_x:g} {baseline - offset:g}" fill="none" '
        'stroke="#171717" stroke-width="1.4"/>'
    )


def _render_page(
    score: dict[str, Any],
    systems: list[list[dict[str, Any]]],
    page_number: int,
    page_count: int,
    dimensions: tuple[int, int, int, int],
) -> str:
    width, height, _, _ = dimensions
    body = [f'<rect width="{width}" height="{height}" fill="white"/>']
    title = score.get("title") or "简谱"
    subtitle = f"1 = {score['tonic']}　{score['meter']} 拍　{score['key']}"
    if score.get("track_name"):
        subtitle += f"　轨道：{score['track_name']}"

    available = width - _LEFT - _RIGHT
    body.append(_header_text(width / 2, 51, str(title), 27, available, font_weight="700"))
    body.append(_header_text(width / 2, 80, subtitle, 14, available))

    event_positions: list[dict[str, Any]] = []
    row_positions: dict[int, tuple[float, float, float, float]] = {}
    measure_indices: dict[int, dict[str, Any]] = {}
    top = 170

    for row_index, row in enumerate(systems):
        baseline = top + row_index * _ROW_HEIGHT
        scale = 1.0
        estimated = sum(_measure_width(measure) for measure in row)
        raw_gaps = 12 * max(0, len(row) - 1)
        scale = min(1.0, (width - _LEFT - _RIGHT) / max(1, estimated + raw_gaps))
        row_width = (estimated + raw_gaps) * scale
        x = _LEFT + max(0, (width - _LEFT - _RIGHT - row_width) / 2)
        row_left = x
        row_right = x + row_width
        row_positions[row_index] = (baseline, row_left, row_right, scale)

        for measure_index, measure in enumerate(row):
            natural_width = _measure_width(measure)
            measure_width = natural_width * scale
            pad = 14 * scale
            body.append(_text(x + 2, baseline - 42, measure["number"], 11 * scale))
            body.append(_line(x, baseline - 32, x, baseline + 25, 1.4))

            event_x = x + pad
            placed = []
            for event in measure["events"]:
                event_width = _event_width(event) * scale
                center = event_x + event_width / 2
                placed.append({
                    "event": event,
                    "x": center,
                    "left": event_x,
                    "right": event_x + event_width,
                    "row": row_index,
                    "baseline": baseline,
                    "scale": scale,
                })
                event_x += event_width

            for position in placed:
                body.append(
                    _note(
                        position["event"],
                        position["x"],
                        baseline,
                        scale,
                        measure["number"],
                    )
                )
                event_positions.append(position)
            measure_indices[id(measure)] = {
                "x": x,
                "width": measure_width,
                "baseline": baseline,
                "scale": scale,
                "row": row_index,
            }
            x += measure_width + (12 * scale if measure_index + 1 < len(row) else 0)

        if row:
            last_measure = row[-1]
            last = measure_indices[id(last_measure)]
            body.append(_line(last["x"] + last["width"], baseline - 32, last["x"] + last["width"], baseline + 25, 1.4))

    # Tie only immediately adjacent continuation segments so rests and unrelated
    # pitches can never acquire a decorative, misleading slur.
    for index, start in enumerate(event_positions[:-1]):
        first = start["event"]
        following = event_positions[index + 1]
        second = following["event"]
        if (
            first.get("tie_start")
            and second.get("tie_stop")
            and first.get("pitch") == second.get("pitch")
        ):
            y = start["baseline"]
            if start["row"] == following["row"]:
                scale = start["scale"]
                octave = max(first.get("octave", 4), second.get("octave", 4))
                body.append(_tie(start["x"] + 10 * scale, following["x"] - 10 * scale, y, scale, octave))
            else:
                _, _, row_right, start_scale = row_positions[start["row"]]
                _, row_left, _, target_scale = row_positions[following["row"]]
                body.append(_tie(start["x"] + 10 * start_scale, row_right - 2 * start_scale, y, start_scale, first.get("octave", 4)))
                target_y = following["baseline"]
                body.append(_tie(row_left + 2 * target_scale, following["x"] - 10 * target_scale, target_y, target_scale, second.get("octave", 4)))

    # A page may begin or end between tied bar segments. Draw the visible
    # half of the tie at the page edge so the continuation remains legible
    # when the printout is separated into sheets.
    if event_positions and page_number > 1 and event_positions[0]["event"].get("tie_stop"):
        first = event_positions[0]
        _, row_left, _, scale = row_positions[first["row"]]
        body.append(_tie(row_left + 2 * scale, first["x"] - 10 * scale, first["baseline"], scale, first["event"].get("octave", 4)))
    if event_positions and page_number < page_count and event_positions[-1]["event"].get("tie_start"):
        last = event_positions[-1]
        _, _, row_right, scale = row_positions[last["row"]]
        body.append(_tie(last["x"] + 10 * scale, row_right - 2 * scale, last["baseline"], scale, last["event"].get("octave", 4)))

    body.append(_text(width / 2, height - 28, f"{page_number} / {page_count}", 10, text_anchor="middle"))
    return "".join(body)


def _pages(score: dict[str, Any]) -> tuple[list[str], tuple[int, int, int, int]]:
    page_size = score.get("page_size", "A4")
    if page_size not in _PAGE_SIZES:
        raise ValueError("页面尺寸请选择 A3、A4、A5、Letter 或 Legal")
    dimensions = _PAGE_SIZES[page_size]
    pages = _systems(score, dimensions[0], dimensions[1])
    return [
        _render_page(score, page, index + 1, len(pages), dimensions)
        for index, page in enumerate(pages)
    ], dimensions


def render_svg(score: dict[str, Any]) -> str:
    """Return all pages in a scalable, self-contained SVG document."""
    pages, (width, height, width_mm, height_mm) = _pages(score)
    title = escape(str(score.get("title") or "简谱"))
    page_count = len(pages)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width_mm}mm" '
        f'height="{height_mm * page_count}mm" viewBox="0 0 {width} {height * page_count}" '
        'role="img" aria-labelledby="score-title score-description">'
        f'<title id="score-title">{title}</title>'
        f'<desc id="score-description">{escape(str(score["key"]))}，{escape(str(score["meter"]))}，共 {len(score["measures"])} 小节。简体中文简谱。</desc>'
        '<style>text{fill:#171717} @media print{svg{width:100%;height:auto}}</style>'
        + "".join(f'<g transform="translate(0 {index * height})">{page}</g>' for index, page in enumerate(pages))
        + "</svg>\n"
    )


def render_html(score: dict[str, Any]) -> str:
    """Return a print-ready HTML document with each page's SVG embedded inline."""
    pages, (width, height, width_mm, height_mm) = _pages(score)
    page_size = score.get("page_size", "A4")
    title = escape(str(score.get("title") or "简谱"))
    page_sections = "".join(
        '<section class="page"><svg xmlns="http://www.w3.org/2000/svg" '
        f'width="{width}" height="{height}" viewBox="0 0 {width} {height}" '
        f'role="img" aria-labelledby="page-title-{index + 1} page-description-{index + 1}">'
        f'<title id="page-title-{index + 1}">{title}</title>'
        f'<desc id="page-description-{index + 1}">第 {index + 1} 页，共 {len(pages)} 页</desc>'
        f'{page}</svg></section>'
        for index, page in enumerate(pages)
    )
    return (
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<title>{title}</title>'
        f'<style>@page{{size:{page_size};margin:0}}*{{box-sizing:border-box}}'
        'html,body{margin:0;padding:0;background:#eee;color:#171717;font-family:sans-serif}'
        f'.page{{width:{width_mm}mm;height:{height_mm}mm;margin:12px auto;background:white;overflow:hidden;page-break-after:always;break-after:page}}'
        f'.page:last-child{{page-break-after:auto;break-after:auto}}.page svg{{display:block;width:{width_mm}mm;height:{height_mm}mm}}'
        '@media print{html,body{background:white}.page{margin:0;box-shadow:none}}'
        '@media screen{.page{box-shadow:0 1px 8px #999}}</style>'
        '</head><body>'
        + page_sections
        + '</body></html>\n'
    )


__all__ = ["render_html", "render_svg"]
