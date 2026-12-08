import type { Note, Score } from './score'

export interface PitchRangeCandidate {
  semitones: number
  minimumPitch: number
  maximumPitch: number
}

export interface PitchRangeAnalysis {
  minimumPitch: number | null
  maximumPitch: number | null
  outsideTargetCount: number
  pitchSpan: number | null
  targetSpan: number
  canFitByTransposition: boolean
  candidates: PitchRangeCandidate[]
}

/** 分析所选轨道音符，并列出可让整段旋律落入目标音域的半音偏移。 */
export function analyzePitchRange(notes: Note[], targetMin: number, targetMax: number): PitchRangeAnalysis {
  const pitches = notes.map(note => note.pitch)
  const minimumPitch = pitches.length ? Math.min(...pitches) : null
  const maximumPitch = pitches.length ? Math.max(...pitches) : null
  const targetSpan = targetMax - targetMin
  const pitchSpan = minimumPitch === null || maximumPitch === null ? null : maximumPitch - minimumPitch
  const validTarget = Number.isInteger(targetMin) && Number.isInteger(targetMax) && targetMin >= 0 && targetMax <= 127 && targetMin <= targetMax
  const canFitByTransposition = validTarget && pitchSpan !== null && pitchSpan <= targetSpan
  const candidates: PitchRangeCandidate[] = []

  if (canFitByTransposition && minimumPitch !== null && maximumPitch !== null) {
    const first = Math.max(targetMin - minimumPitch, -minimumPitch)
    const last = Math.min(targetMax - maximumPitch, 127 - maximumPitch)
    for (let semitones = first; semitones <= last; semitones++) {
      candidates.push({ semitones, minimumPitch: minimumPitch + semitones, maximumPitch: maximumPitch + semitones })
    }
    candidates.sort((left, right) => Math.abs(left.semitones) - Math.abs(right.semitones) || left.semitones - right.semitones)
  }

  return {
    minimumPitch,
    maximumPitch,
    outsideTargetCount: notes.filter(note => note.pitch < targetMin || note.pitch > targetMax).length,
    pitchSpan,
    targetSpan,
    canFitByTransposition,
    candidates,
  }
}

/** 移调指定轨道并返回新乐谱；时间、力度、乐器及 MIDI 导入来源都保持原样。 */
export function transposeTrack(
  score: Score,
  trackIndex: number,
  semitones: number,
  options: { moveDrums?: boolean } = {},
): Score {
  const track = score.tracks[trackIndex]
  if (!track) throw new Error('找不到要移调的音符轨。')
  if (!Number.isInteger(semitones)) throw new Error('移调偏移量必须是整数半音。')
  if (track.is_drum && !options.moveDrums) return score
  if (track.notes.some(note => note.pitch + semitones < 0 || note.pitch + semitones > 127)) {
    throw new Error('移调后音高超出 MIDI 音高范围（0–127）。')
  }
  return {
    ...score,
    tracks: score.tracks.map((value, index) => index === trackIndex
      ? { ...value, notes: value.notes.map(note => ({ ...note, pitch: note.pitch + semitones })) }
      : value),
  }
}
