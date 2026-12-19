import { describe, expect, it } from 'vitest'
import {
  exportSelectedMidiMeasureExcerpt,
  exportSelectedMidiTracks,
  inspectMidiMeasureCount,
  inspectMidiTracks,
} from '../../daw/selectedTrackMidi'

type TimedEvent = { tick: number; data: number[] }
type DecodedMidi = { format: number; division: number; tracks: TimedEvent[][] }

const textBytes = (text: string) => Array.from(new TextEncoder().encode(text))
const bigEndian = (value: number, width: number) => Array.from({ length: width }, (_, index) =>
  (value >>> ((width - index - 1) * 8)) & 0xff)

function variableLength(value: number) {
  const result = [value & 0x7f]
  while ((value >>>= 7)) result.unshift((value & 0x7f) | 0x80)
  return result
}

const event = (tick: number, ...data: number[]): TimedEvent => ({ tick, data })
const textEvent = (type: number, value: string) => {
  const payload = textBytes(value)
  return [0xff, type, ...variableLength(payload.length), ...payload]
}
const endEvent = (tick = 2880) => event(tick, 0xff, 0x2f, 0)

function midiFile(format: 0 | 1, tracks: TimedEvent[][], division = 960) {
  const chunks = tracks.flatMap(events => {
    let previousTick = 0
    const body = events.flatMap(({ tick, data }) => {
      const encoded = [...variableLength(tick - previousTick), ...data]
      previousTick = tick
      return encoded
    })
    return [...textBytes('MTrk'), ...bigEndian(body.length, 4), ...body]
  })
  return new Uint8Array([
    ...textBytes('MThd'), ...bigEndian(6, 4), ...bigEndian(format, 2),
    ...bigEndian(tracks.length, 2), ...bigEndian(division, 2), ...chunks,
  ])
}

function decodeMidi(source: Uint8Array): DecodedMidi {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength)
  const tracks: TimedEvent[][] = []
  expect(new TextDecoder().decode(source.subarray(0, 4))).toBe('MThd')
  let offset = 8 + view.getUint32(4)
  for (let trackIndex = 0; trackIndex < view.getUint16(10); trackIndex++) {
    expect(new TextDecoder().decode(source.subarray(offset, offset + 4))).toBe('MTrk')
    let cursor = offset + 8
    const end = cursor + view.getUint32(offset + 4)
    const events: TimedEvent[] = []
    let tick = 0
    let runningStatus = 0
    const readVariable = () => {
      let value = 0
      let next: number
      do {
        if (cursor >= end) throw new Error('Truncated test MIDI event')
        next = source[cursor++]
        value = (value << 7) | (next & 0x7f)
      } while (next & 0x80)
      return value
    }
    while (cursor < end) {
      tick += readVariable()
      let status = source[cursor]
      if (status & 0x80) {
        cursor++
        runningStatus = status < 0xf0 ? status : 0
      } else {
        if (!runningStatus) throw new Error('Missing running status in exported MIDI')
        status = runningStatus
      }
      let data: number[]
      if (status === 0xff) {
        const type = source[cursor++]
        const size = readVariable()
        data = [status, type, ...variableLength(size), ...source.subarray(cursor, cursor + size)]
        cursor += size
      } else if (status === 0xf0 || status === 0xf7) {
        const size = readVariable()
        data = [status, ...variableLength(size), ...source.subarray(cursor, cursor + size)]
        cursor += size
      } else {
        const size = status >> 4 === 0xc || status >> 4 === 0xd ? 1 : 2
        data = [status, ...source.subarray(cursor, cursor + size)]
        cursor += size
      }
      events.push({ tick, data })
    }
    expect(cursor).toBe(end)
    expect(events.at(-1)?.data).toEqual([0xff, 0x2f, 0])
    tracks.push(events)
    offset = end
  }
  expect(offset).toBe(source.byteLength)
  return { format: view.getUint16(8), division: view.getUint16(12), tracks }
}

