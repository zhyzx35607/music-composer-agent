import { describe, expect, it } from 'vitest'
import { encodeMidi, encodeMidiRange } from '../../daw/midi'
import { DRUM_ACCOMPANIMENT_GENERATOR } from '../../daw/drumAccompaniment'
import { parseMidi } from '../../daw/midiImport'
import { demoScore } from '../../daw/score'

const parsed = (data: Uint8Array) => parseMidi(data.buffer as ArrayBuffer)

function midiTrackEndTicks(data: Uint8Array): { division: number; endTicks: number[] } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const headerLength = view.getUint32(4)
  const trackCount = view.getUint16(10)
  const division = view.getUint16(12)
  let offset = 8 + headerLength
  const endTicks: number[] = []

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    const trackLength = view.getUint32(offset + 4)
    const trackEnd = offset + 8 + trackLength
    const cursor = { value: offset + 8 }
    let tick = 0
    let endTick = -1

    while (cursor.value < trackEnd) {
      let delta = 0
      let byte: number
      do {
        byte = view.getUint8(cursor.value++)
        delta = (delta << 7) | (byte & 0x7f)
      } while (byte & 0x80)
      tick += delta

      const status = view.getUint8(cursor.value++)
      if (status === 0xff) {
        const type = view.getUint8(cursor.value++)
        let size = 0
        do {
          byte = view.getUint8(cursor.value++)
          size = (size << 7) | (byte & 0x7f)
        } while (byte & 0x80)
        if (type === 0x2f) {
          endTick = tick
          break
        }
        cursor.value += size
      } else {
        cursor.value += (status >> 4) === 0xc || (status >> 4) === 0xd ? 1 : 2
      }
    }

    endTicks.push(endTick)
    offset = trackEnd
  }

  return { division, endTicks }
}

describe('MIDI bar-range export', () => {
  it('shifts inclusive bars to zero, clips boundary notes, and retains tracks and instruments', () => {
    const score = demoScore()
    score.time_signature = '3/4'
    score.tempo_bpm = 137
    score.total_beats = 9
    score.tracks = [
      {
        ...score.tracks[0], name: 'Lead', program: 40, channel: 2, is_drum: false,
        notes: [
          { pitch: 57, start: 2.5, duration: 1, velocity: 91 },
          { pitch: 60, start: 3.5, duration: 0.5, velocity: 83 },
          { pitch: 64, start: 5.75, duration: 0.5, velocity: 70 },
          { pitch: 67, start: 6, duration: 1, velocity: 80 },
        ],
      },
      {
        ...score.tracks[1], name: 'Drum accompaniment', program: 0, channel: 9, is_drum: true,
        generated_by: DRUM_ACCOMPANIMENT_GENERATOR,
        notes: [
          { pitch: 36, start: 1, duration: 0.25, velocity: 100 },
          { pitch: 38, start: 2.75, duration: 0.5, velocity: 90 },
          { pitch: 42, start: 5.5, duration: 1, velocity: 75 },
        ],
      },
    ]
    const imported = parsed(encodeMidi(score))
    const original = structuredClone(imported)
    const midi = encodeMidiRange(imported, { startBar: 2, endBar: 2 })
    const exported = parsed(midi)

    expect(exported.tempo_bpm).toBe(137)
    expect(exported.time_signature).toBe('3/4')
    const { division, endTicks } = midiTrackEndTicks(midi)
    expect(endTicks).toEqual([3 * division, 3 * division, 3 * division])
    expect(exported.tracks).toHaveLength(2)
    expect(exported.tracks.map(track => [track.name, track.program, track.channel, track.is_drum])).toEqual([
      ['Lead', 40, 2, false], ['Drum accompaniment', 0, 9, true],
    ])
    expect(exported.tracks[0].notes.map(({ pitch, start, duration }) => [pitch, start, duration])).toEqual([
      [57, 0, 0.5], [60, 0.5, 0.5], [64, 2.75, 0.25],
    ])
    expect(exported.tracks[1].notes.map(({ pitch, start, duration }) => [pitch, start, duration])).toEqual([
      [38, 0, 0.25], [42, 2.5, 0.5],
    ])
    expect(exported.tracks[1].generated_by).toBe(DRUM_ACCOMPANIMENT_GENERATOR)
    expect(imported).toEqual(original)
  })

  it('exports the first and last bars with cross-boundary notes clipped to three beats', () => {
    const score = demoScore()
    score.time_signature = '3/4'
    score.total_beats = 9
    score.tracks = [
      {
        ...score.tracks[0],
        notes: [
          { pitch: 57, start: 0, duration: 0.5, velocity: 90 },
          { pitch: 60, start: 2.5, duration: 1, velocity: 80 },
          { pitch: 64, start: 5.5, duration: 1, velocity: 70 },
          { pitch: 67, start: 8.5, duration: 1, velocity: 75 },
        ],
      },
    ]
    const original = structuredClone(score)

    const firstBar = encodeMidiRange(score, { startBar: 1, endBar: 1 })
    const lastBar = encodeMidiRange(score, { startBar: 3, endBar: 3 })
    const firstExport = parsed(firstBar)
    const lastExport = parsed(lastBar)

    expect(firstExport.tracks[0].notes.map(({ pitch, start, duration }) => [pitch, start, duration])).toEqual([
      [57, 0, 0.5], [60, 2.5, 0.5],
    ])
    expect(lastExport.tracks[0].notes.map(({ pitch, start, duration }) => [pitch, start, duration])).toEqual([
      [64, 0, 0.5], [67, 2.5, 0.5],
    ])
    for (const midi of [firstBar, lastBar]) {
      const { division, endTicks } = midiTrackEndTicks(midi)
      expect(endTicks).toEqual([3 * division, 3 * division])
    }
    expect(score).toEqual(original)
  })
})
