import type { Score, Track } from './score'
import { isDrumTrack } from './rangeTranspose'

export interface SectionTrackIdentity {
  name: string
  role: string
  instrument: string
  channel: number
  program: number
  is_drum: boolean
}

export interface SectionNoteIdentity {
  start: number
  duration: number
  velocity: number
  transposedPitch: number
}

export interface OriginalSectionPitch {
  trackIndex: number
  noteIndex: number
  pitch: number
  trackIdentity?: SectionTrackIdentity
  noteIdentity?: SectionNoteIdentity
}

export interface SectionPitchSnapshot {
  notes: OriginalSectionPitch[]
}

export interface SectionTransposeResult {
  score: Score
  originalPitches: SectionPitchSnapshot
}

export interface SectionTransposePitchViolation {
  trackIndex: number
  trackName: string
  noteIndex: number
  originalPitch: number
  transposedPitch: number
}

export interface SectionTransposeEntry {
  originalPitches: SectionPitchSnapshot
  semitones: number
}

export type SectionTransposeState = Record<string, SectionTransposeEntry>

export interface ClearSectionTransposeResult {
  score: Score
  sectionTranspositions: SectionTransposeState
}

function trackIdentity(track: Track): SectionTrackIdentity {
  return {
    name: track.name,
    role: track.role,
    instrument: track.instrument,
    channel: track.channel,
    program: track.program,
    is_drum: track.is_drum,
  }
}

function isTrackIdentity(value: unknown): value is SectionTrackIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const item = value as Partial<SectionTrackIdentity>
  return typeof item.name === 'string' && typeof item.role === 'string' &&
    typeof item.instrument === 'string' && Number.isInteger(item.channel) &&
    Number.isInteger(item.program) && typeof item.is_drum === 'boolean'
}

function isNoteIdentity(value: unknown): value is SectionNoteIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const item = value as Partial<SectionNoteIdentity>
  return typeof item.start === 'number' && Number.isFinite(item.start) &&
    typeof item.duration === 'number' && Number.isFinite(item.duration) &&
    typeof item.velocity === 'number' && Number.isFinite(item.velocity) &&
    Number.isInteger(item.transposedPitch) && (item.transposedPitch as number) >= 0 &&
    (item.transposedPitch as number) <= 127
}

function sameTrackIdentity(left: Track, right: SectionTrackIdentity): boolean {
  return left.name === right.name && left.role === right.role && left.instrument === right.instrument &&
    left.channel === right.channel && left.program === right.program && left.is_drum === right.is_drum
}

function sameNoteLocation(note: Track['notes'][number], identity: SectionNoteIdentity): boolean {
  return note.start === identity.start && note.duration === identity.duration && note.velocity === identity.velocity
}

function sameTrack(left: SectionTrackIdentity | undefined, right: SectionTrackIdentity | undefined): boolean {
  if (!left || !right) return false
  return left.name === right.name && left.role === right.role && left.instrument === right.instrument &&
    left.channel === right.channel && left.program === right.program && left.is_drum === right.is_drum
}

function sameSnapshotNote(left: OriginalSectionPitch, right: OriginalSectionPitch): boolean {
  if (left.noteIdentity && right.noteIdentity && sameTrack(left.trackIdentity, right.trackIdentity)) {
    return left.noteIdentity.start === right.noteIdentity.start &&
      left.noteIdentity.duration === right.noteIdentity.duration &&
      left.noteIdentity.velocity === right.noteIdentity.velocity
  }
  return left.trackIndex === right.trackIndex && left.noteIndex === right.noteIndex
}

function findCurrentNoteIndex(track: Track, original: OriginalSectionPitch): number | null {
  if (!original.noteIdentity) {
    return track.notes[original.noteIndex] ? original.noteIndex : null
  }
  const matches = track.notes
    .map((note, index) => ({ note, index }))
    .filter(({ note }) => sameNoteLocation(note, original.noteIdentity as SectionNoteIdentity))
  if (matches.length === 1) return matches[0].index
  if (matches.length > 1) {
    const nearest = matches.toSorted((left, right) =>
      Math.abs(left.index - original.noteIndex) - Math.abs(right.index - original.noteIndex))
    if (Math.abs(nearest[0].index - original.noteIndex) < Math.abs(nearest[1].index - original.noteIndex)) {
      return nearest[0].index
    }
  }
  const hinted = track.notes[original.noteIndex]
  return hinted && sameNoteLocation(hinted, original.noteIdentity) ? original.noteIndex : null
}

