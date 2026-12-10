import { describe, expect, it } from 'vitest'
import { parseMidi, selectMidiTrack } from '../../daw/midiImport'
import { variableLength } from '../../daw/midi'

const bytes = (text: string) => Array.from(new TextEncoder().encode(text))
const be = (value: number, width: number) => Array.from({ length: width }, (_, i) => (value >>> ((width - i - 1) * 8)) & 255)
const track = (events: number[]) => [...bytes('MTrk'), ...be(events.length, 4), ...events]
const named = (name: string) => [0, 0xff, 0x03, 1, name.charCodeAt(0)]
const openNoteToEnd = (name: string, endTick: number) => [
  ...named(name), 0, 0x90, 60, 90, ...variableLength(endTick), 0xff, 0x2f, 0,
]
const noteWithRelease = (name: string, endTick: number) => [
  ...named(name), 0, 0x90, 64, 90, ...variableLength(endTick), 0x80, 64, 0, 0, 0xff, 0x2f, 0,
]

function twoTrackMidi(firstEndTick: number, secondEndTick: number) {
  const chunks = [track(openNoteToEnd('A', firstEndTick)), track(noteWithRelease('B', secondEndTick))]
  return new Uint8Array([
    ...bytes('MThd'), ...be(6, 4), 0, 1, ...be(chunks.length, 2), ...be(480, 2), ...chunks.flat(),
  ])
}

describe('MIDI import track boundaries', () => {
  it('ends unclosed notes at their own end-of-track tick and only rejects the selected long track', () => {
    const imported = parseMidi(twoTrackMidi(960, 680 * 480).buffer as ArrayBuffer)

    expect(imported.tracks.map(track => track.notes[0].duration)).toEqual([2, 680])
    expect(selectMidiTrack(imported, 0).tracks[0].notes[0].duration).toBe(2)
    expect(() => selectMidiTrack(imported, 1)).toThrow(/672 拍/)
  })
})
