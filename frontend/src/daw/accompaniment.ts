import { parseChord, type Chord } from '../backingTracks/arrangement'
import { MAX_BEATS, measureBeats, type Note, type Score, type Track } from './score'

export type ChordAccompanimentStyle = 'block' | 'broken'

export interface ChordAccompanimentConfig {
  key: string
  chords: string[]
  style: ChordAccompanimentStyle
  octave: number
}

export const CHORD_TRACK_NAME = '钢琴和弦伴奏'

export const CHORD_KEYS = [
  { label: 'C 大调', key: 'C major', tonic: 0, minor: false },
  { label: 'G 大调', key: 'G major', tonic: 7, minor: false },
  { label: 'D 大调', key: 'D major', tonic: 2, minor: false },
  { label: 'A 大调', key: 'A major', tonic: 9, minor: false },
  { label: 'E 大调', key: 'E major', tonic: 4, minor: false },
  { label: 'B 大调', key: 'B major', tonic: 11, minor: false },
  { label: '升 F 大调', key: 'F# major', tonic: 6, minor: false },
  { label: '降 D 大调', key: 'Db major', tonic: 1, minor: false },
  { label: '降 A 大调', key: 'Ab major', tonic: 8, minor: false },
  { label: '降 E 大调', key: 'Eb major', tonic: 3, minor: false },
  { label: '降 B 大调', key: 'Bb major', tonic: 10, minor: false },
  { label: 'F 大调', key: 'F major', tonic: 5, minor: false },
  { label: 'A 小调', key: 'A minor', tonic: 9, minor: true },
  { label: 'E 小调', key: 'E minor', tonic: 4, minor: true },
  { label: 'B 小调', key: 'B minor', tonic: 11, minor: true },
  { label: '升 F 小调', key: 'F# minor', tonic: 6, minor: true },
  { label: '升 C 小调', key: 'C# minor', tonic: 1, minor: true },
  { label: '升 G 小调', key: 'G# minor', tonic: 8, minor: true },
  { label: '升 D 小调', key: 'D# minor', tonic: 3, minor: true },
  { label: '降 B 小调', key: 'Bb minor', tonic: 10, minor: true },
  { label: 'F 小调', key: 'F minor', tonic: 5, minor: true },
  { label: 'C 小调', key: 'C minor', tonic: 0, minor: true },
  { label: 'G 小调', key: 'G minor', tonic: 7, minor: true },
  { label: 'D 小调', key: 'D minor', tonic: 2, minor: true },
] as const

const SHARP_ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLAT_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

export function defaultChordSymbols(key: string, bars: number): string[] {
  const selected = CHORD_KEYS.find(item => item.key === key) ?? CHORD_KEYS[0]
  const roots = selected.minor ? [0, 8, 5, 7] : [0, 7, 9, 5]
  const qualities = selected.minor ? ['m', '', 'm', '7'] : ['', '', 'm', '']
  const useFlats = /^(?:F|Bb|Eb|Ab|Db) major$|^(?:D|G|C|F|Bb) minor$/.test(selected.key)
  const names = useFlats ? FLAT_ROOTS : SHARP_ROOTS
  return Array.from({ length: bars }, (_, index) => {
    const position = index % roots.length
    return `${names[(selected.tonic + roots[position]) % 12]}${qualities[position]}`
  })
}

export function defaultChordAccompaniment(score: Score): ChordAccompanimentConfig {
  const key = CHORD_KEYS.find(item => item.key.toLowerCase() === score.key.toLowerCase())?.key ?? 'C major'
  const bars = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
  return { key, chords: defaultChordSymbols(key, bars), style: 'block', octave: 4 }
}

export function resizeChordConfig(config: ChordAccompanimentConfig, bars: number): ChordAccompanimentConfig {
  const length = Math.max(1, Math.min(128, Math.floor(bars)))
  const defaults = defaultChordSymbols(config.key, length)
  return { ...config, chords: Array.from({ length }, (_, index) => config.chords[index] ?? defaults[index]) }
}

