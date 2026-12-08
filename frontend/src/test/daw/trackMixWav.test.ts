import { describe, expect, it } from 'vitest'
import example from '../../../../examples/track_mix/after-rain.music.json'
import { parseScore } from '../../daw/score'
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
  let peak = 0
  for (let offset = 44; offset < bytes.byteLength; offset += 2) peak = Math.max(peak, Math.abs(bytes.getInt16(offset, true)))
  return { peak, duration: bytes.getUint32(40, true) / 2 / bytes.getUint32(24, true) }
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
})
