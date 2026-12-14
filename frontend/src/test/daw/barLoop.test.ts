import { describe, expect, it } from 'vitest'
import { barRangeToBeats, clipNoteToBeatRange, normalizeBarRange, totalBarsFor, wrapBeatIntoRange } from '../../daw/barLoop'

describe('小节循环换算', () => {
  it('将包含首尾的小节选区换算为半开拍点范围，并循环折回起点', () => {
    expect(totalBarsFor(32, 4)).toBe(8)
    const range = normalizeBarRange(3, 4, 8)
    const beats = barRangeToBeats(range, 4, 32)
    expect(beats).toEqual({ startBeat: 8, endBeat: 16 })
    expect(wrapBeatIntoRange(16, beats.startBeat, beats.endBeat)).toBe(8)
    expect(wrapBeatIntoRange(19, beats.startBeat, beats.endBeat)).toBe(11)
  })

  it('将越界或倒序的手动输入整理到有效小节范围', () => {
    expect(normalizeBarRange(10, 2, 8)).toEqual({ startBar: 2, endBar: 8 })
    expect(barRangeToBeats({ startBar: 8, endBar: 9 }, 4, 30)).toEqual({ startBeat: 28, endBeat: 30 })
    expect(barRangeToBeats({ startBar: 3, endBar: 2 }, 4, 32)).toEqual({ startBeat: 4, endBeat: 12 })
  })

  it('clips notes at half-open range edges and shifts them relative to the range', () => {
    const range = { startBeat: 8, endBeat: 16 }
    expect(clipNoteToBeatRange({ pitch: 60, start: 7, duration: 2, velocity: 90 }, range)).toEqual({
      pitch: 60, start: 0, duration: 1, velocity: 90,
    })
    expect(clipNoteToBeatRange({ pitch: 64, start: 15, duration: 2, velocity: 80 }, range)).toEqual({
      pitch: 64, start: 7, duration: 1, velocity: 80,
    })
    expect(clipNoteToBeatRange({ pitch: 67, start: 16, duration: 1, velocity: 70 }, range)).toBeUndefined()
  })
})
