import { MAX_BEATS, type Note, type Score } from './score'
import { keyClasses } from './analysis'

export interface HarmonyVariant {
  id: string
  label: string
  notes: Note[]
}

interface HarmonyPlan {
  id: string
  label: string
  scaleSteps: number
  chromaticSemitones: number
}

const HARMONY_PLANS: HarmonyPlan[] = [
  { id: 'lower-third', label: '下方三度', scaleSteps: -2, chromaticSemitones: -3 },
  { id: 'lower-sixth', label: '下方六度', scaleSteps: -5, chromaticSemitones: -8 },
  { id: 'upper-third', label: '上方三度', scaleSteps: 2, chromaticSemitones: 4 },
]

function validateRange(startBeat: number, endBeat: number): void {
  if (!Number.isFinite(startBeat) || !Number.isFinite(endBeat) || startBeat < 0 ||
      endBeat <= startBeat || endBeat > MAX_BEATS) {
    throw new Error(`Invalid beat range: expected 0 ≤ start < end ≤ ${MAX_BEATS}`)
  }
}

function validateTrackIndex(score: Score, trackIndex: number): void {
  if (!Number.isInteger(trackIndex) || !score?.tracks?.[trackIndex]) {
    throw new Error('Choose a valid track')
  }
}

function nearestScalePitch(pitch: number, classes: Set<number>): number {
  let nearest = 0
  let distance = Infinity
  for (let candidate = 0; candidate <= 127; candidate++) {
    if (!classes.has(candidate % 12)) continue
    const candidateDistance = Math.abs(candidate - pitch)
    if (candidateDistance < distance || (candidateDistance === distance && candidate < nearest)) {
      nearest = candidate
      distance = candidateDistance
    }
  }
  return nearest
}

function closestPitchWithClass(target: number, pitchClass: number): number {
  let closest = 0
  let distance = Infinity
  for (let candidate = pitchClass; candidate <= 127; candidate += 12) {
    const candidateDistance = Math.abs(candidate - target)
    if (candidateDistance < distance || (candidateDistance === distance && candidate < closest)) {
      closest = candidate
      distance = candidateDistance
    }
  }
  return closest
}

function diatonicTargetPitch(pitch: number, classes: Set<number>, scaleSteps: number): number {
  const anchor = nearestScalePitch(pitch, classes)
  const scale = [...classes].sort((left, right) => left - right)
  const targetIndex = scale.indexOf(anchor % 12) + scaleSteps
  const octaveOffset = Math.floor(targetIndex / scale.length)
  const normalizedIndex = ((targetIndex % scale.length) + scale.length) % scale.length
  const interval = scale[normalizedIndex] + octaveOffset * 12 - anchor % 12
  const expectedPitch = anchor + interval
  return closestPitchWithClass(expectedPitch, ((expectedPitch % 12) + 12) % 12)
}

function chromaticTargetPitch(pitch: number, semitones: number): number {
  const expectedPitch = pitch + semitones
  const pitchClass = ((expectedPitch % 12) + 12) % 12
  return closestPitchWithClass(expectedPitch, pitchClass)
}

function createNotes(notes: Note[], plan: HarmonyPlan, classes: Set<number> | null): Note[] | null {
  const harmonyNotes = notes.map(note => ({
    ...note,
    pitch: classes
      ? diatonicTargetPitch(note.pitch, classes, plan.scaleSteps)
      : chromaticTargetPitch(note.pitch, plan.chromaticSemitones),
  }))
  const movesDown = plan.scaleSteps < 0
  if (harmonyNotes.some((note, index) => movesDown
    ? note.pitch >= notes[index].pitch
    : note.pitch <= notes[index].pitch)) return null
  return harmonyNotes
}

function signature(notes: Note[]): string {
  return notes.map(note => `${note.pitch},${note.start},${note.duration},${note.velocity}`).join('|')
}

export function generateHarmonyVariants(
  score: Score,
  sourceTrackIndex: number,
  startBeat: number,
  endBeat: number,
): HarmonyVariant[] {
  validateRange(startBeat, endBeat)
  validateTrackIndex(score, sourceTrackIndex)

  const sourceTrack = score.tracks[sourceTrackIndex]
  if (sourceTrack.is_drum || sourceTrack.channel === 9) return []

  const sourceNotes = sourceTrack.notes
    .filter(note => note.start >= startBeat && note.start < endBeat)
    .map(note => ({ ...note, duration: Math.min(note.duration, endBeat - note.start) }))
    .slice()
    .sort((left, right) => left.start - right.start || left.pitch - right.pitch)
  if (!sourceNotes.length) return []

  const classes = keyClasses(score.key)
  const seen = new Set<string>()
  const variants: HarmonyVariant[] = []
  for (const plan of HARMONY_PLANS) {
    const notes = createNotes(sourceNotes, plan, classes)
    if (!notes) continue
    const notesSignature = signature(notes)
    if (seen.has(notesSignature)) continue
    seen.add(notesSignature)
    variants.push({ id: plan.id, label: plan.label, notes })
  }
  return variants
}
