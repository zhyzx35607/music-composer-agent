import { describe, expect, it } from 'vitest'
import { normalizeKey, transposeKey, transposeScore } from '../../daw/rangeTranspose'
import { demoScore } from '../../daw/score'

describe('作品移调', () => {
  it('识别 CHORD_KEYS 未直接列出的等音调名', () => {
    expect(normalizeKey('C# major')).toBe('Db major')
    expect(transposeKey('C# major', 2)).toBe('Eb major')
  })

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

  it('默认只移调音符轨，保留调性、和弦进行和 MIDI 导入来源', () => {
    const source = demoScore()
    source.midi_source = {
      format: 1,
      division: 480,
      track_chunks: ['source'],
      score_track_sources: [0],
      score_track_channels: [0],
    }

    const result = transposeScore(source, 2, 0)

    expect(result.score?.tracks[0].notes[0].pitch).toBe(source.tracks[0].notes[0].pitch + 2)
    expect(result.score?.tracks[1].notes[0].pitch).toBe(source.tracks[1].notes[0].pitch)
    expect(result.score?.key).toBe(source.key)
    expect(result.score?.chord_progression).toBe(source.chord_progression)
    expect(result.score?.midi_source).toBe(source.midi_source)
  })

  it('显式开启同步时移调所选旋律、和弦轨、调性和和弦进行', () => {
    const source = demoScore()
    source.midi_source = {
      format: 1,
      division: 480,
      track_chunks: ['source', 'unmapped'],
      score_track_sources: [0, 0, 0, 0],
      score_track_channels: [0, 1, 2, 9],
    }

    const result = transposeScore(source, 2, 0, undefined, { syncHarmony: true })

    expect(result.outOfRange).toEqual([])
    expect(result.score?.tracks[0].notes[0].pitch).toBe(source.tracks[0].notes[0].pitch + 2)
    expect(result.score?.tracks[1].notes[0].pitch).toBe(source.tracks[1].notes[0].pitch + 2)
    expect(result.score?.tracks[2].notes[0].pitch).toBe(source.tracks[2].notes[0].pitch)
    expect(result.score?.key).toBe('D major')
    expect(result.score?.chord_progression).toEqual(['Dmaj7', 'Bm7', 'Gmaj7', 'Aadd9'])
    expect(result.score?.midi_source).toBe(source.midi_source)
  })

  it('即使和弦轨未标记鼓轨，也不会移调 MIDI 第 10 通道', () => {
    const source = demoScore()
    const chordTrack = source.tracks.find(track => track.role === 'harmony')!
    chordTrack.channel = 9
    chordTrack.is_drum = false
    const originalNotes = structuredClone(chordTrack.notes)

    const result = transposeScore(source, 2, 0, undefined, { syncHarmony: true })

    expect(result.outOfRange).toEqual([])
    expect(result.score?.tracks.find(track => track.role === 'harmony')?.notes).toEqual(originalNotes)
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
