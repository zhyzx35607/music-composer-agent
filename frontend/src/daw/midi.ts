import { parseMeter, type Score, type Track } from './score'
import { flattenArrangement, type SongArrangement } from './sectionArranger'
import { isAudioPreviewAccompanimentTrack } from './audioPreviewExport'
import { DRUM_ACCOMPANIMENT_GENERATOR, DRUM_ACCOMPANIMENT_MIDI_MARKER } from './drumAccompaniment'
import { encodeRawEvents, rawTrackEvents, type SourceEvent } from './midiEvents'

export { exportSelectedMidiTracks } from './selectedTrackMidi'

const encoder = new TextEncoder()
const bytes = (text: string) => Array.from(encoder.encode(text))
const be = (value: number, width: number) =>
  Array.from({ length: width }, (_, i) => (value >>> ((width - i - 1) * 8)) & 255)

export function variableLength(value: number): number[] {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) throw new Error('Invalid MIDI delta')
  const result = [value & 127]
  for (let rest = value >>> 7; rest; rest >>>= 7) result.unshift((rest & 127) | 128)
  return result
}

const textMeta = (type: number, text: string) => {
  const raw = bytes(text)
  return [255, type, ...variableLength(raw.length), ...raw]
}

type Event = [tick: number, order: number, data: number[]]
function chunk(events: Event[]): number[] {
  const output: number[] = []
  let previous = 0
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  for (const [tick, , data] of events) {
    output.push(...variableLength(tick - previous), ...data)
    previous = tick
  }
  return [...bytes('MTrk'), ...be(output.length, 4), ...output]
}

export function encodeMidi(score: Score, arrangement?: SongArrangement): Uint8Array<ArrayBuffer> {
  if (arrangement?.instances.length) score = flattenArrangement(score, arrangement)
  validateMidiPitches(score)
  if (score.midi_source) return encodeImportedMidi(score)
  return encodeNewMidi(score, score.ticks_per_beat)
}

export function encodeAccompanimentMidi(score: Score, arrangement?: SongArrangement): Uint8Array<ArrayBuffer> {
  const division = score.midi_source?.division ?? score.ticks_per_beat
  if (arrangement?.instances.length) score = flattenArrangement(score, arrangement)
  const tracks = score.tracks.filter(track => track.notes.length > 0 && isAudioPreviewAccompanimentTrack(track))
  if (!tracks.length) throw new Error('作品中没有可导出的伴奏音轨。')
  const accompaniment = { ...score, tracks, midi_source: undefined }
  validateMidiPitches(accompaniment)
  return encodeNewMidi(accompaniment, division)
}

function validateMidiPitches(score: Score) {
  const invalid = score.tracks.flatMap(track => track.notes.flatMap((note, noteIndex) =>
    Number.isInteger(note.pitch) && note.pitch >= 0 && note.pitch <= 127
      ? []
      : [`“${track.name}”第 ${noteIndex + 1} 个音符（音高 ${note.pitch}）`]))
  if (!invalid.length) return
  const shown = invalid.slice(0, 12).join('、')
  const remaining = invalid.length > 12 ? `，另有 ${invalid.length - 12} 个音符` : ''
  throw new Error(`MIDI 导出失败：${shown}${remaining}超出可导出音高范围 0–127。请调整移调值后重试。`)
}

function encodeNewMidi(score: Score, division: number): Uint8Array<ArrayBuffer> {
  const [count, denominator] = parseMeter(score.time_signature)
  const tick = (beat: number) => Math.round(beat * division)
  const end = tick(score.total_beats)
  const finish = (at: number): Event => [at, 10, [255, 47, 0]]
  const meta = chunk([
    [0, 0, textMeta(3, score.title)],
    [0, 1, [255, 81, 3, ...be(Math.round(60_000_000 / score.tempo_bpm), 3)]],
    [0, 2, [255, 88, 4, count, Math.log2(denominator), 24, 8]],
    finish(end),
  ])
  const stems = score.tracks.map(track => encodeTrack(track, division, end))
  const header = [...bytes('MThd'), 0, 0, 0, 6, 0, 1, ...be(stems.length + 1, 2), ...be(division, 2)]
  const chunks = [header, meta, ...stems]
  const buffer = new Uint8Array(chunks.reduce((size, next) => size + next.length, 0))
  let offset = 0
  for (const data of chunks) {
    buffer.set(data, offset)
    offset += data.length
  }
  return buffer
}

function encodeTrack(track: Track, division: number, scoreEnd: number) {
  const tick = (beat: number) => Math.round(beat * division)
  const events: Event[] = [[0, 0, textMeta(3, track.name)]]
  if (track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR) events.push([0, 1, textMeta(0x7f, DRUM_ACCOMPANIMENT_MIDI_MARKER)])
  if (!track.is_drum) events.push([0, 1, [192 | track.channel, track.program]])
  let trackEnd = scoreEnd
  for (const note of track.notes) {
    const start = tick(note.start)
    const release = Math.max(start + 1, tick(note.start + note.duration))
    trackEnd = Math.max(release, trackEnd)
    events.push([start, 3, [144 | track.channel, note.pitch, note.velocity]])
    events.push([release, 2, [128 | track.channel, note.pitch, 0]])
  }
  events.push([trackEnd, 10, [255, 47, 0]])
  return chunk(events)
}

