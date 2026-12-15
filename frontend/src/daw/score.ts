import { parseSectionMarkers, type SectionMarker } from './songSections'

export interface Note {
  pitch: number
  start: number
  duration: number
  velocity: number
}

export interface Track {
  name: string
  role: string
  instrument: string
  channel: number
  program: number
  is_drum: boolean
  generated_by?: string
  notes: Note[]
}

export interface MidiSource {
  format: 0 | 1
  division: number
  track_chunks: string[]
  score_track_sources: number[]
  score_track_channels: number[]
}

export interface DrumAccompanimentConfig {
  enabled: boolean
  pattern: 'pop' | 'rock' | 'light'
  bpm: number
  intensity: number
  volume: number
  startBar: number
  endBar: number
  muted: boolean
}

export interface Score {
  version: '1.0'
  title: string
  description: string
  tempo_bpm: number
  duration_seconds: number
  key: string
  time_signature: string
  ticks_per_beat: 480
  total_beats: number
  style: string
  mood: string[]
  chord_progression: string[]
  tracks: Track[]
  section_markers: SectionMarker[]
  midi_source?: MidiSource
  drum_accompaniment?: DrumAccompanimentConfig
}

export const MAX_BEATS = 672
export const SWATCHES = ['#60a5fa', '#c084fc', '#34d399', '#fb923c', '#f472b6', '#facc15']
export const trackColor = (index: number) => SWATCHES[index % SWATCHES.length]
export const pitchName = (pitch: number) =>
  ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'][pitch % 12] + (Math.floor(pitch / 12) - 1)
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const isBlackKey = (pitch: number) => [1, 3, 6, 8, 10].includes(pitch % 12)
export const beatAt = (value: number, snap: number) => Math.max(0, Math.round(value / snap) * snap)
export const noteEnd = (note: Note) => note.start + note.duration
export const endBeat = (tracks: Track[]) => tracks.reduce(
  (end, track) => track.notes.reduce((latest, note) => Math.max(latest, noteEnd(note)), end), 0,
)

export function parseMeter(signature: string): [number, number] {
  if (!/^\d{1,2}\/(1|2|4|8|16|32)$/.test(signature)) throw new Error('Invalid time signature')
  const [count, unit] = signature.split('/').map(Number)
  if (!count) throw new Error('Invalid time signature')
  return [count, unit]
}

export function measureBeats(signature: string) {
  const [count, unit] = parseMeter(signature)
  return count * 4 / unit
}

export type Voice = 'piano' | 'electric' | 'strings' | 'bass' | 'drums'
export const VOICES: Record<Voice, { label: string; program: number; instrument: string }> = {
  piano: { label: 'Piano', program: 0, instrument: 'acoustic_grand_piano' },
  electric: { label: 'Electric piano', program: 4, instrument: 'electric_piano_1' },
  strings: { label: 'Strings', program: 48, instrument: 'string_ensemble_1' },
  bass: { label: 'Synth bass', program: 38, instrument: 'synth_bass_1' },
  drums: { label: 'Drums', program: 0, instrument: 'standard_drum_kit' },
}

export function voiceFor(track: Track): Voice {
  if (track.is_drum) return 'drums'
  if (track.program >= 32 && track.program <= 39) return 'bass'
  if ((track.program >= 40 && track.program <= 51) || track.role === 'strings') return 'strings'
  if (track.program >= 4 && track.program <= 7) return 'electric'
  return 'piano'
}

export function setVoice(score: Score, trackIndex: number, voice: Voice): Score {
  const track = score.tracks[trackIndex]
  const drums = voice === 'drums'
  const channels = new Set(score.tracks.filter((_, index) => index !== trackIndex).map(t => t.channel))
  const channel = drums ? 9 : track.channel !== 9 ? track.channel
    : Array.from({ length: 16 }, (_, i) => i).find(i => i !== 9 && !channels.has(i)) ?? 0
  const { program, instrument } = VOICES[voice]
  return { ...score, tracks: score.tracks.map((value, index) => index === trackIndex
    ? { ...value, program, instrument, channel, is_drum: drums } : value) }
}

export function withTiming(score: Score): Score {
  const bar = measureBeats(score.time_signature)
  const total = Number((Math.ceil(Math.max(score.total_beats, endBeat(score.tracks), 5 * score.tempo_bpm / 60) / bar) * bar).toFixed(6))
  return { ...score, total_beats: total, duration_seconds: total * 60 / score.tempo_bpm }
}

export interface Selection { track: number; note: number }

