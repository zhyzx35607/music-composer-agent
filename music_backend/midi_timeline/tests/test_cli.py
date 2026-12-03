import json
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

from midi_timeline.cli import main, verify
from midi_timeline.model import Event, MidiFile, Track
from midi_timeline.smf import read_smf, write_smf


class CommandLineTests(unittest.TestCase):
    def _fixture(self) -> MidiFile:
        events = [
            Event(0, "meta", meta_type=0x51, payload=(500_000).to_bytes(3, "big"), order=0),
            Event(2, "midi", status=0x90, data=bytes((60, 90)), order=1),
            Event(4, "meta", meta_type=0x7F, payload=b"opaque\x00\xff", order=2),
            Event(6, "sysex", status=0xF0, payload=b"\x01\x02\xf7", order=3),
            Event(7, "midi", status=0x80, data=bytes((60, 0)), order=4),
            Event(20, "meta", meta_type=0x2F, payload=b"", order=5),
        ]
        return MidiFile(0, 120, [Track(events)])

    def test_inspect_reports_tempo_and_events(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory, "fixture.mid")
            source.write_bytes(write_smf(self._fixture()))
            output = StringIO()
            with redirect_stdout(output):
                self.assertEqual(main(["inspect", str(source)]), 0)
            summary = json.loads(output.getvalue())
            self.assertEqual(summary["format"], 0)
            self.assertEqual(summary["notes"], 1)
            self.assertEqual(summary["tempo_changes"][0]["microseconds_per_quarter"], 500_000)
            self.assertEqual(summary["events"]["sysex"], 1)

    def test_transform_keeps_opaque_payloads_and_note_constraints(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory, "source.mid")
            target = Path(directory, "quantized.mid")
            source.write_bytes(write_smf(self._fixture()))
            with redirect_stdout(StringIO()):
                self.assertEqual(
                    main(["transform", str(source), str(target), "--grid", "10", "--min-duration", "3"]),
                    0,
                )
            before = read_smf(source.read_bytes())
            after = read_smf(target.read_bytes())
            opaque = lambda midi: [
                (event.tick, event.kind, event.status, event.meta_type, event.payload)
                for track in midi.tracks
                for event in track.events
                if event.kind in ("meta", "sysex")
            ]
            self.assertEqual(opaque(after), opaque(before))
            onsets = [event.tick for event in after.tracks[0].events if event.kind == "midi" and event.status & 0xF0 == 0x90]
            offsets = [event.tick for event in after.tracks[0].events if event.kind == "midi" and event.status & 0xF0 == 0x80]
            self.assertEqual(len(onsets), 1)
            self.assertEqual(len(offsets), 1)
            self.assertGreaterEqual(offsets[0] - onsets[0], 3)

    def test_generated_verifier_exercises_real_files(self):
        result = verify(seed=56, files=12)
        self.assertEqual(result["round_trips"], 12)
        self.assertGreater(result["tempo_boundaries"], 12)
        self.assertGreater(result["opaque_events"], 0)
        self.assertGreater(result["quantized_notes"], 0)


if __name__ == "__main__":
    unittest.main()
