import { generateChordAccompaniment, type ChordAccompanimentStyle } from './accompaniment'
import { measureBeats, type Note, type Score, type Track } from './score'

export interface ChordSuggestion {
  name: string
  romanNumerals: string[]
  chords: string[]
  fit: number
  key: string
}

type Degree = { offset: number; quality: '' | 'm' | '7'; roman: string }
type Progression = { name: string; degrees: Degree[] }

const majorProgressions: Progression[] = [
  { name: '流行大调', degrees: [
    { offset: 0, quality: '', roman: 'I' }, { offset: 7, quality: '7', roman: 'V7' },
    { offset: 9, quality: 'm', roman: 'vi' }, { offset: 5, quality: '', roman: 'IV' },
  ] },
  { name: '经典大调', degrees: [
    { offset: 0, quality: '', roman: 'I' }, { offset: 9, quality: 'm', roman: 'vi' },
    { offset: 5, quality: '', roman: 'IV' }, { offset: 7, quality: '7', roman: 'V7' },
  ] },
  { name: '明亮收束', degrees: [
    { offset: 0, quality: '', roman: 'I' }, { offset: 5, quality: '', roman: 'IV' },
    { offset: 7, quality: '7', roman: 'V7' }, { offset: 0, quality: '', roman: 'I' },
  ] },
  { name: '副歌推进', degrees: [
    { offset: 9, quality: 'm', roman: 'vi' }, { offset: 5, quality: '', roman: 'IV' },
    { offset: 0, quality: '', roman: 'I' }, { offset: 7, quality: '7', roman: 'V7' },
  ] },
]

const minorProgressions: Progression[] = [
  { name: '流行小调', degrees: [
    { offset: 0, quality: 'm', roman: 'i' }, { offset: 8, quality: '', roman: 'VI' },
    { offset: 3, quality: '', roman: 'III' }, { offset: 10, quality: '', roman: 'VII' },
  ] },
  { name: '小调收束', degrees: [
    { offset: 0, quality: 'm', roman: 'i' }, { offset: 5, quality: 'm', roman: 'iv' },
    { offset: 7, quality: '7', roman: 'V7' }, { offset: 0, quality: 'm', roman: 'i' },
  ] },
  { name: '开阔小调', degrees: [
    { offset: 8, quality: '', roman: 'VI' }, { offset: 3, quality: '', roman: 'III' },
    { offset: 10, quality: '', roman: 'VII' }, { offset: 0, quality: 'm', roman: 'i' },
  ] },
  { name: '戏剧推进', degrees: [
    { offset: 0, quality: 'm', roman: 'i' }, { offset: 10, quality: '', roman: 'VII' },
    { offset: 8, quality: '', roman: 'VI' }, { offset: 7, quality: '7', roman: 'V7' },
  ] },
]

const sharpRoots = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const flatRoots = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const pitchClass: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
}
const chordIntervals: Record<Degree['quality'], number[]> = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10] }

