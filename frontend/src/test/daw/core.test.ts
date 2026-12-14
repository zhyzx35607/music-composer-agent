import { describe, expect, it } from 'vitest'
import { analyzeLocally, keyClasses, readReport } from '../../daw/analysis'
import { encodeMidi, encodeMidiTrack, variableLength } from '../../daw/midi'
import { parseMidi } from '../../daw/midiImport'
import { transposeTrack } from '../../daw/rangeTranspose'
import { defaultDrumAccompaniment, DRUM_ACCOMPANIMENT_GENERATOR, DRUM_ACCOMPANIMENT_TRACK, withDrumAccompaniment } from '../../daw/drumAccompaniment'
import { captureRevision, compareScores, flattenTree, parseLineage } from '../../daw/revisions'
import { arrange, midiFrequency, secondsPerBeat } from '../../daw/synth'
import { createVariations } from '../../daw/variations'
import { beatAt, clamp, demoScore, editNote, endBeat, findNote, isBlackKey, measureBeats, moveNote, noteEnd, parseMeter, parseScore, pitchName, resizeNote, setVoice, trackColor, withTiming, type Score } from '../../daw/score'

const initial = demoScore()
const clone = <T,>(value: T): T => structuredClone(value)

describe('score model and pitch grid', () => {
  it('generates four demonstration tracks with original note material', () => { expect(initial.tracks).toHaveLength(4); expect(initial.tracks.reduce((sum, track) => sum + track.notes.length, 0)).toBeGreaterThan(150) })
  it('names MIDI pitches with the expected octave', () => { expect(pitchName(60)).toBe('C4'); expect(pitchName(69)).toBe('A4'); expect(pitchName(61)).toBe('C♯4') })
  it('identifies black-key pitch classes', () => { expect([0, 2, 4, 5, 7, 9, 11].every(pitch => !isBlackKey(pitch))).toBe(true); expect([1, 3, 6, 8, 10].every(isBlackKey)).toBe(true) })
  it('clamps values to an inclusive range', () => { expect(clamp(-2, 0, 9)).toBe(0); expect(clamp(12, 0, 9)).toBe(9); expect(clamp(5, 0, 9)).toBe(5) })
  it('snaps quarter-note values to grid', () => { expect(beatAt(1.12, .25)).toBe(1); expect(beatAt(1.13, .25)).toBe(1.25); expect(beatAt(2.51, .5)).toBe(2.5) })
  it('recognizes standard and dotted meter beat lengths', () => { expect(measureBeats('4/4')).toBe(4); expect(measureBeats('3/4')).toBe(3); expect(measureBeats('6/8')).toBe(3); expect(measureBeats('5/4')).toBe(5) })
  it('rejects invalid meter signatures', () => { expect(() => parseMeter('0/4')).toThrow(); expect(() => parseMeter('4/3')).toThrow() })
  it('parses a proper meter numerator and denominator', () => { expect(parseMeter('6/8')).toEqual([6, 8]) })
  it('computes note ending beat', () => { expect(noteEnd({ pitch: 60, start: 1.5, duration: .75, velocity: 80 })).toBe(2.25) })
  it('finds the timeline end across all tracks', () => { expect(endBeat(initial.tracks)).toBe(32) })
  it('cycles deterministic track colors', () => { expect(trackColor(0)).toBe(trackColor(6)); expect(trackColor(0)).not.toBe(trackColor(1)) })
  it('moves and transposes notes using snap', () => { const moved = moveNote({ pitch: 60, start: 1, duration: 1, velocity: 80 }, .37, 2, .25); expect(moved).toEqual({ pitch: 62, start: 1.25, duration: 1, velocity: 80 }) })
  it('resizes without creating zero-length notes', () => { expect(resizeNote({ pitch: 60, start: 0, duration: .5, velocity: 80 }, -2, .25).duration).toBe(.25) })
  it('updates notes immutably and keeps bar duration valid', () => { const updated = editNote(initial, { track: 0, note: 0 }, { ...initial.tracks[0].notes[0], pitch: 60 }); expect(updated.tracks[0].notes[0].pitch).toBe(60); expect(initial.tracks[0].notes[0].pitch).toBe(72); expect(updated.total_beats % 4).toBe(0) })
  it('extends score end to full measures', () => { const next = clone(initial); next.total_beats = 33; expect(withTiming(next).total_beats).toBe(36) })
  it('finds a note within its half-open interval', () => { expect(findNote(initial, 0.1, 72, 0)).toEqual({ track: 0, note: 0 }); expect(findNote(initial, .75, 72, 0)).toBeUndefined() })
})

