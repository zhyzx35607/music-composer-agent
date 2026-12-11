"""Run the real-editor chord flow and check its exported MIDI against an example."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
EXAMPLE = ROOT / "examples" / "track_mix" / "after-rain.music.json"
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))
from midi_timeline import read_smf


def track_name(track) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8")
    return ""


def note_events(track):
    active = {}
    notes = []
    for event in track.events:
        if event.kind != "midi" or event.status >> 4 not in (0x08, 0x09):
            continue
        pitch, velocity = event.data
        key = (event.status & 0x0F, pitch)
        if event.status >> 4 == 0x09 and velocity:
            active.setdefault(key, []).append((event.tick, velocity))
        elif active.get(key):
            start, started_velocity = active[key].pop(0)
            notes.append((start, pitch, started_velocity, event.tick - start, key[0]))
    return sorted(notes)


def expected_notes(source_track, division):
    return sorted(
        (
            round(note["start"] * division),
            note["pitch"],
            note["velocity"],
            max(1, round(note["duration"] * division)),
            source_track["channel"],
        )
        for note in source_track["notes"]
    )


def run_editor_smoke(output: Path, temporary: Path) -> None:
    environment = dict(os.environ)
    environment.update(
        {
            "CI": "1",
            "NODE_DISABLE_COMPILE_CACHE": "1",
            "TMPDIR": str(temporary / "tmp"),
            "CHORD_ACCOMPANIMENT_MIDI_OUTPUT": str(output),
            "npm_config_cache": str(temporary / "npm-cache"),
        }
    )
    environment.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(temporary / "browsers"))
    Path(environment["TMPDIR"]).mkdir()
    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    if not playwright.exists():
        subprocess.run(
            ["npm", "ci", "--cache", environment["npm_config_cache"]],
            cwd=FRONTEND,
            env=environment,
            check=True,
        )
    subprocess.run(
        ["npx", "playwright", "install", "chromium", "--only-shell"],
        cwd=FRONTEND,
        env=environment,
        check=True,
    )
    subprocess.run(
        ["npm", "run", "test:e2e", "--", "e2e/accompaniment.spec.mjs"],
        cwd=FRONTEND,
        env=environment,
        check=True,
    )


def main() -> None:
    source = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory(prefix="chord-accompaniment-smoke-", dir=ROOT) as directory:
        temporary = Path(directory)
        output = temporary / "after-rain-with-chords.mid"
        run_editor_smoke(output, temporary)
        midi = read_smf(output.read_bytes())

    assert midi.format == 1 and midi.division == source["ticks_per_beat"]
    exported = {track_name(track): track for track in midi.tracks}
    for source_track in source["tracks"]:
        assert source_track["name"] in exported, f"missing original track {source_track['name']!r}"
        assert note_events(exported[source_track["name"]]) == expected_notes(source_track, midi.division), (
            f"original notes changed in {source_track['name']!r}"
        )

    accompaniment = exported.get("钢琴和弦伴奏")
    assert accompaniment is not None, "missing generated chord accompaniment track"
    accompaniment_notes = note_events(accompaniment)
    assert accompaniment_notes, "generated accompaniment track has no notes"
    assert max(note[0] for note in accompaniment_notes) < source["total_beats"] * midi.division
    print("真实示例载入、和弦修改、试听、保存重开及 MIDI 导出验证通过。")
    print(f"已保留 {len(source['tracks'])} 条原轨道，并生成 {len(accompaniment_notes)} 个伴奏音符。")


if __name__ == "__main__":
    main()
