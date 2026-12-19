import { describe, expect, it } from 'vitest'
import { buildPracticeExcerpt, practiceExcerptBars } from '../../daw/practiceExcerpt'
import { encodeMidi } from '../../daw/midi'
import { demoScore } from '../../daw/score'
import { parseMidi } from '../../daw/midiImport'

describe('practice excerpt', () => {
  it('clips boundary notes, repeats the selected track, and leaves the requested rest', () => {
    const score = demoScore()
    score.time_signature = '3/4'
    score.tempo_bpm = 137
    score.total_beats = 12
    score.tracks = score.tracks.map((track, index) => ({
      ...track,
      program: index === 0 ? 40 : track.program,
      notes: index === 0 ? [
        { pitch: 60, start: 2.5, duration: 1.5, velocity: 91 },
        { pitch: 64, start: 5.5, duration: 2, velocity: 73 },
        { pitch: 67, start: 6, duration: 0.5, velocity: 70 },
      ] : track.notes,
    }))
    const originalNotes = structuredClone(score.tracks[0].notes)
    const options = { startBar: 2, endBar: 2, trackIndexes: [0], repeatCount: 2, restBars: 1 }

    const excerpt = buildPracticeExcerpt(score, options)
    const exported = parseMidi(encodeMidi(excerpt).buffer as ArrayBuffer)

    expect(practiceExcerptBars(options)).toBe(3)
    expect(excerpt.total_beats).toBe(9)
    expect(excerpt.duration_seconds).toBeCloseTo(9 * 60 / 137)
    expect(excerpt.time_signature).toBe('3/4')
    expect(excerpt.tempo_bpm).toBe(137)
    expect(excerpt.tracks).toHaveLength(1)
    expect(excerpt.tracks[0]).toMatchObject({ program: 40, channel: score.tracks[0].channel })
    expect(excerpt.tracks[0].notes.map(({ pitch, start, duration }) => [pitch, start, duration])).toEqual([
      [60, 0, 1], [64, 2.5, 0.5],
      [60, 6, 1], [64, 8.5, 0.5],
    ])
    expect(exported.time_signature).toBe('3/4')
    expect(exported.tempo_bpm).toBe(137)
    expect(exported.tracks).toHaveLength(1)
    expect(exported.tracks[0].program).toBe(40)
    expect(exported.tracks[0].notes.map(({ pitch, start, duration }) => [pitch, start, duration])).toEqual([
      [60, 0, 1], [64, 2.5, 0.5],
      [60, 6, 1], [64, 8.5, 0.5],
    ])
    expect(score.tracks[0].notes).toEqual(originalNotes)
  })

  it('rejects invalid ranges, track selections, and output lengths', () => {
    const score = demoScore()
    expect(() => buildPracticeExcerpt(score, {
      startBar: 0, endBar: 1, trackIndexes: [0], repeatCount: 2, restBars: 0,
    })).toThrow()
    expect(() => buildPracticeExcerpt(score, {
      startBar: 1, endBar: 1, trackIndexes: [], repeatCount: 2, restBars: 0,
    })).toThrow()
    expect(() => buildPracticeExcerpt(score, {
      startBar: 1, endBar: 8, trackIndexes: [0], repeatCount: 27, restBars: 0,
    })).toThrow()
  })

  it('rejects a selected range with no notes on the selected tracks', () => {
    const score = demoScore()
    score.tracks[0].notes = [{ pitch: 60, start: 4, duration: 1, velocity: 90 }]

    expect(() => buildPracticeExcerpt(score, {
      startBar: 1, endBar: 1, trackIndexes: [0], repeatCount: 1, restBars: 0,
    })).toThrow('所选轨道在该范围内没有音符，请调整范围或轨道。')
  })
})
