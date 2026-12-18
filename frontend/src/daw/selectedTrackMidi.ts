import { encodeRawEvents, rawTrackEvents, type SourceEvent } from './midiEvents'

export interface MidiTrackInfo {
  id: number
  index: number
  name: string
  instrument: string
  noteCount: number
  channels: number[]
  programs: number[]
  isConductor: boolean
}

export type MidiTrackMetadata = MidiTrackInfo

type GlobalEvent = Pick<SourceEvent, 'tick' | 'order' | 'data'>
type RawTrack = { info: MidiTrackInfo; chunk: Uint8Array; globalEvents: GlobalEvent[] }
type MidiFile = { header: Uint8Array; tracks: RawTrack[] }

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

export function exportSelectedMidiTracks(buffer: ArrayBuffer, ids: Iterable<number>): Uint8Array<ArrayBuffer> {
  const source = readMidiFile(buffer)
  const selected = new Set(ids)
  if ([...selected].some(index => !Number.isInteger(index) || index < 0 || index >= source.tracks.length)) {
    throw new Error('所选 MIDI 轨道无效，请重新选择。')
  }
  if (!source.tracks.some(track => selected.has(track.info.index) && track.info.noteCount > 0)) {
    throw new Error('请至少保留一个包含音符的 MIDI 轨道。')
  }
  if (source.tracks.every(track => track.info.noteCount === 0 || selected.has(track.info.index))) {
    return new Uint8Array(buffer.slice(0))
  }
  const chunks = source.tracks.flatMap(track => {
    if (track.info.isConductor || selected.has(track.info.index)) return [track.chunk]
    return track.globalEvents.length ? [globalTrack(track.globalEvents)] : []
  })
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
  return { header: bytes.subarray(0, headerLength + 8), tracks }
}

function readTrack(chunk: Uint8Array, index: number): RawTrack {
  const { events } = rawTrackEvents(chunk)
  const globalEvents: GlobalEvent[] = []
  const channels = new Set<number>()
  const programs = new Set<number>()
  const channelPrograms = new Map<number, number>()
  const voices = new Set<string>()
  let noteCount = 0
  let name = ''
  let instrument = ''
  for (const event of events) {
    if (event.metaType !== undefined) {
      if (event.metaType === 0x03 && !name) name = decodeText(Uint8Array.from(event.payload ?? []))
      if (event.metaType === 0x04 && !instrument) instrument = decodeText(Uint8Array.from(event.payload ?? []))
      if (globalMetaTypes.has(event.metaType)) globalEvents.push({ tick: event.tick, order: event.order, data: event.data })
      continue
    }
    if (event.channel === undefined || event.command === undefined) continue
    const channel = event.channel
    channels.add(channel)
    if (event.command === 0xc) {
      const program = event.data[1]
      channelPrograms.set(channel, program)
      programs.add(program)
    }
    if (event.kind === 'on') {
      noteCount++
      const program = channelPrograms.get(channel) ?? 0
      programs.add(program)
      voices.add(channel === 9 ? '架子鼓' : instrumentNames[program])
    }
  }
  return {
    chunk,
    globalEvents,
    info: {
      id: index,
      index,
      name: name || `轨道 ${index + 1}`,
      instrument: instrument || [...voices].join('、') || (noteCount ? '原声大钢琴' : '全局指挥轨'),
      noteCount,
      channels: [...channels],
      programs: [...programs],
      isConductor: noteCount === 0,
    },
  }
}

function globalTrack(events: GlobalEvent[]): Uint8Array<ArrayBuffer> {
  const latest = Math.max(...events.map(event => event.tick))
  const endEvent: SourceEvent = { tick: latest, order: Number.MAX_SAFE_INTEGER, kind: 'end', data: [0xff, 0x2f, 0] }
  return new Uint8Array(encodeRawEvents([...events.map(event => ({ ...event, data: Array.from(event.data) })), endEvent]))
}

function variableLength(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) throw new Error('MIDI 事件间隔超出可导出范围。')
  const result = [value & 0x7f]
  for (let remaining = Math.floor(value / 128); remaining; remaining = Math.floor(remaining / 128)) {
    result.unshift((remaining & 0x7f) | 0x80)
  }
  return new Uint8Array(result)
}

function decodeText(bytes: Uint8Array) {
  return decoder.decode(bytes).replace(/\0/g, '').trim()
}

function chunkName(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
}
