import unittest
from fractions import Fraction

from midi_timeline.model import Event, MidiFile, Track
from midi_timeline.notes import NotePairingError, pair_notes
from midi_timeline.quantize import QuantizationError, quantize_midi
from midi_timeline.timing import TempoMap


class TempoMapTests(unittest.TestCase):
    def test_piecewise_exact_conversion_and_simultaneous_precedence(self):
        midi = MidiFile(
            1,
            480,
            [
                Track([
                    Event(0, "meta", meta_type=0x51, payload=(600_000).to_bytes(3, "big"), order=0),
                    Event(480, "meta", meta_type=0x51, payload=(600_000).to_bytes(3, "big"), order=1),
                ]),
                Track([Event(0, "meta", meta_type=0x51, payload=(300_000).to_bytes(3, "big"), order=0)]),
            ],
        )
        tempo = TempoMap.from_midi(midi)
        self.assertEqual(tempo.tick_to_time(0), Fraction(0))
        self.assertEqual(tempo.tick_to_time(480), Fraction(3, 10))
        self.assertEqual(tempo.tick_to_time(960), Fraction(9, 10))
        self.assertEqual(tempo.time_to_tick(Fraction(9, 10)), 960)
        self.assertEqual(tempo.time_to_tick(Fraction(1, 4), rounding="exact"), Fraction(400))
        self.assertEqual(tempo.time_to_tick(Fraction(1, 1000), rounding="nearest"), 2)

    def test_rejects_smpte(self):
        with self.assertRaisesRegex(ValueError, "SMPTE"):
            TempoMap.from_midi(MidiFile(0, 0xE728, [Track()]))


class NoteAndQuantizeTests(unittest.TestCase):
    @staticmethod
    def _event(tick, status, pitch, velocity, order):
        return Event(tick, "midi", status=status, data=bytes((pitch, velocity)), order=order)

    def test_ambiguous_pairing_is_reported_and_rejectable(self):
        midi = MidiFile(0, 96, [Track([
            self._event(0, 0x90, 60, 90, 0),
            self._event(3, 0x90, 60, 80, 1),
            self._event(6, 0x80, 60, 0, 2),
            self._event(9, 0x80, 60, 0, 3),
        ])])
        notes, findings = pair_notes(midi)
        self.assertEqual([(n.start, n.end) for n in notes], [(0, 6), (3, 9)])
        self.assertEqual([finding.code for finding in findings], ["ambiguous_note_overlap"])
        with self.assertRaises(NotePairingError) as caught:
            pair_notes(midi, same_pitch_overlap="error")
        self.assertEqual(caught.exception.findings[0].code, "ambiguous_note_overlap")

    def test_quantization_minimum_duration_and_opaque_payload_preservation(self):
        opaque = Event(7, "meta", meta_type=0x7F, payload=b"opaque\x00payload", order=2)
        midi = MidiFile(0, 96, [Track([
            self._event(12, 0x90, 60, 90, 0),
            self._event(16, 0x80, 60, 0, 1),
            opaque,
        ])])
        transformed, findings = quantize_midi(midi, 10, min_duration=5)
        notes, note_findings = pair_notes(transformed)
        self.assertFalse(findings)
        self.assertFalse(note_findings)
        self.assertEqual((notes[0].start, notes[0].end), (10, 20))
        self.assertEqual(
            [(event.tick, event.meta_type, event.payload) for event in transformed.tracks[0].events if event.kind == "meta"],
            [(7, 0x7F, b"opaque\x00payload")],
        )
        self.assertEqual(midi.tracks[0].events[0].tick, 12)  # input object is unchanged

    def test_truncate_satisfies_duration_and_nonoverlap(self):
        midi = MidiFile(0, 96, [Track([
            self._event(1, 0x90, 60, 90, 0),
            self._event(3, 0x80, 60, 0, 1),
            self._event(4, 0x90, 60, 80, 2),
            self._event(6, 0x80, 60, 0, 3),
        ])])
        transformed, findings = quantize_midi(
            midi, 20, min_duration=5, same_pitch_overlap="truncate"
        )
        notes, _ = pair_notes(transformed)
        self.assertTrue(any(f.code == "overlap_shifted" for f in findings))
        self.assertTrue(all(note.duration >= 5 for note in notes))
        self.assertLessEqual(notes[0].end, notes[1].start)

    def test_error_policy_rejects_quantized_overlap(self):
        midi = MidiFile(0, 96, [Track([
            self._event(1, 0x90, 60, 90, 0),
            self._event(3, 0x80, 60, 0, 1),
            self._event(4, 0x90, 60, 80, 2),
            self._event(6, 0x80, 60, 0, 3),
        ])])
        with self.assertRaises(QuantizationError):
            quantize_midi(midi, 20, min_duration=5, same_pitch_overlap="error")


if __name__ == "__main__":
    unittest.main()
