import { encodeRawEvents, rawTrackEvents, type SourceEvent } from './midiEvents'

export interface MidiTrackInfo {
  id: number
  index: number
  name: string
  instrument: string
  noteCount: number
  channels: number[]
  programs: number[]
  isDrum: boolean
  pitchedPitches: number[]
  minPitch?: number
  maxPitch?: number
  isConductor: boolean
}

export type MidiTrackMetadata = MidiTrackInfo

type RawTrack = {
  info: MidiTrackInfo
  chunk: Uint8Array<ArrayBuffer>
  endTick: number
  events: SourceEvent[]
  instrumentEvents: SourceEvent[]
  instrumentName: string
}
type MidiFile = { header: Uint8Array; tracks: RawTrack[] }
type MeterSegment = { startTick: number; endTick?: number; ticksPerMeasure: number; measureCount: number }
type ExcerptEvent = { event: SourceEvent; trackIndex: number; priority: number }
type PairedNote = { start: SourceEvent; end?: SourceEvent }

const decoder = new TextDecoder()
const globalMetaTypes = new Set([0x51, 0x54, 0x58, 0x59])
const instrumentNames = [
  '原声大钢琴', '明亮钢琴', '电钢琴', '酒吧钢琴', '电钢琴 1', '电钢琴 2', '羽管键琴', '击弦古钢琴',
  '钢片琴', '钟琴', '音乐盒', '颤音琴', '马林巴琴', '木琴', '管钟', '扬琴',
  '拉杆风琴', '打击风琴', '摇滚风琴', '教堂管风琴', '簧风琴', '手风琴', '口琴', '探戈手风琴',
  '尼龙弦吉他', '钢弦吉他', '爵士电吉他', '清音电吉他', '闷音电吉他', '过载电吉他', '失真电吉他', '吉他泛音',
  '原声贝司', '指弹电贝司', '拨片电贝司', '无品贝司', '击弦贝司 1', '击弦贝司 2', '合成贝司 1', '合成贝司 2',
  '小提琴', '中提琴', '大提琴', '低音提琴', '弦乐震音', '弦乐拨奏', '竖琴', '定音鼓',
  '弦乐合奏 1', '弦乐合奏 2', '合成弦乐 1', '合成弦乐 2', '合唱人声', '人声独唱', '合成人声', '管弦乐重击',
  '小号', '长号', '大号', '弱音小号', '圆号', '铜管合奏', '合成铜管 1', '合成铜管 2',
  '高音萨克斯', '中音萨克斯', '次中音萨克斯', '上低音萨克斯', '双簧管', '英国管', '巴松管', '单簧管',
  '短笛', '长笛', '竖笛', '排箫', '吹瓶', '尺八', '哨笛', '陶笛',
  '方波主音', '锯齿波主音', '汽笛风琴主音', '合成吹管主音', '合成电吉他主音', '合成人声主音', '五度主音', '贝司与主音',
  '新世纪音垫', '温暖音垫', '复音合成音垫', '合唱音垫', '弓弦音垫', '金属音垫', '光环音垫', '扫弦音垫',
  '雨声效果', '音轨效果', '水晶效果', '气氛效果', '明亮效果', '精灵效果', '回声效果', '科幻效果',
  '西塔琴', '班卓琴', '三味线', '古筝', '卡林巴琴', '风笛', '小提琴演奏', '唢呐',
  '铃铛', '阿戈戈铃', '钢鼓', '木块', '太鼓', '旋律通鼓', '合成鼓', '反向镲',
  '吉他换把声', '呼吸声', '海浪声', '鸟鸣声', '电话铃声', '直升机声', '掌声', '枪声',
]

export function inspectMidiTracks(buffer: ArrayBuffer): MidiTrackInfo[] {
  return readMidiFile(buffer).tracks.map(track => track.info)
}

export function inspectMidiMeasureCount(buffer: ArrayBuffer): number {
  const source = readMidiFile(buffer)
  return measureTimeline(source).measureCount
}