describe('music_json import validation', () => {
  it('round-trips the canonical v1 schema', () => { expect(parseScore(initial)).toEqual(initial) })
  it('rejects an unsupported schema version', () => { expect(() => parseScore({ ...initial, version: '2' })).toThrow(/version/) })
  it('rejects unreasonable tempo', () => { expect(() => parseScore({ ...initial, tempo_bpm: 300 })).toThrow(/tempo/) })
  it('rejects invalid note pitch', () => { const raw = clone(initial); raw.tracks[0].notes[0].pitch = 140; expect(() => parseScore(raw)).toThrow(/pitch/) })
  it('rejects invalid note velocity', () => { const raw = clone(initial); raw.tracks[0].notes[0].velocity = 0; expect(() => parseScore(raw)).toThrow(/velocity/) })
  it('rejects invalid note duration', () => { const raw = clone(initial); raw.tracks[0].notes[0].duration = 0; expect(() => parseScore(raw)).toThrow(/duration/) })
  it('rejects more than 32 tracks', () => { expect(() => parseScore({ ...initial, tracks: Array.from({ length: 33 }, () => initial.tracks[0]) })).toThrow(/tracks/) })
  it('rejects invalid percussion routing', () => { const raw = clone(initial); raw.tracks[3].channel = 2; expect(() => parseScore(raw)).toThrow(/channel 10/) })
  it('rejects notes beyond supported timeline', () => { const raw = clone(initial); raw.tracks[0].notes[0].start = 673; expect(() => parseScore(raw)).toThrow(/note start/) })
})

describe('browser analysis', () => {
  it.each(['C major', 'C# major', 'Db major', 'D major', 'Eb major', 'E major', 'F major', 'F# major', 'Gb major', 'G major', 'Ab major', 'A major', 'Bb major', 'B major', 'A minor', 'F# minor', 'C dorian', 'D phrygian', 'F lydian', 'G mixolydian', 'B locrian', 'C major pentatonic', 'A minor pentatonic', 'A harmonic minor'])('maps the supported key %s to seven/natural scale classes', key => { expect(keyClasses(key)?.size).toBeGreaterThanOrEqual(5) })
  it('counts pitch classes for in-key notes', () => { expect(keyClasses('C major')?.has(0)).toBe(true); expect(keyClasses('C major')?.has(1)).toBe(false) })
  it('returns no key classes for unknown modes', () => { expect(keyClasses('C chromatic')).toBeNull() })
  it('reports normalized scorecard metrics', () => { const result = analyzeLocally(initial); expect(Object.values(result.metrics).every(value => value >= 0 && value <= 1)).toBe(true) })
  it('ignores drum notes when checking key fit', () => { expect(analyzeLocally(initial).metrics.in_key_ratio).toBeGreaterThan(.5) })
  it('reads a backend theory report wrapped in metrics', () => { expect(readReport({ metrics: { in_key_ratio: .8, rhythm_regularity: .7, harmonic_variety: .6, voice_balance: .5 } })?.voice_balance).toBe(.5) })
  it('rejects partial external scorecards', () => { expect(readReport({ in_key_ratio: 1 })).toBeNull() })
})

