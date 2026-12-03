import { parseChord } from '../backingTracks/arrangement'
import { withTiming, type Note, type Score, type Track } from './score'

export type BandStyle = 'pop' | 'rock' | 'swing'

const note = (pitch: number, start: number, duration: number, velocity: number, volume: number): Note => ({
  pitch, start, duration, velocity: Math.max(1, Math.round(velocity * volume)),
})

/** Add deterministic 4/4 bass, chord, and drum tracks while retaining the source tracks. */
export function arrangeBackingBand(source: Score, progression: string, style: BandStyle, bpm: number, volume: number): Score {
  if (!Number.isFinite(volume) || volume < 0 || volume > 1) throw new Error('Backing volume must be between 0 and 100%.')
  if (!Number.isInteger(bpm) || bpm < 40 || bpm > 220) throw new Error('Tempo must be between 40 and 220 BPM.')
  const chords = progression.replaceAll('|', ' ').split(/[\s,;]+/).filter(Boolean).map(parseChord)
  if (!chords.length) throw new Error('Enter one chord per 4/4 bar.')
  if (chords.length > 128) throw new Error('A progression can contain at most 128 bars.')

  const bass: Note[] = []
  const harmony: Note[] = []
  const drums: Note[] = []
  chords.forEach((chord, bar) => {
    const start = bar * 4
    if (!chord.rest) {
      const root = 36 + chord.root
      const tones = chord.intervals.map(interval => 60 + chord.root + interval)
      if (style === 'swing') {
        const walking = [root, root + chord.intervals[Math.min(1, chord.intervals.length - 1)], root + 7, root + 9]
        walking.forEach((pitch, beat) => bass.push(note(pitch, start + beat, .82, beat === 0 ? 92 : 76, volume)))
        for (const beat of [.67, 2.67]) for (const pitch of tones) harmony.push(note(pitch, start + beat, .62, 70, volume))
      } else if (style === 'rock') {
        for (const [beat, pitch] of [[0, root], [1.5, root], [2, root + 7], [3, root]] as const) {
          bass.push(note(pitch, start + beat, .42, 94, volume))
        }
        for (const beat of [.5, 1.5, 2.5, 3.5]) for (const pitch of tones) harmony.push(note(pitch, start + beat, .38, 70, volume))
      } else {
        bass.push(note(root, start, .82, 88, volume), note(root + 7, start + 2, .82, 88, volume))
        for (const beat of [0, 2]) for (const pitch of tones) harmony.push(note(pitch, start + beat, 1.75, 70, volume))
      }
    }

    if (style === 'swing') {
      for (const [beat, pitch, velocity] of [[0, 36, 104], [1, 38, 80], [2, 36, 92], [3, 38, 86]] as const) {
        drums.push(note(pitch, start + beat, .16, velocity, volume))
      }
      for (const beat of [0, 2 / 3, 1, 5 / 3, 2, 8 / 3, 3, 11 / 3]) {
        drums.push(note(51, start + beat, .12, beat % 1 === 0 ? 65 : 48, volume))
      }
    } else {
      const snareBeats = style === 'rock' ? [1, 3] : [1, 3]
      for (const [beat, pitch, velocity] of [[0, 36, 106], [snareBeats[0], 38, 90], [2, 36, 98], [snareBeats[1], 38, 94]] as const) {
        drums.push(note(pitch, start + beat, .18, velocity, volume))
      }
      for (let eighth = 0; eighth < 8; eighth++) {
        drums.push(note(42, start + eighth * .5, .09, eighth % 2 === 0 ? 62 : 50, volume))
      }
    }
  })

  if (volume === 0) {
    bass.length = 0
    harmony.length = 0
    drums.length = 0
  }

  const used = new Set(source.tracks.flatMap(track => track.channel === 9 ? [] : [track.channel]))
  const free = Array.from({ length: 16 }, (_, channel) => channel).filter(channel => channel !== 9 && !used.has(channel))
  const channels = [...free, ...Array.from({ length: 16 }, (_, channel) => channel).filter(channel => channel !== 9)]
  const bandTracks: Track[] = [
    { name: 'Backing Bass', role: 'bass', instrument: 'synth_bass_1', channel: channels[0], program: 38, is_drum: false, notes: bass },
    { name: 'Backing Chords', role: 'harmony', instrument: 'acoustic_grand_piano', channel: channels[1], program: 0, is_drum: false, notes: harmony },
    { name: 'Backing Drums', role: 'drums', instrument: 'standard_drum_kit', channel: 9, program: 0, is_drum: true, notes: drums },
  ]
  const retained = source.tracks.filter(track => !track.name.startsWith('Backing '))
  const next: Score = {
    ...source,
    title: source.title.replace(/ with backing band$/, '') + ' with backing band',
    description: `${source.description}${source.description ? ' · ' : ''}${style} backing band`,
    tempo_bpm: bpm,
    time_signature: '4/4',
    style,
    chord_progression: chords.map(chord => chord.symbol),
    tracks: [...retained, ...bandTracks],
    total_beats: Math.max(source.total_beats, chords.length * 4),
  }
  return withTiming(next)
}

/** Render a small, deterministic PCM WAV from the workstation's current score. */
export function renderScoreWav(score: Score): Blob {
  const sampleRate = 22_050
  const beatSeconds = 60 / score.tempo_bpm
  const endBeat = Math.max(score.total_beats, ...score.tracks.flatMap(track => track.notes.map(item => item.start + item.duration)))
  const frameCount = Math.max(1, Math.ceil((endBeat * beatSeconds + .35) * sampleRate))
  const samples = new Float32Array(frameCount)
  let seed = 0x12345678
  for (const track of score.tracks) {
    for (const item of track.notes) {
      const start = Math.round(item.start * beatSeconds * sampleRate)
      const length = Math.min(frameCount - start, Math.max(1, Math.round(item.duration * beatSeconds * sampleRate)))
      const amp = (item.velocity / 127) ** 1.5 * (track.is_drum ? .23 : .17)
      const frequency = 440 * 2 ** ((item.pitch - 69) / 12)
      for (let offset = 0; offset < length; offset++) {
        const time = offset / sampleRate
        let sample: number
        if (track.is_drum && [35, 36].includes(item.pitch)) {
          sample = Math.sin(2 * Math.PI * (120 * time - 42 * time * offset / length)) * Math.exp(-time * 24)
        } else if (track.is_drum) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
          const noise = seed / 2147483648 - 1
          sample = noise * Math.exp(-time * ([42, 44, 46, 51].includes(item.pitch) ? 34 : 18))
        } else {
          const envelope = Math.min(1, offset / (sampleRate * .006)) * Math.exp(-time * (track.program === 38 ? 1.8 : 2.8))
          sample = (Math.sin(2 * Math.PI * frequency * time) * .72
            + Math.sin(4 * Math.PI * frequency * time) * .2
            + Math.sin(6 * Math.PI * frequency * time) * .08) * envelope
        }
        samples[start + offset] += amp * sample
      }
    }
  }

  const output = new ArrayBuffer(44 + frameCount * 2)
  const view = new DataView(output)
  const text = (offset: number, value: string) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + frameCount * 2, true); text(8, 'WAVE')
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true)
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frameCount * 2, true)
  for (let index = 0; index < frameCount; index++) {
    view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, samples[index])) * 32767), true)
  }
  return new Blob([output], { type: 'audio/wav' })
}
