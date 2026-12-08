"""生成八小节原创旋律及三种鼓型的 MIDI 示例。"""

from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf
from music_composer_agent._cli import ChineseArgumentParser
from music_composer_agent.drum_accompaniment import create_project, export_midi


TICKS_PER_QUARTER = 480
BARS = (
    (60, 64, 67, 64),
    (57, 60, 64, 60),
    (53, 57, 60, 57),
    (55, 59, 62, 67),
    (60, 64, 67, 72),
    (57, 60, 64, 69),
    (53, 60, 65, 69),
    (55, 59, 62, 60),
)


def make_melody() -> bytes:
    events = [
        Event(0, "meta", meta_type=0x03, payload="雨后小路·八小节旋律".encode(), order=0),
        Event(0, "meta", meta_type=0x51, payload=(60_000_000 // 104).to_bytes(3, "big"), order=1),
        Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)), order=2),
    ]
    order = 3
    for bar_index, bar in enumerate(BARS):
        for beat, pitch in enumerate(bar):
            start = (bar_index * 4 + beat) * TICKS_PER_QUARTER
            length = TICKS_PER_QUARTER * (3 if beat in (0, 2) else 7) // 8
            events.extend((
                Event(start, "midi", status=0x90, data=bytes((pitch, 78 + beat % 3)), order=order),
                Event(start + length, "midi", status=0x80, data=bytes((pitch, 0)), order=order + 1),
            ))
            order += 2
    events.append(Event(len(BARS) * 4 * TICKS_PER_QUARTER, "meta", meta_type=0x2F, order=order))
    return write_smf(MidiFile(0, TICKS_PER_QUARTER, [Track(events)]))


def main() -> int:
    parser = ChineseArgumentParser(description="生成八小节原创旋律与流行、摇滚、轻节奏 MIDI 示例。")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parent,
        help="MIDI 文件输出目录（默认写入本示例目录）",
    )
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    melody = make_melody()
    (args.output_dir / "original_melody.mid").write_bytes(melody)
    for pattern, filename in (
        ("pop", "pop_drums.mid"),
        ("rock", "rock_drums.mid"),
        ("light", "light_drums.mid"),
    ):
        project = create_project(melody, {
            "pattern": pattern,
            "bpm": 104,
            "intensity": 92,
            "volume": 0.85,
            "startBar": 1,
            "endBar": len(BARS),
        })
        (args.output_dir / filename).write_bytes(export_midi(project))
    print(f"已生成八小节旋律和三种鼓型 MIDI：{args.output_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