describe('MIDI and offline synthesis helpers', () => {
  it.each([[0, [0]], [127, [127]], [128, [129, 0]], [480, [131, 96]]])('encodes MIDI variable-length delta %s', (input, expected) => { expect(variableLength(input)).toEqual(expected) })
  it('rejects negative MIDI delta times', () => { expect(() => variableLength(-1)).toThrow() })
  it('writes a format-1 standard MIDI header and all parts', () => { const midi = encodeMidi(initial); expect(String.fromCharCode(...midi.slice(0, 4))).toBe('MThd'); expect(midi[11]).toBe(5); expect(String.fromCharCode(...midi.slice(14, 18))).toBe('MTrk') })
  it('encodes MIDI meter events', () => { const score = { ...initial, time_signature: '6/8' }; const midi = encodeMidi(score); expect(midi).toContain(88) })
  it('exports only one imported track while preserving its source timing and instrument metadata', () => {
    const source = clone(initial)
    source.ticks_per_beat = 960
    source.tracks = [
      { ...clone(source.tracks[0]), name: 'Strings Lead', channel: 4, program: 48,
        notes: [{ pitch: 67, start: 0.375, duration: 0.625, velocity: 91 }] },
      { ...clone(source.tracks[1]), name: 'Electric Pad', channel: 7, program: 4,
        notes: [{ pitch: 48, start: 2, duration: 1, velocity: 73 }] },
    ]
    const imported = parseMidi(encodeMidi(source).buffer as ArrayBuffer)
    const exported = encodeMidiTrack(imported, 0)
    const reopened = parseMidi(exported.buffer as ArrayBuffer)

    expect(new DataView(exported.buffer).getUint16(12)).toBe(960)
    expect(reopened.tracks).toHaveLength(1)
    expect(reopened.tracks[0]).toMatchObject({ name: 'Strings Lead', channel: 4, program: 48, is_drum: false })
    expect(reopened.tracks[0].notes).toEqual([{ pitch: 67, start: 0.375, duration: 0.625, velocity: 91 }])
    expect(imported.tracks).toHaveLength(2)
  })
  it('rejects a missing or empty single-track MIDI export selection', () => {
    expect(() => encodeMidiTrack(initial, -1)).toThrow(/有效的 MIDI 轨道/)
    const score = clone(initial)
    score.tracks[0].notes = []
    expect(() => encodeMidiTrack(score, 0)).toThrow(/没有可导出的音符/)
  })
  it('restores the generated drum marker without mistaking a same-name user track', () => {
    const userTrack = { ...clone(initial.tracks[3]), name: DRUM_ACCOMPANIMENT_TRACK }
    const score = withDrumAccompaniment({ ...clone(initial), tracks: [clone(initial.tracks[0]), userTrack] }, defaultDrumAccompaniment(initial))
    expect(withDrumAccompaniment(score, { ...defaultDrumAccompaniment(score), volume: 0 }).tracks[2].notes).toHaveLength(0)
    const imported = parseMidi(encodeMidi(score).buffer as ArrayBuffer)
    expect(imported.tracks.filter(track => track.name === DRUM_ACCOMPANIMENT_TRACK)).toHaveLength(2)
    expect(imported.tracks.filter(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)).toHaveLength(1)
    const regenerated = withDrumAccompaniment(imported, { ...defaultDrumAccompaniment(imported), pattern: 'rock' })
    const reopened = parseMidi(encodeMidi(regenerated).buffer as ArrayBuffer)
    expect(reopened.tracks).toHaveLength(imported.tracks.length)
    expect(reopened.tracks[0].notes).toEqual(imported.tracks[0].notes)
    expect(reopened.tracks[1]).toEqual(imported.tracks[1])
    expect(reopened.tracks.filter(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)).toHaveLength(1)
    expect(reopened.tracks[2].notes.some(note => note.pitch === 49)).toBe(true)
  })
  it('round-trips local melody variations while leaving the source unchanged', () => {
    const source: Score = { ...clone(initial), tracks: [clone(initial.tracks[0])] }
    const originalPitch = source.tracks[0].notes[0].pitch
    const variations = createVariations(source, 0, { transpose: 2, swing: 70, simplifyGrid: 1 })
    const roundTrip = (score: Score) => parseMidi(encodeMidi(score).buffer as ArrayBuffer)
    expect(roundTrip(variations[0].score).tracks[0].notes[0].pitch).toBe(originalPitch + 2)
    const swung = roundTrip(variations[1].score).tracks[0].notes.find(note => note.pitch === source.tracks[0].notes.find(item => item.start === 2.5)?.pitch && note.start > 2.5)
    expect(swung?.start).toBeCloseTo(2.7)
    const simplified = roundTrip(variations[2].score).tracks[0].notes.find(note => note.pitch === source.tracks[0].notes.find(item => item.start === 3.25)?.pitch && note.start === 3)
    expect(simplified).toBeDefined()
    expect(source.tracks[0].notes[0].pitch).toBe(originalPitch)
    expect(source.tracks[0].notes.find(note => note.start === 2.5)?.start).toBe(2.5)
  })
  it('preserves a transposed imported score through saved JSON and MIDI export/re-import', () => {
    const source = clone(initial)
    source.tracks[0].notes = [{ pitch: 60, start: 1.25, duration: 0.5, velocity: 93 }]
    source.tracks[3].notes = [{ pitch: 36, start: 0.5, duration: 0.25, velocity: 110 }]
    const imported = parseMidi(encodeMidi(source).buffer as ArrayBuffer)
    const saved = parseScore(JSON.parse(JSON.stringify(transposeTrack(imported, 0, 2))))
    const reopened = parseMidi(encodeMidi(saved).buffer as ArrayBuffer)

    expect(reopened.tracks[0].notes).toEqual([{ pitch: 62, start: 1.25, duration: 0.5, velocity: 93 }])
    expect(reopened.tracks.find(track => track.is_drum)?.notes).toEqual(source.tracks[3].notes)
    expect(imported.tracks[0].notes[0].pitch).toBe(60)
  })
  it('converts MIDI pitch to concert frequency', () => { expect(midiFrequency(69)).toBeCloseTo(440); expect(midiFrequency(81)).toBeCloseTo(880) })
  it('converts tempo to seconds per beat', () => { expect(secondsPerBeat(120)).toBe(.5); expect(secondsPerBeat(60)).toBe(1) })
  it('arranges tracks in chronological order and respects mute', () => { const queue = arrange(initial, 0, new Set([3])); expect(queue.every((item, i) => i === 0 || item.note.start >= queue[i - 1].note.start)).toBe(true); expect(queue.every(item => item.track !== 3)).toBe(true) })
  it('switches to a drum channel and switches back to pitched voice', () => { const drums = setVoice(initial, 0, 'drums'); expect(drums.tracks[0].channel).toBe(9); const piano = setVoice(drums, 0, 'piano'); expect(piano.tracks[0].is_drum).toBe(false); expect(piano.tracks[0].channel).not.toBe(9) })
})

