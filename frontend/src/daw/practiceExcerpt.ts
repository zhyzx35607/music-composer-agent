import { MAX_BEATS, measureBeats, type Note, type Score } from './score'

export interface PracticeExcerptOptions {
  /** First bar to include, counted from 1. */
  startBar: number
  /** Last bar to include, counted from 1. */
  endBar: number
  /** Track indexes from the source score. */
  trackIndexes: number[]
  repeatCount: number
  /** Number of empty bars between repetitions. */
  restBars: number
}

export function practiceExcerptBars(options: PracticeExcerptOptions): number {
  const selectedBars = options.endBar - options.startBar + 1
  return selectedBars * options.repeatCount + options.restBars * (options.repeatCount - 1)
}

export function practiceExcerptHasNotes(
  score: Score,
  startBar: number,
  endBar: number,
  trackIndexes: number[],
): boolean {
  const beatsPerBar = measureBeats(score.time_signature)
  const sourceStart = (startBar - 1) * beatsPerBar
  const sourceEnd = Math.min(score.total_beats, endBar * beatsPerBar)
  return trackIndexes.some(index => score.tracks[index]?.notes.some(note =>
    note.duration > 0 && note.start < sourceEnd && note.start + note.duration > sourceStart))
}

export function buildPracticeExcerpt(score: Score, options: PracticeExcerptOptions): Score {
  const beatsPerBar = measureBeats(score.time_signature)
  const availableBars = Math.ceil(score.total_beats / beatsPerBar)
  if (!Number.isInteger(options.startBar) || !Number.isInteger(options.endBar) ||
      options.startBar < 1 || options.endBar < options.startBar || options.endBar > availableBars) {
    throw new Error(`练习小节范围必须在 1–${availableBars} 小节内`)
  }
  if (!options.trackIndexes.length || options.trackIndexes.some(index =>
    !Number.isInteger(index) || index < 0 || index >= score.tracks.length) ||
      new Set(options.trackIndexes).size !== options.trackIndexes.length) {
    throw new Error('请至少选择一条有效轨道')
  }
  if (!practiceExcerptHasNotes(score, options.startBar, options.endBar, options.trackIndexes)) {
    throw new Error('所选轨道在该范围内没有音符，请调整范围或轨道。')
  }
  if (!Number.isInteger(options.repeatCount) || options.repeatCount < 1 ||
      !Number.isInteger(options.restBars) || options.restBars < 0) {
    throw new Error('重复次数必须大于零，间隔小节不能小于零')
  }

  const excerptBars = options.endBar - options.startBar + 1
  const totalBars = practiceExcerptBars(options)
  const totalBeats = totalBars * beatsPerBar
  if (totalBeats > MAX_BEATS) throw new Error(`练习总长度不能超过 ${MAX_BEATS / beatsPerBar} 小节`)

  const sourceStart = (options.startBar - 1) * beatsPerBar
  const sourceEnd = Math.min(score.total_beats, options.endBar * beatsPerBar)
  const excerptBeats = excerptBars * beatsPerBar
  const selected = new Set(options.trackIndexes)
  const tracks = score.tracks.flatMap((track, trackIndex) => {
    if (!selected.has(trackIndex)) return []
    const notes: Note[] = []
    for (let repetition = 0; repetition < options.repeatCount; repetition++) {
      const offset = repetition * (excerptBeats + options.restBars * beatsPerBar)
      for (const note of track.notes) {
        const start = Math.max(note.start, sourceStart)
        const end = Math.min(note.start + note.duration, sourceEnd)
        if (end > start) {
          notes.push({ ...note, start: offset + start - sourceStart, duration: end - start })
        }
      }
    }
    return [{ ...track, notes }]
  })

  const { midi_source: _midiSource, drum_accompaniment: _drumAccompaniment, ...metadata } = score
  return {
    ...metadata,
    title: `${score.title} - 练习选段`,
    tracks,
    total_beats: totalBeats,
    duration_seconds: totalBeats * 60 / score.tempo_bpm,
  }
}
