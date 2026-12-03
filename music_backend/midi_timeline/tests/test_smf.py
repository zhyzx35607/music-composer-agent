import unittest

from midi_timeline.model import Event, MidiFile, Track
from midi_timeline.smf import (
    MidiFormatError,
    decode_vlq,
    encode_vlq,
    read_smf,
    write_smf,
)


def make_smf(fmt, division, chunks):
    header = b"MThd" + (6).to_bytes(4, "big")
    header += fmt.to_bytes(2, "big") + len(chunks).to_bytes(2, "big") + division.to_bytes(2, "big")
    return header + b"".join(b"MTrk" + len(chunk).to_bytes(4, "big") + chunk for chunk in chunks)


class SmfCodecTests(unittest.TestCase):
    def test_bounded_vlq_boundaries(self):
        for value in (0, 127, 128, 0x3FFF, 0x4000, 0x0FFFFFFF):
            encoded = encode_vlq(value)
            self.assertEqual((value, len(encoded)), decode_vlq(encoded))
        with self.assertRaises(MidiFormatError):
            encode_vlq(0x10000000)
        for invalid in (b"\x81", b"\x81\x80\x80\x80\x00"):
            with self.assertRaises(MidiFormatError):
                decode_vlq(invalid)

    def test_running_status_meta_and_sysex_payload_round_trip(self):
        # Second note-on omits status; payloads deliberately contain bytes
        # that resemble MIDI statuses and must remain opaque.
        track = (
            b"\x00\x90\x3c\x40"
            b"\x0a\x3d\x41"
            b"\x00\xff\x7f\x04\x00\x80\xff\xf7"
            b"\x00\xf0\x03\x01\xf7\x02"
            b"\x00\xff\x2f\x00"
        )
        parsed = read_smf(make_smf(0, 96, [track]))
        self.assertEqual(parsed.tracks[0].events[1].data, b"\x3d\x41")
        self.assertEqual(parsed.tracks[0].events[2].payload, b"\x00\x80\xff\xf7")
        self.assertEqual(parsed.tracks[0].events[3].payload, b"\x01\xf7\x02")
        self.assertEqual(read_smf(write_smf(parsed)), parsed)

    def test_rejects_unsupported_formats_and_smpte(self):
        track = b"\x00\xff\x2f\x00"
        for fmt, division, message in (
            (2, 96, "format 2"),
            (0, 0xE728, "SMPTE"),
        ):
            with self.subTest(fmt=fmt, division=division), self.assertRaisesRegex(MidiFormatError, message):
                read_smf(make_smf(fmt, division, [track]))
        with self.assertRaisesRegex(MidiFormatError, "format 2"):
            write_smf(MidiFile(2, 96, []))

    def test_rejects_invalid_running_status_and_trailing_after_eot(self):
        with self.assertRaisesRegex(MidiFormatError, "without running status"):
            read_smf(make_smf(0, 96, [b"\x00\x3c\x40\x00\xff\x2f\x00"]))
        with self.assertRaisesRegex(MidiFormatError, "follows end-of-track"):
            read_smf(make_smf(0, 96, [b"\x00\xff\x2f\x00\x00\x90\x3c\x40"]))

    def test_writer_normalizes_end_of_track_after_time_edits(self):
        midi = MidiFile(0, 96, [Track([
            Event(0, "midi", status=0x90, data=b"\x3c\x40", order=0),
            Event(0, "meta", meta_type=0x2F, order=1),
            Event(200, "midi", status=0x80, data=b"\x3c\x00", order=2),
        ])])
        decoded = read_smf(write_smf(midi))
        self.assertEqual(decoded.tracks[0].events[-1].meta_type, 0x2F)
        self.assertEqual(decoded.tracks[0].events[-1].tick, 200)


if __name__ == "__main__":
    unittest.main()
