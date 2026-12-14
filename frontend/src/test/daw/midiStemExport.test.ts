import { describe, expect, it } from 'vitest'
import { encodeMidiStems } from '../../daw/midi'
import { parseMidi } from '../../daw/midiImport'
import { demoScore } from '../../daw/score'

describe('MIDI stem export', () => {
  it('round-trips every track of a multi-track score with its notes and metadata', () => {
    const score = demoScore()
    score.title = '星河 / Live'
    score.tempo_bpm = 117
    score.time_signature = '6/8'
    score.tracks[0].name = '旋律'
    score.tracks[1].name = '旋律'
    score.tracks[2].name = '低音提琴'
    score.tracks[3].name = '鼓组'

    const stems = encodeMidiStems(score)

    expect(stems).toHaveLength(score.tracks.length)
    expect(stems.map(stem => stem.name)).toEqual([
      '星河-Live-旋律-轨道1.mid',
      '星河-Live-旋律-轨道2.mid',
      '星河-Live-低音提琴.mid',
      '星河-Live-鼓组.mid',
    ])
    expect(new Set(stems.map(stem => stem.name)).size).toBe(stems.length)

    stems.forEach((stem, index) => {
      const header = new DataView(stem.midi.buffer, stem.midi.byteOffset, stem.midi.byteLength)
      expect(header.getUint16(8)).toBe(0)
      expect(header.getUint16(10)).toBe(1)

      const reopened = parseMidi(stem.midi.buffer as ArrayBuffer)
      expect(reopened.tracks).toHaveLength(1)
      expect(reopened.tracks[0].name).toBe(score.tracks[index].name)
      expect(reopened.tempo_bpm).toBe(score.tempo_bpm)
      expect(reopened.time_signature).toBe(score.time_signature)
      expect(reopened.tracks[0].notes).toEqual(
        score.tracks[index].notes.slice().sort((left, right) => left.start - right.start || left.pitch - right.pitch),
      )
    })
  })
})
