import { describe, expect, it } from 'vitest'
import { encodeMidi } from '../../daw/midi'
import { parseMidi } from '../../daw/midiImport'
import { demoScore, MAX_BEATS, type Note, type Score } from '../../daw/score'
import {
  applyVariationPreview,
  createVariations,
  createVariationPreview,
  type BeatRange,
  type VariationId,
  type VariationSettings,
} from '../../daw/variations'

const settings: VariationSettings = { transpose: 2, swing: 70, simplifyGrid: 0.5 }
const range: BeatRange = { startBeat: 4, endBeat: 8 }
const originalNotes: Note[] = [
  { pitch: 55, start: 0, duration: 1, velocity: 80 },
  { pitch: 72, start: 2, duration: 8, velocity: 90 },
  { pitch: 57, start: 3, duration: 1, velocity: 81 },
  { pitch: 60, start: 3.5, duration: 1.5, velocity: 82 },
  { pitch: 62, start: 4.5, duration: 0.25, velocity: 83 },
  { pitch: 64, start: 6.2, duration: 0.2, velocity: 84 },
  { pitch: 67, start: 7.5, duration: 1.5, velocity: 85 },
  { pitch: 69, start: 8, duration: 0.5, velocity: 86 },
  { pitch: 71, start: 10, duration: 1, velocity: 87 },
]

function scoreWithNotes(notes = originalNotes): Score {
  const score = demoScore()
  return {
    ...score,
    tracks: score.tracks.map((track, index) => index === 0
      ? { ...track, notes: notes.map(note => ({ ...note })) }
      : track),
  }
}

describe('section variation previews', () => {
  it('transposes every overlapping note and clips both boundaries', () => {
    const score = scoreWithNotes()
    const preview = createVariationPreview(score, 0, range, 'transpose', settings)

    expect(preview).toHaveLength(5)
    expect(preview).toContainEqual({ pitch: 62, start: 4, duration: 1, velocity: 82 })
    expect(preview).toContainEqual({ pitch: 74, start: 4, duration: 4, velocity: 90 })
    expect(preview).toContainEqual({ pitch: 69, start: 7.5, duration: 0.5, velocity: 85 })
    expect(preview.map(note => note.pitch)).toEqual([62, 74, 64, 66, 69])
  })

  it('preserves exact timing for notes fully inside the selected range', () => {
    const note = { pitch: 60, start: 25 / 6, duration: 5 / 12, velocity: 91 }
    const preview = createVariationPreview(scoreWithNotes([note]), 0, range, 'transpose', settings)

    expect(preview).toEqual([{ ...note, pitch: 62 }])
  })

  it('creates real swing and simplified rhythm changes within the range', () => {
    const score = scoreWithNotes()
    const swung = createVariationPreview(score, 0, range, 'swing', settings)
    const simplified = createVariationPreview(score, 0, range, 'simplify', settings)

    expect(swung.find(note => note.pitch === 62)).toMatchObject({ start: 4.7, duration: 0.25, velocity: 83 })
    expect(swung.find(note => note.pitch === 67)?.start).toBeCloseTo(7.7)
    expect(swung.find(note => note.pitch === 67)?.duration).toBeCloseTo(0.3)
    expect(simplified.find(note => note.pitch === 64)).toMatchObject({ start: 6, duration: 0.5, velocity: 84 })
    expect(simplified.find(note => note.pitch === 62)?.duration).toBe(0.5)
    for (const note of [...swung, ...simplified]) {
      expect(note.start).toBeGreaterThanOrEqual(range.startBeat)
      expect(note.start + note.duration).toBeLessThanOrEqual(range.endBeat)
      expect(note.duration).toBeGreaterThan(0)
    }
  })

  it('does not mutate or alias source notes while generating candidates', () => {
    const score = scoreWithNotes()
    const snapshot = structuredClone(score)
    const previews = (['transpose', 'swing', 'simplify'] as VariationId[])
      .map(id => createVariationPreview(score, 0, range, id, settings))

    expect(score).toEqual(snapshot)
    previews[0][0].pitch = 12
    expect(score).toEqual(snapshot)
    expect(previews[1][0].pitch).not.toBe(12)
  })

  it.each(['swing', 'simplify'] as VariationId[])('keeps %s notes positive when a short range cannot fit the shift', id => {
    const score = scoreWithNotes([{ pitch: 60, start: 4.5, duration: 0.5, velocity: 91 }])
    const shortRange = { startBeat: 4.5, endBeat: 4.6 }
    const preview = createVariationPreview(score, 0, shortRange, id, { ...settings, simplifyGrid: 1 })

    expect(preview).toHaveLength(1)
    expect(preview[0].start).toBe(4.5)
    expect(preview[0].duration).toBeCloseTo(0.1)
    expect(() => applyVariationPreview(score, 0, shortRange, preview)).not.toThrow()
  })

  it('supports fractional boundaries and rejects transposition beyond the MIDI pitch range', () => {
    const score = scoreWithNotes([{ pitch: 127, start: 4, duration: 2, velocity: 91 }])
    const fractionalRange = { startBeat: 4.25, endBeat: 5.125 }

    expect(() => createVariationPreview(score, 0, fractionalRange, 'transpose', settings))
      .toThrow(/目标音高 129 超出 MIDI 音高范围/)
    const preview = createVariationPreview(score, 0, fractionalRange, 'transpose', { ...settings, transpose: 0 })
    expect(preview).toEqual([{ pitch: 127, start: 4.25, duration: 0.875, velocity: 91 }])
    expect(applyVariationPreview(score, 0, fractionalRange, preview).tracks[0].notes).toEqual([
      { pitch: 127, start: 4, duration: 0.25, velocity: 91 },
      ...preview,
      { pitch: 127, start: 5.125, duration: 0.875, velocity: 91 },
    ])
  })

  it('rejects transposition below MIDI pitch 0 without modifying the source score', () => {
    const score = scoreWithNotes([{ pitch: 0, start: 4.5, duration: 0.5, velocity: 91 }])
    const snapshot = structuredClone(score)

    expect(() => createVariationPreview(score, 0, range, 'transpose', { ...settings, transpose: -1 }))
      .toThrow(/目标音高 -1 超出 MIDI 音高范围/)
    expect(score).toEqual(snapshot)
  })

  it('rejects empty tracks and ranges without overlapping notes', () => {
    expect(() => createVariationPreview(scoreWithNotes([]), 0, range, 'transpose', settings)).toThrow(/contains notes/)
    expect(() => createVariationPreview(scoreWithNotes(), 0, { startBeat: 16, endBeat: 20 }, 'transpose', settings))
      .toThrow(/contains notes/)
  })
})

