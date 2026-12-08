import { describe, expect, it } from 'vitest'
import example from '../../../../examples/track_mix/after-rain.music.json'
import { parseScore } from '../../daw/score'
import { defaultDrumAccompaniment, withDrumAccompaniment } from '../../daw/drumAccompaniment'
import { synthesizeDrumSample } from '../../daw/synth'
import { normalizeTrackMixSettings } from '../../daw/trackMix'
import { renderTrackMixWav } from '../../daw/trackMixWav'

async function readWav(blob: Blob) {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('WAV read failed'))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
  const bytes = new DataView(buffer)
  expect(String.fromCharCode(bytes.getUint8(0), bytes.getUint8(1), bytes.getUint8(2), bytes.getUint8(3))).toBe('RIFF')
  expect(String.fromCharCode(bytes.getUint8(8), bytes.getUint8(9), bytes.getUint8(10), bytes.getUint8(11))).toBe('WAVE')
  expect(bytes.getUint16(20, true)).toBe(1)
  expect(bytes.getUint16(22, true)).toBe(1)
  expect(bytes.getUint32(24, true)).toBe(22_050)
  expect(bytes.getUint16(34, true)).toBe(16)
  expect(bytes.getUint32(40, true) + 44).toBe(blob.size)
  const samples = new Int16Array((bytes.byteLength - 44) / 2)
  let peak = 0
  for (let index = 0; index < samples.length; index++) {
    samples[index] = bytes.getInt16(44 + index * 2, true)
    peak = Math.max(peak, Math.abs(samples[index]))
  }
  return { samples, peak, duration: samples.length / bytes.getUint32(24, true) }
}

describe('track mix WAV export', () => {
  it('renders audible PCM, honors solo and mute, and leaves the source score intact', async () => {
    const score = parseScore(example)
    const original = structuredClone(score)
    const defaults = normalizeTrackMixSettings(score)
    const soloBass = defaults.map((control, index) => ({ ...control, solo: index === 2 }))
    const muteAll = defaults.map(control => ({ ...control, muted: true }))

    const fullMix = await readWav(renderTrackMixWav(score, defaults))
    const bassMix = await readWav(renderTrackMixWav(score, soloBass))
    const silentMix = await readWav(renderTrackMixWav(score, muteAll))

    expect(fullMix.peak).toBeGreaterThan(0)
    expect(bassMix.peak).toBeGreaterThan(0)
    expect(silentMix.peak).toBe(0)
    expect(fullMix.duration).toBeGreaterThan(score.duration_seconds)
    expect(score).toEqual(original)
  })

  it('exports the same original drum sounds used for live playback', async () => {
    const score = parseScore(example)
    const pitches = [36, 37, 38, 42, 46, 49]
    const drumTrack = withDrumAccompaniment(score, defaultDrumAccompaniment(score)).tracks.at(-1)!
    const drums = { ...score, tempo_bpm: 120, total_beats: 8, tracks: [{ ...drumTrack,
      notes: pitches.map((pitch, start) => ({ pitch, start, duration: 0.1, velocity: 127 })),
    }] }
    const wav = await readWav(renderTrackMixWav(drums))
    expect(wav.peak).toBeGreaterThan(1000)
    pitches.forEach((pitch, beat) => {
      const sound = synthesizeDrumSample(pitch, 22_050)
      const start = Math.round(beat * 0.5 * 22_050)
      for (const offset of [100, 300, 600]) {
        expect(wav.samples[start + offset]).toBe(Math.round(Math.fround(sound[offset] * 0.18) * 32767))
      }
    })
    expect(synthesizeDrumSample(37, 22_050)).not.toEqual(synthesizeDrumSample(38, 22_050))
  })

  it('keeps generated drums within the selected bars and follows tempo and mixer volume', async () => {
    const source = { ...parseScore(example), tempo_bpm: 120, total_beats: 32, duration_seconds: 16 }
    const original = structuredClone(source)
    const settings = { ...defaultDrumAccompaniment(source), startBar: 2, endBar: 3 }
    const score = withDrumAccompaniment(source, settings)
    const solo = normalizeTrackMixSettings(score).map((control, index) => ({ ...control,
      solo: index === score.tracks.length - 1,
    }))
    const full = await readWav(renderTrackMixWav(score, solo))
    const quiet = await readWav(renderTrackMixWav(score, solo.map(control => ({ ...control, volume: 0.5 }))))
    const slower = await readWav(renderTrackMixWav({ ...score, tempo_bpm: 60 }, solo))
    const rock = await readWav(renderTrackMixWav(withDrumAccompaniment(source, { ...settings, pattern: 'rock' }), solo))
    const firstHit = (samples: Int16Array) => samples.findIndex(sample => Math.abs(sample) > 20) / 22_050

    expect(full.peak).toBeGreaterThan(1000)
    expect(quiet.peak / full.peak).toBeCloseTo(0.5, 3)
    expect(firstHit(full.samples)).toBeGreaterThanOrEqual(2)
    expect(firstHit(full.samples)).toBeLessThan(2.02)
    expect(firstHit(slower.samples)).toBeGreaterThanOrEqual(4)
    expect(firstHit(slower.samples)).toBeLessThan(4.02)
    expect(full.samples.slice(7 * 22_050).every(sample => sample === 0)).toBe(true)
    expect(slower.duration - 0.35).toBeCloseTo((full.duration - 0.35) * 2, 3)
    expect(rock.samples).not.toEqual(full.samples)
    expect(source).toEqual(original)
  })
})