export function exportSelectedMidiTracks(
  buffer: ArrayBuffer,
  ids: Iterable<number>,
  transposeSemitones = 0,
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(transposeSemitones) || transposeSemitones < -127 || transposeSemitones > 127) {
    throw new Error('移调半音数必须是 -127 到 127 之间的整数。')
  }
  const source = readMidiFile(buffer)
  const selected = new Set(ids)
  if ([...selected].some(index => !Number.isInteger(index) || index < 0 || index >= source.tracks.length)) {
    throw new Error('所选 MIDI 轨道无效，请重新选择。')
  }
  if (!source.tracks.some(track => selected.has(track.info.index) && track.info.noteCount > 0)) {
    throw new Error('请至少保留一个包含音符的 MIDI 轨道。')
  }
  validateTransposeRange(source.tracks, selected, transposeSemitones)
  if (transposeSemitones === 0) {
    return new Uint8Array(buffer.slice(0))
  }
  const chunks = source.tracks.map(track => selected.has(track.info.index)
    ? transposedTrack(track, transposeSemitones)
    : track.chunk)
  return assembleMidiFile(source.header, chunks)
}

export function exportSelectedMidiMeasureExcerpt(
  buffer: ArrayBuffer,
  ids: Iterable<number>,
  startMeasure: number,
  endMeasure: number,
  transposeSemitones = 0,
): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(transposeSemitones) || transposeSemitones < -127 || transposeSemitones > 127) {
    throw new Error('移调半音数必须是 -127 到 127 之间的整数。')
  }
  const source = readMidiFile(buffer)
  const selected = new Set(ids)
  if ([...selected].some(index => !Number.isInteger(index) || index < 0 || index >= source.tracks.length)) {
    throw new Error('所选 MIDI 轨道无效，请重新选择。')
  }
  const selectedTracks = source.tracks.filter(track => selected.has(track.info.index) && track.info.noteCount > 0)
  if (!selectedTracks.length) throw new Error('请至少保留一个包含音符的 MIDI 轨道。')
  const timeline = measureTimeline(source)
  if (!Number.isInteger(startMeasure) || !Number.isInteger(endMeasure)
    || startMeasure < 1 || endMeasure < startMeasure || endMeasure > timeline.measureCount) {
    throw new Error(`小节范围无效，请选择第 1–${timeline.measureCount} 小节。`)
  }
  const startTick = measureBoundary(timeline.segments, startMeasure - 1)
  const endTick = measureBoundary(timeline.segments, endMeasure)
  const excerptLength = endTick - startTick
  if (transposeSemitones !== 0) {
    for (const track of selectedTracks) {
      validateExcerptTransposeRange(track, startTick, endTick, transposeSemitones)
    }
  }
  const selectedChannels = new Set(selectedTracks.flatMap(track => track.info.channels))
  const globalEvents = source.tracks.flatMap(track => track.events
    .filter(event => event.metaType !== undefined && globalMetaTypes.has(event.metaType))
    .map(event => ({ event, trackIndex: track.info.index, priority: 0 })))
  const conductorTrack = source.tracks.find(track => track.info.noteCount === 0)
  const globalChunk = globalEvents.length
    ? buildExcerptTrack(source, conductorTrack, globalEvents, startTick, endTick, excerptLength, selectedChannels, true, transposeSemitones)
    : undefined
  const chunks: Uint8Array[] = []
  const format = new DataView(source.header.buffer, source.header.byteOffset, source.header.byteLength).getUint16(8)
  if (format === 0 && selectedTracks.length === 1) {
    const track = selectedTracks[0]
    const trackEvents = excerptEventsForTrack(source, track, startTick, endTick, selectedChannels, globalEvents)
    if (globalChunk) {
      const decoded = rawTrackEvents(globalChunk).events.filter(event => event.kind !== 'end')
      trackEvents.push(...decoded.map(event => ({ event, trackIndex: -1, priority: -1 })))
    }
    chunks.push(buildExcerptTrack(source, track, trackEvents, startTick, endTick, excerptLength, selectedChannels, false, transposeSemitones))
  } else {
    if (globalChunk) chunks.push(globalChunk)
    for (const track of source.tracks) {
      if (selected.has(track.info.index) && track.info.noteCount > 0) {
        const events = excerptEventsForTrack(source, track, startTick, endTick, selectedChannels, globalEvents)
        chunks.push(buildExcerptTrack(source, track, events, startTick, endTick, excerptLength, selectedChannels, false, transposeSemitones))
      } else if (track.info.noteCount === 0 && track !== conductorTrack) {
        const events = excerptEventsForTrack(source, track, startTick, endTick, selectedChannels, globalEvents)
        if (events.length) chunks.push(buildExcerptTrack(source, track, events, startTick, endTick, excerptLength, selectedChannels, false, transposeSemitones))
      }
    }
  }
  if (!chunks.length) throw new Error('所选 MIDI 片段没有可导出的轨道。')
  const header = source.header.slice()
  new DataView(header.buffer, header.byteOffset, header.byteLength).setUint16(10, chunks.length)
  const output = new Uint8Array(header.length + chunks.reduce((total, next) => total + next.length, 0))
  output.set(header)
  let offset = header.length
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

