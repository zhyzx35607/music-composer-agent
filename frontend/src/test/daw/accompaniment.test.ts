import { describe, expect, it } from 'vitest'
import { parseChord } from '../../backingTracks/arrangement'
import { generateAccompaniment } from '../../daw/accompaniment'
import { demoScore } from '../../daw/score'

describe('chord accompaniment generation', () => {
  it('spells common major, minor, and seventh chords', () => {
    expect(parseChord('Bb').intervals).toEqual([0, 4, 7])
    expect(parseChord('Gm').intervals).toEqual([0, 3, 7])
    expect(parseChord('F7').intervals).toEqual([0, 4, 7, 10])
    expect(parseChord('CM7').intervals).toEqual([0, 4, 7, 11])
    expect(parseChord('Dm7').intervals).toEqual([0, 3, 7, 10])
  })

  it('follows meter and bars per chord, stays in register, and leaves source tracks unchanged', () => {
    const score = demoScore()
    score.time_signature = '3/4'
    const original = structuredClone(score.tracks)
    const block = generateAccompaniment(score, {
      progression: 'Bb Gm Eb F7', barsPerChord: 2, style: 'block', octave: 3, density: 'steady',
    })
    expect(Math.max(...block.notes.map(note => note.start))).toBe(23)
    expect(Math.max(...block.notes.map(note => note.start + note.duration))).toBeLessThan(24)
    expect(block.notes.filter(note => note.start === 0).map(note => note.pitch)).toEqual([58, 62, 65])
    expect(score.tracks).toEqual(original)

    const bass = generateAccompaniment(score, {
      progression: 'Bb Gm Eb F7', barsPerChord: 2, style: 'bass', octave: 2, density: 'sparse',
    })
    expect(bass.notes.map(note => note.pitch)).toEqual([34, 34, 31, 31, 27, 27, 29, 29])
    expect(bass.notes.every(note => note.pitch >= 0 && note.pitch <= 127)).toBe(true)

    const sparse = generateAccompaniment(score, {
      progression: 'C7', barsPerChord: 1, style: 'broken', octave: 3, density: 'sparse',
    })
    const busy = generateAccompaniment(score, {
      progression: 'C7', barsPerChord: 1, style: 'broken', octave: 3, density: 'busy',
    })
    expect(busy.notes.length).toBeGreaterThan(sparse.notes.length)
  })
})
