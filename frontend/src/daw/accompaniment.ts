import { parseChord } from '../backingTracks/arrangement'
import { MAX_BEATS, measureBeats, type Note, type Score, type Track } from './score'

export type AccompanimentStyle = 'block' | 'broken' | 'bass'
export type AccompanimentDensity = 'sparse' | 'steady' | 'busy'

export interface AccompanimentOptions {
  progression: string
  barsPerChord: number
  style: AccompanimentStyle
  octave: number
  density: AccompanimentDensity
}

const pulseCount = (density: AccompanimentDensity, beats: number) =>
  density === 'sparse' ? 1 : density === 'steady' ? Math.ceil(beats) : Math.ceil(beats) * 2

const makeNote = (pitch: number, start: number, duration: number, velocity: number): Note =>
  ({ pitch, start: Number(start.toFixed(6)), duration: Number(duration.toFixed(6)), velocity })

function channelFor(score: Score) {
  const channels = new Set(score.tracks.map(track => track.channel))
  const free = Array.from({ length: 16 }, (_, index) => index).find(index => index !== 9 && !channels.has(index))
  if (free === undefined) throw new Error('All 15 melodic MIDI channels are in use. Free a channel before adding accompaniment.')
  return free
}

/** Build one ordinary piano or bass track, leaving the composition untouched. */
export function generateAccompaniment(score: Score, options: AccompanimentOptions): Track {
  const { progression, barsPerChord, style, octave, density } = options
  if (!Number.isInteger(barsPerChord) || barsPerChord < 1 || barsPerChord > 8) {
    throw new Error('Bars per chord must be between 1 and 8.')
  }
  if (!Number.isInteger(octave) || octave < 2 || octave > 6) throw new Error('Choose an octave from 2 to 6.')
  const chords = progression.replaceAll('|', ' ').split(/[\s,;]+/).filter(Boolean).map(parseChord)
  if (!chords.length) throw new Error('Enter a chord progression.')
  const barBeats = measureBeats(score.time_signature)
  const totalBeats = barBeats * barsPerChord
  if (chords.length * barsPerChord > 128) throw new Error('An accompaniment can contain at most 128 bars.')
  if (chords.length * totalBeats > MAX_BEATS) throw new Error(`This progression exceeds the ${MAX_BEATS}-beat editor limit.`)
  const base = (octave + 1) * 12
  const notes: Note[] = []
  chords.forEach((chord, chordIndex) => {
    if (chord.rest) return
    const chordStart = chordIndex * totalBeats
    const root = base + chord.root
    const tones = chord.intervals.map(interval => root + interval)
    const bars = barsPerChord
    for (let bar = 0; bar < bars; bar++) {
      const start = chordStart + bar * barBeats
      const count = pulseCount(density, barBeats)
      const step = barBeats / count
      const duration = Math.max(0.12, step * (style === 'block' ? 0.92 : 0.72))
      if (style === 'block') {
        for (let pulse = 0; pulse < count; pulse++) {
          for (const pitch of tones) notes.push(makeNote(pitch, start + pulse * step, duration, 74))
        }
      } else if (style === 'broken') {
        const pattern = [0, 1, 2, 3, 2, 1, 0, 1]
        const events = density === 'sparse' ? Math.max(3, Math.ceil(barBeats)) : count * (density === 'busy' ? 2 : 1)
        const eventStep = barBeats / events
        for (let event = 0; event < events; event++) {
          const tone = pattern[event % pattern.length] % tones.length
          notes.push(makeNote(tones[tone], start + event * eventStep, Math.max(0.12, eventStep * 0.72), event % 4 === 0 ? 78 : 66))
        }
      } else {
        const bassRoot = Math.max(24, root - 12)
        for (let pulse = 0; pulse < count; pulse++) {
          notes.push(makeNote(bassRoot, start + pulse * step, Math.max(0.12, step * 0.84), pulse === 0 ? 84 : 68))
        }
      }
    }
  })

  const isBass = style === 'bass'
  return {
    name: isBass ? 'Accompaniment Bass' : style === 'block' ? 'Block Chords' : 'Broken Piano',
    role: isBass ? 'bass' : 'accompaniment',
    instrument: isBass ? 'synth_bass_1' : 'acoustic_grand_piano',
    channel: channelFor(score),
    program: isBass ? 38 : 0,
    is_drum: false,
    notes,
  }
}