const conductor = [
  event(0, ...textEvent(3, '指挥轨')),
  event(0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20),
  event(0, 0xff, 0x58, 4, 4, 2, 24, 8),
  event(0, 0xff, 0x59, 2, 0, 0),
  event(0, 0xf0, 5, 0x7e, 0x7f, 0x09, 0x01, 0xf7),
  event(720, 0xff, 0x51, 3, 0x06, 0x1a, 0x80),
  event(1440, 0xff, 0x58, 4, 3, 2, 36, 8),
  endEvent(),
]
const melody = [
  event(0, ...textEvent(3, '主旋律')),
  event(0, 0xc0, 73),
  event(0, 0xb0, 7, 100),
  event(0, 0x90, 76, 91),
  event(240, 0x80, 76, 45),
  endEvent(),
]
const accompaniment = [
  event(0, ...textEvent(3, '钢琴伴奏')),
  event(0, ...textEvent(4, 'Grand Piano')),
  event(0, 0xc2, 0),
  event(0, 0xb2, 0, 0),
  event(0, 0xb2, 32, 0),
  event(0, 0xb2, 7, 87),
  event(60, 0x92, 48, 73),
  event(120, 0xa2, 48, 55),
  event(180, 0xd2, 61),
  event(210, 0xe2, 0x21, 0x45),
  event(300, 0xb2, 64, 127),
  event(540, 0x82, 48, 37),
  event(600, 0xc2, 4),
  event(600, 0x92, 52, 96),
  event(960, 52, 0),
  event(1000, 0xb2, 64, 0),
  endEvent(),
]
const drums = [
  event(0, ...textEvent(3, '鼓组')),
  event(0, 0xc9, 8),
  event(120, 0x99, 36, 113),
  event(180, 0x89, 36, 0),
  event(480, 0x99, 42, 63),
  event(540, 42, 0),
  endEvent(),
]

const fixture = () => midiFile(1, [conductor, melody, accompaniment, drums])
const isChannelEvent = ({ data }: TimedEvent) => data[0] >= 0x80 && data[0] < 0xf0
const isGlobalEvent = ({ data }: TimedEvent) => data[0] === 0xff && [0x51, 0x54, 0x58, 0x59].includes(data[1])
const channelEvents = (midi: DecodedMidi) => midi.tracks.flat().filter(isChannelEvent)
const globalEvents = (midi: DecodedMidi) => midi.tracks.flat().filter(isGlobalEvent)

