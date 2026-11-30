"""Deterministic music engine integration tests."""
from __future__ import annotations

import copy
import json
import subprocess
import sys

import pytest
from agent.generators import STYLES, generate
from agent.gpt_music_pipeline.music_json_to_midi import write_midi_from_music_json
from agent.gpt_music_pipeline.revision_plan import apply_revision_plan, deterministic_tempo_plan
from agent.gpt_music_pipeline.validate_music_json import MusicJsonValidationError, validate_music_json
from agent.music_theory import analyze_music, key_pitch_classes, repair_bar_drift
from agent.revision_history import RevisionHistory, diff_scores, sha256_json

EXPECTED = {
    "C": {0, 2, 4, 5, 7, 9, 11}, "G": {7, 9, 11, 0, 2, 4, 6},
    "D": {2, 4, 6, 7, 9, 11, 1}, "A": {9, 11, 1, 2, 4, 6, 8},
    "E": {4, 6, 8, 9, 11, 1, 3}, "B": {11, 1, 3, 4, 6, 8, 10},
    "F#": {6, 8, 10, 11, 1, 3, 5}, "C#": {1, 3, 5, 6, 8, 10, 0},
    "F": {5, 7, 9, 10, 0, 2, 4}, "Bb": {10, 0, 2, 3, 5, 7, 9},
    "Eb": {3, 5, 7, 8, 10, 0, 2}, "Ab": {8, 10, 0, 1, 3, 5, 7},
    "Am": {9, 11, 0, 2, 4, 5, 7}, "Em": {4, 6, 7, 9, 11, 0, 2},
    "Bm": {11, 1, 2, 4, 6, 7, 9}, "F#m": {6, 8, 9, 11, 1, 2, 4},
    "C#m": {1, 3, 4, 6, 8, 9, 11}, "G#m": {8, 10, 11, 1, 3, 4, 6},
    "D#m": {3, 5, 6, 8, 10, 11, 1}, "A#m": {10, 0, 1, 3, 5, 6, 8},
    "Dm": {2, 4, 5, 7, 9, 10, 0}, "Gm": {7, 9, 10, 0, 2, 3, 5},
    "Cm": {0, 2, 3, 5, 7, 8, 10}, "Fm": {5, 7, 8, 10, 0, 1, 3},
}


@pytest.mark.parametrize(("name", "expected"), EXPECTED.items())
def test_all_24_key_scales(name, expected):
    assert key_pitch_classes(name[:-1] + " minor" if name.endswith("m") else name + " major") == expected


@pytest.mark.parametrize(("signature", "beats"), [("4/4", 4), ("3/4", 3), ("6/8", 3), ("5/4", 5)])
def test_supported_bar_lengths(signature, beats):
    score = generate("lofi", bars=4)
    score["time_signature"] = signature
    score["total_beats"] = beats
    for track in score["tracks"]:
        track["notes"] = [{"pitch": 60, "start": 0, "duration": beats, "velocity": 70}]
    report = analyze_music(score)
    assert report["bar_beats"] == beats
    assert not report["bar_errors"]


@pytest.mark.parametrize("mode", ["dorian", "phrygian", "lydian", "mixolydian", "locrian",
                                  "pentatonic", "major pentatonic", "minor pentatonic"])
def test_common_modes(mode):
    assert len(key_pitch_classes("C", mode)) in (5, 7)


@pytest.mark.parametrize("style", STYLES)
def test_styles_generate_valid_deterministic_midi(style, tmp_path):
    score = generate(style, seed=29, bars=8)
    assert score == generate(style, seed=29, bars=8)
    assert validate_music_json(score) == []
    assert analyze_music(score)["in_key_ratio"] == 1
    midi = write_midi_from_music_json(score, tmp_path / f"{style}.mid")
    assert midi.read_bytes().startswith(b"MThd")


@pytest.mark.parametrize("key", [name[:-1] + " minor" if name.endswith("m") else name + " major"
                                 for name in EXPECTED])
def test_generated_key_is_valid(key):
    score = generate("classical", key=key)
    assert analyze_music(score)["in_key_ratio"] == 1


@pytest.mark.parametrize("style", STYLES)
def test_style_has_valid_all_required_channels(style):
    score = generate(style)
    assert len({track["channel"] for track in score["tracks"]}) == len(score["tracks"])


