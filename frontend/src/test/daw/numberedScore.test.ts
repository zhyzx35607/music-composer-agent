import { describe, expect, it } from 'vitest'
import { buildNumberedScore } from '../../daw/numberedScore'
import { demoScore } from '../../daw/score'

describe('numbered-score error locations', () => {
  it('reports the original beat for off-grid, unsupported-duration and overlapping notes', () => {
    const score = demoScore()
    score.tracks[0].notes = [
      { pitch: 60, start: 7, duration: 0.5, velocity: 80 },
      { pitch: 62, start: 7.4, duration: 0.125, velocity: 80 },
    ]

    expect(buildNumberedScore(score, 0, 'C')).toEqual({
      measures: [],
      errors: [
        '第2小节第4.4拍：音符起始位置不在 1/32 小节的节拍线上。',
        '第2小节第4.4拍：该音符时值无法用常见音符或附点时值表示。',
        '第2小节第4.4拍：与前一个音符重叠。',
      ],
    })
  })

  it('keeps an off-grid note in its original measure near a barline', () => {
    const score = demoScore()
    score.tracks[0].notes = [{ pitch: 60, start: 7.99, duration: 0.5, velocity: 80 }]

    expect(buildNumberedScore(score, 0, 'C')).toEqual({
      measures: [],
      errors: ['第2小节第4.99拍：音符起始位置不在 1/32 小节的节拍线上。'],
    })
  })
})