export function editNote(score: Score, selection: Selection, value: Note | null): Score {
  return withTiming({ ...score, tracks: score.tracks.map((track, index) => {
    if (index !== selection.track) return track
    const notes = track.notes.slice()
    if (value === null) notes.splice(selection.note, 1)
    else notes[selection.note] = value
    return { ...track, notes }
  }) })
}

export function findNote(score: Score, beat: number, pitch: number, activeTrack: number): Selection | undefined {
  const order = [activeTrack, ...score.tracks.map((_, i) => i).filter(i => i !== activeTrack).reverse()]
  for (const track of order) {
    const note = score.tracks[track].notes.findLastIndex(n => n.pitch === pitch && beat >= n.start && beat < noteEnd(n))
    if (note !== -1) return { track, note }
  }
  return undefined
}

export function moveNote(note: Note, beatDelta: number, pitchDelta: number, snap: number): Note {
  return { ...note,
    start: clamp(beatAt(note.start + beatDelta, snap), 0, MAX_BEATS - note.duration),
    pitch: clamp(note.pitch + pitchDelta, 0, 127),
  }
}

export function resizeNote(note: Note, delta: number, snap: number): Note {
  return { ...note, duration: clamp(beatAt(note.duration + delta, snap), snap, Math.min(32, MAX_BEATS - note.start)) }
}

