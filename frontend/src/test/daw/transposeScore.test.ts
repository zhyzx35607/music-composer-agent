import { describe, expect, it } from 'vitest'
import { transposeScore } from '../../daw/rangeTranspose'
import { demoScore } from '../../daw/score'

describe('作品移调', () => {
  it('移调整首作品的非鼓轨并保留鼓点与音符时值', () => {
    const source = demoScore()
    source.tracks[0].notes = [{ pitch: 60, start: 1.25, duration: 0.5, velocity: 93 }]
    source.tracks[3].notes = [{ pitch: 36, start: 0.5, duration: 0.25, velocity: 110 }]
    source.tracks[3].is_drum = false

    const result = transposeScore(source, 2)

    expect(result.outOfRange).toEqual([])
    expect(result.score?.tracks[0].notes).toEqual([{ pitch: 62, start: 1.25, duration: 0.5, velocity: 93 }])
    expect(result.score?.tracks[3].notes).toEqual(source.tracks[3].notes)
    expect(source.tracks[0].notes[0].pitch).toBe(60)
  })

  it('报告完整越界音符且不返回部分移调结果', () => {
    const source = demoScore()
    source.tracks[0].notes = [{ pitch: 126, start: 0, duration: 1, velocity: 90 }]

    const result = transposeScore(source, 2, 0)

    expect(result.score).toBeNull()
    expect(result.outOfRange).toEqual([{
      trackIndex: 0,
      trackName: source.tracks[0].name,
      noteIndex: 0,
      originalPitch: 126,
      transposedPitch: 128,
    }])
    expect(source.tracks[0].notes[0].pitch).toBe(126)
  })
})
