#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
output_dir="${1:-.tmp/lead-sheet-smoke}"
mkdir -p "$output_dir"
python3 -m music_composer_agent export-leadsheet examples/melody.mid --format musicxml --out "$output_dir/melody.musicxml" --composer "Music Composer Agent"
python3 -m music_composer_agent export-leadsheet examples/melody.mid --format svg --out "$output_dir/melody.svg" --composer "Music Composer Agent"
python3 - "$output_dir" <<'PY'
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

folder = Path(sys.argv[1])
score = ET.parse(folder / "melody.musicxml").getroot()
assert len(score.findall(".//measure")) == 4
assert score.findall(".//harmony")
assert score.findtext("work/work-title") == "Morning Melody"
assert score.findtext("identification/creator") == "Music Composer Agent"
assert score.find(".//sound[@tempo]") is not None
assert score.findall(".//rehearsal")
svg = ET.parse(folder / "melody.svg").getroot()
assert svg.tag == "{http://www.w3.org/2000/svg}svg"
print("Lead-sheet smoke passed: four measures, chords, tempo, sections, metadata and SVG")
PY
