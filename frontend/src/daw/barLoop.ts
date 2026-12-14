export interface BarRange {
  /** 起始小节，从 1 开始且包含在选区内。 */
  startBar: number
  /** 结束小节，从 1 开始且包含在选区内。 */
  endBar: number
}

export interface BeatRange {
  /** 起始拍，从 0 开始。 */
  startBeat: number
  /** 结束拍，不包含在选区内。 */
  endBeat: number
}

export function totalBarsFor(totalBeats: number, beatsPerBar: number): number {
  if (!Number.isFinite(beatsPerBar) || beatsPerBar <= 0) return 1
  return Math.max(1, Math.ceil(Math.max(0, Number.isFinite(totalBeats) ? totalBeats : 0) / beatsPerBar))
}

/** 将起止小节夹在作品范围内，并保证返回的区间顺序正确。 */
export function normalizeBarRange(startBar: number, endBar: number, totalBars: number): BarRange {
  const bars = Math.max(1, Math.floor(Number.isFinite(totalBars) ? totalBars : 1))
  const toBar = (value: number) => Math.min(bars, Math.max(1, Math.round(Number.isFinite(value) ? value : 1)))
  const start = toBar(startBar)
  const end = toBar(endBar)
  return start <= end ? { startBar: start, endBar: end } : { startBar: end, endBar: start }
}

/** 将包含首尾小节的区间转换为半开拍点范围。 */
export function barRangeToBeats(range: BarRange, beatsPerBar: number, totalBeats: number): BeatRange {
  const barLength = Number.isFinite(beatsPerBar) && beatsPerBar > 0 ? beatsPerBar : 1
  const endOfWork = Math.max(0, Number.isFinite(totalBeats) ? totalBeats : 0)
  const bounded = normalizeBarRange(range.startBar, range.endBar, totalBarsFor(endOfWork, barLength))
  const startBeat = Math.min(endOfWork, (bounded.startBar - 1) * barLength)
  const endBeat = Math.min(endOfWork, bounded.endBar * barLength)
  return { startBeat, endBeat: Math.max(startBeat, endBeat) }
}

/** Clips a note to a half-open beat range and shifts its start to range-relative time. */
export function clipNoteToBeatRange<T extends { start: number; duration: number }>(
  note: T,
  range: BeatRange,
): T | undefined {
  const start = Math.max(note.start, range.startBeat)
  const end = Math.min(note.start + note.duration, range.endBeat)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined
  return { ...note, start: start - range.startBeat, duration: end - start }
}

/** 将到达或越过循环末尾的播放位置折回循环起点。 */
export function wrapBeatIntoRange(beat: number, startBeat: number, endBeat: number): number {
  if (!Number.isFinite(beat)) return startBeat
  const length = endBeat - startBeat
  if (!Number.isFinite(startBeat) || !Number.isFinite(endBeat) || length <= 0) return beat
  if (beat < startBeat) return startBeat
  if (beat < endBeat) return beat
  return startBeat + ((beat - startBeat) % length)
}