function measureTimeline(source: MidiFile): { segments: MeterSegment[]; measureCount: number } {
  const division = new DataView(source.header.buffer, source.header.byteOffset, source.header.byteLength).getUint16(12)
  if (division & 0x8000) throw new Error('SMPTE 时间码 MIDI 暂不支持按小节截取。')
  const endTick = Math.max(0, ...source.tracks.map(track => track.endTick))
  const signatures = source.tracks.flatMap(track => track.events
    .filter(event => event.metaType === 0x58 && event.payload)
    .map(event => ({ tick: event.tick, order: event.order, trackIndex: track.info.index, payload: event.payload! })))
    .sort((first, second) => first.tick - second.tick || first.trackIndex - second.trackIndex || first.order - second.order)
  let numerator = 4
  let denominatorPower = 2
  let signatureIndex = 0
  while (signatureIndex < signatures.length && signatures[signatureIndex].tick === 0) {
    ;({ numerator, denominatorPower } = readTimeSignature(signatures[signatureIndex].payload))
    signatureIndex++
  }
  const segments: MeterSegment[] = []
  let cursor = 0
  while (signatureIndex < signatures.length && signatures[signatureIndex].tick <= endTick) {
    const tick = signatures[signatureIndex].tick
    if (tick > cursor) {
      const ticksPerMeasure = measureTicks(division, numerator, denominatorPower)
      const measureCount = Math.ceil((tick - cursor) / ticksPerMeasure)
      segments.push({ startTick: cursor, endTick: tick, ticksPerMeasure, measureCount })
      cursor = tick
    }
    while (signatureIndex < signatures.length && signatures[signatureIndex].tick === tick) {
      ;({ numerator, denominatorPower } = readTimeSignature(signatures[signatureIndex].payload))
      signatureIndex++
    }
  }
  const ticksPerMeasure = measureTicks(division, numerator, denominatorPower)
  const measureCount = Math.ceil(Math.max(0, endTick - cursor) / ticksPerMeasure)
  segments.push({ startTick: cursor, ticksPerMeasure, measureCount: Number.POSITIVE_INFINITY })
  return { segments, measureCount: Math.max(1, measureCount + segments
    .slice(0, -1).reduce((total, segment) => total + segment.measureCount, 0)) }
}

function readTimeSignature(payload: number[]): { numerator: number; denominatorPower: number } {
  const [numerator, denominatorPower] = payload
  if (!numerator || denominatorPower === undefined || denominatorPower > 10) {
    throw new Error('MIDI 拍号无效，无法计算小节范围。')
  }
  return { numerator, denominatorPower }
}

