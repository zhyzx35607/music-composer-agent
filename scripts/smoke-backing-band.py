"""Exercise the backing-band CLI, inspect its exports, and play the generated WAV."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_composer_agent.backing_band import generate_arrangement
from music_composer_agent.melody_variations.core import read_midi


def melody_signature(path: Path) -> list[tuple[int, int, int, int, int]]:
    source = read_midi(path)
    return [
        (note.pitch, note.start, note.end, note.velocity, note.channel)
        for note in source.tracks[source.melody_track_index].notes
    ]


def playback_environment() -> tuple[dict[str, str], bool]:
    """Use SDL's clocked dummy sink only on Linux hosts without a PCM output device."""
    environment = dict(os.environ)
    if environment.get("SDL_AUDIODRIVER"):
        return environment, environment["SDL_AUDIODRIVER"] == "dummy"
    if sys.platform.startswith("linux"):
        has_pcm_output = any(Path("/dev/snd").glob("pcmC*D*p"))
        if not has_pcm_output:
            environment["SDL_AUDIODRIVER"] = "dummy"
            return environment, True
    return environment, False


def main() -> None:
    source = ROOT / "examples/backing_band/short-melody.mid"
    expected_melody = melody_signature(source)
    arrangements = {
        style: generate_arrangement(source, "C Am F G", style=style)
        for style in ("pop", "rock", "swing")
    }
    pop_drums = arrangements["pop"].parts[2].notes
    rock_bass = arrangements["rock"].parts[0].notes
    swing_bass = arrangements["swing"].parts[0].notes
    swing_ride = [note.start for note in arrangements["swing"].parts[2].notes if note.pitch == 51]
    assert [note.start for note in pop_drums if note.pitch == 42][:4] == [0, .5, 1, 1.5]
    assert [note.start for note in rock_bass[:4]] == [0, 1.5, 2, 3]
    assert [note.start for note in swing_bass[:4]] == [0, 1, 2, 3]
    assert swing_ride[:4] == [0, 2 / 3, 1, 5 / 3]

    temp_path: Path | None = None
    try:
        with tempfile.TemporaryDirectory(prefix="backing-band-smoke-", dir=ROOT) as temp:
            temp_path = Path(temp)
            pop_wav: Path | None = None
            for style in ("pop", "rock", "swing"):
                output = temp_path / style
                command = [sys.executable, "-m", "music_composer_agent.backing_band", "arrange",
                           str(source), "--chords", "C Am F G", "--style", style, "--out", str(output)]
                subprocess.run(command, cwd=ROOT, check=True)
                midi_path = output.with_suffix(".mid")
                wav_path = output.with_suffix(".wav")
                midi = read_midi(midi_path)
                names = [track.name for track in midi.tracks]
                assert names == ["Melody", "Bass", "Chords", "Drums"], names
                actual_melody = [
                    (note.pitch, note.start, note.end, note.velocity, note.channel)
                    for note in midi.tracks[0].notes
                ]
                assert actual_melody == expected_melody, f"{style} changed the original melody"
                assert all(track.notes for track in midi.tracks), "expected melody, bass, chord, and drum notes"
                with wave.open(str(wav_path), "rb") as audio:
                    assert audio.getnchannels() == 1 and audio.getsampwidth() == 2
                    duration = audio.getnframes() / audio.getframerate()
                    amplitude = audio.readframes(audio.getnframes())
                    assert abs(duration - 9.95) <= .05, duration
                    assert any(amplitude), "WAV contains only silence"
                print(f"{style}: {len(midi.tracks)} labeled tracks, {duration:.2f}s WAV")
                if style == "pop":
                    pop_wav = wav_path

            muted_output = temp_path / "muted"
            subprocess.run(
                [sys.executable, "-m", "music_composer_agent.backing_band", "arrange", str(source),
                 "--chords", "C Am F G", "--style", "pop", "--volume", "0", "--out", str(muted_output)],
                cwd=ROOT, check=True,
            )
            muted_midi = read_midi(muted_output.with_suffix(".mid"))
            assert melody_signature(muted_output.with_suffix(".mid")) == expected_melody
            assert all(not track.notes for track in muted_midi.tracks[1:]), "zero backing volume must omit backing notes"

            player = shutil.which("ffplay")
            if player and pop_wav:
                playback_env, headless = playback_environment()
                playback = subprocess.run(
                    [player, "-nodisp", "-autoexit", "-loglevel", "info", str(pop_wav)],
                    cwd=ROOT, env=playback_env, check=True, capture_output=True, text=True,
                )
                player_log = playback.stdout + playback.stderr
                if "Audio:" not in player_log or "Failed to open file" in player_log:
                    raise RuntimeError(f"ffplay did not open the WAV audio stream:\n{player_log}")
                print("opened and played pop WAV with ffplay" + (" (headless audio sink)" if headless else ""))
            else:
                print("ffplay not found; WAV was inspected but not played")
    finally:
        if temp_path and temp_path.exists():
            shutil.rmtree(temp_path)
    print("Backing-band smoke passed")


if __name__ == "__main__":
    main()
