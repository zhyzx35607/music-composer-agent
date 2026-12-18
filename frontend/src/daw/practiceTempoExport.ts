/**
 * Rewrites the tempo map in a Standard MIDI File without changing its event
 * timing or any of the musical events.
 *
 * `ratio` is a playback-speed multiplier. A value below one slows playback,
 * while a value above one makes it faster. MIDI stores tempo as microseconds
 * per quarter note, so the stored value is rounded from `mpqn / ratio`.
 */

const HEADER_CHUNK = [0x4d, 0x54, 0x68, 0x64] // MThd
const TRACK_CHUNK = [0x4d, 0x54, 0x72, 0x6b] // MTrk
const MAX_MPQN = 0xffffff
const DEFAULT_MPQN = 500_000

type TempoLocation = {
  tick: number
  payloadOffset: number
  mpqn: number
}

type ParsedTrack = {
  chunk: Uint8Array
  tempos: TempoLocation[]
}

type ParsedMidi = {
  header: Uint8Array
  tracks: ParsedTrack[]
  division: number
}

/**
 * Export a copy of a MIDI file with all Set Tempo events scaled by `ratio`.
 *
 * The source buffer is never modified. The output keeps the original header,
 * track ordering, event bytes, and event deltas wherever possible. If the
 * source has no Set Tempo event, a default 500,000 µs/qn event is inserted at
 * tick zero in the first track if there is no Set Tempo event at tick zero.
 */
export function exportMidiAtTempo(buffer: ArrayBuffer, ratio: number): Uint8Array<ArrayBuffer> {
  validateRatio(ratio)
  const source = new Uint8Array(buffer)
  const parsed = parseMidi(source)
  if (ratio !== 1 && (parsed.division & 0x8000) !== 0) {
    throw new Error('Tempo scaling requires a MIDI file that uses ticks per quarter note, not SMPTE timing.')
  }
  if (ratio === 1) return source.slice()
  const hasTempoAtTickZero = parsed.tracks.some(track => track.tempos.some(tempo => tempo.tick === 0))
  const tracks = parsed.tracks.map(track => rewriteTrack(track, ratio))
  if (!hasTempoAtTickZero) tracks[0] = insertDefaultTempo(tracks[0], scaledMpqn(DEFAULT_MPQN, ratio))
  return joinFile(parsed.header, tracks)
}

/** Alias retained for callers that name the operation after practice export. */
export const exportPracticeTempoMidi = exportMidiAtTempo

/** Alias retained for callers that use the tempo-map terminology. */
export const exportMidiWithTempoRatio = exportMidiAtTempo

function validateRatio(ratio: number) {
  if (!Number.isFinite(ratio) || ratio <= 0) throw new Error('MIDI tempo ratio must be a finite positive number.')
}

function scaledMpqn(mpqn: number, ratio: number) {
  if (!Number.isInteger(mpqn) || mpqn < 1 || mpqn > MAX_MPQN) {
    throw new Error('MIDI tempo must be an integer between 1 and 0xFFFFFF microseconds per quarter note.')
  }
  const scaled = Math.round(mpqn / ratio)
  if (!Number.isSafeInteger(scaled) || scaled < 1 || scaled > MAX_MPQN) {
    throw new Error('Scaled MIDI tempo is outside the supported 1–0xFFFFFF range.')
  }
  return scaled
}

function parseMidi(source: Uint8Array): ParsedMidi {
  if (source.length < 14 || !matches(source, 0, HEADER_CHUNK)) throw new Error('Invalid MIDI file header.')
  const headerLength = readUint32(source, 4)
  if (headerLength < 6 || headerLength > source.length - 8) throw new Error('Invalid MIDI file header length.')
  const format = readUint16(source, 8)
  const trackCount = readUint16(source, 10)
  if (format > 1) throw new Error('MIDI format 2 is not supported.')
  if (trackCount === 0 || (format === 0 && trackCount !== 1)) throw new Error('Invalid MIDI track count.')
  const division = readUint16(source, 12)
  if (!division || ((division & 0x8000) !== 0 && (division & 0xff) === 0)) {
    throw new Error('Invalid MIDI time division.')
  }

  const headerEnd = 8 + headerLength
  const header = source.slice(0, headerEnd)
  const tracks: ParsedTrack[] = []
  let offset = headerEnd
  for (let index = 0; index < trackCount; index++) {
    if (offset + 8 > source.length || !matches(source, offset, TRACK_CHUNK)) throw new Error('Invalid MIDI track header.')
    const length = readUint32(source, offset + 4)
    if (length > source.length - offset - 8) throw new Error('MIDI track data is incomplete.')
    const chunk = source.slice(offset, offset + 8 + length)
    tracks.push(parseTrack(chunk))
    offset += 8 + length
  }
  if (offset !== source.length) throw new Error('Unexpected data after the MIDI tracks.')
  return { header, tracks, division }
}

