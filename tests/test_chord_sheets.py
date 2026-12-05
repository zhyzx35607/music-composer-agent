from music_composer_agent.chord_sheets import (
    Chord,
    ChordSheet,
    LyricLine,
    Section,
    draft_from_chords,
    parse_chordpro,
    to_chordpro,
    to_pdf,
)


def test_chordpro_round_trip_preserves_sections_lyrics_and_chord_positions():
    sheet = ChordSheet(
        "Night Drive",
        "E minor",
        96,
        [
            Section("Verse 1", [LyricLine("Streetlights fade", [Chord("Em", 0), Chord("C", 11)])]),
            Section("Chorus", [LyricLine("Take me home", [Chord("G", 0), Chord("D", 8)])]),
        ],
    )

    restored = parse_chordpro(to_chordpro(sheet))

    assert restored == sheet
    assert [section.label for section in restored.sections] == ["Verse 1", "Chorus"]


def test_chordpro_import_reads_standard_section_markers_and_metadata():
    sheet = parse_chordpro(
        "{title: Blue Morning}\n{key: G}\n{tempo: 108}\n"
        "{start_of_verse: Verse 2}\n[G]Wake [D]up\n"
        "{start_of_chorus}\n[C]Sing\n{end_of_chorus}\n"
        "{start_of_pre_chorus: Pre-Chorus}\n[Am]Hold on\n{end_of_pre_chorus}\n"
    )

    assert (sheet.title, sheet.key, sheet.tempo) == ("Blue Morning", "G", 108)
    assert [section.label for section in sheet.sections] == ["Verse 2", "Chorus", "Pre-Chorus"]
    assert sheet.sections[0].lines[0] == LyricLine(
        "Wake up", [Chord("G", 0), Chord("D", 5)]
    )


def test_pdf_has_valid_page_tree_and_can_paginate_long_sections():
    draft = draft_from_chords("Open Road", "D", 112, ["D", "G", "A", "D"])
    draft.sections[0].lines = [LyricLine(f"Line {index}", [Chord("D", 0)]) for index in range(90)]

    pdf = to_pdf(draft)
    text = pdf.decode("latin-1")

    assert pdf.startswith(b"%PDF-1.4")
    assert text.count("/Type /Page ") >= 3
    assert "/Count 3" in text
    assert "(D) Tj" in text
    assert "Open Road" in text
    assert text.endswith("%%EOF\n")
