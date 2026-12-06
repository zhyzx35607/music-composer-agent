import { describe, expect, it } from 'vitest'
import example from '../../../../examples/track_mix/after-rain.music.json'
import { parseScore } from '../../daw/score'
import { normalizeTrackMixSettings } from '../../daw/trackMix'
import { renderTrackMixWav } from '../../daw/trackMixWav'

async function pcmPeak(blob: Blob) {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('WAV read failed'))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
  const bytes = new DataView(buffer)
  expect(String.fromCharCode(bytes.getUint8(0), bytes.getUint8(1), bytes.getUint8(2), bytes.getUint8(3))).toBe('RIFF')
  let peak = 0
  for (let offset = 44; offset < bytes.byteLength; offset += 2) peak = Math.max(peak, Math.abs(bytes.getInt16(offset, true)))
  return peak
}

describe('track mix WAV export', () => {
  it('renders audible PCM, honors solo and mute, and leaves the source score intact', async () => {
    const score = parseScore(example)
    const original = structuredClone(score)
    const defaults = normalizeTrackMixSettings(score)
    const soloBass = defaults.map((control, index) => ({ ...control, solo: index === 2 }))
    const muteAll = defaults.map(control => ({ ...control, muted: true }))

    expect(await pcmPeak(renderTrackMixWav(score, defaults))).toBeGreaterThan(0)
    expect(await pcmPeak(renderTrackMixWav(score, soloBass))).toBeGreaterThan(0)
    expect(await pcmPeak(renderTrackMixWav(score, muteAll))).toBe(0)
    expect(score).toEqual(original)
  })
})
