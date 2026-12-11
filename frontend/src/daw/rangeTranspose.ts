import type { Note, Score } from './score'
import { CHORD_KEYS, CHORD_TRACK_NAME, type ChordAccompanimentConfig } from './accompaniment'

/** MIDI 通道 10（零基通道 9）始终是鼓组，即使调用方的 is_drum 标记不规范。 */
export const isDrumTrack = (track: Pick<Score['tracks'][number], 'is_drum' | 'channel'>) => track.is_drum || track.channel === 9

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

export interface MidiPitchViolation {
  trackIndex: number
  trackName: string
  noteIndex: number
  originalPitch: number
  transposedPitch: number
}

export interface TransposeResult {
  score: Score | null
  outOfRange: MidiPitchViolation[]
}

export interface TransposeScoreOptions {
  syncHarmony?: boolean
}

const pitchClasses: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
}
const sharpRoots = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const flatRoots = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

interface KeySignature {
  tonic: number
  mode: 'major' | 'minor'
}

function readKey(key: string): KeySignature {
  const match = /^([A-G])([#b]?)\s+(major|minor)$/i.exec(key.trim())
  const root = match ? `${match[1].toUpperCase()}${match[2]}` : ''
  const tonic = pitchClasses[root]
  const mode = match?.[3].toLowerCase()
  if (tonic === undefined || (mode !== 'major' && mode !== 'minor')) {
    throw new Error(`无法识别调性“${key}”，请先选择标准大调或小调。`)
  }
  return { tonic, mode }
}

function keyFor(tonic: number, mode: KeySignature['mode']): string {
  const normalized = ((tonic % 12) + 12) % 12
  const key = CHORD_KEYS.find(item => item.tonic === normalized && item.minor === (mode === 'minor'))
  if (!key) throw new Error('无法生成目标调性。')
  return key.key
}

/** 将可解析的调名规范化为作品编辑器使用的标准调名。 */
export function normalizeKey(key: string): string {
  const parsed = readKey(key)
  return keyFor(parsed.tonic, parsed.mode)
}

/** 按整数半音计算目标调，保留原调的大调或小调模式。 */
export function transposeKey(key: string, semitones: number): string {
  if (!Number.isInteger(semitones)) throw new Error('移调偏移量必须是整数半音。')
  const source = readKey(key)
  return keyFor(source.tonic + semitones, source.mode)
}

function shiftedRoot(root: string, semitones: number, useFlats: boolean): string {
  const pitch = pitchClasses[root]
  if (pitch === undefined) throw new Error(`无法识别和弦根音“${root}”。`)
  const shiftedPitch = ((pitch + semitones) % 12 + 12) % 12
  return (useFlats ? flatRoots : sharpRoots)[shiftedPitch]
}

function transposeChordSymbol(symbol: string, semitones: number, useFlats: boolean): string {
  const token = symbol.trim()
  if (!token || token === '-' || /^N\.C\.$/i.test(token)) return symbol

  const match = /^([A-Ga-g])([#b]?)(.*)$/.exec(token)
  if (!match) throw new Error(`无法识别和弦“${symbol}”，请先修正和弦进行。`)
  const originalRoot = `${match[1].toUpperCase()}${match[2]}`
  const suffix = match[3]
  const slash = /^(.*)\/([A-Ga-g])([#b]?)$/.exec(suffix)
  const root = shiftedRoot(originalRoot, semitones, useFlats)
  if (!slash) return `${root}${suffix}`
  const bass = shiftedRoot(`${slash[2].toUpperCase()}${slash[3]}`, semitones, useFlats)
  return `${root}${slash[1]}/${bass}`
}

function useFlatAccidentals(key: string): boolean {
  return /^(?:F|Bb|Eb|Ab|Db) major$|^(?:D|G|C|F|Bb) minor$/.test(key)
}

/** 返回从原调到目标调的半音偏移量，目标调沿用原调的大调或小调模式。 */
export function getKeyTransposeSemitones(sourceKey: string, targetKey: string): number {
  const source = readKey(sourceKey)
  const target = readKey(targetKey)
  if (source.mode !== target.mode) throw new Error('目标调需与原调保持相同的大调或小调模式。')
  const upward = (target.tonic - source.tonic + 12) % 12
  return upward > 6 ? upward - 12 : upward
}

/** 同步转调和弦伴奏编辑配置中的调性与和弦符号。 */
export function transposeChordConfig(
  config: ChordAccompanimentConfig,
  semitones: number,
  targetKey?: string,
): ChordAccompanimentConfig {
  if (!Number.isInteger(semitones)) throw new Error('移调偏移量必须是整数半音。')
  const currentKey = readKey(config.key)
  const targetTonic = targetKey ? readKey(targetKey).tonic : currentKey.tonic + semitones
  const shiftedKey = keyFor(targetTonic, currentKey.mode)
  if ((getKeyTransposeSemitones(config.key, shiftedKey) - semitones) % 12 !== 0) {
    throw new Error('目标调与移调半音数不一致。')
  }
  const useFlats = useFlatAccidentals(shiftedKey)
  return {
    ...config,
    key: shiftedKey,
    chords: config.chords.map(chord => transposeChordSymbol(chord, semitones, useFlats)),
  }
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
  if (isDrumTrack(track) && !options.moveDrums) return score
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

/** 移调指定旋律轨或全部非鼓轨，越界时返回完整清单且不产生截断后的乐谱。 */
export function transposeScore(
  score: Score,
  semitones: number,
  trackIndex?: number | null,
  targetKey?: string,
  options: TransposeScoreOptions = {},
): TransposeResult {
  if (!Number.isInteger(semitones)) throw new Error('移调偏移量必须是整数半音。')

  const syncHarmony = options.syncHarmony === true
  let nextKey: string | undefined
  let chordSymbols: string[] | undefined
  if (syncHarmony) {
    nextKey = targetKey ? normalizeKey(targetKey) : transposeKey(score.key, semitones)
    if ((getKeyTransposeSemitones(score.key, nextKey) - semitones) % 12 !== 0) {
      throw new Error('目标调与移调半音数不一致。')
    }
    chordSymbols = score.chord_progression.map(chord =>
      transposeChordSymbol(chord, semitones, useFlatAccidentals(nextKey!)))
  }

  let selectedIndexes: number[]
  if (trackIndex == null) {
    selectedIndexes = score.tracks.flatMap((track, index) => isDrumTrack(track) ? [] : [index])
  } else {
    const track = score.tracks[trackIndex]
    if (!Number.isInteger(trackIndex) || !track) throw new Error('找不到要移调的轨道。')
    if (isDrumTrack(track)) throw new Error('鼓轨不参与移调，请选择旋律轨道。')
    selectedIndexes = [trackIndex]
  }

  if (syncHarmony) {
    for (const [index, track] of score.tracks.entries()) {
      const isChordTrack = track.name === CHORD_TRACK_NAME || track.role === 'harmony'
      if (isChordTrack && !track.is_drum && !selectedIndexes.includes(index)) {
        selectedIndexes.push(index)
      }
    }
  }

  const selected = new Set(selectedIndexes)
  const outOfRange = score.tracks.flatMap((track, index) => selected.has(index)
    ? track.notes.flatMap((note, noteIndex) => {
      const transposedPitch = note.pitch + semitones
      return transposedPitch < 0 || transposedPitch > 127
        ? [{ trackIndex: index, trackName: track.name, noteIndex, originalPitch: note.pitch, transposedPitch }]
        : []
    })
    : [])
  if (outOfRange.length) return { score: null, outOfRange }

  const transposedScore: Score = {
    ...score,
    tracks: score.tracks.map((track, index) => selected.has(index)
      ? { ...track, notes: track.notes.map(note => ({ ...note, pitch: note.pitch + semitones })) }
      : track),
  }
  if (syncHarmony) {
    transposedScore.key = nextKey!
    transposedScore.chord_progression = chordSymbols!
    delete transposedScore.midi_source
  }
  return { score: transposedScore, outOfRange }
}
