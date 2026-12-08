import { withTiming, type Note, type Score, type Track } from './score'
import { DRUM_ACCOMPANIMENT_GENERATOR, DRUM_ACCOMPANIMENT_MIDI_MARKER } from './drumAccompaniment'

const instruments = ['piano', 'electric', 'strings', 'bass', 'drums'] as const

type MidiEvent = { tick: number; kind: 'on' | 'off' | 'program' | 'name' | 'generator' | 'tempo' | 'meter'; channel?: number; pitch?: number; velocity?: number; program?: number; text?: string; tempo?: number; meter?: string }

function readVlq(view: DataView, cursor: { value: number }, end: number) {
  let result = 0
  for (let i = 0; i < 4; i++) {
    if (cursor.value >= end) throw new Error('Unexpected end of MIDI event')
    const byte = view.getUint8(cursor.value++)
    result = (result << 7) | (byte & 0x7f)
    if (!(byte & 0x80)) return result
  }
  throw new Error('Invalid MIDI variable-length value')
}

function decodeText(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes).replace(/\0/g, '').trim()
}

function readTrack(view: DataView, start: number, length: number): MidiEvent[] {
  const end = start + length
  const cursor = { value: start }
  const events: MidiEvent[] = []
  let tick = 0
  let running = 0
  while (cursor.value < end) {
    tick += readVlq(view, cursor, end)
    if (cursor.value >= end) break
    let status = view.getUint8(cursor.value)
    if (status & 0x80) { cursor.value++; running = status < 0xf0 ? status : 0 }
    else {
      if (!running) throw new Error('MIDI event is missing a status byte')
      status = running
    }
    if (status === 0xff) {
      if (cursor.value >= end) throw new Error('Unexpected end of MIDI meta event')
      const type = view.getUint8(cursor.value++)
      const size = readVlq(view, cursor, end)
      if (cursor.value + size > end) throw new Error('MIDI meta event exceeds its track')
      const payload = new Uint8Array(view.buffer, view.byteOffset + cursor.value, size)
      if (type === 0x03) events.push({ tick, kind: 'name', text: decodeText(payload) })
      else if (type === 0x7f && decodeText(payload) === DRUM_ACCOMPANIMENT_MIDI_MARKER) {
        events.push({ tick, kind: 'generator', text: DRUM_ACCOMPANIMENT_GENERATOR })
      }
      else if (type === 0x51 && size === 3) events.push({ tick, kind: 'tempo', tempo: (payload[0] << 16) | (payload[1] << 8) | payload[2] })
      else if (type === 0x58 && size >= 2) events.push({ tick, kind: 'meter', meter: `${payload[0]}/${2 ** payload[1]}` })
      cursor.value += size
      if (type === 0x2f) break
      continue
    }
    if (status === 0xf0 || status === 0xf7) {
      cursor.value += readVlq(view, cursor, end)
      if (cursor.value > end) throw new Error('MIDI system event exceeds its track')
      running = 0
      continue
    }
    const command = status >> 4
    const channel = status & 0x0f
    const oneByte = command === 0xc || command === 0xd
    if (cursor.value + (oneByte ? 1 : 2) > end) throw new Error('MIDI channel event exceeds its track')
    const first = view.getUint8(cursor.value++)
    const second = oneByte ? 0 : view.getUint8(cursor.value++)
    if (command === 0x9 && second > 0) events.push({ tick, kind: 'on', channel, pitch: first, velocity: second })
    else if (command === 0x8 || (command === 0x9 && second === 0)) events.push({ tick, kind: 'off', channel, pitch: first })
    else if (command === 0xc) events.push({ tick, kind: 'program', channel, program: first })
  }
  return events
}

const voiceDetails = (program: number, channel: number) => {
  if (channel === 9) return { role: 'drums', instrument: 'standard_drum_kit', is_drum: true }
  if (program >= 32 && program <= 39) return { role: 'bass', instrument: instruments[3], is_drum: false }
  if (program >= 40 && program <= 51) return { role: 'strings', instrument: instruments[2], is_drum: false }
  if (program >= 4 && program <= 7) return { role: 'melody', instrument: instruments[1], is_drum: false }
  return { role: 'melody', instrument: instruments[0], is_drum: false }
}

