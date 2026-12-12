import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyRhythmPattern,
  loadRhythmPatterns,
  saveRhythmPattern,
  type RhythmPattern,
} from '../../daw/rhythmPatterns'
import type { Note } from '../../daw/score'

describe('节奏型库', () => {
  beforeEach(() => localStorage.clear())

  it('保存并读取选段的相对节奏', () => {
    const sourceNotes: Note[] = [
      { pitch: 60, start: 1, duration: 1, velocity: 90 },
      { pitch: 64, start: 3.5, duration: 1, velocity: 75 },
      { pitch: 67, start: 5, duration: 0.5, velocity: 80 },
    ]

    const saved = saveRhythmPattern('  轻快节奏  ', sourceNotes, 2, 4)

    expect(saved).toMatchObject({ name: '轻快节奏', length: 2 })
    expect(saved.notes).toEqual([{ offset: 1.5, duration: 0.5 }])
    expect(loadRhythmPatterns()).toEqual([saved])
  })

  it('按时间排序一对一映射并保留目标音高、力度和选段外音符', () => {
    const pattern: RhythmPattern = {
      id: 'pattern-1',
      name: 'test',
      length: 4,
      notes: [{ offset: 2, duration: 0.5 }, { offset: 0.25, duration: 1 }],
    }
    const targetNotes: Note[] = [
      { pitch: 70, start: 4, duration: 0.25, velocity: 99 },
      { pitch: 48, start: 0, duration: 1, velocity: 40 },
      { pitch: 65, start: 2, duration: 0.5, velocity: 81 },
    ]

    const applied = applyRhythmPattern(pattern, targetNotes, 1, 5)

    expect(applied).toEqual([
      { pitch: 70, start: 3, duration: 0.5, velocity: 99 },
      targetNotes[1],
      { pitch: 65, start: 1.25, duration: 1, velocity: 81 },
    ])
    expect(targetNotes[0].start).toBe(5)
  })

  it('拒绝无效的保存参数和节奏型', () => {
    const note: Note = { pitch: 60, start: 1, duration: 1, velocity: 90 }
    expect(() => saveRhythmPattern(' ', [note], 0, 2)).toThrow('节奏型名称不能为空')
    expect(() => saveRhythmPattern('valid', [note], 2, 1)).toThrow('选段范围')
    expect(() => saveRhythmPattern('valid', [{ ...note, pitch: 128 }], 0, 2)).toThrow('音符参数无效')
    expect(() => saveRhythmPattern('valid', [note], 3, 4)).toThrow('没有可保存的音符')
    expect(() => applyRhythmPattern({} as RhythmPattern, [note], 0, 2)).toThrow('节奏型参数无效')
  })

  it('目标音符数与节奏型不一致时抛出中文错误', () => {
    const pattern: RhythmPattern = {
      id: 'pattern-2',
      name: 'two notes',
      length: 2,
      notes: [{ offset: 0, duration: 0.5 }, { offset: 1, duration: 0.5 }],
    }
    const targetNotes: Note[] = [{ pitch: 60, start: 1, duration: 1, velocity: 90 }]

    expect(() => applyRhythmPattern(pattern, targetNotes, 0, 2))
      .toThrow('节奏型与目标选段的音符数量不一致')
  })
})
