export type SourceEvent = {
  tick: number
  order: number
  data: number[]
  channel?: number
  command?: number
  pitch?: number
  kind?: 'on' | 'off' | 'end'
  metaType?: number
  payload?: number[]
}

const bytes = (text: string) => Array.from(new TextEncoder().encode(text))

function variableLength(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) throw new Error('Invalid MIDI delta')
  const result = [value & 127]
  for (let rest = value >>> 7; rest; rest >>>= 7) result.unshift((rest & 127) | 128)
  return result
}

function decodeBase64(value: string) {
  const binary = atob(value)
  const result = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) result[index] = binary.charCodeAt(index)
  return result
}

export function rawTrackEvents(encoded: string | Uint8Array): { bytes: Uint8Array; events: SourceEvent[] } {
  const trackBytes = typeof encoded === 'string' ? decodeBase64(encoded) : encoded
  if (trackBytes.length < 8 || String.fromCharCode(...trackBytes.slice(0, 4)) !== 'MTrk') throw new Error('Invalid saved MIDI track')
  const view = new DataView(trackBytes.buffer, trackBytes.byteOffset, trackBytes.byteLength)
  const length = view.getUint32(4)
  if (length + 8 !== trackBytes.length) throw new Error('Invalid saved MIDI track length')
  const cursor = { value: 8 }
  const end = trackBytes.length
  const events: SourceEvent[] = []
  let tick = 0
  let running = 0
  while (cursor.value < end) {
    tick += readVariable(view, cursor, end)
    if (!Number.isSafeInteger(tick)) throw new Error('MIDI track time exceeds the readable range')
    if (cursor.value >= end) throw new Error('Unexpected end of MIDI event')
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
      if (cursor.value >= end) throw new Error('Unexpected end of MIDI meta event')
      const type = view.getUint8(cursor.value++)
      const size = readVariable(view, cursor, end)
      if (cursor.value + size > end) throw new Error('MIDI meta event exceeds its track')
      const payload = Array.from(trackBytes.slice(cursor.value, cursor.value + size))
      cursor.value += size
      if (type === 0x2f && size !== 0) throw new Error('Invalid MIDI end-of-track event')
      events.push({ tick, order, data: [0xff, type, ...variableLength(size), ...payload], metaType: type, payload, ...(type === 0x2f ? { kind: 'end' as const } : {}) })
      if (type === 0x2f) break
      continue
    }
    if (status === 0xf0 || status === 0xf7) {
      const size = readVariable(view, cursor, end)
      if (cursor.value + size > end) throw new Error('MIDI system event exceeds its track')
      events.push({ tick, order, data: [status, ...variableLength(size), ...trackBytes.slice(cursor.value, cursor.value + size)] })
      cursor.value += size
      running = 0
      continue
    }
    if (status < 0x80 || status >= 0xf0) throw new Error('Invalid MIDI event status byte')
    const command = status >> 4
    const channel = status & 0x0f
    const oneByte = command === 0xc || command === 0xd
    if (cursor.value + (oneByte ? 1 : 2) > end) throw new Error('MIDI channel event exceeds its track')
    const first = view.getUint8(cursor.value++)
    const second = oneByte ? 0 : view.getUint8(cursor.value++)
    if (first > 0x7f || second > 0x7f) throw new Error('Invalid MIDI channel event data')
    const noteKind = command === 0x8 ? 'off' : command === 0x9 && second > 0 ? 'on' : command === 0x9 ? 'off' : undefined
    events.push({ tick, order, data: oneByte ? [status, first] : [status, first, second], channel, command, pitch: noteKind ? first : undefined, kind: noteKind })
  }
  return { bytes: trackBytes, events }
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

export function encodeRawEvents(events: SourceEvent[]) {
  events.sort((first, second) => first.tick - second.tick || first.order - second.order)
  const body: number[] = []
  let previous = 0
  for (const event of events) {
    let delta = event.tick - previous
    if (!Number.isSafeInteger(delta) || delta < 0) throw new Error('Invalid MIDI delta')
    while (delta > 0x0fffffff) {
      body.push(...variableLength(0x0fffffff), 0xff, 0x01, 0)
      delta -= 0x0fffffff
    }
    body.push(...variableLength(delta), ...event.data)
    previous = event.tick
  }
  return [...bytes('MTrk'), (body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255, ...body]
}