function rootFor(key: string) {
  const match = /^\s*([A-G](?:#|b)?)/i.exec(key)
  const name = match ? match[1][0].toUpperCase() + match[1].slice(1) : 'C'
  return pitchClass[name] ?? 0
}

function usesFlats(key: string) {
  return /^(?:F|Bb|Eb|Ab|Db) major$|^(?:D|G|C|F|Bb) minor$/i.test(key)
}

function melodyFit(track: Track, chords: Degree[], tonic: number, startBar: number, barBeats: number) {
  let total = 0
  let matched = 0
  chords.forEach((degree, bar) => {
    const from = (startBar - 1 + bar) * barBeats
    const to = from + barBeats
    const tones = new Set(chordIntervals[degree.quality].map(interval => (tonic + degree.offset + interval) % 12))
    for (const note of track.notes) {
      const overlap = Math.max(0, Math.min(to, note.start + note.duration) - Math.max(from, note.start))
      if (!overlap) continue
      const weight = note.start >= from && note.start < from + 0.5 ? 1.35 : 1
      const weightedDuration = overlap * weight
      total += weightedDuration
      if (tones.has(note.pitch % 12)) matched += weightedDuration
    }
  })
  return total ? matched / total : 0
}

/** 根据所选旋律在目标小节内的音符时值，为调性内的常见进行排序。 */
export function generateChordSuggestions(score: Score, trackIndex: number, key: string,
  startBar: number, endBar: number): ChordSuggestion[] {
  const track = score.tracks[trackIndex]
  const bars = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
  if (!track || track.is_drum) throw new Error('请选择一条旋律轨。')
  if (!Number.isInteger(startBar) || !Number.isInteger(endBar) || startBar < 1 || endBar < startBar || endBar > bars) {
    throw new Error(`请选择第 1 到第 ${bars} 小节范围。`)
  }
  const keyMatch = /^(C|C#|Db|D|D#|Eb|E|F|F#|Gb|G|G#|Ab|A|A#|Bb|B) (major|minor)$/i.exec(key)
  if (!keyMatch) throw new Error('请选择列表中的调性。')
  const normalizedKey = `${keyMatch[1][0].toUpperCase()}${keyMatch[1].slice(1)} ${keyMatch[2].toLowerCase()}`
  const tonic = rootFor(normalizedKey)
  const templates = normalizedKey.endsWith('minor') ? minorProgressions : majorProgressions
  const length = endBar - startBar + 1
  const names = usesFlats(normalizedKey) ? flatRoots : sharpRoots
  const barBeats = measureBeats(score.time_signature)

  return templates.map(template => {
    const degrees = Array.from({ length }, (_, index) => template.degrees[index % template.degrees.length])
    const chords = degrees.map(degree => `${names[(tonic + degree.offset) % 12]}${degree.quality}`)
    return {
      name: template.name,
      romanNumerals: degrees.map(degree => degree.roman),
      chords,
      fit: melodyFit(track, degrees, tonic, startBar, barBeats),
      key: normalizedKey,
    }
  }).sort((left, right) => right.fit - left.fit)
}

const keepOutsideRange = (note: Note, from: number, to: number): Note[] => {
  const end = note.start + note.duration
  if (end <= from || note.start >= to) return [note]
  const retained: Note[] = []
  if (note.start < from) retained.push({ ...note, duration: from - note.start })
  if (end > to) retained.push({ ...note, start: to, duration: end - to })
  return retained
}

/** 生成或更新独立和弦轨，仅替换所选小节，保留其他小节的原有伴奏音符。 */
export function buildSuggestedChordTrack(score: Score, suggestion: ChordSuggestion,
  startBar: number, endBar: number, style: ChordAccompanimentStyle, octave: number): Track {
  const barBeats = measureBeats(score.time_signature)
  const bars = Math.max(1, Math.ceil(score.total_beats / barBeats))
  if (!Number.isInteger(startBar) || !Number.isInteger(endBar) || startBar < 1 || endBar < startBar || endBar > bars) {
    throw new Error(`请选择第 1 到第 ${bars} 小节范围。`)
  }
  if (suggestion.chords.length !== endBar - startBar + 1) throw new Error('和弦方案与所选小节范围不一致，请重新生成。')
  const chords = Array.from({ length: bars }, () => '')
  suggestion.chords.forEach((chord, index) => { chords[startBar - 1 + index] = chord })
  const generated = generateChordAccompaniment(score, { key: suggestion.key, chords, style, octave })
  const existing = score.tracks.find(track => track.name === generated.name)
  if (existing) {
    const from = (startBar - 1) * barBeats
    const to = endBar * barBeats
    generated.notes.push(...existing.notes.flatMap(note => keepOutsideRange(note, from, to)))
    generated.notes.sort((left, right) => left.start - right.start || left.pitch - right.pitch)
  }
  return { ...generated, generated_by: 'editor-chord-suggestions' }
}