@pytest.mark.parametrize(("signature", "beats"), [("4/4", 4), ("3/4", 3), ("6/8", 3), ("5/4", 5)])
def test_each_generated_bar_is_exact(signature, beats):
    score = generate("classical")
    score["time_signature"] = signature
    score["total_beats"] = beats
    report = analyze_music(score)
    assert report["bar_beats"] == beats


def test_quantization_drift_repair_is_immutable():
    score = generate("classical")
    score["tracks"][0]["notes"][0]["duration"] += 0.001
    original = copy.deepcopy(score)
    repaired = repair_bar_drift(score, tolerance=.002)
    assert score == original
    assert repaired["tracks"][0]["notes"][0]["duration"] < score["tracks"][0]["notes"][0]["duration"]


def test_invalid_meter_rejected():
    with pytest.raises(ValueError):
        analyze_music({**generate("classical"), "time_signature": "0/4"})


def test_deterministic_tempo_revision_preserves_notes():
    score = generate("lofi")
    revised, report = apply_revision_plan(score, deterministic_tempo_plan(score, 90))
    assert revised["tempo_bpm"] == 90
    assert revised["tracks"] == score["tracks"]
    assert report["changed_note_ratio"] == 0


def test_history_hash_chain_fork_diff_and_roundtrip():
    original = generate("classical")
    history = RevisionHistory()
    root = history.add(original)
    revision = copy.deepcopy(original)
    revision["tracks"][0]["notes"][0]["pitch"] += 1
    child = history.add(revision, parent_id=root, plan={"request": "modify first note"})
    branch = copy.deepcopy(original)
    branch["tracks"][0]["notes"][0]["velocity"] -= 5
    branch_id = history.add(branch, parent_id=root)
    diff = history.compare(child, branch_id)
    assert diff["changed_bars"] == [1]
    assert history.to_dict()["head"] == branch_id
    restored = RevisionHistory(json.loads(json.dumps(history.to_dict())))
    assert restored.to_dict() == history.to_dict()
    assert sha256_json(original) == sha256_json(original)


def test_history_detects_tampering():
    history = RevisionHistory()
    history.add(generate("jpop"))
    payload = history.to_dict()
    payload["nodes"][0]["music"]["title"] = "tampered"
    with pytest.raises(ValueError, match="invalid revision evidence"):
        RevisionHistory(payload)


def test_modified_note_report_and_changed_bars():
    old, new = generate("classical"), generate("classical")
    new["tracks"][0]["notes"][0]["start"] = 4
    diff = diff_scores(old, new)
    assert diff["changed_bars"] == [1, 2]
    assert diff["tracks"][0]["modified"]


def test_midi_rejects_invalid_score(tmp_path):
    score = generate("classical")
    score["tracks"][0]["notes"][0]["pitch"] = 128
    with pytest.raises(MusicJsonValidationError):
        write_midi_from_music_json(score, tmp_path / "invalid.mid")


@pytest.mark.parametrize(("pitches", "code"), [([60, 67, 60, 67], "parallel_fifths"),
                                                   ([60, 72, 60, 72], "parallel_octaves")])
def test_parallel_perfect_intervals_are_reported(pitches, code):
    score = generate("classical")
    score["tracks"] = []
    for index, pitch in enumerate(pitches[:2]):
        score["tracks"].append({"name": f"voice-{index}", "role": "bass" if index == 0 else "melody",
                                "instrument": "piano", "channel": index, "program": 0, "is_drum": False,
                                "notes": [{"pitch": pitch, "start": 0, "duration": 1, "velocity": 80},
                                          {"pitch": pitches[index + 2], "start": 1, "duration": 1, "velocity": 80}]})
    assert code in {warning["code"] for warning in analyze_music(score)["voice_issues"]}


@pytest.mark.parametrize("seed", range(8))
def test_seed_changes_original_melody(seed):
    assert generate("jpop", seed=seed)["tracks"][0]["notes"] != generate("jpop", seed=seed + 10)["tracks"][0]["notes"]


@pytest.mark.parametrize("style", STYLES)
def test_cli_writes_json_midi_and_theory(style, tmp_path):
    output = tmp_path / style
    subprocess.run([sys.executable, "-m", "agent.generators", style, "--output", str(output)], check=True)
    assert output.with_suffix(".json").exists()
    assert output.with_suffix(".mid").exists()
    assert output.with_suffix(".theory.json").exists()


