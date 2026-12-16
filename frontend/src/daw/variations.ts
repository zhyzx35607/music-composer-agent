import { MAX_BEATS, withTiming, type Note, type Score } from './score'
import type { BeatRange } from './barLoop'

export type { BeatRange } from './barLoop'

export interface VariationSettings {
  transpose: number
  swing: number
  simplifyGrid: number
}

export interface MelodyVariation {
  id: 'transpose' | 'swing' | 'simplify'
  name: string
  change: string
  score: Score
}

export type VariationId = MelodyVariation['id']

const copy = <T,>(value: T): T => structuredClone(value)

function validateRange(range: BeatRange): void {
  if (!range || !Number.isFinite(range.startBeat) || !Number.isFinite(range.endBeat) ||
      range.startBeat < 0 || range.endBeat <= range.startBeat || range.endBeat > MAX_BEATS) {
    throw new Error(`Invalid beat range: expected 0 ≤ start < end ≤ ${MAX_BEATS}`)
  }
}

function validateTrackIndex(score: Score, trackIndex: number) {
  if (!Number.isInteger(trackIndex) || !score.tracks[trackIndex]) throw new Error('Choose a valid track')
  return score.tracks[trackIndex]
}

function validateNote(note: Note): void {
  if (!note || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127 ||
      !Number.isFinite(note.start) || note.start < 0 || note.start > MAX_BEATS ||
      !Number.isFinite(note.duration) || note.duration <= 0 || note.duration > 32 ||
      note.start + note.duration > MAX_BEATS || !Number.isInteger(note.velocity) ||
      note.velocity < 1 || note.velocity > 127) {
    throw new Error('Invalid variation note')
  }
}

function validateSettings(settings: VariationSettings): void {
  if (!settings || !Number.isInteger(settings.transpose) || settings.transpose < -12 || settings.transpose > 12 ||
      !Number.isInteger(settings.swing) || settings.swing < 50 || settings.swing > 75 ||
      ![0.25, 0.5, 1].includes(settings.simplifyGrid)) {
    throw new Error('Invalid variation settings')
  }
}

function assertTransposedPitches(notes: Note[], semitones: number): void {
  const overflow = notes.find(note => note.pitch + semitones < 0 || note.pitch + semitones > 127)
  if (overflow) {
    const targetPitch = overflow.pitch + semitones
    throw new Error(`移调后音符目标音高 ${targetPitch} 超出 MIDI 音高范围（0–127）`)
  }
}

export function createVariationPreview(
  score: Score,
  trackIndex: number,
  range: BeatRange,
  id: VariationId,
  settings: VariationSettings,
): Note[] {
  validateRange(range)
  const track = validateTrackIndex(score, trackIndex)
  if (!track.notes.length) throw new Error('Choose a track that contains notes')
  if (!['transpose', 'swing', 'simplify'].includes(id)) throw new Error('Invalid variation type')
  validateSettings(settings)

  const selected = track.notes.filter(note => note.start < range.endBeat && note.start + note.duration > range.startBeat)
  if (!selected.length) throw new Error('Choose a range that contains notes')
  if (id === 'transpose') assertTransposedPitches(selected, settings.transpose)

  return selected
    .map(note => {
      const start = Math.max(range.startBeat, note.start)
      const end = Math.min(range.endBeat, note.start + note.duration)
      const clipped = note.start < range.startBeat || note.start + note.duration > range.endBeat
        ? { ...note, start, duration: end - start }
        : note
      if (id === 'transpose') {
        return { ...clipped, pitch: note.pitch + settings.transpose }
      }
      if (id === 'swing') {
        const beatFraction = start - Math.floor(start)
        const shifted = Math.abs(beatFraction - 0.5) < 0.025 ? start + (settings.swing - 50) / 100 : start
        const shiftedStart = shifted < range.endBeat ? shifted : start
        return { ...clipped, start: shiftedStart, duration: Math.min(clipped.duration, range.endBeat - shiftedStart) }
      }

      const grid = settings.simplifyGrid
      const snappedStart = Math.round(start / grid) * grid
      const nextStart = snappedStart >= range.endBeat ? start : Math.max(range.startBeat, snappedStart)
      const snappedEnd = Math.max(nextStart + grid, Math.round(end / grid) * grid)
      return { ...clipped, start: nextStart, duration: Math.min(32, range.endBeat - nextStart, snappedEnd - nextStart) }
    })
    .sort((left, right) => left.start - right.start || left.pitch - right.pitch)
}

