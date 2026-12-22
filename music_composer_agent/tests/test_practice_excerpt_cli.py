import pytest

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)
from music_composer_agent.cli import main


def test_practice_excerpt_cli_exports_four_repeats_with_a_bar_of_rest(tmp_path):
    source_path = tmp_path / "source.mid"
    output_path = tmp_path / "practice.mid"
    source = MidiFile(
        1,
        480,
        [
            Track([
                Event(0, "meta", meta_type=0x51, payload=(600_000).to_bytes(3, "big")),
                Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8))),
            ]),
            Track([
                Event(0, "midi", status=0xC0, data=b"\x05"),
                Event(240, "midi", status=0x90, data=bytes((60, 90))),
                Event(360, "midi", status=0x80, data=bytes((60, 0))),
                Event(2160, "midi", status=0x90, data=bytes((62, 90))),
                Event(2280, "midi", status=0x80, data=bytes((62, 0))),
                Event(3700, "midi", status=0x90, data=bytes((64, 90))),
                Event(4100, "midi", status=0x80, data=bytes((64, 0))),
            ]),
        ],
    )
    original_bytes = write_smf(source)
    source_path.write_bytes(original_bytes)

    main([
        "practice-excerpt", str(source_path),
        "--start-bar", "1", "--end-bar", "2", "--track", "1",
        "--repeat", "4", "--rest-bars", "1", "--output", str(output_path),
    ])

    exported = read_smf(output_path.read_bytes())
    notes, findings = pair_notes(exported)
    assert not findings
    assert [(note.start, note.end, note.pitch) for note in notes] == [
        (240, 360, 60), (2160, 2280, 62), (3700, 3840, 64),
        (6000, 6120, 60), (7920, 8040, 62), (9460, 9600, 64),
        (11760, 11880, 60), (13680, 13800, 62), (15220, 15360, 64),
        (17520, 17640, 60), (19440, 19560, 62), (20980, 21120, 64),
    ]
    assert exported.tracks[0].events[0].meta_type == 0x51
    assert exported.tracks[0].events[0].payload == (600_000).to_bytes(3, "big")
    assert source_path.read_bytes() == original_bytes


def test_practice_excerpt_help_is_simplified_chinese(capsys):
    try:
        main(["practice-excerpt", "--help"])
    except SystemExit as exit_info:
        assert exit_info.code == 0
    else:
        raise AssertionError("帮助信息应退出")

    output = capsys.readouterr().out
    assert "用法：" in output
    assert "休息小节数" in output
    assert "可重复指定" in output


def test_practice_excerpt_cli_rejects_output_that_would_overwrite_source(
    tmp_path, capsys
):
    source_path = tmp_path / "source.mid"
    original = b"keep the source unchanged"
    source_path.write_bytes(original)

    with pytest.raises(SystemExit) as exit_info:
        main([
            "practice-excerpt", str(source_path),
            "--start-bar", "1", "--end-bar", "1", "--track", "0",
            "--out", str(source_path),
        ])

    assert exit_info.value.code == 2
    assert "错误：输出路径不能覆盖输入 MIDI 文件" in capsys.readouterr().err
    assert source_path.read_bytes() == original


def test_practice_excerpt_cli_rejects_end_bar_before_start_bar(tmp_path, capsys):
    source_path = tmp_path / "source.mid"
    output_path = tmp_path / "practice.mid"
    source_path.write_bytes(write_smf(MidiFile(0, 480, [Track([])])))

    with pytest.raises(SystemExit) as exit_info:
        main([
            "practice-excerpt", str(source_path),
            "--start-bar", "2", "--end-bar", "1", "--track", "0",
            "--output", str(output_path),
        ])

    assert exit_info.value.code == 2
    assert "错误：结束小节不能早于起始小节" in capsys.readouterr().err
    assert not output_path.exists()
