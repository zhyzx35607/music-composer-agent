import { describe, expect, it } from 'vitest'
import { createDrumTrack, defaultDrumAccompaniment, DRUM_ACCOMPANIMENT_GENERATOR, withDrumAccompaniment } from '../../daw/drumAccompaniment'
import { demoScore, type DrumAccompanimentConfig, type Score } from '../../daw/score'

function melodyScore(): Score {
  const score = demoScore()
  return { ...score, tracks: [score.tracks[0]], total_beats: 32 }
}

describe('原创鼓组伴奏', () => {
  it('三种鼓型使用标准打击乐映射并具有不同节奏', () => {
    const score = melodyScore()
    const settings = defaultDrumAccompaniment(score)
    const pop = createDrumTrack(score, settings)
    const rock = createDrumTrack(score, { ...settings, pattern: 'rock' })
    const light = createDrumTrack(score, { ...settings, pattern: 'light' })

    for (const track of [pop, rock, light]) {
      expect(track).toMatchObject({ channel: 9, program: 0, is_drum: true, generated_by: DRUM_ACCOMPANIMENT_GENERATOR })
      expect(track.notes.every(note => note.start >= 0 && note.start < 32)).toBe(true)
    }
    expect([...new Set(pop.notes.map(note => note.pitch))].sort()).toEqual([36, 38, 42, 46])
    expect([...new Set(rock.notes.map(note => note.pitch))].sort()).toEqual([36, 38, 42, 49])
    expect([...new Set(light.notes.map(note => note.pitch))].sort()).toEqual([36, 37, 42])
    expect(rock.notes.filter(note => note.pitch === 36 && note.start < 4).map(note => note.start)).toEqual([0, 1.5, 2.5])
    expect(light.notes.length).toBeLessThan(pop.notes.length)
  })

  it('按包含起止两端的小节范围与力度生成真实音符', () => {
    const score = melodyScore()
    const settings = { ...defaultDrumAccompaniment(score), startBar: 3, endBar: 4, intensity: 40, volume: 1 }
    const soft = createDrumTrack(score, settings)
    const strong = createDrumTrack(score, { ...settings, intensity: 80 })

    expect(soft.notes.length).toBeGreaterThan(0)
    expect(soft.notes.every(note => note.start >= 8 && note.start + note.duration <= 16)).toBe(true)
    expect(soft.notes[0]).toMatchObject({ pitch: 36, start: 8, velocity: 40 })
    expect(strong.notes[0].velocity).toBe(80)
    expect(strong.notes.map(note => note.start)).toEqual(soft.notes.map(note => note.start))
  })

  it('作品调速后用旧设置重新生成仍跟随作品速度并保留其他轨道', () => {
    const score = melodyScore()
    const userDrums = { ...demoScore().tracks[3], name: '鼓组伴奏' }
    const settings = defaultDrumAccompaniment(score)
    const added = withDrumAccompaniment({ ...score, tracks: [...score.tracks, userDrums] }, settings)
    const faster = withDrumAccompaniment({ ...added, tempo_bpm: 150 }, settings)
    const regenerated = withDrumAccompaniment(faster, { ...settings, pattern: 'rock' })

    expect(faster.tempo_bpm).toBe(150)
    expect(faster.duration_seconds).toBeCloseTo(12.8)
    expect(faster.drum_accompaniment?.bpm).toBe(150)
    expect(faster.tracks[2].notes).toEqual(added.tracks[2].notes)
    expect(regenerated.tracks).toHaveLength(3)
    expect(regenerated.tracks[0]).toBe(score.tracks[0])
    expect(regenerated.tracks[1]).toBe(userDrums)
    expect(regenerated.tracks.filter(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)).toHaveLength(1)
    expect(regenerated.tracks[2].notes.some(note => note.pitch === 49)).toBe(true)
  })

  it('拒绝不支持的拍号和无效鼓型、小节、力度与音量', () => {
    const score = melodyScore()
    const settings = defaultDrumAccompaniment(score)
    expect(() => createDrumTrack({ ...score, time_signature: '3/4' }, settings)).toThrow(/4\/4/)

    const invalidSettings: Partial<DrumAccompanimentConfig>[] = [
      { pattern: 'jazz' as DrumAccompanimentConfig['pattern'] },
      { startBar: 1.5 }, { startBar: 0 }, { startBar: 5, endBar: 4 }, { endBar: 9 },
      { intensity: 0 }, { intensity: 127.5 }, { volume: Number.NaN }, { volume: 1.1 },
    ]
    for (const invalid of invalidSettings) {
      expect(() => createDrumTrack(score, { ...settings, ...invalid })).toThrow()
    }
  })
})