function measureTicks(division: number, numerator: number, denominatorPower: number) {
  const ticks = division * numerator * 4 / (2 ** denominatorPower)
  if (!Number.isSafeInteger(ticks) || ticks <= 0) throw new Error('MIDI 拍号或时间分辨率无效，无法计算小节范围。')
  return ticks
}

function measureBoundary(segments: MeterSegment[], measureIndex: number) {
  let remaining = measureIndex
  for (const segment of segments) {
    if (remaining <= segment.measureCount) {
      const tick = segment.startTick + remaining * segment.ticksPerMeasure
      return segment.endTick === undefined ? tick : Math.min(tick, segment.endTick)
    }
    remaining -= segment.measureCount
  }
  const last = segments.at(-1)
  if (!last) throw new Error('MIDI 小节映射无效。')
  return last.startTick + remaining * last.ticksPerMeasure
}

function excerptEventsForTrack(
  source: MidiFile,
  track: RawTrack,
  startTick: number,
  endTick: number,
  selectedChannels: Set<number>,
  globalEvents: ExcerptEvent[],
): ExcerptEvent[] {
  const selectedMusic = track.info.noteCount > 0
  const events: ExcerptEvent[] = []
  for (const candidateTrack of source.tracks) {
    const isSelected = selectedMusic && candidateTrack === track
    const sharesSelectedChannel = !selectedMusic && candidateTrack === track
      || candidateTrack.events.some(event => event.channel !== undefined && selectedChannels.has(event.channel))
    if (!isSelected && !sharesSelectedChannel) continue
    for (const event of candidateTrack.events) {
      if (event.kind === 'end' || (event.metaType !== undefined && globalMetaTypes.has(event.metaType))) continue
      const isTrackMetadata = event.metaType === 0x03 || event.metaType === 0x04
      const isSelectedEvent = isSelected && event.kind !== 'on' && event.kind !== 'off'
      const isSharedControl = !isSelected && ((event.channel !== undefined
        && selectedChannels.has(event.channel) && event.kind === undefined)
        || (event.channel === undefined && event.metaType === undefined))
      if ((isSelectedEvent || isSharedControl) && event.tick >= startTick && event.tick < endTick) {
        events.push({ event: { ...event, tick: event.tick - startTick }, trackIndex: candidateTrack.info.index, priority: 1 })
      } else if (event.tick < startTick && (isSelectedEvent || isSharedControl)) {
        if (isTrackMetadata || (event.channel !== undefined && event.kind === undefined)) {
          events.push({ event: { ...event, tick: 0 }, trackIndex: candidateTrack.info.index, priority: -1 })
        }
      }
    }
  }
  if (track === undefined) return events
  const stateEvents = channelStateBefore(source, startTick, selectedChannels)
  if (selectedMusic) {
    const ownTrack = track.events
    events.push(...clipNoteEvents(ownTrack, startTick, endTick, track.endTick, track.info.index))
  }
  if (track.info.noteCount === 0) {
    for (const event of track.events) {
      if (event.kind === 'end' || (event.metaType !== undefined && globalMetaTypes.has(event.metaType))) continue
      if (event.tick >= startTick && event.tick < endTick) {
        events.push({ event: { ...event, tick: event.tick - startTick }, trackIndex: track.info.index, priority: 1 })
      } else if (event.tick < startTick && (event.metaType === 0x03 || event.metaType === 0x04)) {
        events.push({ event: { ...event, tick: 0 }, trackIndex: track.info.index, priority: -1 })
      }
    }
  }
  events.push(...stateEvents)
  if (globalEvents.length && track.info.noteCount === 0) {
    events.push(...globalExcerptEvents(globalEvents, startTick, endTick))
  }
  return events
}

