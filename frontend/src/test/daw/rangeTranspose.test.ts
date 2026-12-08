import { describe, expect, it } from 'vitest'
import { analyzePitchRange, transposeTrack } from '../../daw/rangeTranspose'
import { demoScore } from '../../daw/score'

describe('音域分析与半音移调', () => {
  it('列出完整落入目标音域的偏移，并指出旋律跨度无法整体移调解决', () => {
    const notes = [60, 64, 67].map((pitch, index) => ({ pitch, start: index, duration: 0.5, velocity: 90 }))
    const fit = analyzePitchRange(notes, 62, 69)
    expect(fit).toMatchObject({ minimumPitch: 60, maximumPitch: 67, outsideTargetCount: 1, canFitByTransposition: true })
    expect(fit.candidates).toEqual([{ semitones: 2, minimumPitch: 62, maximumPitch: 69 }])

    const tooWide = analyzePitchRange([{ ...notes[0], pitch: 48 }, { ...notes[2], pitch: 72 }], 60, 71)
    expect(tooWide).toMatchObject({ pitchSpan: 24, targetSpan: 11, canFitByTransposition: false })
    expect(tooWide.candidates).toEqual([])
    expect(analyzePitchRange(notes, 80, 70)).toMatchObject({ canFitByTransposition: false, candidates: [] })
  })

  it('移调只改所选旋律音高，保留节奏、力度、鼓轨与原乐谱', () => {
    const source = demoScore()
    source.tracks[0].notes = [{ pitch: 60, start: 1.25, duration: 0.5, velocity: 93 }]
    const note = { pitch: 36, start: 0.5, duration: 0.25, velocity: 110 }
    source.tracks[3].notes = [note]
    const result = transposeTrack(source, 0, 2)

    expect(result.tracks[0].notes).toEqual([{ pitch: 62, start: 1.25, duration: 0.5, velocity: 93 }])
    expect(result.tracks[3].notes).toEqual([note])
    expect(source.tracks[0].notes[0].pitch).toBe(60)
    expect(transposeTrack(source, 3, 12)).toBe(source)
  })
})
