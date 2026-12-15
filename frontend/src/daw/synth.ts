import { voiceFor, type Note, type Score, type Voice } from './score'
import { scheduleMetronomeClick } from './metronome'

export interface MetronomeSettings {
  beatsPerMeasure: number
  accentSound: 'high' | 'woodblock'
}

export interface PlaybackLoop {
  startBeat: number
  endBeat: number
  getScore: () => Score
  onLoop?: (iteration: number) => void
}

export const midiFrequency = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12)
export const secondsPerBeat = (tempo: number) => 60 / tempo

function drumTail(pitch: number) {
  if (pitch === 35 || pitch === 36) return 0.23
  if (pitch === 37) return 0.08
  if (pitch === 46) return 0.28
  if (pitch === 49) return 0.32
  if ([42, 44, 51].includes(pitch)) return 0.055
  return 0.16
}

/** A small, deterministic one-shot used by both live playback and WAV export. */
export function synthesizeDrumSample(pitch: number, sampleRate: number): Float32Array {
  const tail = drumTail(pitch)
  const length = Math.ceil(tail * sampleRate)
  const sample = new Float32Array(length)
  const fall = tail * 0.4
  const kick = pitch === 35 || pitch === 36
  const hat = [42, 44, 46, 49, 51].includes(pitch)
  const highPass = 1 - Math.exp(-2 * Math.PI * 6000 / sampleRate)
  const lowerCutoff = 1 - Math.exp(-2 * Math.PI * 600 / sampleRate)
  const upperCutoff = 1 - Math.exp(-2 * Math.PI * 4000 / sampleRate)
  let state = 0x12345678
  let low = 0
  let lowerBand = 0
  let upperBand = 0

  for (let offset = 0; offset < length; offset++) {
    const time = offset / sampleRate
    let envelope: number
    if (time < 0.002) envelope = 0.0001 + (1 - 0.0001) * time / 0.002
    else if (time < fall) envelope = Math.exp(Math.log(0.42) * (time - 0.002) / (fall - 0.002))
    else envelope = 0.42 * Math.exp(Math.log(0.0001 / 0.42) * (time - fall) / (tail - fall))

    if (kick) {
      const phase = 2 * Math.PI * (42 * time + 103 * (1 - Math.exp(-24 * time)) / 24)
      sample[offset] = Math.sin(phase) * envelope
      continue
    }

    if (pitch === 37) {
      sample[offset] = (Math.sin(2 * Math.PI * 1700 * time) * 0.7
        + Math.sin(2 * Math.PI * 900 * time) * 0.3) * envelope * Math.exp(-time * 40)
      continue
    }

    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    const noise = state / 2147483648 - 1
    let waveform: number
    if (hat) {
      low += highPass * (noise - low)
      waveform = noise - low
    } else {
      lowerBand += upperCutoff * (noise - lowerBand)
      upperBand += lowerCutoff * (noise - upperBand)
      waveform = (lowerBand - upperBand) * 0.8 + Math.sin(2 * Math.PI * 180 * time) * Math.exp(-time * 30) * 0.2
    }
    sample[offset] = waveform * envelope
  }
  return sample
}

export interface PhraseNote { note: Note; voice: Voice; track: number }
export const arrange = (score: Score, from: number, muted: ReadonlySet<number>): PhraseNote[] =>
  score.tracks.flatMap((track, i) => muted.has(i) ? [] : track.notes
    .filter(note => note.start < score.total_beats && note.start + note.duration > from)
    .map(note => ({ note, voice: voiceFor(track), track: i })))
    .sort((a, b) => a.note.start - b.note.start)

export class Synth {
  private context: AudioContext | null = null
  private bus: DynamicsCompressorNode | null = null
  private sources = new Set<AudioScheduledSourceNode>()
  private trackBuses = new Map<number, GainNode>()
  private timer: number | undefined
  private startedAt = 0
  private params: { from: number; scale: number; end: number; loopStart?: number } | null = null
  private generation = 0

  private async unlock() {
    if (!this.context) {
      if (typeof AudioContext === 'undefined') throw new Error('此浏览器不支持 Web Audio 音频播放')
      this.context = new AudioContext()
      this.bus = this.context.createDynamicsCompressor()
      this.bus.connect(this.context.destination)
    }
    if (this.context.state !== 'running') await this.context.resume()
    return this.context
  }

  private source(source: AudioScheduledSourceNode, when: number, stops: number) {
    this.sources.add(source)
    source.onended = () => {
      this.sources.delete(source)
      source.disconnect()
    }
    source.start(when)
    source.stop(stops)
  }