describe('applying a section variation', () => {
  it('preserves all outside material, including both tails of a spanning note', () => {
    const score = scoreWithNotes()
    const snapshot = structuredClone(score)
    const preview = createVariationPreview(score, 0, range, 'transpose', settings)
    const applied = applyVariationPreview(score, 0, range, preview)
    const outside = applied.tracks[0].notes.filter(note => note.start < 4 || note.start >= 8)

    expect(outside).toEqual([
      originalNotes[0],
      { ...originalNotes[1], duration: 2 },
      originalNotes[2],
      { ...originalNotes[3], duration: 0.5 },
      { ...originalNotes[6], start: 8, duration: 1 },
      originalNotes[7],
      { ...originalNotes[1], start: 8, duration: 2 },
      originalNotes[8],
    ])
    expect(applied.tracks[0].notes.filter(note => note.start >= 4 && note.start < 8)).toEqual(preview)
    expect(applied.tracks[0].notes.find(note => note.pitch === 55)).toBe(score.tracks[0].notes[0])
    expect(applied.tracks[0].notes.find(note => note.pitch === 57)).toBe(score.tracks[0].notes[2])
    expect(applied.tracks[0].notes.find(note => note.pitch === 69 && note.start === 8)).toBe(score.tracks[0].notes[7])
    expect(score).toEqual(snapshot)
  })

  it('preserves every other track and all score and track metadata', () => {
    const score = scoreWithNotes()
    score.midi_source = {
      format: 1,
      division: 960,
      track_chunks: ['original conductor', 'original melody'],
      score_track_sources: [1],
      score_track_channels: [0],
    }
    score.drum_accompaniment = {
      enabled: true, pattern: 'rock', bpm: 120, intensity: 72, volume: 0.5,
      startBar: 1, endBar: 4, muted: false,
    }
    const preview = createVariationPreview(score, 0, range, 'transpose', settings)
    const applied = applyVariationPreview(score, 0, range, preview)

    expect({ ...applied, tracks: score.tracks }).toEqual(score)
    expect({ ...applied.tracks[0], notes: score.tracks[0].notes }).toEqual(score.tracks[0])
    score.tracks.slice(1).forEach((track, index) => expect(applied.tracks[index + 1]).toBe(track))
    expect(applied.midi_source).toBe(score.midi_source)
    expect(applied.drum_accompaniment).toBe(score.drum_accompaniment)
  })

  it('clones replacement notes instead of mutating or retaining the candidate array', () => {
    const score = scoreWithNotes()
    const preview = createVariationPreview(score, 0, range, 'transpose', settings)
    const snapshot = structuredClone(preview)
    const applied = applyVariationPreview(score, 0, range, preview)

    expect(preview).toEqual(snapshot)
    preview[0].pitch = 10
    expect(applied.tracks[0].notes.filter(note => note.start >= 4 && note.start < 8)).toEqual(snapshot)
  })

  it('can replace selected material with silence without erasing outside tails', () => {
    const score = scoreWithNotes([{ pitch: 60, start: 3.5, duration: 5, velocity: 82 }])
    const applied = applyVariationPreview(score, 0, range, [])

    expect(applied.tracks[0].notes).toEqual([
      { pitch: 60, start: 3.5, duration: 0.5, velocity: 82 },
      { pitch: 60, start: 8, duration: 0.5, velocity: 82 },
    ])
  })

  it('exports confirmed notes and untouched tracks through MIDI', () => {
    const score = scoreWithNotes()
    const applied = applyVariationPreview(score, 0, range, createVariationPreview(score, 0, range, 'transpose', settings))
    const imported = parseMidi(encodeMidi(applied).buffer as ArrayBuffer)

    expect(imported.tracks).toHaveLength(applied.tracks.length)
    applied.tracks.forEach((track, trackIndex) => {
      const expectedNotes = [...track.notes].sort((left, right) => left.start - right.start || left.pitch - right.pitch)
      const actualNotes = imported.tracks[trackIndex].notes
      expect(actualNotes).toHaveLength(expectedNotes.length)
      expectedNotes.forEach((note, noteIndex) => {
        expect(actualNotes[noteIndex].pitch).toBe(note.pitch)
        expect(actualNotes[noteIndex].velocity).toBe(note.velocity)
        expect(actualNotes[noteIndex].start).toBeCloseTo(note.start)
        expect(actualNotes[noteIndex].duration).toBeCloseTo(note.duration)
      })
    })
  })
})

