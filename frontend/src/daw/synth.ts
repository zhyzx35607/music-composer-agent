import { voiceFor, type Note, type Score, type Voice } from './score'

export const midiFrequency = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12)
export const secondsPerBeat = (tempo: number) => 60 / tempo

export interface PhraseNote { note: Note; voice: Voice; track: number }
export const arrange = (score: Score, from: number, muted: ReadonlySet<number>): PhraseNote[] =>
  score.tracks.flatMap((track, i) => muted.has(i) ? [] : track.notes
    .filter(note => note.start + note.duration > from)
    .map(note => ({ note, voice: voiceFor(track), track: i })))
    .sort((a, b) => a.note.start - b.note.start)

export class Synth {
  private context: AudioContext | null = null
  private bus: DynamicsCompressorNode | null = null
  private sources = new Set<AudioScheduledSourceNode>()
  private trackBuses = new Map<number, GainNode>()
  private noise: AudioBuffer | null = null
  private timer: number | undefined
  private startedAt = 0
  private params: { from: number; scale: number; end: number } | null = null
  private generation = 0

  private async unlock() {
    if (!this.context) {
      if (typeof AudioContext === 'undefined') throw new Error('This browser does not provide Web Audio')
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

  private noiseBuffer(ctx: AudioContext) {
    if (!this.noise) {
      this.noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate / 2), ctx.sampleRate)
      const data = this.noise.getChannelData(0)
      // Fixed PRNG seed: export and replay don't depend on remote samples or assets.
      let state = 0x12345678
      for (let i = 0; i < data.length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        data[i] = state / 0x80000000 - 1
      }
    }
    return this.noise
  }

  private voice(voice: Voice, note: Note, when: number, length: number, destination: AudioNode = this.bus!) {
    const ctx = this.context!
    const volume = (note.velocity / 127) ** 1.45 * 0.18
    const gain = ctx.createGain()
    gain.connect(destination)
    const envelope = (attack: number, fall: number, hold: number, release: number) => {
      gain.gain.setValueAtTime(0.0001, when)
      gain.gain.linearRampToValueAtTime(volume, when + attack)
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * hold), when + fall)
      gain.gain.exponentialRampToValueAtTime(0.0001, when + release)
      return when + release
    }

    if (voice === 'drums') {
      if ([35, 36].includes(note.pitch)) {
        const kick = ctx.createOscillator()
        kick.frequency.setValueAtTime(145, when)
        kick.frequency.exponentialRampToValueAtTime(42, when + 0.14)
        kick.connect(gain)
        this.source(kick, when, envelope(0.002, 0.065, 0.34, 0.23))
      } else {
        const hat = [42, 44, 46, 49, 51].includes(note.pitch)
        const noise = ctx.createBufferSource()
        noise.buffer = this.noiseBuffer(ctx)
        const filter = ctx.createBiquadFilter()
        filter.type = hat ? 'highpass' : 'bandpass'
        filter.frequency.value = hat ? 6000 : 1500
        noise.connect(filter).connect(gain)
        const tail = note.pitch === 46 ? 0.28 : hat ? 0.055 : 0.16
        this.source(noise, when, envelope(0.002, tail * 0.4, 0.42, tail))
      }
      return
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
      this.source(wave, when, end)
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

  async play(score: Score, from: number, muted: ReadonlySet<number>, volumes: ReadonlyMap<number, number> = new Map()) {
    this.stop()
    const generation = this.generation
    const context = await this.unlock()
    if (generation !== this.generation) return
    score.tracks.forEach((_, index) => this.trackBus(index))
    this.setTrackVolumes(muted, volumes)
    const queue = arrange(score, from, new Set())
    this.startedAt = context.currentTime + 0.3
    const scale = secondsPerBeat(score.tempo_bpm)
    this.params = { from, scale, end: score.total_beats }
    let index = 0
    const schedule = () => {
      while (index < queue.length) {
        const { note, voice, track } = queue[index]
        const start = Math.max(note.start, from)
        const when = this.startedAt + (start - from) * scale
        // Queue ahead of UI stalls so overdue notes don't collapse into a burst.
        if (when > context.currentTime + 4.5) break
        this.voice(voice, note, Math.max(when, context.currentTime), (note.start + note.duration - start) * scale, this.trackBus(track))
        index++
      }
    }
    schedule()
    this.timer = window.setInterval(schedule, 30)
  }

  position() {
    if (!this.context || !this.params) return 0
    const { from, scale, end } = this.params
    return Math.min(end, from + Math.max(0, this.context.currentTime - this.startedAt) / scale)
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
    this.context = this.bus = this.noise = null
  }
}
