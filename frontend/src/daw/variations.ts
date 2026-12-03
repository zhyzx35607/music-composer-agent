import { withTiming, type Score } from './score'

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

const copy = <T,>(value: T): T => structuredClone(value)

export function createVariations(original: Score, trackIndex: number, settings: VariationSettings): MelodyVariation[] {
  const track = original.tracks[trackIndex]
  if (!track || !track.notes.length) throw new Error('Choose a track that contains notes')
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
    make('transpose', 'Transposed', `${semitones >= 0 ? '+' : ''}${semitones} semitones`, score => {
      score.tracks[trackIndex].notes = score.tracks[trackIndex].notes.map(note => ({
        ...note, pitch: Math.max(0, Math.min(127, note.pitch + semitones)),
      }))
    }),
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