interface SectionTransposeCandidate {
  trackIndex: number
  noteIndex: number
  track: Track
  note: Track['notes'][number]
  transposedPitch: number
}

function sectionTransposeCandidates(
  score: Score,
  startBeat: number,
  endBeat: number,
  semitones: number,
): SectionTransposeCandidate[] {
  if (!Number.isFinite(startBeat) || !Number.isFinite(endBeat) || startBeat < 0 ||
      endBeat <= startBeat || endBeat > score.total_beats) {
    throw new Error('所选乐段范围无效。')
  }
  if (!Number.isInteger(semitones)) throw new Error('移调偏移量必须是整数半音。')
  if (semitones === 0) return []

  const candidates: SectionTransposeCandidate[] = []
  score.tracks.forEach((track, trackIndex) => {
    if (isDrumTrack(track)) return
    track.notes.forEach((note, noteIndex) => {
      if (note.start < startBeat || note.start >= endBeat) return
      candidates.push({ trackIndex, noteIndex, track, note, transposedPitch: note.pitch + semitones })
    })
  })
  return candidates
}

export function getSectionTransposeViolations(
  score: Score,
  startBeat: number,
  endBeat: number,
  semitones: number,
): SectionTransposePitchViolation[] {
  return sectionTransposeCandidates(score, startBeat, endBeat, semitones)
    .filter(candidate => candidate.transposedPitch < 0 || candidate.transposedPitch > 127)
    .map(candidate => ({
      trackIndex: candidate.trackIndex,
      trackName: candidate.track.name,
      noteIndex: candidate.noteIndex,
      originalPitch: candidate.note.pitch,
      transposedPitch: candidate.transposedPitch,
    }))
}

export function parseSectionTranspositions(value: unknown, score: Score): SectionTransposeState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const markerIds = new Set(score.section_markers.map(marker => marker.id))
  const parsed: SectionTransposeState = {}
  for (const [markerId, entry] of Object.entries(value)) {
    if (!markerIds.has(markerId) || typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const candidate = entry as { semitones?: unknown; originalPitches?: { notes?: unknown } }
    if (!Number.isSafeInteger(candidate.semitones) || !Array.isArray(candidate.originalPitches?.notes)) continue
    const notes: OriginalSectionPitch[] = []
    for (const value of candidate.originalPitches.notes) {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
      const item = value as Partial<OriginalSectionPitch>
      if (!Number.isInteger(item.trackIndex) || (item.trackIndex as number) < 0 ||
          !Number.isInteger(item.noteIndex) || (item.noteIndex as number) < 0 ||
          !Number.isInteger(item.pitch) || (item.pitch as number) < 0 || (item.pitch as number) > 127) continue

      if (item.trackIdentity !== undefined || item.noteIdentity !== undefined) {
        if (!isTrackIdentity(item.trackIdentity) || !isNoteIdentity(item.noteIdentity)) continue
        if (!score.tracks.some(track => sameTrackIdentity(track, item.trackIdentity as SectionTrackIdentity)) &&
            !score.tracks[item.trackIndex as number]) continue
        notes.push({
          trackIndex: item.trackIndex as number,
          noteIndex: item.noteIndex as number,
          pitch: item.pitch as number,
          trackIdentity: { ...item.trackIdentity },
          noteIdentity: { ...item.noteIdentity },
        })
        continue
      }

      const track = score.tracks[item.trackIndex as number]
      const note = track?.notes[item.noteIndex as number]
      const expectedPitch = (item.pitch as number) + (candidate.semitones as number)
      if (!track || isDrumTrack(track) || !note || note.pitch !== expectedPitch) continue
      notes.push({
        trackIndex: item.trackIndex as number,
        noteIndex: item.noteIndex as number,
        pitch: item.pitch as number,
        trackIdentity: trackIdentity(track),
        noteIdentity: {
          start: note.start,
          duration: note.duration,
          velocity: note.velocity,
          transposedPitch: note.pitch,
        },
      })
    }
    parsed[markerId] = {
      originalPitches: { notes },
      semitones: candidate.semitones as number,
    }
  }
  return parsed
}

