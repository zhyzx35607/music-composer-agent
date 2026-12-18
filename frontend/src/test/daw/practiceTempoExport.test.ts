import { describe, expect, it } from 'vitest'
import { exportMidiAtTempo } from '../../daw/practiceTempoExport'

type Event = { tick: number; data: number[] }

const textBytes = (value: string) => Array.from(new TextEncoder().encode(value))
const be = (value: number, width: number) => Array.from({ length: width }, (_, index) =>
  (value >>> ((width - index - 1) * 8)) & 0xff)

function vlq(value: number) {
  const bytes = [value & 0x7f]
  while ((value >>>= 7)) bytes.unshift((value & 0x7f) | 0x80)
  return bytes
}

function event(tick: number, ...data: number[]): Event {
  return { tick, data }
}

function tempo(mpqn: number) {
  return [0xff, 0x51, 3, (mpqn >>> 16) & 0xff, (mpqn >>> 8) & 0xff, mpqn & 0xff]
}

function end(tick: number) {
  return event(tick, 0xff, 0x2f, 0)
}

function midiFile(tracks: Event[][], format = 1, division = 960) {
  const chunks = tracks.flatMap(track => {
    let previous = 0
    const body = track.flatMap(({ tick, data }) => {
      const result = [...vlq(tick - previous), ...data]
      previous = tick
      return result
    })
    return [...textBytes('MTrk'), ...be(body.length, 4), ...body]
  })
  return new Uint8Array([
    ...textBytes('MThd'), ...be(6, 4), ...be(format, 2), ...be(tracks.length, 2), ...be(division, 2), ...chunks,
  ])
}

function eventData(source: Uint8Array) {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength)
  let offset = 8 + view.getUint32(4)
  const tracks: number[][][] = []
  for (let trackIndex = 0; trackIndex < view.getUint16(10); trackIndex++) {
    const end = offset + 8 + view.getUint32(offset + 4)
    tracks.push([])
    let cursor = offset + 8
    let tick = 0
    let running = 0
    const readVlq = () => {
      let value = 0
      let byte = 0
      do {
        byte = source[cursor++]
        value = (value << 7) | (byte & 0x7f)
      } while (byte & 0x80)
      return value
    }
    while (cursor < end) {
      tick += readVlq()
      let status = source[cursor]
      if (status & 0x80) {
        cursor++
        if (status < 0xf0) running = status
        else running = 0
      } else status = running
      if (status === 0xff) {
        const type = source[cursor++]
        const length = readVlq()
        tracks[trackIndex].push([tick, status, type, ...vlq(length), ...source.slice(cursor, cursor + length)])
        cursor += length
      } else {
        const length = status === 0xf0 || status === 0xf7 ? readVlq() : (status >> 4 === 0xc || status >> 4 === 0xd ? 1 : 2)
        if (status === 0xf0 || status === 0xf7) cursor += length
        else cursor += length
        tracks[trackIndex].push([tick, status, ...source.slice(cursor - length, cursor)])
      }
    }
    offset = end
  }
  return tracks
}

describe('MIDI practice tempo export', () => {
  it('scales every Set Tempo event while preserving ticks, metadata, and source bytes', () => {
    const source = midiFile([
      [event(0, 0xff, 3, 3, ...textBytes('Cue')), event(0, ...tempo(500_000)), event(480, ...tempo(600_001)), end(960)],
      [event(0, 0x90, 60, 100), event(240, 0x80, 60, 0), end(480)],
    ])
    const original = source.slice()
    const output = exportMidiAtTempo(source.buffer, 0.5)
    const events = eventData(output)

    expect(events[0]).toEqual([
      [0, 0xff, 3, 3, ...textBytes('Cue')],
      [0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40],
      [480, 0xff, 0x51, 3, 0x12, 0x4f, 0x82],
      [960, 0xff, 0x2f, 0],
    ])
    expect(events[1]).toEqual([
      [0, 0x90, 60, 100], [240, 0x80, 60, 0], [480, 0xff, 0x2f, 0],
    ])
    expect(source).toEqual(original)
    expect(output.buffer).not.toBe(source.buffer)
  })

  it('inserts and scales the default tempo in the first track when no tempo exists', () => {
    const source = midiFile([
      [event(0, 0xff, 3, 4, ...textBytes('Lead')), end(960)],
      [event(120, 0x90, 64, 90), event(240, 0x80, 64, 0), end(480)],
    ])
    const output = exportMidiAtTempo(source.buffer, 1.25)
    const events = eventData(output)

    expect(events[0][0]).toEqual([0, 0xff, 0x51, 3, 0x06, 0x1a, 0x80])
    expect(events[0].slice(1)).toEqual([
      [0, 0xff, 3, 4, ...textBytes('Lead')], [960, 0xff, 0x2f, 0],
    ])
    expect(events[1]).toEqual([
      [120, 0x90, 64, 90], [240, 0x80, 64, 0], [480, 0xff, 0x2f, 0],
    ])
  })

  it('returns an unchanged copy when the tempo ratio is one', () => {
    const source = midiFile([[event(0, 0x90, 60, 100), end(480)]])
    const output = exportMidiAtTempo(source.buffer, 1)

    expect(output).toEqual(source)
    expect(output.buffer).not.toBe(source.buffer)
  })

  it('rejects tempo scaling for SMPTE-timed files', () => {
    const source = midiFile([[end(0)]], 0, 0xe728)

    expect(() => exportMidiAtTempo(source.buffer, 0.5)).toThrow(/SMPTE/i)
    expect(exportMidiAtTempo(source.buffer, 1)).toEqual(source)
  })

  it('rejects tracks without a terminal end-of-track event', () => {
    const source = midiFile([[event(0, 0x90, 60, 100)]])

    expect(() => exportMidiAtTempo(source.buffer, 1)).toThrow(/end-of-track/i)
  })

  it('scales the implicit default tempo before a later first tempo event', () => {
    const source = midiFile([
      [event(0, 0xff, 3, 4, ...textBytes('Lead')), end(960)],
      [event(480, ...tempo(600_000)), end(960)],
    ])
    const events = eventData(exportMidiAtTempo(source.buffer, 0.5))

    expect(events[0][0]).toEqual([0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40])
    expect(events[0].slice(1)).toEqual([
      [0, 0xff, 3, 4, ...textBytes('Lead')], [960, 0xff, 0x2f, 0],
    ])
    expect(events[1]).toEqual([
      [480, 0xff, 0x51, 3, 0x12, 0x4f, 0x80], [960, 0xff, 0x2f, 0],
    ])
  })

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])('rejects an invalid ratio %s', ratio => {
    expect(() => exportMidiAtTempo(midiFile([[end(0)]]).buffer, ratio)).toThrow(/ratio/i)
  })
})

