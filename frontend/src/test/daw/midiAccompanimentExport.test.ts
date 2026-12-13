import { describe, expect, it } from 'vitest'
import { encodeAccompanimentMidi, encodeMidi } from '../../daw/midi'
import { parseMidi } from '../../daw/midiImport'
import { demoScore, type Score, type Track } from '../../daw/score'

const track = (name: string, role: string, pitch: number): Track => ({
  name, role, instrument: 'acoustic_grand_piano', channel: 0, program: 0, is_drum: false,
  notes: [{ pitch, start: 1, duration: 0.5, velocity: 80 }],
})

function scoreWithMelodyAndAccompaniment(): Score {
  const score = demoScore()
  score.tempo_bpm = 96
  score.time_signature = '3/4'
  score.total_beats = 6
  score.tracks = [
    track('旋律', 'melody', 72),
    track('钢琴和弦伴奏', 'harmony', 48),
  ]
  return score
}

describe('accompaniment MIDI export', () => {
  it('exports only accompaniment notes from imported MIDI while retaining MIDI metadata and source division', () => {
    const source = encodeMidi(scoreWithMelodyAndAccompaniment())
    new DataView(source.buffer, source.byteOffset, source.byteLength).setUint16(12, 960)
    const imported = parseMidi(source.buffer as ArrayBuffer)

    const exported = encodeAccompanimentMidi(imported)
    const reopened = parseMidi(exported.buffer as ArrayBuffer)

    expect(new DataView(exported.buffer, exported.byteOffset, exported.byteLength).getUint16(12)).toBe(960)
    expect(reopened.tempo_bpm).toBe(96)
    expect(reopened.time_signature).toBe('3/4')
    expect(reopened.tracks.map(value => value.name)).toEqual(['钢琴和弦伴奏'])
    expect(reopened.tracks[0].notes.map(note => note.pitch)).toEqual([48])
    expect(reopened.tracks[0].notes[0]).toMatchObject({ start: 0.5, duration: 0.25 })
  })

  it('flattens an arrangement before filtering and reports when no accompaniment exists', () => {
    const score = scoreWithMelodyAndAccompaniment()
    const arrangement = {
      sections: [{ id: 'verse', name: 'Verse', barCount: 2, tracks: [
        { trackIndex: 0, notes: [{ pitch: 72, start: 0, duration: 1, velocity: 80 }] },
        { trackIndex: 1, notes: [{ pitch: 48, start: 0, duration: 1, velocity: 80 }] },
      ] }],
      instances: [{ id: 'first', sectionId: 'verse' }, { id: 'second', sectionId: 'verse' }],
    }
    const exported = parseMidi(encodeAccompanimentMidi(score, arrangement).buffer as ArrayBuffer)

    expect(exported.total_beats).toBe(9)
    expect(exported.tracks).toHaveLength(1)
    expect(exported.tracks[0].notes.map(note => note.start)).toEqual([0, 6])
    expect(() => encodeAccompanimentMidi({ ...score, tracks: [score.tracks[0]] }))
      .toThrow(/没有可导出的伴奏音轨/)
    const withEmptyTrack = parseMidi(encodeAccompanimentMidi({
      ...score,
      tracks: [track('钢琴和弦伴奏', 'harmony', 48), { ...track('其他伴奏', 'harmony', 48), notes: [] }],
    }).buffer as ArrayBuffer)
    expect(withEmptyTrack.tracks.map(value => value.name)).toEqual(['钢琴和弦伴奏'])
    expect(() => encodeAccompanimentMidi({ ...score, tracks: [{ ...track('钢琴和弦伴奏', 'harmony', 48), notes: [] }] }))
      .toThrow(/没有可导出的伴奏音轨/)
  })
})