export function applyVariationPreview(
  score: Score,
  trackIndex: number,
  range: BeatRange,
  notes: Note[],
): Score {
  validateRange(range)
  const track = validateTrackIndex(score, trackIndex)
  if (!Array.isArray(notes)) throw new Error('Invalid variation preview notes')
  notes.forEach(note => {
    validateNote(note)
    if (note.start < range.startBeat || note.start >= range.endBeat || note.start + note.duration > range.endBeat) {
      throw new Error('Variation preview notes must fit within the selected range')
    }
  })

  const preserved = track.notes.flatMap(note => {
    const end = note.start + note.duration
    if (end <= range.startBeat || note.start >= range.endBeat) return [note]
    const fragments: Note[] = []
    if (note.start < range.startBeat) fragments.push({ ...note, duration: range.startBeat - note.start })
    if (end > range.endBeat) fragments.push({ ...note, start: range.endBeat, duration: end - range.endBeat })
    return fragments
  })
  const merged = [...preserved, ...notes.map(note => ({ ...note }))]
    .sort((left, right) => left.start - right.start || left.pitch - right.pitch)
  return {
    ...score,
    tracks: score.tracks.map((value, index) => index === trackIndex ? { ...value, notes: merged } : value),
  }
}

export function createVariations(original: Score, trackIndex: number, settings: VariationSettings): MelodyVariation[] {
  const track = original.tracks[trackIndex]
  if (!track || !track.notes.length) throw new Error('Choose a track that contains notes')
  validateSettings(settings)
  const canTranspose = track.notes.every(note => note.pitch + settings.transpose >= 0 && note.pitch + settings.transpose <= 127)
  const make = (id: MelodyVariation['id'], name: string, change: string, update: (score: Score) => void) => {
    const score = copy(original)
    update(score)
    score.title = `${original.title} - ${name}`
    score.description = `${original.description}${original.description ? ' · ' : ''}${change}`
    return { id, name, change, score: withTiming(score) }
  }
  const semitones = settings.transpose
  const swingPercent = settings.swing
  const grid = settings.simplifyGrid
  return [
    ...(canTranspose ? [make('transpose', 'Transposed', `${semitones >= 0 ? '+' : ''}${semitones} semitones`, score => {
      score.tracks[trackIndex].notes = score.tracks[trackIndex].notes.map(note => ({
        ...note, pitch: note.pitch + semitones,
      }))
    })] : []),
    make('swing', 'Swing', `${swingPercent}% swing on offbeat eighth notes`, score => {
      const delay = Math.max(0, swingPercent - 50) / 100
      score.tracks[trackIndex].notes = score.tracks[trackIndex].notes.map(note => {
        const beatFraction = note.start - Math.floor(note.start)
        return Math.abs(beatFraction - 0.5) < 0.025 ? { ...note, start: note.start + delay } : note
      })
    }),
    make('simplify', 'Simplified', `snapped rhythm to ${grid === 0.25 ? '1/16' : grid === 0.5 ? '1/8' : '1/4'} notes`, score => {
      score.tracks[trackIndex].notes = score.tracks[trackIndex].notes.map(note => {
        const start = Math.max(0, Math.round(note.start / grid) * grid)
        const end = Math.max(start + grid, Math.round((note.start + note.duration) / grid) * grid)
        return { ...note, start, duration: end - start }
      }).sort((a, b) => a.start - b.start || a.pitch - b.pitch)
    }),
  ]
}
