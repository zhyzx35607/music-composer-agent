import { measureBeats, type Score } from './score'

export const AXES = [
  ['in_key_ratio', 'Key fit'],
  ['rhythm_regularity', 'Rhythm'],
  ['harmonic_variety', 'Harmony'],
  ['voice_balance', 'Balance'],
] as const
export type Axis = typeof AXES[number][0]
export type Metrics = Record<Axis, number>

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const MODES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10], 'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10], 'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'melodic minor': [0, 2, 3, 5, 7, 9, 11],
}
const MODAL_ALIASES: Record<string, string> = { ionian: 'major', aeolian: 'minor', m: 'minor', maj: 'major', min: 'minor',
  'pentatonic major': 'major pentatonic', 'pentatonic minor': 'minor pentatonic' }

export function keyClasses(key: string): Set<number> | null {
  const match = /^([A-Ga-g])([#b♯♭]?)\s*(.*?)\s*$/.exec(key.trim())
  if (!match) return null
  const accidental = ['b', '♭'].includes(match[2]) ? -1 : match[2] ? 1 : 0
  const root = ROOTS.indexOf(match[1].toUpperCase()) + accidental
  const mode = match[3].toLowerCase().replaceAll('_', ' ') || 'major'
  const scale = MODES[MODAL_ALIASES[mode] || mode]
  return scale ? new Set(scale.map(n => (n + root + 12) % 12)) : null
}

export function analyzeLocally(score: Score): { metrics: Metrics; warnings: string[] } {
  const pitched = score.tracks.filter(track => !track.is_drum)
  const notes = pitched.flatMap(track => track.notes)
  const keys = keyClasses(score.key)
  const onGrid = (beat: number) => [0.125, 1 / 3].some(step => Math.abs(beat - Math.round(beat / step) * step) <= 1 / 480)
  const all = score.tracks.flatMap(track => track.notes)
  const weights = pitched.map(track => track.notes.reduce((sum, note) => sum + note.duration * note.velocity, 0))
  const upper = Math.max(0, ...weights)
  const byBeat = new Map<number, Set<number>>()
  const barSize = measureBeats(score.time_signature)
  for (const note of notes) {
    const bar = Math.floor(note.start / barSize)
    const tones = byBeat.get(bar) ?? new Set()
    tones.add(note.pitch % 12)
    byBeat.set(bar, tones)
  }
  const palettes = new Set([...byBeat.values()].filter(value => value.size >= 3).map(value => [...value].sort((a, b) => a - b).join(',')))
  const metrics: Metrics = {
    in_key_ratio: keys && notes.length ? notes.filter(note => keys.has(note.pitch % 12)).length / notes.length : 0,
    rhythm_regularity: all.length ? all.filter(note => onGrid(note.start) && onGrid(note.duration)).length / all.length : 0,
    harmonic_variety: Math.min(1, palettes.size / 4),
    voice_balance: upper ? weights.reduce((sum, weight) => sum + weight / upper, 0) / weights.length : 0,
  }
  const warnings: string[] = []
  if (!keys) warnings.push('Key not recognized by the browser analysis.')
  if (keys && metrics.in_key_ratio < 0.8) warnings.push('Many pitched notes are outside the declared key.')
  if (all.length && metrics.rhythm_regularity < 0.9) warnings.push('Some note values are outside straight and triplet subdivisions.')
  if (pitched.length > 1 && metrics.voice_balance < 0.5) warnings.push('One part dominates the pitched tracks by duration and velocity.')
  return { metrics, warnings }
}

export function readReport(value: unknown): Metrics | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.scores) return readReport(record.scores)
  if (record.metrics) return readReport(record.metrics)
  if (record.scorecard) return readReport(record.scorecard)
  const values = AXES.map(([axis]) => record[axis])
  if (!values.every(value => typeof value === 'number' && value >= 0 && value <= 1)) return null
  return Object.fromEntries(AXES.map(([axis], i) => [axis, values[i]])) as Metrics
}
