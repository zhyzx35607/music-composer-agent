import { describe, expect, it } from 'vitest'
import { keyClasses } from '../../daw/analysis'
import { generateHarmonyVariants } from '../../daw/harmonyVariants'
import { demoScore, MAX_BEATS, type Note, type Score } from '../../daw/score'

function scoreWithNotes(notes: Note[], key = 'C major'): Score {
  const score = demoScore()
  return {
    ...score,
    key,
    tracks: score.tracks.map((track, index) => index === 0
      ? { ...track, notes: notes.map(note => ({ ...note })) }
      : track),
  }
}

const selectedNotes: Note[] = [
  { pitch: 60, start: 4, duration: 0.5, velocity: 90 },
  { pitch: 62, start: 4.5, duration: 1, velocity: 84 },
  { pitch: 64, start: 6, duration: 4, velocity: 78 },
  { pitch: 67, start: 8, duration: 0.5, velocity: 72 },
  { pitch: 69, start: 3.5, duration: 1, velocity: 68 },
]

describe('harmony variants', () => {
  it('selects note starts in the half-open range and preserves each selected note timing', () => {
    const variants = generateHarmonyVariants(scoreWithNotes(selectedNotes), 0, 4, 8)
    const expectedTiming = selectedNotes.slice(0, 3).map(({ start, duration, velocity }) => ({
      start,
      duration: Math.min(duration, 8 - start),
      velocity,
    }))

    expect(variants.length).toBeGreaterThan(0)
    expect(variants.length).toBeLessThanOrEqual(3)
    for (const variant of variants) {
      expect(variant.notes.map(({ start, duration, velocity }) => ({ start, duration, velocity })))
        .toEqual(expectedTiming)
    }
  })

  it('generates deterministic, distinct candidates whose notes stay in the declared key and MIDI range', () => {
    const score = scoreWithNotes(selectedNotes.slice(0, 3))
    const variants = generateHarmonyVariants(score, 0, 4, 8)
    const repeated = generateHarmonyVariants(score, 0, 4, 8)
    const classes = keyClasses(score.key)
    const signatures = variants.map(variant => variant.notes.map(note => note.pitch).join(','))

    expect(variants).toEqual(repeated)
    expect(new Set(signatures).size).toBe(signatures.length)
    for (const variant of variants) {
      expect(variant.notes.length).toBeGreaterThan(0)
      expect(variant.notes.every(note => Number.isInteger(note.pitch) && note.pitch >= 0 && note.pitch <= 127)).toBe(true)
      expect(variant.notes.every(note => classes?.has(note.pitch % 12))).toBe(true)
    }
  })

  it('keeps the source score and other candidate note arrays independent', () => {
    const score = scoreWithNotes(selectedNotes.slice(0, 3))
    const snapshot = structuredClone(score)
    const variants = generateHarmonyVariants(score, 0, 4, 8)

    expect(score).toEqual(snapshot)
    variants[0].notes[0].pitch = 12
    expect(score).toEqual(snapshot)
    expect(variants[1].notes[0].pitch).not.toBe(12)
  })

  it('keeps candidates in range when a source note is at the lowest MIDI pitch', () => {
    const variants = generateHarmonyVariants(scoreWithNotes([
      { pitch: 0, start: 1, duration: 1, velocity: 90 },
    ]), 0, 0, 2)
    expect(variants).toHaveLength(1)
    expect(variants[0].notes[0].pitch).toBeGreaterThan(0)
    expect(variants[0].notes[0].pitch).toBeLessThanOrEqual(127)
    expect(variants.every(variant => variant.notes.length > 0)).toBe(true)
  })

  it('returns no variants when the half-open range contains no note starts', () => {
    expect(generateHarmonyVariants(scoreWithNotes(selectedNotes), 0, 9, 10)).toEqual([])
  })

  it('returns no pitched harmony variants for a drum track', () => {
    const score = scoreWithNotes(selectedNotes)
    score.tracks[0] = { ...score.tracks[0], channel: 9, is_drum: true }

    expect(generateHarmonyVariants(score, 0, 4, 8)).toEqual([])
  })

  it('does not generate pitched harmony for MIDI channel 10 tracks', () => {
    const score = scoreWithNotes(selectedNotes)
    score.tracks[0] = { ...score.tracks[0], channel: 9, is_drum: false }

    expect(generateHarmonyVariants(score, 0, 4, 8)).toEqual([])
  })

  it.each([
    [-1, 4],
    [4, 4],
    [8, 4],
    [Number.NaN, 8],
    [4, Number.POSITIVE_INFINITY],
    [4, MAX_BEATS + 1],
  ])('rejects invalid beat range %j', (startBeat, endBeat) => {
    expect(() => generateHarmonyVariants(scoreWithNotes(selectedNotes), 0, startBeat, endBeat))
      .toThrow(/beat range/)
  })

  it.each([-1, 0.5, 99, Number.NaN])('rejects invalid source track index %s', sourceTrackIndex => {
    expect(() => generateHarmonyVariants(scoreWithNotes(selectedNotes), sourceTrackIndex, 4, 8))
      .toThrow(/valid track/)
  })
})