/** 移调起音位于半开区间 [startBeat, endBeat) 内的音符，并记录原音高供还原。 */
export function transposeSection(
  score: Score,
  startBeat: number,
  endBeat: number,
  semitones: number,
): SectionTransposeResult {
  const candidates = sectionTransposeCandidates(score, startBeat, endBeat, semitones)
  const violation = candidates.find(candidate => candidate.transposedPitch < 0 || candidate.transposedPitch > 127)
  if (violation) {
    throw new Error(`移调后音高超出 MIDI 音高范围（0–127），轨道 ${violation.track.name} 的第 ${violation.noteIndex + 1} 个音符无法移调。`)
  }

  const originalPitches: OriginalSectionPitch[] = []
  const affectedTracks = new Map<number, Score['tracks'][number]['notes']>()

  candidates.forEach(({ trackIndex, noteIndex, track, note, transposedPitch }) => {
    originalPitches.push({
      trackIndex,
      noteIndex,
      pitch: note.pitch,
      trackIdentity: trackIdentity(track),
      noteIdentity: {
        start: note.start,
        duration: note.duration,
        velocity: note.velocity,
        transposedPitch,
      },
    })
    const notes = affectedTracks.get(trackIndex) ?? track.notes.slice()
    notes[noteIndex] = { ...note, pitch: transposedPitch }
    affectedTracks.set(trackIndex, notes)
  })

  const nextScore = affectedTracks.size
    ? { ...score, tracks: score.tracks.map((track, index) => {
      const notes = affectedTracks.get(index)
      return notes ? { ...track, notes } : track
    }) }
    : score

  return { score: nextScore, originalPitches: { notes: originalPitches } }
}

function findTrackIndex(score: Score, original: OriginalSectionPitch): number | null {
  const hinted = score.tracks[original.trackIndex]
  const identity = original.trackIdentity
  if (identity) {
    if (hinted && sameTrackIdentity(hinted, identity)) return original.trackIndex
    const matches = score.tracks
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => !isDrumTrack(track) && sameTrackIdentity(track, identity))
    if (matches.length === 1) return matches[0].index
    if (matches.length > 1 && original.noteIdentity) {
      const matchingNotes = matches.filter(({ track }) => track.notes.some(note =>
        note.pitch === original.noteIdentity?.transposedPitch && sameNoteLocation(note, original.noteIdentity)))
      if (matchingNotes.length === 1) return matchingNotes[0].index
    }
    return null
  }
  return hinted && !isDrumTrack(hinted) ? original.trackIndex : null
}

function findNoteIndex(
  track: Track,
  original: OriginalSectionPitch,
  expectedPitch: number,
  reserved: Set<number>,
): number | null {
  const identityMatches = track.notes
    .map((note, index) => ({ note, index }))
    .filter(({ note, index }) => !reserved.has(index) && note.pitch === expectedPitch &&
      Boolean(original.noteIdentity && sameNoteLocation(note, original.noteIdentity)))
  if (identityMatches.length === 1) return identityMatches[0].index
  if (identityMatches.length > 1) {
    const nearest = identityMatches.toSorted((left, right) =>
      Math.abs(left.index - original.noteIndex) - Math.abs(right.index - original.noteIndex))
    if (Math.abs(nearest[0].index - original.noteIndex) < Math.abs(nearest[1].index - original.noteIndex)) {
      return nearest[0].index
    }
  }

  const hinted = track.notes[original.noteIndex]
  if (hinted && !reserved.has(original.noteIndex) && hinted.pitch === expectedPitch) return original.noteIndex

  const pitchMatches = track.notes
    .map((note, index) => ({ note, index }))
    .filter(({ note, index }) => !reserved.has(index) && note.pitch === expectedPitch)
  return pitchMatches.length === 1 ? pitchMatches[0].index : null
}