describe('原始 MIDI 声部选择导出', () => {
  it('inspects physical track names, instruments, note counts and original channel/program metadata', () => {
    const tracks = inspectMidiTracks(fixture().buffer)

    expect(tracks).toMatchObject([
      { index: 0, name: '指挥轨', noteCount: 0, channels: [], programs: [], isDrum: false, isConductor: true },
      { index: 1, name: '主旋律', noteCount: 1, channels: [0], programs: [73], isDrum: false, minPitch: 76, maxPitch: 76, isConductor: false },
      { index: 2, name: '钢琴伴奏', noteCount: 2, channels: [2], programs: [0, 4], isDrum: false, minPitch: 48, maxPitch: 52, isConductor: false },
      { index: 3, name: '鼓组', noteCount: 2, channels: [9], programs: [8], isDrum: true, minPitch: 36, maxPitch: 42, isConductor: false },
    ])
    expect(tracks[1].instrument).toContain('长笛')
    expect(tracks[2].instrument).toBe('Grand Piano')
    expect(tracks[3].instrument).toContain('鼓')
  })

  it('keeps every physical track and event when exporting selected tracks without transposition', () => {
    const source = fixture()
    const original = decodeMidi(source)
    const exported = exportSelectedMidiTracks(source.buffer, [2, 3])
    const reopened = decodeMidi(exported)

    expect(reopened).toEqual(original)
    expect(exported).toEqual(source)
    expect(channelEvents(reopened)).toEqual(channelEvents(original))
    expect(globalEvents(reopened)).toEqual(globalEvents(original))
  })

  it.each([2, 3])('preserves unselected tracks when selecting original music track %i', trackIndex => {
    const source = fixture()
    const original = decodeMidi(source)
    const exported = decodeMidi(exportSelectedMidiTracks(source.buffer, [trackIndex]))

    expect(exported.tracks).toEqual(original.tracks)
    expect(inspectMidiTracks(exportSelectedMidiTracks(source.buffer, [trackIndex]).buffer))
      .toEqual(inspectMidiTracks(source.buffer))
  })

  it('returns independent output buffers and leaves source bytes untouched for inspection, partial and all-track exports', () => {
    const source = fixture()
    const original = source.slice()

    inspectMidiTracks(source.buffer)
    const partial = exportSelectedMidiTracks(source.buffer, [2, 3])
    const complete = exportSelectedMidiTracks(source.buffer, [1, 2, 3], 0)

    expect(partial).toEqual(original)
    expect(complete).toEqual(original)
    expect(source).toEqual(original)
    expect(partial.buffer).not.toBe(source.buffer)
    expect(complete.buffer).not.toBe(source.buffer)
    partial[14] ^= 0xff
    complete[14] ^= 0xff
    expect(source).toEqual(original)
    expect(exportSelectedMidiTracks(source.buffer, [1, 2, 3])).toEqual(original)
  })

  it('transposes selected note-on and note-off events while preserving other event data', () => {
    const source = fixture()
    const original = decodeMidi(source)
    const exported = decodeMidi(exportSelectedMidiTracks(source.buffer, [1], 5))

    expect(exported.tracks).toHaveLength(original.tracks.length)
    expect(exported.tracks[0]).toEqual(original.tracks[0])
    expect(exported.tracks[1]).toEqual([
      ...original.tracks[1].slice(0, 3),
      event(0, 0x90, 81, 91),
      event(240, 0x80, 81, 45),
      ...original.tracks[1].slice(5),
    ])
    expect(exported.tracks[2]).toEqual(original.tracks[2])
    expect(exported.tracks[3]).toEqual(original.tracks[3])
    expect(source).toEqual(fixture())
  })

  it('preserves drum pitches while reporting the drum channel and pitch range', () => {
    const source = fixture()
    const original = decodeMidi(source)
    const exported = decodeMidi(exportSelectedMidiTracks(source.buffer, [3], -12))

    expect(exported.tracks).toHaveLength(original.tracks.length)
    expect(exported.tracks[3]).toEqual(original.tracks[3])
    expect(exported.tracks.slice(0, 3)).toEqual(original.tracks.slice(0, 3))
    expect(inspectMidiTracks(source.buffer)[3]).toMatchObject({
      isDrum: true,
      minPitch: 36,
      maxPitch: 42,
    })
  })

  it('rejects invalid transpose values and out-of-range pitches without changing the source buffer', () => {
    const source = fixture()
    const original = source.slice()

    expect(() => exportSelectedMidiTracks(source.buffer, [1], 1.5)).toThrow(/移调半音数/)
    expect(() => exportSelectedMidiTracks(source.buffer, [1], 128)).toThrow(/移调半音数/)
    expect(() => exportSelectedMidiTracks(source.buffer, [1], 52)).toThrow(/超出 MIDI 音高范围/)
    expect(source).toEqual(original)
  })

  it('leaves every event in an unchecked melody intact', () => {
    const timedMelody = [
      event(0, ...textEvent(3, '携带速度信息的旋律')),
      event(0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20),
      event(0, 0xff, 0x58, 4, 6, 3, 36, 8),
      event(0, 0xff, 0x59, 2, 2, 0),
      event(0, 0xc0, 73),
      event(0, 0xb0, 7, 100),
      event(60, 0x90, 76, 91),
      event(240, 0x80, 76, 45),
      event(480, 0xff, 0x51, 3, 0x06, 0x1a, 0x80),
      event(720, 0xff, 0x58, 4, 3, 2, 24, 8),
      endEvent(),
    ]
    const source = midiFile(1, [timedMelody, accompaniment])
    const original = decodeMidi(source)
    const reopened = decodeMidi(exportSelectedMidiTracks(source.buffer, [1]))

    expect(reopened).toEqual(original)
  })

  it('exports inclusive measure ranges with clipped notes and the active tempo and meter', () => {
    const source = midiFile(1, [
      [
        event(0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20),
        event(0, 0xff, 0x58, 4, 6, 3, 24, 8),
        event(720, 0xff, 0x51, 3, 0x06, 0x1a, 0x80),
        endEvent(4800),
      ],
      [
        event(0, ...textEvent(3, '主旋律')),
        event(0, 0xc0, 73),
        event(1200, 0x90, 60, 91),
        event(1680, 0x80, 60, 0),
        event(2700, 0x90, 64, 78),
        event(4500, 0x80, 64, 0),
        endEvent(4800),
      ],
    ], 480)

    expect(inspectMidiMeasureCount(source.buffer)).toBe(4)
    const exported = decodeMidi(exportSelectedMidiMeasureExcerpt(source.buffer, [1], 2, 3))

    expect(exported).toMatchObject({ format: 1, division: 480 })
    expect(exported.tracks).toHaveLength(2)
    expect(exported.tracks.map(track => track.at(-1)?.tick)).toEqual([2880, 2880])
    expect(globalEvents(exported)).toEqual([
      event(0, 0xff, 0x58, 4, 6, 3, 24, 8),
      event(0, 0xff, 0x51, 3, 0x06, 0x1a, 0x80),
    ])
    expect(exported.tracks[1].filter(({ data }) => [0x80, 0x90].includes(data[0] & 0xf0)))
      .toEqual([
        event(0, 0x90, 60, 91),
        event(240, 0x80, 60, 0),
        event(1260, 0x90, 64, 78),
        event(2880, 0x80, 64, 0),
      ])
    const transposed = decodeMidi(exportSelectedMidiMeasureExcerpt(source.buffer, [1], 2, 3, 2))
    expect(transposed.tracks[1].filter(({ data }) => [0x80, 0x90].includes(data[0] & 0xf0)))
      .toEqual([
        event(0, 0x90, 62, 91),
        event(240, 0x80, 62, 0),
        event(1260, 0x90, 66, 78),
        event(2880, 0x80, 66, 0),
      ])
    expect(() => exportSelectedMidiMeasureExcerpt(source.buffer, [1], 2, 3, 64)).toThrow(/主旋律/)
    expect(() => exportSelectedMidiMeasureExcerpt(source.buffer, [1], 0, 2)).toThrow(/小节范围无效/)
  })

  it('存在独立指挥轨时保留未选旋律中的全部时序变化和独立控制轨', () => {
    const timedMelody = [
      event(0, ...textEvent(3, '携带分散时序的旋律')),
      event(0, 0xff, 0x54, 5, 0x20, 1, 2, 3, 4),
      event(0, 0xc0, 73),
      event(60, 0x90, 76, 91),
      event(240, 0x80, 76, 45),
      event(720, 0xff, 0x51, 3, 0x09, 0x27, 0xc0),
      event(720, 0xff, 0x58, 4, 7, 3, 36, 8),
      event(1440, 0xff, 0x59, 2, 0xff, 0),
      endEvent(),
    ]
    const controlTrack = [
      event(0, ...textEvent(3, '独立表情控制')),
      event(0, 0xc2, 0),
      event(480, 0xb2, 11, 96),
      event(960, 0xe2, 0, 64),
      endEvent(),
    ]
    const source = midiFile(1, [conductor, timedMelody, accompaniment, controlTrack])
    const original = decodeMidi(source)
    const reopened = decodeMidi(exportSelectedMidiTracks(source.buffer, [2]))

    expect(reopened.tracks).toEqual(original.tracks)
    expect(globalEvents(reopened)).toEqual(globalEvents(original))
    expect(channelEvents(reopened)).toEqual(channelEvents(original))
    expect(inspectMidiTracks(source.buffer)[3]).toMatchObject({
      name: '独立表情控制', noteCount: 0, channels: [2], isConductor: true,
    })
  })

  it('preserves unselected music-track notes, controls, SysEx and end time', () => {
    const controlEvents = [
      event(0, 0xb2, 0, 0),
      event(0, 0xb2, 32, 0),
      event(0, 0xc2, 4),
      event(60, 0xb2, 7, 87),
      event(180, 0xb2, 64, 127),
      event(240, 0xa2, 48, 55),
      event(300, 0xd2, 61),
      event(360, 0xe2, 0x21, 0x45),
      event(960, 0xb2, 64, 0),
    ]
    const removedTrack = [
      event(0, ...textEvent(3, '携带伴奏控制的旋律')),
      event(0, 0xf0, 5, 0x7e, 0x7f, 0x09, 0x01, 0xf7),
      ...controlEvents,
      event(0, 0xc0, 73),
      event(0, 0xb0, 7, 100),
      event(0, 0x90, 76, 91),
      event(120, 0x80, 76, 45),
      event(420, 0xb0, 64, 127),
      event(450, 0xb1, 7, 43),
      event(480, 0xf7, 3, 0x7d, 0, 0xf7),
      event(600, 0x90, 80, 64),
      event(720, 0x90, 80, 0),
      endEvent(),
    ].sort((first, second) => first.tick - second.tick)
    const retainedTrack = [
      event(0, ...textEvent(3, '共享通道伴奏')),
      event(60, 0x92, 48, 73),
      event(540, 0x82, 48, 37),
      endEvent(),
    ]
    const source = midiFile(1, [conductor, removedTrack, retainedTrack])
    const original = decodeMidi(source)
    const reopened = decodeMidi(exportSelectedMidiTracks(source.buffer, [2]))

    expect(reopened.tracks).toEqual(original.tracks)
    expect(reopened.tracks[1]).toEqual(original.tracks[1])
    expect(inspectMidiTracks(exportSelectedMidiTracks(source.buffer, [2]).buffer))
      .toEqual(inspectMidiTracks(source.buffer))
  })

  it.each([0, 1] as const)('preserves a single physical format-%i track with multiple channels and its original division', format => {
    const source = midiFile(format, [[
      event(0, ...textEvent(3, '同一原轨中的钢琴与鼓')),
      event(0, 0xff, 0x51, 3, 0x09, 0x27, 0xc0),
      event(0, 0xff, 0x58, 4, 5, 2, 24, 8),
      event(0, 0xc2, 0),
      event(0, 0xc9, 0),
      event(15, 0x92, 48, 79),
      event(30, 0x99, 36, 108),
      event(120, 0x89, 36, 3),
      event(480, 0x82, 48, 26),
      endEvent(960),
    ]], 480)

    expect(inspectMidiTracks(source.buffer)).toMatchObject([
      { index: 0, name: '同一原轨中的钢琴与鼓', noteCount: 2, channels: [2, 9], isConductor: false },
    ])
    const exported = exportSelectedMidiTracks(source.buffer, [0])
    expect(exported).toEqual(source)
    expect(decodeMidi(exported)).toEqual(decodeMidi(source))
  })

  it('rejects empty, conductor-only and invalid selections instead of emitting a misleading accompaniment file', () => {
    const source = fixture()

    expect(() => exportSelectedMidiTracks(source.buffer, [])).toThrow(/至少.*音符/)
    expect(() => exportSelectedMidiTracks(source.buffer, [0])).toThrow(/至少.*音符/)
    for (const invalidIndex of [-1, 4, 1.5, Number.NaN]) {
      expect(() => exportSelectedMidiTracks(source.buffer, [2, invalidIndex])).toThrow(/轨道无效/)
    }
  })

  it('rejects multiple-track format-0 headers and truncated source tracks before exporting', () => {
    const invalidFormatZero = midiFile(0, [conductor, accompaniment])
    const truncated = fixture().slice(0, -1)

    expect(() => inspectMidiTracks(invalidFormatZero.buffer)).toThrow(/轨道/)
    expect(() => exportSelectedMidiTracks(invalidFormatZero.buffer, [1])).toThrow(/轨道/)
    expect(() => inspectMidiTracks(truncated.buffer)).toThrow(/不完整/)
    expect(() => exportSelectedMidiTracks(truncated.buffer, [2])).toThrow(/不完整/)
  })
})
