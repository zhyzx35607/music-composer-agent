import { voiceFor, type Note, type Score, type Voice } from './score'
import { normalizeTrackMixSettings, type TrackMixSettings } from './trackMix'

const SAMPLE_RATE = 22_050
const TAIL_SECONDS = 0.35

/**
 * Render the workstation's built-in synthesis voices to a PCM WAV.
 * This deliberately uses no samples, SoundFont, server, or browser audio device.
 */
export function renderTrackMixWav(score: Score, settings?: TrackMixSettings): Blob {
  const controls = normalizeTrackMixSettings(score, settings)
  const hasSolo = controls.some(control => control.solo)
  const endBeat = Math.max(score.total_beats,
    ...score.tracks.flatMap(track => track.notes.map(note => note.start + note.duration)))
  const frameCount = Math.max(1, Math.ceil((endBeat * 60 / score.tempo_bpm + TAIL_SECONDS) * SAMPLE_RATE))
  const samples = new Float32Array(frameCount)

  score.tracks.forEach((track, trackIndex) => {
    const control = controls[trackIndex]
    if (control.muted || (hasSolo && !control.solo) || control.volume <= 0) return
    const voice = voiceFor(track)
    for (const note of track.notes) renderNote(samples, note, voice, score.tempo_bpm, control.volume)
  })

  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  const masterGain = peak > 0.96 ? 0.96 / peak : 1
  const bytes = new ArrayBuffer(44 + frameCount * 2)
  const view = new DataView(bytes)
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + frameCount * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, frameCount * 2, true)
  for (let index = 0; index < frameCount; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index] * masterGain))
    view.setInt16(44 + index * 2, Math.round(sample * 32767), true)
  }
  return new Blob([bytes], { type: 'audio/wav' })
}

function renderNote(output: Float32Array, note: Note, voice: Voice, tempo: number, trackVolume: number) {
  const secondsPerBeat = 60 / tempo
  const start = Math.round(note.start * secondsPerBeat * SAMPLE_RATE)
  if (start >= output.length) return
  const held = Math.max(0.02, note.duration * secondsPerBeat)
  const release = voice === 'strings' ? 0.23 : voice === 'drums' ? drumTail(note.pitch) : 0.11
  const end = voice === 'drums' ? release : held + release
  const fall = voice === 'drums' ? release * 0.4 : held
  const length = Math.min(output.length - start, Math.ceil(end * SAMPLE_RATE))
  const amplitude = (note.velocity / 127) ** 1.45 * 0.18 * trackVolume
  const frequency = 440 * 2 ** ((note.pitch - 69) / 12)
  const attack = voice === 'strings' ? Math.min(0.095, held * 0.5) : voice === 'drums' ? 0.002 : 0.006
  const hold = voice === 'drums' ? 0.42 : voice === 'strings' ? 0.76 : voice === 'bass' ? 0.67 : 0.28
  let noiseSeed = 0x12345678
  let previousNoise = 0

  for (let offset = 0; offset < length; offset++) {
    const time = offset / SAMPLE_RATE
    const envelope = gainAt(time, fall, end, attack, hold)
    const wave = voice === 'drums'
      ? drumSample(note.pitch, time, held, offset, () => {
        noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0
        const noise = noiseSeed / 2147483648 - 1
        const highPassed = noise - previousNoise * 0.92
        previousNoise = noise
        return highPassed
      })
      : pitchedSample(voice, frequency, time)
    output[start + offset] += amplitude * envelope * wave
  }
}

/** `gainAt` returns a unit envelope; amplitude is applied separately. */
function gainAt(time: number, fall: number, end: number, attack: number, hold: number) {
  if (time < attack) return (0.0001 + (1 - 0.0001) * time / attack)
  if (time < fall) {
    const progress = (time - attack) / Math.max(0.0001, fall - attack)
    return Math.exp(Math.log(Math.max(0.0001, hold)) * Math.max(0, progress))
  }
  const releaseProgress = Math.max(0, Math.min(1, (time - fall) / Math.max(0.0001, end - fall)))
  const startLevel = Math.max(0.0001, hold)
  return Math.exp(Math.log(0.0001 / startLevel) * releaseProgress)
}

function pitchedSample(voice: Exclude<Voice, 'drums'>, frequency: number, time: number) {
  const sine = (hz: number) => Math.sin(2 * Math.PI * hz * time)
  const triangle = (hz: number) => 2 * Math.abs(2 * ((hz * time) % 1) - 1) - 1
  const saw = (hz: number) => 2 * ((hz * time) % 1) - 1
  if (voice === 'piano') return triangle(frequency) * 0.76 + sine(frequency * 2) * 0.24 + sine(frequency * 3) * 0.1
  if (voice === 'electric') return sine(frequency) * 0.87 + sine(frequency * 2) * 0.19 + triangle(frequency * 4) * 0.07
  if (voice === 'strings') {
    return saw(frequency * 2 ** (-9 / 1200)) * 0.36 + saw(frequency * 2 ** (9 / 1200)) * 0.36
      + triangle(frequency) * 0.27
  }
  const bassFilter = 0.65 + 0.35 * Math.exp(-time * 5)
  return (saw(frequency) * 0.58 + sine(frequency * 0.5) * 0.42) * bassFilter
}

function drumTail(pitch: number) {
  if (pitch === 46) return 0.28
  if ([42, 44, 49, 51].includes(pitch)) return 0.055
  return 0.16
}

function drumSample(pitch: number, time: number, _held: number, offset: number, noise: () => number) {
  if (pitch === 35 || pitch === 36) {
    const sweep = Math.min(time, 0.14)
    const phase = 2 * Math.PI * (145 * sweep + (42 - 145) * sweep * sweep / (2 * 0.14))
    return Math.sin(phase) * Math.exp(-time * 24)
  }
  const hat = [42, 44, 46, 49, 51].includes(pitch)
  const sample = noise()
  const tone = Math.sin(2 * Math.PI * (hat ? 6000 : 1500) * offset / SAMPLE_RATE)
  return (hat ? sample * 0.8 + tone * 0.2 : sample * 0.7 + tone * 0.3)
}
