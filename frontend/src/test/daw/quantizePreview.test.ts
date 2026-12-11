import { describe, expect, it } from 'vitest'
import { quantizeTrackNotes } from '../../daw/quantizePreview'
import { demoScore, parseScore, type Note } from '../../daw/score'

describe('quantizeTrackNotes', () => {
  it('keeps on-grid notes in place and counts only moved notes', () => {
    const notes: Note[] = [
      { pitch: 60, start: 0, duration: 0.5, velocity: 90 },
      { pitch: 62, start: 0.5, duration: 0.25, velocity: 75 },
      { pitch: 64, start: 0.75, duration: 0.5, velocity: 80 },
    ]

    const result = quantizeTrackNotes(notes, 0.5)

    expect(result.notes.map(note => note.start)).toEqual([0, 0.5, 1])
    expect(result.movedCount).toBe(1)
    expect(result.notes[0]).toBe(notes[0])
  })

  it('rounds exact midpoint ties toward the later grid point and preserves other note data', () => {
    const notes: Note[] = [
      { pitch: 60, start: 0.25, duration: 0.75, velocity: 91 },
      { pitch: 67, start: 1.125, duration: 0.25, velocity: 64 },
    ]

    const result = quantizeTrackNotes(notes, 0.25)

    expect(result.notes).toEqual([
      { pitch: 60, start: 0.25, duration: 0.75, velocity: 91 },
      { pitch: 67, start: 1.25, duration: 0.25, velocity: 64 },
    ])
    expect(result.movedCount).toBe(1)
  })

  it('leaves imported grid positions unchanged despite tiny floating-point residue', () => {
    const note: Note = { pitch: 60, start: 0.5000000001, duration: 0.25, velocity: 80 }

    const result = quantizeTrackNotes([note], 0.5)

    expect(result.notes[0]).toBe(note)
    expect(result.movedCount).toBe(0)
  })

  it('keeps a late note within the editor timeline when the nearest grid would exceed it', () => {
    const note: Note = { pitch: 60, start: 671.75, duration: 0.25, velocity: 80 }

    const result = quantizeTrackNotes([note], 0.5)
    const score = demoScore()

    expect(result.notes[0]).toEqual({ ...note, start: 671.5 })
    expect(result.movedCount).toBe(1)
    expect(parseScore({ ...score, tracks: [{ ...score.tracks[0], notes: result.notes }] }).tracks[0].notes).toEqual(result.notes)
  })
})