  private voice(voice: Voice, note: Note, when: number, length: number, destination: AudioNode = this.bus!, stopAt?: number) {
    const ctx = this.context!
    const volume = (note.velocity / 127) ** 1.45 * 0.18

    if (voice === 'drums') {
      const sample = synthesizeDrumSample(note.pitch, ctx.sampleRate)
      const buffer = ctx.createBuffer(1, sample.length, ctx.sampleRate)
      buffer.getChannelData(0).set(sample)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      const gain = ctx.createGain()
      gain.gain.value = volume
      source.connect(gain).connect(destination)
      this.source(source, when, Math.min(when + sample.length / ctx.sampleRate, stopAt ?? Infinity))
      return
    }

    const gain = ctx.createGain()
    gain.connect(destination)
    const envelope = (attack: number, fall: number, hold: number, release: number) => {
      gain.gain.setValueAtTime(0.0001, when)
      gain.gain.linearRampToValueAtTime(volume, when + attack)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * hold), when + fall)
      gain.gain.exponentialRampToValueAtTime(0.0001, when + release)
      return when + release
    }

    const frequency = midiFrequency(note.pitch)
    const held = Math.max(0.02, length)
    const attack = voice === 'strings' ? Math.min(0.095, held * 0.5) : 0.006
    const release = voice === 'strings' ? 0.23 : 0.11
    const end = envelope(attack, held, voice === 'strings' ? 0.76 : voice === 'bass' ? 0.67 : 0.28, held + release)
    const oscillate = (shape: OscillatorType, ratio: number, detune: number, level: number, cutoff?: number) => {
      const wave = ctx.createOscillator()
      wave.type = shape
      wave.frequency.value = frequency * ratio
      wave.detune.value = detune
      const mix = ctx.createGain()
      mix.gain.value = level
      wave.connect(mix)
      if (cutoff) {
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = cutoff
        mix.connect(filter).connect(gain)
      } else mix.connect(gain)
      this.source(wave, when, Math.min(end, stopAt ?? Infinity))
    }
    if (voice === 'piano') {
      oscillate('triangle', 1, 0, 0.76)
      oscillate('sine', 2, 1, 0.24)
      oscillate('sine', 3, 3, 0.1)
    } else if (voice === 'electric') {
      oscillate('sine', 1, -2, 0.87)
      oscillate('sine', 2, 5, 0.19)
      oscillate('triangle', 4, 7, 0.07)
    } else if (voice === 'strings') {
      oscillate('sawtooth', 1, -9, 0.36, 2200)
      oscillate('sawtooth', 1, 9, 0.36, 2200)
      oscillate('triangle', 1, 0, 0.27)
    } else {
      oscillate('sawtooth', 1, 0, 0.58, 620)
      oscillate('sine', 0.5, 0, 0.42)
    }
  }

  async play(score: Score, from: number, muted: ReadonlySet<number>, volumes: ReadonlyMap<number, number> = new Map(), metronome?: MetronomeSettings, loop?: PlaybackLoop) {
    this.stop()
    const generation = this.generation
    const context = await this.unlock()
    if (generation !== this.generation) return
    score.tracks.forEach((_, index) => this.trackBus(index))
    this.setTrackVolumes(muted, volumes)
    const loopStart = loop ? Math.max(0, Math.min(score.total_beats, loop.startBeat)) : undefined
    const loopEnd = loop ? Math.max(0, Math.min(score.total_beats, loop.endBeat)) : undefined
    const activeLoop = loop && loopStart !== undefined && loopEnd !== undefined && loopEnd > loopStart
      ? { ...loop, startBeat: loopStart, endBeat: loopEnd }
      : undefined
    const playFrom = activeLoop && (!Number.isFinite(from) || from < activeLoop.startBeat || from >= activeLoop.endBeat)
      ? activeLoop.startBeat : from
    const playEnd = activeLoop ? activeLoop.endBeat : score.total_beats
    const makeQueue = (currentScore: Score, queueFrom: number) => arrange(currentScore, queueFrom, muted)
      .filter(({ note }) => note.start < playEnd)
    this.startedAt = context.currentTime + 0.3
    const scale = secondsPerBeat(score.tempo_bpm)
    this.params = { from: playFrom, scale, end: playEnd, ...(activeLoop ? { loopStart: activeLoop.startBeat } : {}) }
    const loopLengthSeconds = activeLoop ? (activeLoop.endBeat - activeLoop.startBeat) * scale : 0
    const lookaheadSeconds = 4.5
    const loopPreloadSeconds = 0.06
    let iterationStartedAt = this.startedAt
    let iterationFrom = playFrom
    let iterationScore = score
    let queue = makeQueue(iterationScore, iterationFrom)
    let index = 0
    let clickBeat = Math.ceil(iterationFrom - 1e-8)
    let notifiedIterations = 0
    let nextLoopBoundaryAt = activeLoop
      ? this.startedAt + (playEnd - iterationFrom) * scale
      : Infinity
    const schedule = () => {
      const now = context.currentTime
      if (activeLoop) {
        while (now >= nextLoopBoundaryAt) {
          notifiedIterations++
          activeLoop.onLoop?.(notifiedIterations)
          if (generation !== this.generation) return
          nextLoopBoundaryAt += loopLengthSeconds
        }
      }

      while (true) {
        const boundaryTime = activeLoop ? iterationStartedAt + (playEnd - iterationFrom) * scale : Infinity
        while (index < queue.length) {
          const { note, voice, track } = queue[index]
          const start = Math.max(note.start, iterationFrom)
          const when = iterationStartedAt + (start - iterationFrom) * scale
          if (when > now + lookaheadSeconds) break
          if (activeLoop && now >= boundaryTime) {
            index++
            continue
          }
          const noteEnd = Math.min(note.start + note.duration, playEnd)
          const soundingAt = Math.max(when, now)
          const soundingLength = (noteEnd - start) * scale
          if (soundingLength > 0 && soundingAt < boundaryTime) {
            this.voice(voice, note, soundingAt, soundingLength, this.trackBus(track), activeLoop ? boundaryTime : undefined)
          }
          index++
        }

        if (metronome) {
          while (clickBeat < playEnd) {
            const when = iterationStartedAt + (clickBeat - iterationFrom) * scale
            if (when > now + lookaheadSeconds) break
            if (activeLoop && now >= boundaryTime) {
              clickBeat++
              continue
            }
            const soundingAt = Math.max(when, now)
            if (soundingAt < boundaryTime) {
              const click = scheduleMetronomeClick(context, soundingAt,
                clickBeat % Math.max(1, metronome.beatsPerMeasure) === 0, metronome.accentSound, this.bus!,
                () => this.sources.delete(click))
              if (activeLoop) click.stop(boundaryTime)
              this.sources.add(click)
            }
            clickBeat++
          }
        }

        if (!activeLoop || boundaryTime > now + loopPreloadSeconds) break
        iterationStartedAt = boundaryTime
        iterationFrom = activeLoop.startBeat
        iterationScore = activeLoop.getScore()
        if (generation !== this.generation) return
        queue = makeQueue(iterationScore, iterationFrom)
        index = 0
        clickBeat = Math.ceil(iterationFrom - 1e-8)
      }
    }
    schedule()
    this.timer = window.setInterval(schedule, activeLoop ? 10 : 30)
  }

  position() {
    if (!this.context || !this.params) return 0
    const { from, scale, end, loopStart } = this.params
    const elapsed = Math.max(0, this.context.currentTime - this.startedAt) / scale
    if (loopStart !== undefined) {
      const firstIteration = end - from
      return elapsed < firstIteration - 1e-8
        ? from + elapsed
        : loopStart + Math.max(0, elapsed - firstIteration) % (end - loopStart)
    }
    return Math.min(end, from + elapsed)
  }

  async preview(voice: Voice, note: Note) {
    const ctx = await this.unlock()
    this.voice(voice, note, ctx.currentTime + 0.01, 0.28)
  }

  setTrackVolumes(muted: ReadonlySet<number>, volumes: ReadonlyMap<number, number> = new Map()) {
    if (!this.context) return
    for (const [index, bus] of this.trackBuses) {
      const volume = muted.has(index) ? 0 : Math.max(0, Math.min(1, volumes.get(index) ?? 1))
      bus.gain.setTargetAtTime(volume, this.context.currentTime, 0.012)
    }
  }

  private trackBus(index: number) {
    const existing = this.trackBuses.get(index)
    if (existing) return existing
    const bus = this.context!.createGain()
    bus.connect(this.bus!)
    this.trackBuses.set(index, bus)
    return bus
  }

  stop() {
    this.generation++
    window.clearInterval(this.timer)
    this.timer = undefined
    this.params = null
    for (const source of this.sources) {
      try { source.stop() } catch { /* already ended */ }
      source.disconnect()
    }
    this.sources.clear()
  }

  dispose() {
    this.stop()
    for (const bus of this.trackBuses.values()) bus.disconnect()
    this.trackBuses.clear()
    if (this.context) void this.context.close().catch(() => {})
    this.context = this.bus = null
  }
}