function parseTrack(chunk: Uint8Array): ParsedTrack {
  const length = readUint32(chunk, 4)
  if (length !== chunk.length - 8) throw new Error('Invalid MIDI track length.')
  const end = chunk.length
  let cursor = 8
  let tick = 0
  let runningStatus = 0
  let hasEndOfTrack = false
  const tempos: TempoLocation[] = []

  while (cursor < end) {
    const delta = readVariableLength(chunk, cursor, end)
    cursor += delta.bytes
    tick += delta.value
    if (!Number.isSafeInteger(tick)) throw new Error('MIDI event time exceeds the readable range.')
    if (cursor >= end) throw new Error('Unexpected end of MIDI event.')

    let status = chunk[cursor]
    if (status & 0x80) {
      cursor++
      if (status < 0xf0) runningStatus = status
      else runningStatus = 0
    } else {
      if (!runningStatus) throw new Error('MIDI event is missing a status byte.')
      status = runningStatus
    }

    if (status === 0xff) {
      if (cursor >= end) throw new Error('Unexpected end of MIDI meta event.')
      const type = chunk[cursor++]
      const size = readVariableLength(chunk, cursor, end)
      cursor += size.bytes
      const payloadOffset = cursor
      if (size.value > end - cursor) throw new Error('MIDI meta event exceeds its track.')
      cursor += size.value
      runningStatus = 0
      if (type === 0x51) {
        if (size.value !== 3) throw new Error('MIDI Set Tempo event must contain three bytes.')
        const mpqn = (chunk[payloadOffset] << 16) | (chunk[payloadOffset + 1] << 8) | chunk[payloadOffset + 2]
        if (mpqn < 1 || mpqn > MAX_MPQN) {
          throw new Error('MIDI tempo must be between 1 and 0xFFFFFF microseconds per quarter note.')
        }
        tempos.push({ tick, payloadOffset, mpqn })
      }
      if (type === 0x2f) {
        if (size.value !== 0) throw new Error('Invalid MIDI end-of-track event.')
        if (cursor !== end) throw new Error('Unexpected data after the MIDI end-of-track event.')
        hasEndOfTrack = true
        break
      }
      continue
    }

    if (status === 0xf0 || status === 0xf7) {
      const size = readVariableLength(chunk, cursor, end)
      cursor += size.bytes
      if (size.value > end - cursor) throw new Error('MIDI system event exceeds its track.')
      cursor += size.value
      runningStatus = 0
      continue
    }

    if (status < 0x80) throw new Error('Invalid MIDI event status byte.')
    if (status < 0xf0) {
      const command = status >> 4
      const dataLength = command === 0xc || command === 0xd ? 1 : 2
      if (dataLength > end - cursor) throw new Error('MIDI channel event exceeds its track.')
      for (let index = 0; index < dataLength; index++) {
        if (chunk[cursor + index] > 0x7f) throw new Error('Invalid MIDI channel event data byte.')
      }
      cursor += dataLength
      continue
    }

    const systemDataLength = systemCommonDataLength(status)
    if (systemDataLength < 0 || systemDataLength > end - cursor) throw new Error('Invalid MIDI system event.')
    for (let index = 0; index < systemDataLength; index++) {
      if (chunk[cursor + index] > 0x7f) throw new Error('Invalid MIDI system event data byte.')
    }
    cursor += systemDataLength
  }
  if (!hasEndOfTrack) throw new Error('MIDI track is missing its end-of-track event.')
  return { chunk, tempos }
}

function systemCommonDataLength(status: number) {
  if (status === 0xf1 || status === 0xf3) return 1
  if (status === 0xf2) return 2
  if (status === 0xf6 || status >= 0xf8) return 0
  return -1
}

function readVariableLength(source: Uint8Array, offset: number, end: number) {
  let value = 0
  for (let count = 0; count < 4; count++) {
    if (offset + count >= end) throw new Error('Unexpected end of MIDI variable-length value.')
    const byte = source[offset + count]
    value = (value << 7) | (byte & 0x7f)
    if (!(byte & 0x80)) return { value, bytes: count + 1 }
  }
  throw new Error('Invalid MIDI variable-length value.')
}

function rewriteTrack(track: ParsedTrack, ratio: number) {
  const output = track.chunk.slice()
  for (const tempo of track.tempos) {
    const scaled = scaledMpqn(tempo.mpqn, ratio)
    output[tempo.payloadOffset] = (scaled >>> 16) & 0xff
    output[tempo.payloadOffset + 1] = (scaled >>> 8) & 0xff
    output[tempo.payloadOffset + 2] = scaled & 0xff
  }
  return output
}

function insertDefaultTempo(track: Uint8Array, mpqn: number) {
  const tempoEvent = new Uint8Array([0, 0xff, 0x51, 3, (mpqn >>> 16) & 0xff, (mpqn >>> 8) & 0xff, mpqn & 0xff])
  const bodyLength = track.length - 8
  const output = new Uint8Array(track.length + tempoEvent.length)
  output.set(track.subarray(0, 4), 0)
  writeUint32(output, 4, bodyLength + tempoEvent.length)
  output.set(tempoEvent, 8)
  output.set(track.subarray(8), 8 + tempoEvent.length)
  return output
}

function joinFile(header: Uint8Array, tracks: Uint8Array[]) {
  const totalLength = header.length + tracks.reduce((length, track) => length + track.length, 0)
  const output = new Uint8Array(totalLength)
  output.set(header)
  let offset = header.length
  for (const track of tracks) {
    output.set(track, offset)
    offset += track.length
  }
  return output
}

function matches(source: Uint8Array, offset: number, expected: number[]) {
  return expected.every((byte, index) => source[offset + index] === byte)
}

function readUint16(source: Uint8Array, offset: number) {
  return (source[offset] << 8) | source[offset + 1]
}

function readUint32(source: Uint8Array, offset: number) {
  return source[offset] * 0x1000000 + (source[offset + 1] << 16) + (source[offset + 2] << 8) + source[offset + 3]
}

function writeUint32(source: Uint8Array, offset: number, value: number) {
  source[offset] = (value >>> 24) & 0xff
  source[offset + 1] = (value >>> 16) & 0xff
  source[offset + 2] = (value >>> 8) & 0xff
  source[offset + 3] = value & 0xff
}

