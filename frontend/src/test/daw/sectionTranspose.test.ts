import { describe, expect, it } from 'vitest'
import { demoScore } from '../../daw/score'
import {
  restoreAndClearSectionTranspose,
  restoreSectionPitches,
  transposeSection,
  type SectionTransposeState,
} from '../../daw/sectionTranspose'

describe('乐段移调', () => {
  it('只移调起音落在半开区间内的非鼓音符，并保留其他数据', () => {
    const source = demoScore()
    source.tracks[0].notes = [
      { pitch: 59, start: 0, duration: 1, velocity: 71 },
      { pitch: 60, start: 1, duration: 0.75, velocity: 93 },
      { pitch: 64, start: 2.5, duration: 2, velocity: 88 },
      { pitch: 67, start: 4, duration: 0.5, velocity: 105 },
    ]
    source.tracks[2].notes = []
    source.tracks[3].notes = [{ pitch: 36, start: 1.5, duration: 0.25, velocity: 110 }]
    source.tracks[3].is_drum = true
    const original = structuredClone(source)

    const result = transposeSection(source, 1, 4, 2)

    expect(result.score.tracks[0].notes).toEqual([
      { pitch: 59, start: 0, duration: 1, velocity: 71 },
      { pitch: 62, start: 1, duration: 0.75, velocity: 93 },
      { pitch: 66, start: 2.5, duration: 2, velocity: 88 },
      { pitch: 67, start: 4, duration: 0.5, velocity: 105 },
    ])
    expect(result.score.tracks[3].notes).toEqual(source.tracks[3].notes)
    expect(result.score.tracks[1]).toBe(source.tracks[1])
    expect(result.score.key).toBe(source.key)
    expect(result.score.chord_progression).toBe(source.chord_progression)
    expect(source).toEqual(original)
    expect(result.originalPitches.notes.map(({ trackIndex, noteIndex, pitch }) => ({ trackIndex, noteIndex, pitch }))).toEqual([
      { trackIndex: 0, noteIndex: 1, pitch: 60 },
      { trackIndex: 0, noteIndex: 2, pitch: 64 },
    ])
  })

  it('将 MIDI 第 10 通道视为鼓轨，即使 is_drum 未设置', () => {
    const source = demoScore()
    source.tracks[1].channel = 9
    source.tracks[1].is_drum = false
    const originalNotes = structuredClone(source.tracks[1].notes)

    const result = transposeSection(source, 0, 2, 5)

    expect(result.score.tracks[1].notes).toEqual(originalNotes)
    expect(result.originalPitches.notes.every(note => note.trackIndex !== 1)).toBe(true)
  })

  it('拒绝超出 MIDI 音高范围的结果且不修改原乐谱', () => {
    const source = demoScore()
    source.tracks[0].notes = [
      { pitch: 60, start: 1, duration: 1, velocity: 90 },
      { pitch: 127, start: 2, duration: 1, velocity: 90 },
    ]
    const original = structuredClone(source)

    expect(() => transposeSection(source, 1, 3, 1)).toThrow(/MIDI 音高范围/)
    expect(source).toEqual(original)
  })

  it('按快照恢复原音高，同时保留音符当前的节奏和力度', () => {
    const source = demoScore()
    source.tracks[0].notes = [
      { pitch: 60, start: 1, duration: 0.5, velocity: 90 },
      { pitch: 65, start: 2, duration: 1, velocity: 80 },
    ]
    const moved = transposeSection(source, 1, 3, -3)
    moved.score.tracks[0].notes[0].start = 1.5
    moved.score.tracks[0].notes[0].duration = 0.75
    moved.score.tracks[0].notes[0].velocity = 100

    const restored = restoreSectionPitches(moved.score, moved.originalPitches)

    expect(restored.tracks[0].notes).toEqual([
      { pitch: 60, start: 1.5, duration: 0.75, velocity: 100 },
      { pitch: 65, start: 2, duration: 1, velocity: 80 },
    ])
    expect(moved.score.tracks[0].notes[0].pitch).toBe(57)
    expect(restoreSectionPitches(source, { notes: [] })).toBe(source)
  })

  it('多次移调后按累计半音数恢复首次移调前音高', () => {
    const source = demoScore()
    source.tracks = source.tracks.map(track => ({ ...track, notes: [] }))
    source.tracks[0].notes = [{ pitch: 60, start: 1, duration: 1, velocity: 90 }]

    const first = transposeSection(source, 0, 4, 2)
    const second = transposeSection(first.score, 0, 4, 3)
    const restored = restoreSectionPitches(second.score, first.originalPitches, 5)

    expect(second.score.tracks[0].notes[0].pitch).toBe(65)
    expect(restored.tracks[0].notes[0].pitch).toBe(60)
  })

  it.each([
    ['先恢复较早移调的段落', ['A', 'B'], [63, 60]],
    ['先恢复较晚移调的段落', ['B', 'A'], [62, 60]],
  ])('%s时能正确恢复重叠段落的音高', (_label, restoreOrder, expectedPitches) => {
    const source = demoScore()
    source.tracks = source.tracks.map(track => ({ ...track, notes: [] }))
    source.tracks[0].notes = [{ pitch: 60, start: 1, duration: 1, velocity: 90 }]

    const first = transposeSection(source, 0, 3, 2)
    const second = transposeSection(first.score, 0, 3, 3)
    let currentScore = second.score
    let currentTranspositions: SectionTransposeState = {
      A: { originalPitches: first.originalPitches, semitones: 2 },
      B: { originalPitches: second.originalPitches, semitones: 3 },
    }
    const actualPitches: number[] = []

    for (const markerId of restoreOrder) {
      const result = restoreAndClearSectionTranspose(currentScore, currentTranspositions, markerId)
      currentScore = result.score
      currentTranspositions = result.sectionTranspositions
      actualPitches.push(currentScore.tracks[0].notes[0].pitch)
    }

    expect(actualPitches).toEqual(expectedPitches)
    expect(currentTranspositions).toEqual({})
  })

  it('轨道顺序改变后按身份恢复，不把音高写入错误轨道', () => {
    const source = demoScore()
    source.tracks = source.tracks.map(track => ({ ...track, notes: [] }))
    source.tracks[0].notes = [{ pitch: 60, start: 1, duration: 1, velocity: 90 }]

    const moved = transposeSection(source, 0, 4, 2)
    const reordered = { ...moved.score, tracks: [moved.score.tracks[1], moved.score.tracks[0], ...moved.score.tracks.slice(2)] }
    const restored = restoreSectionPitches(reordered, moved.originalPitches, 2)

    expect(restored.tracks[0].notes).toEqual([])
    expect(restored.tracks[1].notes[0].pitch).toBe(60)
  })

  it('验证乐段范围及半音偏移', () => {
    const source = demoScore()

    expect(() => transposeSection(source, -1, 1, 1)).toThrow(/范围无效/)
    expect(() => transposeSection(source, 1, 1, 1)).toThrow(/范围无效/)
    expect(() => transposeSection(source, 1, source.total_beats + 1, 1)).toThrow(/范围无效/)
    expect(() => transposeSection(source, 0, 1, 0.5)).toThrow(/整数半音/)
  })
})