describe('revision lineage, fingerprint and score differences', () => {
  it('captures a SHA-256 fingerprint of the score', async () => { const node = await captureRevision(initial, null, 'First take'); expect(node.music_sha256).toMatch(/^[a-f0-9]{64}$/); expect(node.parent_id).toBeNull() })
  it('detects added notes and changed measure number', () => { const next = clone(initial); next.tracks[0].notes.push({ pitch: 70, start: 32, duration: .5, velocity: 80 }); const diff = compareScores(initial, next); expect(diff.added).toBe(1); expect(diff.measures).toContain(9) })
  it('detects modified pitch as one changed note', () => { const next = clone(initial); next.tracks[0].notes[0].pitch -= 1; const diff = compareScores(initial, next); expect(diff.modified).toBe(1) })
  it('detects deleted notes', () => { const next = clone(initial); next.tracks[0].notes.pop(); expect(compareScores(initial, next).removed).toBe(1) })
  it('detects tempo and meter changes', () => { const next: Score = { ...initial, tempo_bpm: 120, time_signature: '3/4' }; const diff = compareScores(initial, next); expect(diff.tempoChanged).toBe(true); expect(diff.meterChanged).toBe(true) })
  it('flattens a tree by parent depth', () => { const rows = flattenTree([{ id: 'a', parent_id: null, title: 'A' }, { id: 'b', parent_id: 'a', title: 'B' }, { id: 'c', parent_id: 'b', title: 'C' }]); expect(rows.map(row => row.depth)).toEqual([0, 1, 2]) })
  it('recovers disconnected or circular imported nodes without hanging', () => { const rows = flattenTree([{ id: 'a', parent_id: 'b', title: 'A' }, { id: 'b', parent_id: 'a', title: 'B' }]); expect(rows).toHaveLength(2) })
  it('drops malformed and duplicate imported lineage nodes', () => { const nodes = parseLineage({ nodes: [{ id: 'a', title: 'A', music_sha256: 'bad' }, { id: 'a', title: 'Duplicate' }, null] }); expect(nodes).toEqual([{ id: 'a', parent_id: null, title: 'A', music_sha256: undefined, plan_sha256: undefined }]) })
})
