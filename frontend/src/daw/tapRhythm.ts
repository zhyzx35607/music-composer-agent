export type DrumHitName = 'kick' | 'snare' | 'hat'
export type Quantization = 'off' | 'eighth' | 'sixteenth'

export interface TapEvent {
  id: number
  drum: DrumHitName
  beat: number
  velocity: number
}

export const DRUM_KEYS: Record<DrumHitName, { key: string; label: string; pitch: number; color: string }> = {
  kick: { key: 'A', label: 'Kick', pitch: 36, color: '#7c3aed' },
  snare: { key: 'S', label: 'Snare', pitch: 38, color: '#ea580c' },
  hat: { key: 'H', label: 'Closed hat', pitch: 42, color: '#0891b2' },
}

export function wrapLoopBeat(beat: number, loopBeats: number): number {
  if (!Number.isFinite(beat) || !Number.isFinite(loopBeats) || loopBeats <= 0) {
    throw new Error('Loop position and length must be finite, and loop length must be positive')
  }
  return ((beat % loopBeats) + loopBeats) % loopBeats
}

export function quantizedTaps(events: readonly TapEvent[], quantization: Quantization, loopBeats: number): TapEvent[] {
  const step = quantization === 'eighth' ? 0.5 : quantization === 'sixteenth' ? 0.25 : 0
  return events.map(event => ({
    ...event,
    beat: step ? wrapLoopBeat(Math.round(event.beat / step) * step, loopBeats) : wrapLoopBeat(event.beat, loopBeats),
  })).sort((a, b) => a.beat - b.beat || a.id - b.id)
}

export function selectedTaps(events: readonly TapEvent[], quantization: Quantization, loopBeats: number, retainOriginal: boolean): TapEvent[] {
  if (retainOriginal) return events.map(event => ({ ...event, beat: wrapLoopBeat(event.beat, loopBeats) }))
  return quantizedTaps(events, quantization, loopBeats)
}