export function parseChordAccompanimentConfig(value: unknown, score: Score): ChordAccompanimentConfig {
  const fallback = defaultChordAccompaniment(score)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback
  const candidate = value as Partial<ChordAccompanimentConfig>
  const key = CHORD_KEYS.some(item => item.key === candidate.key) ? candidate.key! : fallback.key
  const style: ChordAccompanimentStyle = candidate.style === 'broken' ? 'broken' : 'block'
  const octave = Number.isInteger(candidate.octave) && candidate.octave! >= 2 && candidate.octave! <= 5
    ? candidate.octave! : fallback.octave
  const chordRows = Array.isArray(candidate.chords)
    ? candidate.chords.slice(0, 128).map(chord => typeof chord === 'string' ? chord.slice(0, 12) : '')
    : fallback.chords
  return resizeChordConfig({ key, chords: chordRows, style, octave },
    Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature))))
}

function channelFor(score: Score) {
  const generated = score.tracks.find(track => track.name === CHORD_TRACK_NAME)
  const occupied = new Set(score.tracks.filter(track => track !== generated).map(track => track.channel))
  if (generated && generated.channel !== 9 && !occupied.has(generated.channel)) return generated.channel
  const free = Array.from({ length: 16 }, (_, index) => index).find(index => index !== 9 && !occupied.has(index))
  if (free === undefined) throw new Error('所有旋律 MIDI 通道均已占用，请先释放一个通道。')
  return free
}

const makeNote = (pitch: number, start: number, duration: number, velocity: number): Note =>
  ({ pitch, start: Number(start.toFixed(6)), duration: Number(duration.toFixed(6)), velocity })

/** 为现有作品生成一条按小节对齐、可独立编辑的钢琴和弦轨。 */
export function generateChordAccompaniment(score: Score, config: ChordAccompanimentConfig): Track {
  if (!CHORD_KEYS.some(item => item.key === config.key)) throw new Error('请选择列表中的调性。')
  if (config.style !== 'block' && config.style !== 'broken') throw new Error('请选择柱式或分解和弦。')
  if (!Number.isInteger(config.octave) || config.octave < 2 || config.octave > 5) throw new Error('伴奏音区请选择 C2 到 C5。')
  const bars = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
  if (config.chords.length !== bars) throw new Error(`请为旋律的 ${bars} 个小节各填写一个和弦。`)
  const barBeats = measureBeats(score.time_signature)
  if (bars * barBeats > MAX_BEATS) throw new Error(`和弦进行超过编辑器的 ${MAX_BEATS} 拍上限。`)

  const notes: Note[] = []
  const base = (config.octave + 1) * 12
  config.chords.forEach((symbol, bar) => {
    if (!symbol.trim()) return
    let chord: Chord
    try { chord = parseChord(symbol) }
    catch { throw new Error(`第 ${bar + 1} 小节的“${symbol}”不是有效和弦，请填写 C、Am 或 G7 等和弦。`) }
    if (chord.rest) return
    const tones = chord.intervals.map(interval => base + chord.root + interval)
    const start = bar * barBeats
    if (config.style === 'block') {
      notes.push(...tones.map(pitch => makeNote(pitch, start, Math.max(.12, barBeats - .08), 78)))
      return
    }
    const eventCount = Math.max(1, Math.round(barBeats * 2))
    const step = barBeats / eventCount
    const pattern = tones.length >= 4 ? [0, 1, 2, 3, 2, 1, 2, 1] : [0, 1, 2, 1, 2, 1, 0, 1]
    for (let event = 0; event < eventCount; event++) {
      notes.push(makeNote(tones[pattern[event % pattern.length] % tones.length], start + event * step,
        Math.max(.12, step * .82), event % 4 === 0 ? 80 : 67))
    }
  })
  if (notes.some(note => note.pitch < 0 || note.pitch > 127)) throw new Error('所选音区超出 MIDI 音高范围。')
  return { name: CHORD_TRACK_NAME, role: 'harmony', instrument: 'acoustic_grand_piano',
    channel: channelFor(score), program: 0, is_drum: false, notes }
}