function globalExcerptEvents(globalEvents: ExcerptEvent[], startTick: number, endTick: number): ExcerptEvent[] {
  const clipped = globalEvents.filter(({ event }) => event.tick >= startTick && event.tick < endTick)
    .map(({ event, trackIndex }) => ({ event: { ...event, tick: event.tick - startTick }, trackIndex, priority: 0 }))
  const active = new Map<number, ExcerptEvent>()
  for (const candidate of globalEvents) {
    const { event } = candidate
    if (event.tick >= startTick || event.metaType === undefined || ![0x51, 0x58, 0x59].includes(event.metaType)) continue
    active.set(event.metaType, candidate)
  }
  const typesAtStart = new Set(globalEvents
    .filter(({ event }) => event.tick === startTick && event.metaType !== undefined)
    .map(({ event }) => event.metaType!))
  for (const [type, candidate] of active) {
    if (!typesAtStart.has(type)) {
      clipped.push({ ...candidate, event: { ...candidate.event, tick: 0 }, priority: -2 })
    }
  }
  return clipped
}

function channelStateBefore(source: MidiFile, startTick: number, channels: Set<number>): ExcerptEvent[] {
  const states = new Map<string, ExcerptEvent>()
  for (const track of source.tracks) {
    for (const event of track.events) {
      if (event.tick >= startTick || event.channel === undefined || !channels.has(event.channel)
        || event.command === undefined || event.kind !== undefined) continue
      const key = event.command === 0xb ? `${event.channel}:${event.command}:${event.data[1]}`
        : event.command === 0xa ? `${event.channel}:${event.command}:${event.data[1]}`
          : `${event.channel}:${event.command}`
      states.set(key, { event: { ...event, tick: 0 }, trackIndex: track.info.index, priority: -1 })
    }
  }
  return [...states.values()]
}

function clipNoteEvents(
  events: SourceEvent[],
  startTick: number,
  endTick: number,
  trackEndTick: number,
  trackIndex: number,
): ExcerptEvent[] {
  const open = new Map<string, PairedNote[]>()
  const notes: PairedNote[] = []
  for (const event of events) {
    if (event.kind === 'on' && event.channel !== undefined && event.pitch !== undefined) {
      const key = `${event.channel}:${event.pitch}`
      const queue = open.get(key) ?? []
      const note = { start: event }
      queue.push(note)
      open.set(key, queue)
      notes.push(note)
    } else if (event.kind === 'off' && event.channel !== undefined && event.pitch !== undefined) {
      const key = `${event.channel}:${event.pitch}`
      const queue = open.get(key)
      const note = queue?.shift()
      if (note) note.end = event
    }
  }
  const result: ExcerptEvent[] = []
  for (const note of notes) {
    const noteStart = note.start.tick
    const noteEnd = note.end?.tick ?? trackEndTick
    const clippedStart = Math.max(noteStart, startTick)
    const clippedEnd = Math.min(noteEnd, endTick)
    if (clippedEnd <= clippedStart) continue
    const startsBeforeExcerpt = noteStart < startTick
    result.push({
      event: { ...note.start, tick: clippedStart - startTick, ...(startsBeforeExcerpt ? { order: -1 } : {}) },
      trackIndex,
      priority: startsBeforeExcerpt ? 0 : 1,
    })
    if (note.end && noteEnd <= endTick) {
      result.push({ event: { ...note.end, tick: noteEnd - startTick }, trackIndex, priority: 1 })
    } else {
      const channel = note.start.channel!
      const pitch = note.start.pitch!
      result.push({
        event: { tick: clippedEnd - startTick, order: Number.MAX_SAFE_INTEGER, channel, command: 0x8,
          pitch, kind: 'off', data: [0x80 | channel, pitch, 0] },
        trackIndex,
        priority: 2,
      })
    }
  }
  return result
}

