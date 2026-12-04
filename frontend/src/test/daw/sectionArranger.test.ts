import { describe, expect, it } from 'vitest'
import { encodeMidi } from '../../daw/midi'
import { addSection, createSection, duplicateInstance, emptyArrangement, flattenArrangement, parseArrangement, reorderInstance, removeInstance } from '../../daw/sectionArranger'
import { demoScore } from '../../daw/score'
import { parseMidi } from '../../daw/midiImport'

describe('section arrangement timing', () => {
  it('reorders and removes instances while keeping independent copies editable', () => {
    const score = demoScore()
    const verse = createSection(score, 'Verse', 0, 2)
    const chorus = createSection(score, 'Chorus', 2, 2)
    const arrangement = addSection(addSection(emptyArrangement(), verse), chorus)
    const repeated = duplicateInstance(arrangement, 0, false)
    const copied = duplicateInstance(repeated, 0, true)
    const [original, independent, linked] = copied.instances
    const sourceSection = copied.sections.find(section => section.id === original.sectionId)!
    const copySection = copied.sections.find(section => section.id === independent.sectionId)!

    expect(linked.sectionId).toBe(original.sectionId)
    expect(copySection.id).not.toBe(sourceSection.id)
    copySection.tracks[0].notes[0].pitch = 48
    expect(sourceSection.tracks[0].notes[0].pitch).not.toBe(48)

    const ordered = reorderInstance(copied, 0, 2)
    expect(ordered.instances.map(instance => instance.id)).toEqual([independent.id, linked.id, original.id, arrangement.instances[1].id])
    expect(removeInstance(ordered, 1).instances).toHaveLength(3)
    expect(flattenArrangement(score, ordered).total_beats).toBe(32)
  })

  it('exports reordered sections at their arranged MIDI beat positions', () => {
    const score = demoScore()
    score.total_beats = 8
    score.tracks = score.tracks.map((track, index) => ({ ...track,
      notes: index === 0 ? [
        { pitch: 60, start: 0.5, duration: 0.5, velocity: 90 },
        { pitch: 64, start: 4.5, duration: 0.5, velocity: 90 },
      ] : [],
    }))
    const verse = createSection(score, 'Verse', 0, 1)
    const chorus = createSection(score, 'Chorus', 1, 1)
    const original = addSection(addSection(emptyArrangement(), verse), chorus)
    const arrangement = reorderInstance(original, 0, 1)
    const flattened = flattenArrangement(score, arrangement)
    const exported = parseMidi(encodeMidi(score, arrangement).buffer as ArrayBuffer)

    expect(flattened.total_beats).toBe(8)
    expect(flattened.midi_source).toBeUndefined()
    expect(flattened.tracks[0].notes.map(note => [note.pitch, note.start])).toEqual([[64, 0.5], [60, 4.5]])
    expect(exported.tracks[0].notes.map(note => [note.pitch, note.start])).toEqual([[64, 0.5], [60, 4.5]])
  })

  it('clips source notes to selected bars and preserves meter-relative offsets in MIDI', () => {
    const score = demoScore()
    score.time_signature = '3/4'
    score.total_beats = 6
    score.tracks = [{ ...score.tracks[0], notes: [
      { pitch: 60, start: 2.5, duration: 1, velocity: 90 },
      { pitch: 64, start: 3.25, duration: 0.5, velocity: 90 },
      { pitch: 67, start: 5.75, duration: 0.5, velocity: 90 },
    ] }]

    const verse = createSection(score, 'Verse', 0, 1)
    const chorus = createSection(score, 'Chorus', 1, 1)
    const arrangement = reorderInstance(addSection(addSection(emptyArrangement(), verse), chorus), 0, 1)
    const flattened = flattenArrangement(score, arrangement)
    const exported = parseMidi(encodeMidi(score, arrangement).buffer as ArrayBuffer)

    expect(flattened.total_beats).toBe(6)
    expect(flattened.tracks[0].notes.map(note => [note.pitch, note.start, note.duration])).toEqual([
      [60, 0, 0.5], [64, 0.25, 0.5], [67, 2.75, 0.25], [60, 5.5, 0.5],
    ])
    expect(exported.tracks[0].notes.map(note => [note.pitch, note.start, note.duration])).toEqual([
      [60, 0, 0.5], [64, 0.25, 0.5], [67, 2.75, 0.25], [60, 5.5, 0.5],
    ])
  })

  it('restores saved arrangements and accepts score-only projects', () => {
    const score = demoScore()
    const section = createSection(score, 'Verse', 0, 2)
    const arrangement = addSection(emptyArrangement(), section)

    expect(parseArrangement(JSON.parse(JSON.stringify(arrangement)), score)).toEqual(arrangement)
    expect(parseArrangement(undefined, score)).toEqual(emptyArrangement())
  })
})