/** 使用移调时记录的音高快照还原音符，保留当前时间、时值和力度。 */
export function restoreSectionPitches(
  score: Score,
  snapshot: SectionPitchSnapshot,
  semitones?: number,
): Score {
  if (!snapshot.notes.length) return score

  const restored = new Map<number, Score['tracks'][number]['notes']>()
  const reserved = new Map<number, Set<number>>()
  for (const original of snapshot.notes) {
    const trackIndex = findTrackIndex(score, original)
    if (trackIndex === null) continue
    const track = score.tracks[trackIndex]
    if (!track || isDrumTrack(track) || !Number.isInteger(original.pitch) || original.pitch < 0 || original.pitch > 127) continue
    const expectedPitch = Number.isSafeInteger(semitones)
      ? original.pitch + (semitones as number)
      : original.noteIdentity?.transposedPitch ?? original.pitch
    if (!Number.isInteger(expectedPitch) || expectedPitch < 0 || expectedPitch > 127) continue
    const trackReserved = reserved.get(trackIndex) ?? new Set<number>()
    const noteIndex = findNoteIndex(track, original, expectedPitch, trackReserved)
    if (noteIndex === null) continue
    trackReserved.add(noteIndex)
    reserved.set(trackIndex, trackReserved)
    const notes = restored.get(trackIndex) ?? track.notes.slice()
    const note = notes[noteIndex]
    if (!note || note.pitch === original.pitch) continue
    notes[noteIndex] = { ...note, pitch: original.pitch }
    restored.set(trackIndex, notes)
  }

  if (!restored.size) return score
  return {
    ...score,
    tracks: score.tracks.map((track, index) => {
      const notes = restored.get(index)
      return notes ? { ...track, notes } : track
    }),
  }
}

export function restoreAndClearSectionTranspose(
  score: Score,
  sectionTranspositions: SectionTransposeState,
  markerId: string,
): ClearSectionTransposeResult {
  const entry = sectionTranspositions[markerId]
  if (!entry) {
    return {
      score,
      sectionTranspositions: Object.fromEntries(Object.entries(sectionTranspositions)
        .filter(([id]) => id !== markerId)),
    }
  }

  const entries = Object.entries(sectionTranspositions)
  const markerIndex = entries.findIndex(([id]) => id === markerId)
  const remainingEntries = entries.filter(([id]) => id !== markerId)
  const restoreSnapshot: SectionPitchSnapshot = {
    notes: entry.originalPitches.notes.map(original => {
      const overlapsAnotherEntry = remainingEntries.some(([, other]) =>
        other.originalPitches.notes.some(note => sameSnapshotNote(original, note)))
      if (!overlapsAnotherEntry) return original

      const trackIndex = findTrackIndex(score, original)
      const track = trackIndex === null ? null : score.tracks[trackIndex]
      if (!track) return original
      const noteIndex = findCurrentNoteIndex(track, original)
      if (noteIndex === null) return original
      const currentPitch = track.notes[noteIndex]?.pitch
      if (!Number.isInteger(currentPitch)) return original

      return { ...original, pitch: (currentPitch as number) - entry.semitones }
    }),
  }
  const nextScore = restoreSectionPitches(score, restoreSnapshot, entry.semitones)

  const nextTranspositions: SectionTransposeState = {}
  entries.forEach(([id, other], index) => {
    if (id === markerId) return
    const isLaterEntry = index > markerIndex
    if (!isLaterEntry) {
      nextTranspositions[id] = other
      return
    }

    const rebasedNotes = other.originalPitches.notes.map(original => {
      const overlaps = entry.originalPitches.notes.some(note => sameSnapshotNote(original, note))
      if (!overlaps) return original
      return {
        ...original,
        pitch: original.pitch - entry.semitones,
        ...(original.noteIdentity && {
          noteIdentity: {
            ...original.noteIdentity,
            transposedPitch: original.noteIdentity.transposedPitch - entry.semitones,
          },
        }),
      }
    })
    nextTranspositions[id] = {
      ...other,
      originalPitches: { notes: rebasedNotes },
    }
  })

  return {
    score: nextScore,
    sectionTranspositions: nextTranspositions,
  }
}