describe('section variation validation', () => {
  it.each([
    { startBeat: -1, endBeat: 4 },
    { startBeat: 4, endBeat: 4 },
    { startBeat: 8, endBeat: 4 },
    { startBeat: NaN, endBeat: 8 },
    { startBeat: 4, endBeat: Infinity },
    { startBeat: 4, endBeat: MAX_BEATS + 1 },
  ])('rejects invalid ranges %j in preview and apply', invalidRange => {
    const score = scoreWithNotes()
    expect(() => createVariationPreview(score, 0, invalidRange, 'transpose', settings)).toThrow(/beat range/)
    expect(() => applyVariationPreview(score, 0, invalidRange, [])).toThrow(/beat range/)
  })

  it.each([-1, 0.5, 99, NaN])('rejects invalid track index %s', trackIndex => {
    const score = scoreWithNotes()
    expect(() => createVariationPreview(score, trackIndex, range, 'transpose', settings)).toThrow(/valid track/)
    expect(() => applyVariationPreview(score, trackIndex, range, [])).toThrow(/valid track/)
  })

  it.each([
    { ...settings, transpose: 13 },
    { ...settings, swing: 49 },
    { ...settings, simplifyGrid: 0 },
  ])('rejects invalid candidate settings %j', invalidSettings => {
    expect(() => createVariationPreview(scoreWithNotes(), 0, range, 'transpose', invalidSettings)).toThrow(/settings/)
  })

  it('rejects unknown candidate types', () => {
    expect(() => createVariationPreview(scoreWithNotes(), 0, range, 'unknown' as VariationId, settings)).toThrow(/type/)
  })

  it.each([
    { pitch: 128, start: 4, duration: 1, velocity: 80 },
    { pitch: 60, start: NaN, duration: 1, velocity: 80 },
    { pitch: 60, start: 4, duration: 0, velocity: 80 },
    { pitch: 60, start: 4, duration: 1, velocity: 0 },
    { pitch: 60, start: 3.5, duration: 1, velocity: 80 },
    { pitch: 60, start: 8, duration: 0.5, velocity: 80 },
    { pitch: 60, start: 7.5, duration: 1, velocity: 80 },
  ])('rejects invalid or out-of-selection replacement %j', invalidNote => {
    expect(() => applyVariationPreview(scoreWithNotes(), 0, range, [invalidNote])).toThrow(/variation|selected range/i)
  })
})

describe('full-track variation pitch range', () => {
  it.each([
    { pitch: 127, transpose: 1 },
    { pitch: 0, transpose: -1 },
  ])('keeps rhythm variations available when pitch $pitch cannot be transposed by $transpose', ({ pitch, transpose }) => {
    const score = scoreWithNotes([{ pitch, start: 0, duration: 1, velocity: 90 }])
    const snapshot = structuredClone(score)

    const variations = createVariations(score, 0, { ...settings, transpose })

    expect(variations.map(variation => variation.id)).toEqual(['swing', 'simplify'])
    expect(variations.every(variation => variation.score.tracks[0].notes[0].pitch === pitch)).toBe(true)
    expect(score).toEqual(snapshot)
  })
})