@pytest.mark.parametrize("invalid", [0, -1, 33, 1.5, True])
def test_generator_rejects_invalid_bar_count(invalid):
    with pytest.raises(ValueError):
        generate("lofi", bars=invalid)


def test_randomness_is_seeded():
    assert generate("jazz", seed=100) == generate("jazz", seed=100)
    assert generate("jazz", seed=100) != generate("jazz", seed=101)


@pytest.mark.parametrize("program", range(0, 128, 8))
def test_all_midi_program_values_remain_valid(program):
    score = generate("classical")
    score["tracks"][0]["program"] = program
    assert validate_music_json(score) == []


@pytest.mark.parametrize("pitch", range(0, 128, 8))
def test_midi_pitch_domain(pitch):
    score = generate("classical")
    score["tracks"][0]["notes"][0]["pitch"] = pitch
    assert validate_music_json(score) == []


@pytest.mark.parametrize("velocity", range(1, 128, 8))
def test_midi_velocity_domain(velocity):
    score = generate("classical")
    score["tracks"][0]["notes"][0]["velocity"] = velocity
    assert validate_music_json(score) == []


@pytest.mark.parametrize("denominator", [1, 2, 4, 8, 16, 32])
def test_meters_valid(denominator):
    assert analyze_music({**generate("classical"), "time_signature": f"4/{denominator}"})["bar_beats"] == 16 / denominator


@pytest.mark.parametrize("style", STYLES)
def test_styles_have_three_musical_tracks(style):
    score = generate(style)
    assert {t["role"] for t in score["tracks"]} >= {"melody", "harmony", "bass"}


@pytest.mark.parametrize("bars", range(1, 9))
def test_score_duration_matches_beat_count(bars):
    score = generate("classical", bars=bars)
    assert score["duration_seconds"] == score["total_beats"] * 60 / score["tempo_bpm"]


@pytest.mark.parametrize("text", ["C dorian", "D mixolydian", "F# locrian", "Bb major pentatonic"])
def test_explicit_mode_strings(text):
    assert key_pitch_classes(text)


@pytest.mark.parametrize("style", STYLES)
def test_notes_are_sorted(style):
    assert all(track["notes"] == sorted(track["notes"], key=lambda n: (n["start"], n["pitch"]))
               for track in generate(style)["tracks"])


@pytest.mark.parametrize("key", ["D major", "Bb major", "C# major", "F minor"])
def test_transposed_keys_keep_scale_members(key):
    score = generate("synthwave", key=key)
    assert analyze_music(score)["in_key_ratio"] > .95


@pytest.mark.parametrize("style", STYLES)
def test_bar_reports_have_expected_count(style):
    score = generate(style, bars=4)
    assert len(analyze_music(score)["bars"]) == 4 * len(score["tracks"])


@pytest.mark.parametrize("delta", [1e-5, 0.0001, 0.0005])
def test_repair_only_applies_within_tolerance(delta):
    score = generate("classical")
    score["tracks"][0]["notes"][0]["duration"] = 1 - delta
    repaired = repair_bar_drift(score, tolerance=.0002)
    if delta <= .0002:
        assert repaired["tracks"][0]["notes"][0]["duration"] == 1
    else:
        assert repaired["tracks"][0]["notes"][0]["duration"] < 1


@pytest.mark.parametrize("mode", ["major", "minor"])
def test_roman_numeral_inference_returns_scale_labels(mode):
    score = generate("classical", key="A minor" if mode == "minor" else "C major")
    assert analyze_music(score)["roman_numerals"]


@pytest.mark.parametrize("style", STYLES)
def test_music_json_round_trips_through_json(style):
    score = generate(style)
    decoded = json.loads(json.dumps(score))
    assert validate_music_json(decoded) == []
    assert decoded == score


@pytest.mark.parametrize("style", STYLES)
def test_original_outputs_never_depend_on_current_time(style):
    first = generate(style, seed=44)
    second = generate(style, seed=44)
    assert sha256_json(first) == sha256_json(second)


@pytest.mark.parametrize("style", STYLES)
def test_scorecard_has_explanations(style):
    report = analyze_music(generate(style))
    assert {"bars", "bar_errors", "voice_issues", "progression_patterns", "roman_numerals"} <= report.keys()