function buildExcerptTrack(
  source: MidiFile,
  track: RawTrack | undefined,
  events: ExcerptEvent[],
  startTick: number,
  endTick: number,
  excerptLength: number,
  selectedChannels: Set<number>,
  includeGlobalEvents: boolean,
  transposeSemitones: number,
): Uint8Array<ArrayBuffer> {
  const clipped = includeGlobalEvents
    ? globalExcerptEvents(events, startTick, endTick)
    : events
  const ordered = clipped.map(candidate => ({ ...candidate, event: { ...candidate.event } }))
    .sort((first, second) => first.event.tick - second.event.tick || first.priority - second.priority
      || first.trackIndex - second.trackIndex || first.event.order - second.event.order)
    .map(({ event }, order) => ({ ...transposeNoteEvent(event, transposeSemitones), order }))
  ordered.push({ tick: excerptLength, order: ordered.length, kind: 'end', data: [0xff, 0x2f, 0] })
  const bytes = new Uint8Array(encodeRawEvents(ordered))
  if (!track) return bytes
  return bytes
}

function readMidiFile(buffer: ArrayBuffer): MidiFile {
  if (buffer.byteLength < 14) throw new Error('文件内容不足，无法读取为 MIDI 文件。')
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  if (chunkName(bytes, 0) !== 'MThd') throw new Error('请选择标准 MIDI 文件（.mid 或 .midi）。')
  const headerLength = view.getUint32(4)
  if (headerLength < 6 || headerLength + 8 > bytes.length) throw new Error('MIDI 文件头无效。')
  const format = view.getUint16(8)
  const count = view.getUint16(10)
  const division = view.getUint16(12)
  if (format > 1) throw new Error('暂不支持 MIDI 格式 2 的独立片段。')
  if (!count || (format === 0 && count !== 1)) throw new Error('MIDI 文件的轨道数量无效。')
  if (!division || ((division & 0x8000) !== 0 && !(division & 0xff))) throw new Error('MIDI 文件的时间分辨率无效。')
  const tracks: RawTrack[] = []
  let offset = headerLength + 8
  for (let index = 0; index < count; index++) {
    if (offset + 8 > bytes.length || chunkName(bytes, offset) !== 'MTrk') throw new Error('MIDI 轨道头无效。')
    const length = view.getUint32(offset + 4)
    if (offset + 8 + length > bytes.length) throw new Error('MIDI 轨道数据不完整。')
    const chunk = bytes.subarray(offset, offset + 8 + length)
    tracks.push(readTrack(chunk, index))
    offset += 8 + length
  }
  describeTrackInstruments(tracks)
  return { header: bytes.subarray(0, headerLength + 8), tracks }
}

function readTrack(chunk: Uint8Array<ArrayBuffer>, index: number): RawTrack {
  const { events } = rawTrackEvents(chunk)
  const instrumentEvents: SourceEvent[] = []
  const channels = new Set<number>()
  let noteCount = 0
  let hasDrumNotes = false
  const pitchedPitches: number[] = []
  let minPitch: number | undefined
  let maxPitch: number | undefined
  let endTick = 0
  let name = ''
  let instrument = ''
  for (const event of events) {
    if (event.metaType !== undefined) {
      if (event.kind === 'end') endTick = event.tick
      if (event.metaType === 0x03 && !name) name = decodeText(Uint8Array.from(event.payload ?? []))
      if (event.metaType === 0x04 && !instrument) instrument = decodeText(Uint8Array.from(event.payload ?? []))
      continue
    }
    if (event.channel === undefined || event.command === undefined) {
      continue
    }
    const channel = event.channel
    channels.add(channel)
    if (event.command === 0xc || event.kind === 'on') instrumentEvents.push(event)
    if (event.kind === 'on') {
      noteCount++
      if (event.pitch !== undefined) {
        minPitch = minPitch === undefined ? event.pitch : Math.min(minPitch, event.pitch)
        maxPitch = maxPitch === undefined ? event.pitch : Math.max(maxPitch, event.pitch)
        if (channel === 9) hasDrumNotes = true
        else pitchedPitches.push(event.pitch)
      }
    }
  }
  return {
    chunk,
    endTick,
    events,
    instrumentEvents,
    instrumentName: instrument,
    info: {
      id: index,
      index,
      name: name || `轨道 ${index + 1}`,
      instrument: instrument || (noteCount ? '原声大钢琴' : '全局指挥轨'),
      noteCount,
      channels: [...channels],
      programs: [],
      isDrum: hasDrumNotes,
      pitchedPitches,
      minPitch,
      maxPitch,
      isConductor: noteCount === 0,
    },
  }
}

