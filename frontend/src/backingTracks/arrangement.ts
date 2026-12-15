import type { Note, Score, Track } from '../daw/score'

export type Groove = 'straight' | 'swing'
export type Chord = { symbol: string; root: number; intervals: number[]; rest: boolean }

const pitchClasses: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
}

export function parseChord(symbol: string): Chord {
  const token = symbol.trim()
  if (token === '-' || /^N\.C\.$/i.test(token)) return { symbol: 'N.C.', root: 0, intervals: [], rest: true }
  const match = /^([A-Ga-g])([#b]?)(maj7|Maj7|M7|major7|Major7|min7|minor7|m7|m|min|minor|7)?$/.exec(token)
  if (!match) throw new Error(`Unsupported chord “${symbol}”. Use major, minor (m), seventh (7), or N.C.`)
  const rootName = match[1].toUpperCase() + match[2]
  const quality = match[3] ?? ''
  const suffix = ['maj7', 'Maj7', 'M7', 'major7', 'Major7'].includes(quality) ? 'maj7'
    : ['m7', 'min7', 'minor7'].includes(quality) ? 'm7'
      : ['m', 'min', 'minor'].includes(quality) ? 'm' : quality
  return {
    symbol: `${rootName}${suffix}`,
    root: pitchClasses[rootName],
    intervals: suffix === 'm' ? [0, 3, 7]
      : suffix === 'maj7' ? [0, 4, 7, 11]
        : suffix === 'm7' ? [0, 3, 7, 10]
          : suffix === '7' ? [0, 4, 7, 10] : [0, 4, 7],
    rest: false,
  }
}

const note = (pitch: number, start: number, duration: number, velocity: number): Note => ({ pitch, start, duration, velocity })

function makeTracks(): Track[] {
  return [
    { name: 'Bass', role: 'bass', instrument: 'synth_bass_1', channel: 0, program: 38, is_drum: false, notes: [] },
    { name: 'Accompaniment', role: 'harmony', instrument: 'acoustic_grand_piano', channel: 1, program: 0, is_drum: false, notes: [] },
    { name: 'Drums', role: 'drums', instrument: 'standard_drum_kit', channel: 9, program: 0, is_drum: true, notes: [] },
  ]
}

export function buildBackingScore(chordSymbols: string[], bpm: number, groove: Groove): Score {
  if (!chordSymbols.length) throw new Error('Add at least one bar.')
  if (!Number.isInteger(bpm) || bpm < 40 || bpm > 220) throw new Error('Tempo must be between 40 and 220 BPM.')
  const chords = chordSymbols.map(parseChord)
  const tracks = makeTracks()
  const [bass, accompaniment, drums] = tracks

  chords.forEach((chord, bar) => {
    const start = bar * 4
    if (!chord.rest) {
      const root = 36 + chord.root
      const tones = chord.intervals.map(interval => 48 + chord.root + interval)

      if (groove === 'straight') {
        bass.notes.push(note(root, start, 1.65, 96), note(root + 7, start + 2, 1.65, 84))
        for (const beat of [0, 2]) {
          for (const tone of tones) accompaniment.notes.push(note(tone, start + beat, 1.72, 67))
        }
      } else {
        const walking = [root, root + chord.intervals[Math.min(1, chord.intervals.length - 1)], root + 7, root + 9]
        walking.forEach((pitch, beat) => bass.notes.push(note(pitch, start + beat, 0.82, beat === 0 ? 96 : 78)))
        for (const beat of [0.67, 2.67]) {
          for (const tone of tones) accompaniment.notes.push(note(tone, start + beat, 0.76, 62))
        }
      }
    }

    if (groove === 'straight') {
      drums.notes.push(note(36, start, 0.22, 105), note(38, start + 1, 0.18, 88),
        note(36, start + 2, 0.22, 94), note(38, start + 3, 0.18, 88))
      for (let eighth = 0; eighth < 8; eighth++) {
        drums.notes.push(note(42, start + eighth * 0.5, 0.09, eighth % 2 === 0 ? 61 : 46))
      }
    } else {
      drums.notes.push(note(36, start, 0.22, 102), note(38, start + 1, 0.18, 77),
        note(36, start + 2.5, 0.22, 83), note(38, start + 3, 0.18, 92))
      for (let eighth = 0; eighth < 6; eighth++) {
        drums.notes.push(note(51, start + eighth * (2 / 3), 0.11, eighth % 3 === 0 ? 58 : 43))
      }
    }
  })

  const totalBeats = chords.length * 4
  return {
    version: '1.0', title: 'Backing track', description: `Original ${groove} backing track`,
    tempo_bpm: bpm, duration_seconds: totalBeats * 60 / bpm, key: 'C major', time_signature: '4/4',
    ticks_per_beat: 480, total_beats: totalBeats, style: groove, mood: ['backing track'],
    chord_progression: chords.map(chord => chord.symbol), tracks, section_markers: [],
  }
}
