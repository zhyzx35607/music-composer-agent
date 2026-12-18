import { describe, expect, it } from 'vitest'
import { parseMidi, selectMidiTrack } from '../../daw/midiImport'
import { encodeMidi, variableLength } from '../../daw/midi'
import { demoScore } from '../../daw/score'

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

function midiEvents(midi: Uint8Array) {
  const view = new DataView(midi.buffer, midi.byteOffset, midi.byteLength)
  const events: { trackIndex: number; tick: number; data: number[] }[] = []
  let offset = 8 + view.getUint32(4)
  for (let trackIndex = 0; trackIndex < view.getUint16(10); trackIndex++) {
    let cursor = offset + 8
    const end = cursor + view.getUint32(offset + 4)
    let tick = 0
    const readVariable = () => {
      let value = 0
      let byte: number
      do {
        byte = midi[cursor++]
        value = (value << 7) | (byte & 0x7f)
      } while (byte & 0x80)
      return value
    }
    while (cursor < end) {
      tick += readVariable()
      const start = cursor
      const status = midi[cursor++]
      if (status === 0xff) {
        cursor++
        const length = readVariable()
        cursor += length
      } else if (status === 0xf0 || status === 0xf7) {
        const length = readVariable()
        cursor += length
      } else {
        cursor += status >> 4 === 0xc || status >> 4 === 0xd ? 1 : 2
      }
      events.push({ trackIndex, tick, data: Array.from(midi.slice(start, cursor)) })
    }
    offset = end
  }
  return events
}

const isInitialMeter = (event: { tick: number; data: number[] }) =>
  event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x58
const isInitialTempo = (event: { tick: number; data: number[] }) =>
  event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x51
const isEndOfTrack = (event: { data: number[] }) => event.data[0] === 0xff && event.data[1] === 0x2f

describe('MIDI import track boundaries', () => {
  it('ends unclosed notes at their own end-of-track tick and only rejects the selected long track', () => {
    const imported = parseMidi(twoTrackMidi(960, 680 * 480).buffer as ArrayBuffer)

    expect(imported.tracks.map(track => track.notes[0].duration)).toEqual([2, 680])
    expect(selectMidiTrack(imported, 0).tracks[0].notes[0].duration).toBe(2)
    expect(() => selectMidiTrack(imported, 1)).toThrow(/672 拍/)
  })
})

