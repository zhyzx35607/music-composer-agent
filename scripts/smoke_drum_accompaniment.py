"""端到端检查鼓点生成、重开和多轨 MIDI 导出。"""

from __future__ import annotations

import base64
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import (
    Event,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)
from music_composer_agent.drum_accompaniment import (
    add_drum_accompaniment,
    export_midi,
    load_project,
    save_project,
)

MELODY = ROOT / "examples" / "drum_accompaniment" / "original_melody.mid"


def note_signature(midi: object, track_index: int) -> list[tuple[int, int, int, int, int]]:
    selected = type(midi)(midi.format, midi.division, [midi.tracks[track_index]])
    notes, findings = pair_notes(selected)
    assert not findings, findings
    return sorted((note.channel, note.pitch, note.velocity, note.start, note.end) for note in notes)


def midi_tempo(midi: object) -> int:
    micros = next(
        int.from_bytes(event.payload, "big")
        for track in midi.tracks
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51 and event.tick == 0
    )
    return round(60_000_000 / micros)


def main() -> None:
    source = read_smf(MELODY.read_bytes())
    source.tracks.append(Track([
        Event(0, "meta", meta_type=0x03, payload="用户自定义音轨".encode(), order=0),
        Event(0, "midi", status=0x90, data=bytes((60, 75)), order=1),
        Event(120, "midi", status=0x80, data=bytes((60, 0)), order=2),
    ]))
    # 示例旋律采用格式 0，添加用户轨道时使用格式 1。
    source.format = 1
    source_bytes = write_smf(source)
    melody_before = note_signature(source, 0)
    other_before = note_signature(source, 1)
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

    generated = {
        style: add_drum_accompaniment(source_bytes, {**settings, "pattern": style})
        for style in ("pop", "rock", "light")
    }
    signatures = {style: tuple((n["tick"], n["pitch"], n["velocity"]) for n in project["drum_notes"])
                  for style, project in generated.items()}
    assert len(set(signatures.values())) == 3, "三种鼓型应有可听辨的节奏差异"
    pop = generated["pop"]
    assert all(4 * source.division <= note["tick"] < 12 * source.division for note in pop["drum_notes"])
    reduced = add_drum_accompaniment(source_bytes, {**settings, "intensity": 50})
    assert max(note["velocity"] for note in reduced["drum_notes"]) < max(note["velocity"] for note in pop["drum_notes"])

    invalid_meter = read_smf(source_bytes)
    meter = next(event for event in invalid_meter.tracks[0].events
                 if event.kind == "meta" and event.meta_type == 0x58)
    invalid_meter.tracks[0].events[invalid_meter.tracks[0].events.index(meter)] = Event(
        meter.tick, "meta", meta_type=0x58, payload=bytes((3, 2, *meter.payload[2:])), order=meter.order,
    )
    try:
        add_drum_accompaniment(write_smf(invalid_meter), settings)
    except ValueError as error:
        assert "4/4" in str(error)
    else:
        raise AssertionError("应拒绝非 4/4 拍作品")

    # 重新导入导出文件时，仅替换本功能标记的鼓轨。
    replaced = add_drum_accompaniment(export_midi(pop), {**settings, "pattern": "rock", "bpm": 96})
    replaced_source = read_smf(base64.b64decode(replaced["source_midi"], validate=True))
    assert len(replaced_source.tracks) == len(source.tracks) + 1
    assert note_signature(replaced_source, 0) == melody_before
    assert note_signature(replaced_source, 1) == other_before
    assert any(event.kind == "meta" and event.meta_type == 0x7F
               and event.payload == b"music-composer-agent/drum-accompaniment:v1"
               for event in replaced_source.tracks[-1].events)
    assert replaced["drumAccompaniment"]["pattern"] == "rock"

    temporary_root = ROOT / ".factory-cache"
    temporary_root.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="鼓组伴奏-", dir=temporary_root) as temporary:
        folder = Path(temporary)
        project_path = folder / "雨后小路.drum.json"
        midi_path = folder / "雨后小路-鼓组.mid"
        save_project(replaced, project_path)
        reopened = load_project(project_path)
        assert reopened["drum_notes"] == replaced["drum_notes"]
        midi_path.write_bytes(export_midi(reopened))
        exported = read_smf(midi_path.read_bytes())
        assert exported.format == 1 and len(exported.tracks) == len(source.tracks) + 1
        assert note_signature(exported, 0) == melody_before, "重新生成改变了原旋律"
        assert note_signature(exported, 1) == other_before, "重新生成覆盖了用户音轨"
        drum_track = exported.tracks[-1]
        assert any(event.kind == "meta" and event.meta_type == 0x03
                   and event.payload.decode("utf-8") == "鼓组伴奏" for event in drum_track.events)
        drum_notes, findings = pair_notes(type(exported)(1, exported.division, [drum_track]))
        assert not findings and drum_notes
        assert all(note.channel == 9 for note in drum_notes), "鼓轨必须使用 MIDI 第 10 通道"
        assert all(4 * exported.division <= note.start < 12 * exported.division for note in drum_notes)
        assert midi_tempo(exported) == 96, "导出速度应与重新生成设置一致"

    print(f"烟测通过：流行、摇滚、轻节奏三种鼓型可区分；{len(drum_notes)} 个 MIDI 鼓点位于第 2–3 小节，使用第 10 通道；重新生成保留两条原音轨，速度为 96 BPM。")


if __name__ == "__main__":
    main()