function number(value: unknown, min: number, max: number, field: string, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
      (integer && !Number.isInteger(value))) throw new Error(`Invalid ${field}: expected ${min}–${max}`)
  return value
}
function string(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 140) : fallback
}
function strings(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback
  const list = value.slice(0, 512).filter((item): item is string => typeof item === 'string').map(item => item.slice(0, 140))
  return list.length ? list : fallback
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${field}`)
  return value as Record<string, unknown>
}

export function parseScore(value: unknown): Score {
  const data = record(value, 'score')
  if (data.version !== '1.0') throw new Error('Expected music_json version 1.0')
  const tempo = number(data.tempo_bpm, 40, 220, 'tempo')
  if (!Array.isArray(data.tracks) || !data.tracks.length || data.tracks.length > 32) {
    throw new Error('Expected 1–32 tracks')
  }
  const meter = string(data.time_signature, '4/4')
  parseMeter(meter)
  let drumAccompaniment: DrumAccompanimentConfig | undefined
  if (data.drum_accompaniment !== undefined) {
    const settings = record(data.drum_accompaniment, 'drum accompaniment settings')
    const pattern = settings.pattern
    if (pattern !== 'pop' && pattern !== 'rock' && pattern !== 'light') throw new Error('Invalid drum accompaniment pattern')
    const startBar = settings.startBar ?? settings.start_bar
    const endBar = settings.endBar ?? settings.end_bar
    if (typeof settings.enabled !== 'boolean' || typeof settings.muted !== 'boolean') {
      throw new Error('Invalid drum accompaniment enabled or muted setting')
    }
    drumAccompaniment = {
      enabled: settings.enabled,
      pattern,
      bpm: number(settings.bpm, 40, 220, 'drum accompaniment tempo'),
      intensity: number(settings.intensity, 1, 127, 'drum accompaniment intensity', true),
      volume: number(settings.volume, 0, 1, 'drum accompaniment volume'),
      startBar: number(startBar, 1, 168, 'drum accompaniment start bar', true),
      endBar: number(endBar, 1, 168, 'drum accompaniment end bar', true),
      muted: settings.muted,
    }
    if (drumAccompaniment.endBar < drumAccompaniment.startBar) {
      throw new Error('Drum accompaniment end bar must not precede its start bar')
    }
  }
  let noteCount = 0
  const tracks = data.tracks.map((entry, index): Track => {
    const track = record(entry, 'track')
    if (!Array.isArray(track.notes)) throw new Error('Expected an array of notes on every track')
    noteCount += track.notes.length
    if (noteCount > 20000) throw new Error('Maximum 20,000 notes per score')
    const channel = number(track.channel, 0, 15, 'MIDI channel', true)
    if (track.is_drum !== (channel === 9)) throw new Error('Percussion must use MIDI channel 10')
    return {
      name: string(track.name, `Track ${index + 1}`),
      role: string(track.role, channel === 9 ? 'drums' : 'melody'),
      instrument: string(track.instrument, 'acoustic_grand_piano'),
      channel,
      program: number(track.program, 0, 127, 'MIDI program', true),
      is_drum: channel === 9,
      ...(typeof track.generated_by === 'string' ? { generated_by: track.generated_by } : {}),
      notes: track.notes.map((entry): Note => {
        const note = record(entry, 'note')
        const start = number(note.start, 0, MAX_BEATS, 'note start')
        const duration = number(note.duration, Number.EPSILON, 32, 'note duration')
        if (start + duration > MAX_BEATS) throw new Error('Note exceeds the editor timeline')
        return { pitch: number(note.pitch, 0, 127, 'MIDI pitch', true), start, duration,
          velocity: number(note.velocity, 1, 127, 'velocity', true) }
      }),
    }
  })
  const total = Math.max(number(data.total_beats, 0.125, MAX_BEATS, 'score length'), endBeat(tracks))
  const sectionMarkers = parseSectionMarkers(data.section_markers, total)
  let midiSource: MidiSource | undefined
  if (data.midi_source !== undefined) {
    const source = record(data.midi_source, 'MIDI source')
    if (source.format !== 0 && source.format !== 1) throw new Error('Invalid MIDI source format')
    const division = number(source.division, 1, 0x7fff, 'MIDI source division', true)
    if (!Array.isArray(source.track_chunks) || source.track_chunks.length > 128 ||
        !source.track_chunks.every(chunk => typeof chunk === 'string' && chunk.length <= 20_000_000)) {
      throw new Error('Invalid MIDI source tracks')
    }
    const indices = (value: unknown, field: string, max: number) => {
      if (!Array.isArray(value) || value.length > tracks.length ||
          !value.every(index => Number.isInteger(index) && index >= 0 && index < max)) {
        throw new Error(`Invalid ${field}`)
      }
      return value as number[]
    }
    midiSource = {
      format: source.format,
      division,
      track_chunks: source.track_chunks as string[],
      score_track_sources: indices(source.score_track_sources, 'MIDI source mapping', source.track_chunks.length),
      score_track_channels: indices(source.score_track_channels, 'MIDI source channels', 16),
    }
    if (midiSource.score_track_sources.length !== midiSource.score_track_channels.length) {
      throw new Error('Invalid MIDI source track mapping')
    }
  }
  return {
    version: '1.0', title: string(data.title, 'Untitled score'), description: string(data.description, ''),
    tempo_bpm: tempo, duration_seconds: total * 60 / tempo,
    key: string(data.key, 'C major'), time_signature: meter, ticks_per_beat: 480,
    total_beats: total, style: string(data.style, 'Piano roll'),
    mood: strings(data.mood, ['original']), chord_progression: strings(data.chord_progression, ['N.C.']),
    tracks, section_markers: sectionMarkers,
    ...(drumAccompaniment ? { drum_accompaniment: drumAccompaniment } : {}),
    ...(midiSource ? { midi_source: midiSource } : {}),
  }
}

const track = (name: string, role: string, voice: Voice, channel: number): Track => ({
  name, role, instrument: VOICES[voice].instrument, program: VOICES[voice].program, channel,
  is_drum: voice === 'drums', notes: [],
})

export function demoScore(): Score {
  const chords = [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 69]]
  const phrases = [[72, 76, 79, 74], [72, 76, 81, 79], [77, 76, 72, 69], [74, 71, 69, 67]]
  const tracks = [track('Lead', 'melody', 'piano', 0), track('Keys', 'harmony', 'electric', 1),
    track('Bass', 'bass', 'bass', 2), track('Kit', 'drums', 'drums', 9)]
  const add = (track: number, pitch: number, start: number, duration: number, velocity: number) =>
    tracks[track].notes.push({ pitch, start, duration, velocity })
  for (let bar = 0; bar < 8; bar++) {
    const start = bar * 4
    const chord = chords[bar % 4]
    phrases[bar % 4].forEach((pitch, i) => add(0, pitch + (bar === 7 && i === 3 ? 5 : 0),
      start + [0, 1, 2.5, 3.25][i], [0.75, 1.25, 0.5, 0.75][i], i === 0 ? 92 : 78))
    chord.forEach((pitch, i) => add(1, pitch, start + i * 0.125, 3.5 - i * 0.125, 60))
    add(2, chord[0] - 24, start, 1.75, 88)
    add(2, chord[2] - 24, start + 2, 1.75, 74)
    for (let i = 0; i < 8; i++) add(3, 42, start + i * 0.5, 0.125, i % 2 ? 47 : 65)
    add(3, 36, start, 0.25, 107)
    add(3, 36, start + 2.5, 0.25, 87)
    add(3, 38, start + 1, 0.25, 101)
    add(3, 38, start + 3, 0.25, 98)
  }
  return withTiming({
    version: '1.0', title: 'Afterglow', description: 'Original procedural demo', tempo_bpm: 104,
    duration_seconds: 0, key: 'C major', time_signature: '4/4', ticks_per_beat: 480, total_beats: 32,
    style: 'Lo-fi', mood: ['warm'], chord_progression: ['Cmaj7', 'Am7', 'Fmaj7', 'Gadd9'], tracks, section_markers: [],
  })
}
