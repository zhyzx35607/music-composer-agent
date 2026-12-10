import { describe, expect, it } from 'vitest'
import { parseChord } from '../../backingTracks/arrangement'
import { defaultChordAccompaniment, defaultChordSymbols, generateChordAccompaniment, parseChordAccompanimentConfig } from '../../daw/accompaniment'
import { demoScore } from '../../daw/score'

describe('按小节生成和弦伴奏', () => {
  it('生成调性对应的八小节默认进行，并解析大三、小三和属七和弦', () => {
    expect(defaultChordSymbols('C major', 8)).toEqual(['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F'])
    expect(defaultChordSymbols('B minor', 4)).toEqual(['Bm', 'G', 'Em', 'F#7'])
    const score = demoScore()
    score.key = 'B minor'
    expect(defaultChordAccompaniment(score).key).toBe('B minor')
    expect(parseChord('C').intervals).toEqual([0, 4, 7])
    expect(parseChord('Am').intervals).toEqual([0, 3, 7])
    expect(parseChord('G7').intervals).toEqual([0, 4, 7, 10])
  })

  it('柱式与分解音符按拍号逐小节对齐且不改写原轨', () => {
    const score = demoScore()
    score.time_signature = '3/4'
    score.total_beats = 24
    const original = structuredClone(score.tracks)
    const config = { ...defaultChordAccompaniment(score), chords: ['Bb', 'Gm', 'Eb', 'F7', 'Bb', 'Gm', 'Eb', 'F7'] }
    const block = generateChordAccompaniment(score, config)
    expect(block.name).toBe('钢琴和弦伴奏')
    expect(block.notes.filter(note => note.start === 0).map(note => note.pitch)).toEqual([70, 74, 77])
    expect(block.notes.filter(note => note.start === 6).map(note => note.pitch)).toEqual([63, 67, 70])
    expect(block.notes.every(note => note.start % 3 === 0)).toBe(true)

    const broken = generateChordAccompaniment(score, { ...config, style: 'broken' })
    expect(broken.notes).toHaveLength(8 * 6)
    expect(broken.notes.slice(0, 6).map(note => note.start)).toEqual([0, .5, 1, 1.5, 2, 2.5])
    expect(broken.notes[6].start).toBe(3)
    expect(broken.notes.filter(note => note.start >= 9 && note.start < 12).map(note => note.pitch)).toContain(75)
    expect(score.tracks).toEqual(original)
  })

  it('restores a saved chord row to the current score measure count', () => {
    const score = demoScore()
    score.total_beats = 40
    const config = parseChordAccompanimentConfig({ key: 'A minor', chords: ['Am', 'F'], style: 'broken', octave: 3 }, score)
    expect(config).toEqual({ key: 'A minor', chords: ['Am', 'F', 'Dm', 'E7', 'Am', 'F', 'Dm', 'E7', 'Am', 'F'], style: 'broken', octave: 3 })
  })
})
