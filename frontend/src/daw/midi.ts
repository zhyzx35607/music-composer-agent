import { parseMeter, type Score } from './score'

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

export function encodeMidi(score: Score): Uint8Array<ArrayBuffer> {
  const division = score.ticks_per_beat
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
  const stems = score.tracks.map(track => {
    const events: Event[] = [[0, 0, textMeta(3, track.name)]]
    if (!track.is_drum) events.push([0, 1, [192 | track.channel, track.program]])
    let trackEnd = end
    for (const note of track.notes) {
      const start = tick(note.start)
      const release = Math.max(start + 1, tick(note.start + note.duration))
      trackEnd = Math.max(release, trackEnd)
      events.push([start, 3, [144 | track.channel, note.pitch, note.velocity]])
      events.push([release, 2, [128 | track.channel, note.pitch, 0]])
    }
    events.push(finish(trackEnd))
    return chunk(events)
  })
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
