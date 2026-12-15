import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Synth } from '../../daw/synth'
import type { Note, Score, Voice } from '../../daw/score'

class FakeParam {
  value = 1
  setTargetAtTime() {}
  setValueAtTime() {}
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
}

class FakeGain {
  gain = new FakeParam()
  connect() { return this }
  disconnect() {}
}

class FakeAudioContext {
  currentTime = 0
  readonly sampleRate = 48_000
  readonly destination = {}
  state: AudioContextState = 'running'

  createDynamicsCompressor() { return new FakeGain() }
  createGain() { return new FakeGain() }
  async resume() { this.state = 'running' }
  async close() { this.state = 'closed' }
}

interface VoiceCall {
  voice: Voice
  note: Note
  when: number
  length: number
  stopAt?: number
}

const scoreWithNotes = (notes: Note[], totalBeats = 12): Score => ({
  version: '1.0',
  title: 'Synth test',
  description: '',
  tempo_bpm: 60,
  duration_seconds: totalBeats,
  key: 'C major',
  time_signature: '4/4',
  ticks_per_beat: 480,
  total_beats: totalBeats,
  style: '',
  mood: [],
  chord_progression: [],
  tracks: [{
    name: 'Piano',
    role: 'melody',
    instrument: 'acoustic_grand_piano',
    channel: 0,
    program: 0,
    is_drum: false,
    notes,
  }],
})

const spyOnVoice = (synth: Synth, calls: VoiceCall[]) => {
  ;(synth as unknown as {
    voice: (voice: Voice, note: Note, when: number, length: number, destination: unknown, stopAt?: number) => void
  }).voice = (voice, note, when, length, _destination, stopAt) => {
    calls.push({ voice, note, when, length, stopAt })
  }
}

const contextOf = (synth: Synth) => (synth as unknown as { context: FakeAudioContext }).context

describe('Synth loop scheduling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('AudioContext', FakeAudioContext)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('schedules only notes in the loop and clips notes at both boundaries', async () => {
    const score = scoreWithNotes([
      { pitch: 60, start: 3, duration: 3, velocity: 100 },
      { pitch: 62, start: 5, duration: .5, velocity: 100 },
      { pitch: 64, start: 7, duration: 3, velocity: 100 },
      { pitch: 65, start: 8, duration: 1, velocity: 100 },
    ])
    const synth = new Synth()
    const calls: VoiceCall[] = []
    spyOnVoice(synth, calls)

    await synth.play(score, 0, new Set(), new Map(), undefined, {
      startBeat: 4,
      endBeat: 8,
      getScore: () => score,
    })

    expect(calls.map(call => call.note.start)).toEqual([3, 5, 7])
    expect(calls[0].when).toBeCloseTo(.3)
    expect(calls[0].length).toBeCloseTo(2)
    expect(calls[2].length).toBeCloseTo(1)
    expect(calls[2].stopAt).toBeCloseTo(4.3)

    synth.dispose()
  })

  it('reloads score material and notifies once when the loop wraps', async () => {
    const initial = scoreWithNotes([
      { pitch: 60, start: 4, duration: .5, velocity: 100 },
      { pitch: 62, start: 7, duration: .5, velocity: 100 },
    ])
    const next = scoreWithNotes([{ pitch: 72, start: 4, duration: .5, velocity: 100 }])
    const synth = new Synth()
    const calls: VoiceCall[] = []
    const iterations: number[] = []
    let scoreReads = 0
    spyOnVoice(synth, calls)

    await synth.play(initial, 4, new Set(), new Map(), undefined, {
      startBeat: 4,
      endBeat: 8,
      getScore: () => {
        scoreReads++
        return next
      },
      onLoop: iteration => iterations.push(iteration),
    })
    expect(calls.map(call => call.note.pitch)).toEqual([60, 62])

    contextOf(synth).currentTime = 4.31
    vi.advanceTimersByTime(10)

    expect(iterations).toEqual([1])
    expect(scoreReads).toBe(1)
    expect(calls.at(-1)?.note.pitch).toBe(72)
    expect(calls.at(-1)?.when).toBeGreaterThanOrEqual(4.31)

    synth.dispose()
  })

  it('starts an in-range seek at the requested beat before wrapping to the loop start', async () => {
    const score = scoreWithNotes([
      { pitch: 60, start: 5, duration: 2, velocity: 100 },
      { pitch: 62, start: 6, duration: .5, velocity: 100 },
      { pitch: 64, start: 7, duration: .5, velocity: 100 },
      { pitch: 65, start: 8, duration: .5, velocity: 100 },
    ])
    const synth = new Synth()
    const calls: VoiceCall[] = []
    spyOnVoice(synth, calls)

    await synth.play(score, 6, new Set(), new Map(), undefined, {
      startBeat: 4,
      endBeat: 8,
      getScore: () => score,
    })

    expect(calls.map(call => call.note.start)).toEqual([5, 6, 7])
    expect(calls[0].when).toBeCloseTo(.3)
    expect(calls[0].length).toBeCloseTo(1)
    expect(synth.position()).toBeCloseTo(6)

    contextOf(synth).currentTime = 1.3
    expect(synth.position()).toBeCloseTo(7)
    contextOf(synth).currentTime = 2.3
    expect(synth.position()).toBeCloseTo(4)

    contextOf(synth).currentTime = 6.31
    vi.advanceTimersByTime(10)
    expect(synth.position()).toBeCloseTo(4.01)

    synth.dispose()
  })
})