describe('MIDI export from an imported source', () => {
  it('exports the edited time signature once after an encode/import/export round trip', () => {
    const source = { ...demoScore(), tempo_bpm: 137, time_signature: '6/8' }
    const imported = parseMidi(encodeMidi(source).buffer as ArrayBuffer)
    const exported = encodeMidi({ ...imported, time_signature: '3/4' })
    const reopened = parseMidi(exported.buffer as ArrayBuffer)
    const expectedMeter = [{ trackIndex: 0, tick: 0, data: [0xff, 0x58, 4, 3, 2, 24, 8] }]

    expect(imported.midi_source).toBeDefined()
    expect(imported.time_signature).toBe('6/8')
    expect(reopened.time_signature).toBe('3/4')
    expect(reopened.tempo_bpm).toBe(137)
    expect(reopened.tracks).toEqual(imported.tracks)
    expect(midiEvents(exported).filter(isInitialMeter)).toEqual(expectedMeter)
    expect(midiEvents(encodeMidi(reopened)).filter(isInitialMeter)).toEqual(expectedMeter)
  })

  it('preserves the original order of track name, meter, and tempo metadata', () => {
    const source = new Uint8Array([
      ...bytes('MThd'), ...be(6, 4), 0, 1, 0, 2, ...be(480, 2),
      ...track([
        ...named('C'), 0, 0xff, 0x58, 4, 4, 2, 24, 8,
        0, 0xff, 0x51, 3, 7, 0xa1, 0x20, 0, 0xff, 0x2f, 0,
      ]),
      ...track(noteWithRelease('N', 480)),
    ])
    const imported = parseMidi(source.buffer as ArrayBuffer)
    const exported = encodeMidi({ ...imported, time_signature: '3/4' })

    expect(midiEvents(exported).filter(event => event.trackIndex === 0 && !isEndOfTrack(event))).toEqual([
      { trackIndex: 0, tick: 0, data: [0xff, 0x03, 1, 67] },
      { trackIndex: 0, tick: 0, data: [0xff, 0x58, 4, 3, 2, 24, 8] },
      { trackIndex: 0, tick: 0, data: [0xff, 0x51, 3, 7, 0xa1, 0x20] },
    ])
  })

  it('moves the edited initial tempo from a nonzero source track to track 0', () => {
    const source = new Uint8Array([
      ...bytes('MThd'), ...be(6, 4), 0, 1, 0, 2, ...be(480, 2),
      ...track(noteWithRelease('A', 480)),
      ...track([
        0, 0xff, 0x51, 3, 7, 0xa1, 0x20,
        ...noteWithRelease('B', 480),
      ]),
    ])
    const imported = parseMidi(source.buffer as ArrayBuffer)
    const exported = encodeMidi({ ...imported, tempo_bpm: 90 })
    const expectedTempo = [{ trackIndex: 0, tick: 0, data: [0xff, 0x51, 3, 0x0a, 0x2c, 0x2b] }]

    expect(imported.tempo_bpm).toBe(120)
    expect(midiEvents(exported).filter(isInitialTempo)).toEqual(expectedTempo)
    expect(parseMidi(exported.buffer as ArrayBuffer).tempo_bpm).toBe(90)
  })

  it.each([0, 1])('preserves initial meter details from source track %i when editing and round-tripping', meterTrackIndex => {
    const meter = [0, 0xff, 0x58, 4, 6, 3, 36, 16]
    const chunks = [
      track([...named('A'), ...(meterTrackIndex === 0 ? meter : []), 0, 0xff, 0x2f, 0]),
      track([...(meterTrackIndex === 1 ? meter : []), ...noteWithRelease('B', 480)]),
    ]
    const source = new Uint8Array([
      ...bytes('MThd'), ...be(6, 4), 0, 1, ...be(chunks.length, 2), ...be(480, 2), ...chunks.flat(),
    ])
    const imported = parseMidi(source.buffer as ArrayBuffer)
    const exported = encodeMidi({ ...imported, time_signature: '3/4' })
    const reopened = parseMidi(exported.buffer as ArrayBuffer)
    const expectedMeter = [{ trackIndex: 0, tick: 0, data: [0xff, 0x58, 4, 3, 2, 36, 16] }]

    expect(imported.time_signature).toBe('6/8')
    expect(midiEvents(encodeMidi(imported)).filter(isInitialMeter)).toEqual([
      { trackIndex: 0, tick: 0, data: [0xff, 0x58, 4, 6, 3, 36, 16] },
    ])
    expect(reopened.time_signature).toBe('3/4')
    expect(reopened.tracks).toEqual(imported.tracks)
    expect(midiEvents(exported).filter(isInitialMeter)).toEqual(expectedMeter)
    expect(midiEvents(encodeMidi(reopened)).filter(isInitialMeter)).toEqual(expectedMeter)
  })

  it('removes conflicting initial meters across tracks while preserving every other source event', () => {
    const chunks = [
      track([
        ...named('A'), 0, 0xff, 0x51, 3, 7, 0xa1, 0x20,
        0, 0xff, 0x58, 4, 6, 3, 24, 8,
        ...variableLength(1440), 0xff, 0x2f, 0,
      ]),
      track([
        ...named('B'), 0, 0xff, 0x58, 4, 7, 3, 24, 8,
        0, 0xf0, 3, 0x7d, 1, 0xf7,
        ...variableLength(960), 0xff, 0x58, 4, 5, 2, 24, 8,
        0, 0xff, 0x51, 3, 6, 0x1a, 0x80,
        ...variableLength(480), 0xff, 0x2f, 0,
      ]),
      track([
        ...named('C'), 0, 0xff, 0x58, 4, 4, 2, 24, 8,
        0, 0xc0, 11, 0, 0xb0, 7, 91,
        0, 0x90, 64, 90, ...variableLength(480), 0x80, 64, 0,
        ...variableLength(960), 0xff, 0x2f, 0,
      ]),
    ]
    const source = new Uint8Array([
      ...bytes('MThd'), ...be(6, 4), 0, 1, ...be(chunks.length, 2), ...be(480, 2), ...chunks.flat(),
    ])
    const imported = parseMidi(source.buffer as ArrayBuffer)
    const exported = encodeMidi({ ...imported, time_signature: '3/4' })
    const events = midiEvents(exported)

    expect(parseMidi(exported.buffer as ArrayBuffer).time_signature).toBe('3/4')
    expect(events.filter(isInitialMeter)).toEqual([
      { trackIndex: 0, tick: 0, data: [0xff, 0x58, 4, 3, 2, 24, 8] },
    ])
    expect(events.filter(event => !isInitialMeter(event) && !isEndOfTrack(event)))
      .toEqual(midiEvents(source).filter(event => !isInitialMeter(event) && !isEndOfTrack(event)))
  })

  it('adds a missing initial meter without changing format-0 source notes', () => {
    const chunk = track(noteWithRelease('A', 480))
    const source = new Uint8Array([
      ...bytes('MThd'), ...be(6, 4), 0, 0, 0, 1, ...be(480, 2), ...chunk,
    ])
    const imported = parseMidi(source.buffer as ArrayBuffer)
    const exported = encodeMidi({ ...imported, time_signature: '5/4' })
    const reopened = parseMidi(exported.buffer as ArrayBuffer)

    expect(new DataView(exported.buffer).getUint16(8)).toBe(0)
    expect(reopened.time_signature).toBe('5/4')
    expect(reopened.tracks).toEqual(imported.tracks)
    expect(midiEvents(exported).filter(isInitialMeter)).toEqual([
      { trackIndex: 0, tick: 0, data: [0xff, 0x58, 4, 5, 2, 24, 8] },
    ])
  })

  it('exports unmapped score tracks at their actual indexes without duplicating mapped tracks', () => {
    const source = twoTrackMidi(480, 480)
    const imported = parseMidi(source.buffer as ArrayBuffer)
    const mappedTrack = {
      ...imported.tracks[0],
      notes: [{ pitch: 62, start: 0, duration: 1, velocity: 90 }],
    }
    const addedTrack = {
      ...imported.tracks[0],
      name: 'Added',
      channel: 1,
      notes: [{ pitch: 72, start: 0, duration: 1, velocity: 80 }],
    }
    const scoreTrackSources: number[] = []
    const scoreTrackChannels: number[] = []
    scoreTrackSources[1] = 0
    scoreTrackChannels[1] = 0
    const score = {
      ...imported,
      tracks: [addedTrack, mappedTrack],
      midi_source: { ...imported.midi_source!, score_track_sources: scoreTrackSources, score_track_channels: scoreTrackChannels },
    }

    const exported = encodeMidi(score)
    const events = midiEvents(exported)
    const noteOns = events.filter(event => event.data[0] >> 4 === 0x9)

    expect(new DataView(exported.buffer).getUint16(8)).toBe(1)
    expect(new DataView(exported.buffer).getUint16(10)).toBe(3)
    expect(noteOns.map(event => [event.trackIndex, event.data[1]])).toEqual([[0, 62], [1, 64], [2, 72]])
    expect(events.filter(event => event.trackIndex === 1)).toEqual(
      midiEvents(source).filter(event => event.trackIndex === 1),
    )
  })
})