function encodeImportedMidi(score: Score): Uint8Array<ArrayBuffer> {
  const source = score.midi_source!
  const division = source.division
  const sourceTracks = source.track_chunks.map(rawTrackEvents)
  const initialMeter = sourceTracks.flatMap(({ events }) => events).find(event =>
    event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x58 &&
    event.data[2] === 4 && event.data.length === 7)
  const [meterCount, meterDenominator] = parseMeter(score.time_signature)
  const meterData = [0xff, 0x58, 4, meterCount, Math.log2(meterDenominator), initialMeter?.data[5] ?? 24, initialMeter?.data[6] ?? 8]
  const mappings = new Map<number, number[]>()
  const mappedScoreTrackIndexes = new Set<number>()
  source.score_track_sources.forEach((sourceIndex, trackIndex) => {
    mappedScoreTrackIndexes.add(trackIndex)
    const collection = mappings.get(sourceIndex) ?? []
    collection.push(trackIndex)
    mappings.set(sourceIndex, collection)
  })
  const stems = sourceTracks.map(({ bytes: original, events }, sourceIndex) => {
    const trackIndexes = mappings.get(sourceIndex) ?? []
    const hasInitialMeter = events.some(event => event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x58)
    const hasInitialTempo = events.some(event => event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x51)
    if (!trackIndexes.length && sourceIndex !== 0 && !hasInitialMeter && !hasInitialTempo) return Array.from(original)
    const replacedChannels = new Set(trackIndexes.map(index => source.score_track_channels[index]))
    const tempoData = [0xff, 0x51, 3, ...be(Math.round(60_000_000 / score.tempo_bpm), 3)]
    let foundInitialTempo = false
    let foundInitialMeter = false
    const kept = events.flatMap(event => {
      if (event.kind === 'end' ||
          (event.kind && event.channel !== undefined && replacedChannels.has(event.channel))) return []
      if (event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x51) {
        if (sourceIndex !== 0 || foundInitialTempo) return []
        foundInitialTempo = true
        return [{ ...event, data: tempoData }]
      }
      if (event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x58) {
        if (sourceIndex !== 0 || foundInitialMeter) return []
        foundInitialMeter = true
        return [{ ...event, data: meterData }]
      }
      return [event]
    })
    if (sourceIndex === 0 && !foundInitialTempo) kept.push({ tick: 0, order: -1, data: tempoData })
    if (sourceIndex === 0 && !foundInitialMeter) {
      const trackName = events.find(event => event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x03)
      kept.push({ tick: 0, order: trackName ? trackName.order + 0.5 : -1, data: meterData })
    }
    let latest = Math.max(Math.round(score.total_beats * division), ...kept.map(event => event.tick))
    const inserted: SourceEvent[] = []
    for (const trackIndex of trackIndexes) {
      const track = score.tracks[trackIndex]
      const oldChannel = source.score_track_channels[trackIndex]
      if (track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR &&
          !events.some(event => event.data[0] === 0xff && event.data[1] === 0x7f &&
            event.data.slice(3).join(',') === bytes(DRUM_ACCOMPANIMENT_MIDI_MARKER).join(','))) {
        inserted.push({ tick: 0, order: -2, data: textMeta(0x7f, DRUM_ACCOMPANIMENT_MIDI_MARKER) })
      }
      if (track.channel !== oldChannel) {
        for (let index = kept.length - 1; index >= 0; index--) {
          if (kept[index].channel === oldChannel && kept[index].command === 0xc) kept.splice(index, 1)
        }
        if (!track.is_drum) inserted.push({ tick: 0, order: 1, data: [0xc0 | track.channel, track.program] })
      }
      for (const [noteIndex, note] of track.notes.entries()) {
        const start = Math.round(note.start * division)
        const end = Math.max(start + 1, Math.round((note.start + note.duration) * division))
        latest = Math.max(latest, end)
        const order = 1_000_000 + noteIndex * 2
        inserted.push({ tick: start, order: order + 1, channel: track.channel, command: 0x9,
          pitch: note.pitch, kind: 'on', data: [0x90 | track.channel, note.pitch, note.velocity] })
        inserted.push({ tick: end, order, channel: track.channel, command: 0x8,
          pitch: note.pitch, kind: 'off', data: [0x80 | track.channel, note.pitch, 0] })
      }
    }
    const endEvent: SourceEvent = { tick: latest, order: Number.MAX_SAFE_INTEGER, kind: 'end', data: [0xff, 0x2f, 0] }
    return encodeRawEvents([...kept, ...inserted, endEvent])
  })
  const newTracks = score.tracks
    .filter((_, trackIndex) => !mappedScoreTrackIndexes.has(trackIndex))
    .map(track => encodeTrack(track, division, Math.round(score.total_beats * division)))
  const chunks = [...stems, ...newTracks]
  const format = source.format === 0 && chunks.length === 1 ? 0 : 1
  const header = [...bytes('MThd'), 0, 0, 0, 6, 0, format, ...be(chunks.length, 2), ...be(division, 2)]
  const result = new Uint8Array([...header, ...chunks.flat()])
  return result
}
