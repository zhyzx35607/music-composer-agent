import { describe, expect, it } from 'vitest'
import { buildSuggestedChordTrack, generateChordSuggestions } from '../../daw/chordSuggestions'
import { demoScore } from '../../daw/score'

describe('旋律和弦建议', () => {
  it('按 B 小调匹配所选小节，并只替换伴奏轨对应范围', () => {
    const score = demoScore()
    score.key = 'B minor'
    score.tracks.push({
      name: '钢琴和弦伴奏', role: 'harmony', instrument: 'acoustic_grand_piano',
      channel: 3, program: 0, is_drum: false,
      notes: [{ pitch: 48, start: 0, duration: 20, velocity: 60 }],
    })
    const originalTracks = structuredClone(score.tracks)

    const suggestions = generateChordSuggestions(score, 0, score.key, 2, 3)
    expect(suggestions).toHaveLength(4)
    expect(suggestions.every(suggestion => suggestion.key === 'B minor' && suggestion.chords.length === 2)).toBe(true)

    const track = buildSuggestedChordTrack(score, suggestions[0], 2, 3, 'block', 4)
    expect(track.notes.some(note => note.start === 4 && note.pitch !== 48)).toBe(true)
    expect(track.notes).toContainEqual({ pitch: 48, start: 0, duration: 4, velocity: 60 })
    expect(track.notes).toContainEqual({ pitch: 48, start: 12, duration: 8, velocity: 60 })
    expect(score.tracks).toEqual(originalTracks)
    expect(() => buildSuggestedChordTrack(score, suggestions[0], 0, 1, 'block', 4))
      .toThrow(/请选择第 1 到第 \d+ 小节范围/)
  })
})