function describeTrackInstruments(tracks: RawTrack[]) {
  const channelPrograms = new Map<number, number>()
  const programs = tracks.map(() => new Set<number>())
  const voices = tracks.map(() => new Set<string>())
  const events = tracks.flatMap(track => track.instrumentEvents.map(event => ({ track, event })))
    .sort((first, second) => first.event.tick - second.event.tick
      || first.track.info.index - second.track.info.index || first.event.order - second.event.order)
  for (const { track, event } of events) {
    const channel = event.channel!
    const program = event.command === 0xc ? event.data[1] : channelPrograms.get(channel) ?? 0
    programs[track.info.index].add(program)
    if (event.command === 0xc) channelPrograms.set(channel, program)
    else voices[track.info.index].add(channel === 9 ? '架子鼓' : instrumentNames[program])
  }
  for (const track of tracks) {
    track.info.programs = [...programs[track.info.index]]
    track.info.instrument = track.instrumentName || [...voices[track.info.index]].join('、') || track.info.instrument
  }
}

function validateTransposeRange(tracks: RawTrack[], selected: Set<number>, transposeSemitones: number) {
  if (transposeSemitones === 0) return
  for (const track of tracks) {
    if (!selected.has(track.info.index)) continue
    for (const event of track.events) {
      if (event.channel === undefined || event.channel === 9 || event.pitch === undefined
        || (event.kind !== 'on' && event.kind !== 'off')) continue
      const pitch = event.pitch + transposeSemitones
      if (pitch < 0 || pitch > 127) {
        throw new Error(`移调后“${track.info.name}”的音高超出 MIDI 音高范围（0–127）。`)
      }
    }
  }
}

function validateExcerptTransposeRange(
  track: RawTrack,
  startTick: number,
  endTick: number,
  transposeSemitones: number,
) {
  const events = clipNoteEvents(track.events, startTick, endTick, track.endTick, track.info.index)
  for (const { event } of events) {
    if (event.channel === undefined || event.channel === 9 || event.pitch === undefined) continue
    const pitch = event.pitch + transposeSemitones
    if (pitch < 0 || pitch > 127) {
      throw new Error(`移调后“${track.info.name}”的音高超出 MIDI 音高范围（0–127）。`)
    }
  }
}

function transposedTrack(track: RawTrack, transposeSemitones: number): Uint8Array<ArrayBuffer> {
  const events = track.events.map(event => transposeNoteEvent(event, transposeSemitones))
  if (events.every((event, index) => event === track.events[index])) return track.chunk
  return new Uint8Array(encodeRawEvents(events))
}

function transposeNoteEvent(event: SourceEvent, transposeSemitones: number): SourceEvent {
  if (transposeSemitones === 0 || event.channel === undefined || event.channel === 9
    || event.pitch === undefined || (event.kind !== 'on' && event.kind !== 'off')) return event
  const pitch = event.pitch + transposeSemitones
  const data = [...event.data]
  data[1] = pitch
  return { ...event, pitch, data }
}

function assembleMidiFile(headerBytes: Uint8Array, chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const header = headerBytes.slice()
  new DataView(header.buffer, header.byteOffset, header.byteLength).setUint16(10, chunks.length)
  const output = new Uint8Array(header.length + chunks.reduce((total, next) => total + next.length, 0))
  output.set(header)
  let offset = header.length
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

function decodeText(bytes: Uint8Array) {
  return decoder.decode(bytes).replace(/\0/g, '').trim()
}

function chunkName(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
}
