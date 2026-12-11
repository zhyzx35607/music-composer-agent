import { MAX_BEATS, type Note } from './score'

export type QuantizeGrid = 0.5 | 0.25

export function quantizeTrackNotes(notes: Note[], grid: QuantizeGrid): { notes: Note[]; movedCount: number } {
  let movedCount = 0
  const quantized = notes.map(note => {
    const position = note.start / grid
    const nearest = Math.floor(position + 0.5) * grid
    const latestValidStart = MAX_BEATS - note.duration
    const target = nearest <= latestValidStart
      ? nearest
      : Math.floor(latestValidStart / grid) * grid

    // MIDI beat positions can carry tiny floating-point residue after import.
    if (Math.abs(note.start - target) < 1e-9) return note

    movedCount++
    return { ...note, start: target }
  })

  return { notes: quantized, movedCount }
}
