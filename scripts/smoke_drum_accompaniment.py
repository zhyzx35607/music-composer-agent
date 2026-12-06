"""端到端验证：生成鼓组工程、保存重开并检查多轨 MIDI。"""

from __future__ import annotations

import tempfile
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import pair_notes, read_smf  # noqa: E402
from music_composer_agent.drum_accompaniment import (
    add_drum_accompaniment,
    export_midi,
    load_project,
    save_project,
)


ROOT = Path(__file__).resolve().parents[1]
MELODY = ROOT / "examples" / "drum_accompaniment" / "original_melody.mid"


def note_signature(midi: object, track_index: int) -> list[tuple[int, int, int, int, int]]:
    selected = type(midi)(midi.format, midi.division, [midi.tracks[track_index]])
    notes, findings = pair_notes(selected)
    assert not findings, findings
    return sorted((note.channel, note.pitch, note.velocity, note.start, note.end) for note in notes)


def main() -> None:
    temporary_root = ROOT / ".tmp"
    temporary_root.mkdir(parents=True, exist_ok=True)
    source_bytes = MELODY.read_bytes()
    source = read_smf(source_bytes)
    original_signature = note_signature(source, 0)
    settings = {
        "enabled": True,
        "pattern": "pop",
        "bpm": 108,
        "intensity": 100,
        "volume": 0.8,
        "startBar": 2,
        "endBar": 3,
        "muted": False,
    }
    project = add_drum_accompaniment(source_bytes, settings)

    with tempfile.TemporaryDirectory(prefix="drum-accompaniment-", dir=temporary_root) as temporary:
        folder = Path(temporary)
        project_path = folder / "雨后小路.drum.json"
        midi_path = folder / "雨后小路-鼓组.mid"
        save_project(project, project_path)
        reopened = load_project(project_path)
        assert reopened["drumAccompaniment"] == project["drumAccompaniment"]
        assert reopened["drum_notes"] == project["drum_notes"]
        midi_path.write_bytes(export_midi(reopened))
        exported = read_smf(midi_path.read_bytes())

        assert exported.format == 1 and len(exported.tracks) == len(source.tracks) + 1
        assert note_signature(exported, 0) == original_signature, "原旋律音符发生变化"
        drum_track_index = len(source.tracks)
        drum_track = exported.tracks[drum_track_index]
        track_name = next(
            event.payload.decode("utf-8")
            for event in drum_track.events
            if event.kind == "meta" and event.meta_type == 0x03
        )
        assert track_name == "鼓组伴奏"
        drum_notes, findings = pair_notes(type(exported)(1, exported.division, [drum_track]))
        assert not findings and drum_notes
        assert all(note.channel == 9 for note in drum_notes), "鼓轨必须使用 MIDI 第 10 通道"
        start_tick = 480 * 4
        end_tick = 480 * 12
        assert all(start_tick <= note.start < end_tick for note in drum_notes), "鼓点超出第 2–3 小节范围"
        tempo = next(
            int.from_bytes(event.payload, "big")
            for event in exported.tracks[0].events
            if event.kind == "meta" and event.meta_type == 0x51 and event.tick == 0
        )
        assert round(60_000_000 / tempo) == settings["bpm"]
        meter = next(
            event.payload[:2]
            for event in exported.tracks[0].events
            if event.kind == "meta" and event.meta_type == 0x58
        )
        assert meter == bytes((4, 2)), "作品拍号未保留"

    rock = add_drum_accompaniment(source_bytes, {**settings, "pattern": "rock"})
    assert rock["drum_notes"] != project["drum_notes"], "流行与摇滚鼓型应有区别"
    print(f"烟测通过：工程可保存并重开，原旋律 {len(original_signature)} 个音符未变，鼓轨含 {len(drum_notes)} 个鼓点，范围为第 2–3 小节；流行/摇滚鼓型均已生成。")


if __name__ == "__main__":
    main()
