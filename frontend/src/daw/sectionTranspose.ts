import type { Score } from './score'
import { isDrumTrack } from './rangeTranspose'

export interface OriginalSectionPitch {
  trackIndex: number
  noteIndex: number
  pitch: number
}

export interface SectionPitchSnapshot {
  notes: OriginalSectionPitch[]
}

export interface SectionTransposeResult {
  score: Score
  originalPitches: SectionPitchSnapshot
}

/** 移调起音位于半开区间 [startBeat, endBeat) 内的音符，并记录原音高供还原。 */
export function transposeSection(
  score: Score,
  startBeat: number,
  endBeat: number,
  semitones: number,
): SectionTransposeResult {
  if (!Number.isFinite(startBeat) || !Number.isFinite(endBeat) || startBeat < 0 ||
      endBeat <= startBeat || endBeat > score.total_beats) {
    throw new Error('所选乐段范围无效。')
  }
  if (!Number.isInteger(semitones)) throw new Error('移调偏移量必须是整数半音。')

  const originalPitches: OriginalSectionPitch[] = []
  const affectedTracks = new Map<number, Score['tracks'][number]['notes']>()

  if (semitones !== 0) {
    score.tracks.forEach((track, trackIndex) => {
      if (isDrumTrack(track)) return

      const notes = track.notes.slice()
      let changed = false
      notes.forEach((note, noteIndex) => {
        if (note.start < startBeat || note.start >= endBeat) return
        const pitch = note.pitch + semitones
        if (pitch < 0 || pitch > 127) {
          throw new Error(`移调后音高超出 MIDI 音高范围（0–127），轨道 ${track.name} 的第 ${noteIndex + 1} 个音符无法移调。`)
        }
        originalPitches.push({ trackIndex, noteIndex, pitch: note.pitch })
        notes[noteIndex] = { ...note, pitch }
        changed = true
      })
      if (changed) affectedTracks.set(trackIndex, notes)
    })
  }

  const nextScore = affectedTracks.size
    ? { ...score, tracks: score.tracks.map((track, index) => {
      const notes = affectedTracks.get(index)
      return notes ? { ...track, notes } : track
    }) }
    : score

  return { score: nextScore, originalPitches: { notes: originalPitches } }
}

/** 使用移调时记录的音高快照还原音符，保留当前时间、时值和力度。 */
export function restoreSectionPitches(score: Score, snapshot: SectionPitchSnapshot): Score {
  if (!snapshot.notes.length) return score

  const restored = new Map<number, Score['tracks'][number]['notes']>()
  for (const original of snapshot.notes) {
    const track = score.tracks[original.trackIndex]
    if (!track || isDrumTrack(track) || !Number.isInteger(original.pitch) || original.pitch < 0 || original.pitch > 127) continue
    const notes = restored.get(original.trackIndex) ?? track.notes.slice()
    const note = notes[original.noteIndex]
    if (!note || note.pitch === original.pitch) continue
    notes[original.noteIndex] = { ...note, pitch: original.pitch }
    restored.set(original.trackIndex, notes)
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
