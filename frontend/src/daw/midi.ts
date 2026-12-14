import { measureBeats, parseMeter, type Score, type Track } from './score'
import { flattenArrangement, type SongArrangement } from './sectionArranger'
import { DRUM_ACCOMPANIMENT_GENERATOR, DRUM_ACCOMPANIMENT_MIDI_MARKER } from './drumAccompaniment'
import { barRangeToBeats, clipNoteToBeatRange, normalizeBarRange, totalBarsFor, type BarRange } from './barLoop'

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

/** Exports an inclusive bar range as a standalone MIDI file starting at tick zero. */
export function encodeMidiRange(
  score: Score,
  range: BarRange,
  arrangement?: SongArrangement,
): Uint8Array<ArrayBuffer> {
  const arranged = arrangement?.instances.length ? flattenArrangement(score, arrangement) : score
  const beatsPerBar = measureBeats(arranged.time_signature)
  const bars = totalBarsFor(arranged.total_beats, beatsPerBar)
  const bounded = normalizeBarRange(range.startBar, range.endBar, bars)
  const beats = barRangeToBeats(bounded, beatsPerBar, arranged.total_beats)
  const totalBeats = beats.endBeat - beats.startBeat
  const excerpt: Score = {
    ...arranged,
    tracks: arranged.tracks.map(track => ({
      ...track,
      notes: track.notes.flatMap(note => {
        const clipped = clipNoteToBeatRange(note, beats)
        return clipped ? [clipped] : []
      }),
    })),
    total_beats: totalBeats,
    duration_seconds: totalBeats * 60 / arranged.tempo_bpm,
    midi_source: undefined,
  }
  return encodeMidi(excerpt)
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

type SourceEvent = { tick: number; order: number; data: number[]; channel?: number; command?: number; pitch?: number; kind?: 'on' | 'off' | 'end' }

function decodeBase64(value: string) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function rawTrackEvents(encoded: string): { bytes: Uint8Array; events: SourceEvent[] } {
  const bytes = decodeBase64(encoded)
  if (bytes.length < 8 || String.fromCharCode(...bytes.slice(0, 4)) !== 'MTrk') throw new Error('Invalid saved MIDI track')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const length = view.getUint32(4)
  if (length + 8 !== bytes.length) throw new Error('Invalid saved MIDI track length')
  const cursor = { value: 8 }
  const end = bytes.length
  const events: SourceEvent[] = []
  let tick = 0
  let running = 0
  while (cursor.value < end) {
    tick += readVariable(view, cursor, end)
    let status = view.getUint8(cursor.value)
    if (status & 0x80) {
      cursor.value++
      running = status < 0xf0 ? status : 0
    } else {
      if (!running) throw new Error('MIDI event is missing a status byte')
      status = running
    }
    const order = events.length
    if (status === 0xff) {
      const type = view.getUint8(cursor.value++)
      const size = readVariable(view, cursor, end)
      if (cursor.value + size > end) throw new Error('MIDI meta event exceeds its track')
      const payload = Array.from(bytes.slice(cursor.value, cursor.value + size))
      cursor.value += size
      events.push({ tick, order, data: [0xff, type, ...variableLength(size), ...payload], ...(type === 0x2f ? { kind: 'end' as const } : {}) })
      if (type === 0x2f) break
      continue
    }
    if (status === 0xf0 || status === 0xf7) {
      const size = readVariable(view, cursor, end)
      if (cursor.value + size > end) throw new Error('MIDI system event exceeds its track')
      events.push({ tick, order, data: [status, ...variableLength(size), ...bytes.slice(cursor.value, cursor.value + size)] })
      cursor.value += size
      running = 0
      continue
    }
    const command = status >> 4
    const channel = status & 0x0f
    const oneByte = command === 0xc || command === 0xd
    const first = view.getUint8(cursor.value++)
    const second = oneByte ? 0 : view.getUint8(cursor.value++)
    const noteKind = command === 0x8 ? 'off' : command === 0x9 && second > 0 ? 'on' : command === 0x9 ? 'off' : undefined
    events.push({ tick, order, data: oneByte ? [status, first] : [status, first, second], channel, command, pitch: noteKind ? first : undefined, kind: noteKind })
  }
  return { bytes, events }
}

function readVariable(view: DataView, cursor: { value: number }, end: number) {
  let value = 0
  for (let count = 0; count < 4; count++) {
    if (cursor.value >= end) throw new Error('Unexpected end of MIDI event')
    const byte = view.getUint8(cursor.value++)
    value = (value << 7) | (byte & 0x7f)
    if (!(byte & 0x80)) return value
  }
  throw new Error('Invalid MIDI variable-length value')
}

function encodeRawEvents(events: SourceEvent[]) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order)
  const body: number[] = []
  let previous = 0
  for (const event of events) {
    body.push(...variableLength(event.tick - previous), ...event.data)
    previous = event.tick
  }
  return [...bytes('MTrk'), ...be(body.length, 4), ...body]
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
  const mappings = new Map<number, number[]>()
  source.score_track_sources.forEach((sourceIndex, trackIndex) => {
    const collection = mappings.get(sourceIndex) ?? []
    collection.push(trackIndex)
    mappings.set(sourceIndex, collection)
  })
  const stems = source.track_chunks.map((encoded, sourceIndex) => {
    const { bytes: original, events } = rawTrackEvents(encoded)
    const trackIndexes = mappings.get(sourceIndex) ?? []
    if (!trackIndexes.length && sourceIndex !== 0) return Array.from(original)
    const replacedChannels = new Set(trackIndexes.map(index => source.score_track_channels[index]))
    const tempoData = [0xff, 0x51, 3, ...be(Math.round(60_000_000 / score.tempo_bpm), 3)]
    let foundInitialTempo = false
    const kept = events.filter(event => !(event.kind === 'end' ||
      (event.kind && event.channel !== undefined && replacedChannels.has(event.channel))))
      .map(event => {
        if (sourceIndex === 0 && event.tick === 0 && event.data[0] === 0xff && event.data[1] === 0x51) {
          foundInitialTempo = true
          return { ...event, data: tempoData }
        }
        return event
      })
    if (sourceIndex === 0 && !foundInitialTempo) kept.push({ tick: 0, order: -1, data: tempoData })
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
  const mappedCount = source.score_track_sources.length
  const newTracks = score.tracks.slice(mappedCount).map(track => encodeTrack(track, division, Math.round(score.total_beats * division)))
  const chunks = [...stems, ...newTracks]
  const format = source.format === 0 && chunks.length === 1 ? 0 : 1
  const header = [...bytes('MThd'), 0, 0, 0, 6, 0, format, ...be(chunks.length, 2), ...be(division, 2)]
  const result = new Uint8Array([...header, ...chunks.flat()])
  return result
}