/** Read note events from a Standard MIDI File without a server or third-party package. */
export function parseMidi(buffer: ArrayBuffer, title = 'Imported melody'): Score {
  if (buffer.byteLength < 14) throw new Error('This file is too small to be a MIDI file')
  const view = new DataView(buffer)
  const ascii = (offset: number) => String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3))
  if (ascii(0) !== 'MThd') throw new Error('Choose a Standard MIDI (.mid or .midi) file')
  const headerLength = view.getUint32(4)
  if (headerLength < 6 || 8 + headerLength > buffer.byteLength) throw new Error('Invalid MIDI header')
  const format = view.getUint16(8)
  const trackCount = view.getUint16(10)
  const division = view.getUint16(12)
  if (format > 1) throw new Error('MIDI format 2 patterns are not supported')
  if (!division || division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported')
  if (!trackCount || trackCount > 128) throw new Error('MIDI file contains an unsupported number of tracks')

  const sourceTracks: MidiEvent[][] = []
  const sourceChunks: string[] = []
  const globalEvents: MidiEvent[] = []
  let offset = 8 + headerLength
  for (let index = 0; index < trackCount; index++) {
    if (offset + 8 > buffer.byteLength || ascii(offset) !== 'MTrk') throw new Error('Invalid MIDI track header')
    const size = view.getUint32(offset + 4)
    if (offset + 8 + size > buffer.byteLength) throw new Error('MIDI track is truncated')
    const events = readTrack(view, offset + 8, size)
    sourceTracks.push(events)
    sourceChunks.push(toBase64(new Uint8Array(buffer, offset, size + 8)))
    globalEvents.push(...events.filter(event => event.kind === 'tempo' || event.kind === 'meter'))
    offset += 8 + size
  }

  const firstTempo = globalEvents.filter(event => event.kind === 'tempo').sort((a, b) => a.tick - b.tick)[0]?.tempo ?? 500_000
  const tempoBpm = Math.min(220, Math.max(40, Math.round(60_000_000 / (firstTempo || 500_000))))
  const meter = globalEvents.filter(event => event.kind === 'meter').sort((a, b) => a.tick - b.tick)[0]?.meter ?? '4/4'
  const tracks: Track[] = []
  const scoreTrackSources: number[] = []
  const scoreTrackChannels: number[] = []
  let latestTick = 0

  sourceTracks.forEach((events, sourceIndex) => {
    const sorted = events.slice().sort((a, b) => a.tick - b.tick)
    const names = sorted.filter(event => event.kind === 'name').map(event => event.text).filter(Boolean)
    const generatedBy = sorted.find(event => event.kind === 'generator')?.text
    const baseName = names[0] || (trackCount === 1 ? title.replace(/\.midi?$/i, '') : `Track ${sourceIndex + 1}`)
    const programs = new Map<number, number>()
    const active = new Map<string, Array<{ tick: number; velocity: number; program: number }>>()
    const notes = new Map<number, Note[]>()
    let channels = new Set<number>()
    for (const event of sorted) {
      latestTick = Math.max(latestTick, event.tick)
      if (event.kind === 'program' && event.channel !== undefined && event.program !== undefined) {
        programs.set(event.channel, event.program)
      } else if ((event.kind === 'on' || event.kind === 'off') && event.channel !== undefined && event.pitch !== undefined) {
        channels.add(event.channel)
        const key = `${event.channel}:${event.pitch}`
        const queue = active.get(key) ?? []
        if (event.kind === 'on') queue.push({ tick: event.tick, velocity: event.velocity ?? 80, program: programs.get(event.channel) ?? 0 })
        else {
          const open = queue.shift()
          if (open && event.tick > open.tick) {
            const collection = notes.get(event.channel) ?? []
            collection.push({ pitch: event.pitch, start: open.tick / division, duration: (event.tick - open.tick) / division, velocity: open.velocity })
            notes.set(event.channel, collection)
          }
        }
        active.set(key, queue)
      }
    }
    for (const [key, queue] of active) {
      if (!queue.length) continue
      const [channelText, pitchText] = key.split(':')
      const channel = Number(channelText), pitch = Number(pitchText)
      const collection = notes.get(channel) ?? []
      for (const open of queue) collection.push({ pitch, start: open.tick / division, duration: Math.max(0.125, (latestTick - open.tick) / division), velocity: open.velocity })
      notes.set(channel, collection)
    }
    for (const channel of channels) {
      const channelNotes = (notes.get(channel) ?? []).sort((a, b) => a.start - b.start || a.pitch - b.pitch)
      if (!channelNotes.length) continue
      const program = [...sorted].filter(event => event.kind === 'program' && event.channel === channel && event.tick <= Math.max(...channelNotes.map(note => note.start * division))).at(-1)?.program ?? 0
      const details = voiceDetails(program, channel)
      tracks.push({ name: channels.size > 1 ? `${baseName} · ch ${channel + 1}` : baseName, role: details.role,
        instrument: details.instrument, channel, program, is_drum: details.is_drum,
        ...(generatedBy && details.is_drum ? { generated_by: generatedBy } : {}), notes: channelNotes })
      scoreTrackSources.push(sourceIndex)
      scoreTrackChannels.push(channel)
    }
  })
  if (!tracks.length) throw new Error('No playable notes were found in this MIDI file')
  const endBeat = tracks.flatMap(track => track.notes).reduce((end, note) => Math.max(end, note.start + note.duration), 0)
  const score: Score = { version: '1.0', title: title.replace(/\.midi?$/i, '') || 'Imported melody',
    description: 'Imported from a local MIDI file', tempo_bpm: tempoBpm, duration_seconds: 0, key: 'C major',
    time_signature: meter, ticks_per_beat: 480, total_beats: Math.max(1, endBeat), style: 'Imported MIDI', mood: ['original'],
    chord_progression: ['N.C.'], tracks,
    midi_source: { format: format as 0 | 1, division, track_chunks: sourceChunks,
      score_track_sources: scoreTrackSources, score_track_channels: scoreTrackChannels },
  }
  return withTiming(score)
}

function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}
