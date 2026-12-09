import { MAX_BEATS, type Score } from './score'

export const NUMBERED_SCORE_TONICS = [
  ['C', 'C 大调'], ['C#', 'C♯ 大调'], ['Db', 'D♭ 大调'], ['D', 'D 大调'],
  ['Eb', 'E♭ 大调'], ['E', 'E 大调'], ['F', 'F 大调'], ['F#', 'F♯ 大调'],
  ['Gb', 'G♭ 大调'], ['G', 'G 大调'], ['Ab', 'A♭ 大调'], ['A', 'A 大调'],
  ['Bb', 'B♭ 大调'], ['B', 'B 大调'],
] as const

export const PRINT_PAGE_SIZES = {
  A3: { width: 1123, height: 1587, widthMm: 297, heightMm: 420, label: 'A3' },
  A4: { width: 794, height: 1123, widthMm: 210, heightMm: 297, label: 'A4' },
  A5: { width: 559, height: 794, widthMm: 148, heightMm: 210, label: 'A5' },
  Letter: { width: 816, height: 1056, widthMm: 216, heightMm: 279, label: 'Letter' },
  Legal: { width: 816, height: 1344, widthMm: 216, heightMm: 356, label: 'Legal' },
} as const

const BEATS_PER_MEASURE = 4
const TICKS_PER_BEAT = 8
const TICKS_PER_MEASURE = BEATS_PER_MEASURE * TICKS_PER_BEAT
const RHYTHM_VALUES = [
  { ticks: 32, dotted: false }, // 全音符
  { ticks: 24, dotted: true }, // 附点二分音符
  { ticks: 16, dotted: false }, // 二分音符
  { ticks: 12, dotted: true }, // 附点四分音符
  { ticks: 8, dotted: false }, // 四分音符
  { ticks: 6, dotted: true }, // 附点八分音符
  { ticks: 4, dotted: false }, // 八分音符
  { ticks: 3, dotted: true }, // 附点十六分音符
  { ticks: 2, dotted: false }, // 十六分音符
] as const

const TONIC_PITCHES: Record<string, number> = {
  C: 0, 'C#': 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6,
  Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11,
}
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11]

export interface NumberedScoreEvent {
  start: number
  duration: number
  kind: 'note' | 'rest'
  pitch?: number
  degree?: number
  accidental: -1 | 0 | 1
  octave: number
  dotted: boolean
  tieStart: boolean
  tieStop: boolean
  noteId?: number
}

export interface NumberedScoreMeasure {
  number: number
  events: NumberedScoreEvent[]
}

export interface NumberedScoreResult {
  measures: NumberedScoreMeasure[]
  errors: string[]
}

function eventLocation(tick: number) {
  const measure = Math.floor(tick / TICKS_PER_MEASURE) + 1
  const beat = (tick % TICKS_PER_MEASURE) / TICKS_PER_BEAT + 1
  return `第${measure}小节第${Number(beat.toFixed(3))}拍`
}

function rhythmSegments(ticks: number) {
  const combinations: Array<Array<{ duration: number; dotted: boolean }> | undefined> = Array(ticks + 1)
  combinations[0] = []
  for (let elapsed = 1; elapsed <= ticks; elapsed += 1) {
    for (const value of RHYTHM_VALUES) {
      if (value.ticks > elapsed) continue
      const previous = combinations[elapsed - value.ticks]
      if (!previous) continue
      const candidate = [...previous, { duration: value.ticks, dotted: value.dotted }]
      const current = combinations[elapsed]
      const firstDifference = current?.findIndex((part, index) => part.duration !== candidate[index]?.duration) ?? -1
      if (!current || candidate.length < current.length ||
          (candidate.length === current.length && firstDifference >= 0 && candidate[firstDifference].duration > current[firstDifference].duration)) {
        combinations[elapsed] = candidate
      }
    }
  }
  return combinations[ticks] ?? null
}

function pitchNotation(pitch: number, tonic: string) {
  const tonicPitch = TONIC_PITCHES[tonic]
  const interval = (pitch % 12 - tonicPitch + 12) % 12
  const preferredAlteration = tonic.includes('#') ? 1 : tonic.includes('b') ? -1 : ({
    1: 1, 3: -1, 6: 1, 8: -1, 10: -1,
  }[interval] ?? 0)
  const candidates = MAJOR_SCALE.map((step, index) => ({
    degree: index + 1,
    accidental: interval - step,
  }))
  candidates.sort((left, right) =>
    Math.abs(left.accidental) - Math.abs(right.accidental) ||
    Number(right.accidental === preferredAlteration) - Number(left.accidental === preferredAlteration) ||
    left.degree - right.degree)
  const best = candidates[0]
  const anchor = 60 + tonicPitch
  return {
    degree: best.degree,
    accidental: best.accidental as -1 | 0 | 1,
    octave: 4 + Math.floor((pitch - anchor) / 12),
  }
}

function addRestEvents(measure: NumberedScoreMeasure, start: number, duration: number) {
  let cursor = start
  const segments = rhythmSegments(duration)
  if (!segments) return false
  for (const segment of segments) {
    measure.events.push({
      start: cursor,
      duration: segment.duration,
      kind: 'rest',
      accidental: 0,
      octave: 4,
      dotted: segment.dotted,
      tieStart: false,
      tieStop: false,
    })
    cursor += segment.duration
  }
  return true
}

export function buildNumberedScore(score: Score, trackIndex: number, tonic: string): NumberedScoreResult {
  const errors: string[] = []
  const track = score.tracks[trackIndex]
  if (!track) return { measures: [], errors: ['未找到所选旋律轨道。'] }
  if (track.is_drum) return { measures: [], errors: ['鼓组轨道不能转换为简谱，请选择有音高的旋律轨道。'] }
  if (score.time_signature !== '4/4') return { measures: [], errors: ['简谱仅支持 4/4 拍，请先将作品拍号设为 4/4。'] }
  if (!Object.hasOwn(TONIC_PITCHES, tonic)) return { measures: [], errors: ['请选择有效主音。'] }
  if (!Number.isFinite(score.total_beats) || score.total_beats < 0 || score.total_beats > MAX_BEATS) {
    return { measures: [], errors: [`作品总时长必须是 0–${MAX_BEATS} 拍以内的有限数值。`] }
  }

  const ordered = track.notes.map((note, index) => ({ ...note, originalIndex: index }))
    .sort((left, right) => left.start - right.start || left.originalIndex - right.originalIndex)
  if (!ordered.length) return { measures: [], errors: ['所选旋律轨道没有可转换的音符。'] }
  const noteTicks = ordered.map(note => ({
    note,
    start: Math.round(note.start * TICKS_PER_BEAT),
    duration: Math.round(note.duration * TICKS_PER_BEAT),
  }))

  for (let index = 0; index < noteTicks.length; index += 1) {
    const item = noteTicks[index]
    const source = ordered[index]
    const validStart = Number.isFinite(source.start) && source.start >= 0 && source.start <= MAX_BEATS
    const location = validStart ? eventLocation(source.start * TICKS_PER_BEAT) : `第${source.originalIndex + 1}个音符`
    if (!validStart) {
      errors.push(`${location}：起始位置必须是 0–${MAX_BEATS} 拍以内的有限数值。`)
    } else if (Math.abs(source.start * TICKS_PER_BEAT - item.start) > 1e-6) {
      errors.push(`${location}：音符起始位置不在 1/32 小节的节拍线上。`)
    }
    if (!Number.isInteger(source.pitch) || source.pitch < 0 || source.pitch > 127) {
      errors.push(`${location}：音高必须是 MIDI 0–127 的整数。`)
    }
    if (
      !Number.isFinite(source.duration) ||
      item.duration <= 0 ||
      item.duration > MAX_BEATS * TICKS_PER_BEAT ||
      Math.abs(source.duration * TICKS_PER_BEAT - item.duration) > 1e-6 ||
      !rhythmSegments(item.duration)
    ) {
      errors.push(`${location}：该音符时值无法用常见音符或附点时值表示。`)
    }
    if (validStart && source.start + source.duration > MAX_BEATS) {
      errors.push(`${location}：音符超过编辑器支持的 ${MAX_BEATS} 拍范围。`)
    }
    if (index > 0) {
      const previous = noteTicks[index - 1]
      if (item.start < previous.start + previous.duration) {
        errors.push(`${location}：与前一个音符重叠。`)
      }
    }
  }
  if (errors.length) return { measures: [], errors }

  const lastNoteTick = noteTicks.reduce((end, item) => Math.max(end, item.start + item.duration), 0)
  const totalTicks = Math.max(score.total_beats * TICKS_PER_BEAT, lastNoteTick)
  const measureCount = Math.max(1, Math.ceil(totalTicks / TICKS_PER_MEASURE))
  const measures = Array.from({ length: measureCount }, (_, index) => ({ number: index + 1, events: [] as NumberedScoreEvent[] }))
  let previousEnd = 0
  let nextNoteId = 0

  for (const item of noteTicks) {
    if (item.start > previousEnd) {
      let cursor = previousEnd
      while (cursor < item.start) {
        const measureIndex = Math.floor(cursor / TICKS_PER_MEASURE)
        const measureEnd = (measureIndex + 1) * TICKS_PER_MEASURE
        const segmentEnd = Math.min(item.start, measureEnd)
        const measure = measures[measureIndex]
        if (!addRestEvents(measure, cursor - measureIndex * TICKS_PER_MEASURE, segmentEnd - cursor)) {
          errors.push(`${eventLocation(cursor)}：此处休止时值无法用常见音符或附点时值表示。`)
          break
        }
        cursor = segmentEnd
      }
    }

    let cursor = item.start
    let remaining = item.duration
    const noteId = nextNoteId
    nextNoteId += 1
    const notation = pitchNotation(item.note.pitch, tonic)
    const segments: NumberedScoreEvent[] = []
    while (remaining > 0) {
      const measureIndex = Math.floor(cursor / TICKS_PER_MEASURE)
      const measureEnd = (measureIndex + 1) * TICKS_PER_MEASURE
      const available = Math.min(remaining, measureEnd - cursor)
      const notationSegments = rhythmSegments(available)
      if (!notationSegments) {
        errors.push(`${eventLocation(cursor)}：此处音符时值无法用常见音符或附点时值表示。`)
        break
      }
      for (const segment of notationSegments) {
        segments.push({
          start: cursor - measureIndex * TICKS_PER_MEASURE,
          duration: segment.duration,
          kind: 'note',
          pitch: item.note.pitch,
          ...notation,
          dotted: segment.dotted,
          tieStart: false,
          tieStop: false,
          noteId,
        })
        cursor += segment.duration
        remaining -= segment.duration
      }
    }
    segments.forEach((segment, index) => {
      segment.tieStop = index > 0
      segment.tieStart = index < segments.length - 1
      const measureIndex = Math.floor((item.start + segments.slice(0, index).reduce((sum, part) => sum + part.duration, 0)) / TICKS_PER_MEASURE)
      measures[measureIndex]?.events.push(segment)
    })
    previousEnd = item.start + item.duration
  }

  while (previousEnd < measureCount * TICKS_PER_MEASURE) {
    const measureIndex = Math.floor(previousEnd / TICKS_PER_MEASURE)
    const measureEnd = (measureIndex + 1) * TICKS_PER_MEASURE
    const segmentEnd = Math.min(measureEnd, measureCount * TICKS_PER_MEASURE)
    const measure = measures[measureIndex]
    if (!addRestEvents(measure, previousEnd - measureIndex * TICKS_PER_MEASURE, segmentEnd - previousEnd)) {
      errors.push(`${eventLocation(previousEnd)}：此处休止时值无法用常见音符或附点时值表示。`)
      break
    }
    previousEnd = segmentEnd
  }

  for (const measure of measures) measure.events.sort((left, right) => left.start - right.start)
  return { measures, errors }
}

function xmlText(value: string) {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character] ?? character)
}

function fittedTextAttributes(value: string, fontSize: number, width: number) {
  const estimatedWidth = Array.from(value).reduce((sum, character) => sum + ((character.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : 0.6), 0) * fontSize
  return estimatedWidth > width ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : ''
}

export function renderNumberedScoreSvg(
  result: NumberedScoreResult,
  options: { title: string; tonic: string; trackName: string; pageSize: keyof typeof PRINT_PAGE_SIZES },
) {
  const page = PRINT_PAGE_SIZES[options.pageSize]
  const headerHeight = 118
  const margin = 38
  const measureWidth = page.width - margin * 2
  const noteEvents = result.measures.flatMap(measure => measure.events).filter(event => event.kind === 'note')
  const highDots = noteEvents.reduce((maximum, event) => Math.max(maximum, event.octave - 4), 0)
  const lowDots = noteEvents.reduce((maximum, event) => Math.max(maximum, 4 - event.octave), 0)
  const baselineOffset = 40 + highDots * 5
  const bottomSpace = lowDots ? 29 + (lowDots - 1) * 5 : 24
  const rowHeight = baselineOffset + bottomSpace + 12
  const printableHeight = page.width * (page.heightMm - 24) / (page.widthMm - 24)
  const measuresPerPage = Math.max(1, Math.floor((printableHeight - headerHeight - 30) / rowHeight))
  const pages: string[] = []
  const chunks: NumberedScoreMeasure[][] = []
  for (let index = 0; index < result.measures.length; index += measuresPerPage) {
    chunks.push(result.measures.slice(index, index + measuresPerPage))
  }
  for (let pageIndex = 0; pageIndex < chunks.length; pageIndex += 1) {
    const measures = chunks[pageIndex]
    const svgHeight = headerHeight + measures.length * rowHeight + 30
    const title = xmlText(options.title)
    const tonic = xmlText(options.tonic)
    const trackName = xmlText(options.trackName)
    const content: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${page.width} ${svgHeight}" role="img" aria-label="简谱预览" width="${page.width}" height="${svgHeight}">`,
      '<rect width="100%" height="100%" fill="white"/>',
      `<text x="${page.width / 2}" y="40" text-anchor="middle" font-family="sans-serif" font-size="25" font-weight="700"${fittedTextAttributes(options.title, 25, measureWidth)}>${title}</text>`,
      `<text x="${page.width / 2}" y="70" text-anchor="middle" font-family="sans-serif" font-size="17">1 = ${tonic}　4/4</text>`,
      `<text x="${margin}" y="99" font-family="sans-serif" font-size="12" fill="#555"${fittedTextAttributes(`${options.trackName}　·　简谱第 ${pageIndex + 1} 页`, 12, measureWidth)}>${trackName}　·　简谱第 ${pageIndex + 1} 页</text>`,
    ]

    measures.forEach((measure, row) => {
      const top = headerHeight + row * rowHeight
      const y = top + baselineOffset
      const x1 = margin
      const x2 = margin + measureWidth
      content.push(`<text x="${margin - 7}" y="${top + 16}" text-anchor="end" font-family="sans-serif" font-size="10" fill="#666">${measure.number}</text>`)
      content.push(`<line x1="${x1}" y1="${y - 22}" x2="${x1}" y2="${y + bottomSpace - 4}" stroke="#111" stroke-width="1.2"/>`)
      content.push(`<line x1="${x2}" y1="${y - 22}" x2="${x2}" y2="${y + bottomSpace - 4}" stroke="#111" stroke-width="1.5"/>`)
      const layouts = measure.events.map(event => {
        const eventX = margin + measureWidth * event.start / TICKS_PER_MEASURE
        const span = measureWidth * event.duration / TICKS_PER_MEASURE
        const center = eventX + span / 2
        const accidental = event.accidental === 1 ? '♯' : event.accidental === -1 ? '♭' : ''
        const baseDuration = event.dotted ? event.duration * 2 / 3 : event.duration
        const beams = baseDuration <= 2 ? 2 : baseDuration <= 4 ? 1 : 0
        const restBeats = event.kind === 'rest' && event.duration >= 16 ? Math.floor(event.duration / TICKS_PER_BEAT) : 1
        const durationLines = event.kind === 'note' && baseDuration >= 16 ? Math.round(baseDuration / TICKS_PER_BEAT) - 1 : 0
        const width = 22 + (accidental ? 14 : 0) + durationLines * 12 + (restBeats - 1) * 24 + (event.dotted && restBeats === 1 ? 10 : 0)
        const scale = Math.min(1, (span - 4) / width)
        const digitCenter = center + ((accidental ? 14 : 0) - durationLines * 12 - (restBeats - 1) * 24) * scale / 2
        return { event, accidental, beams, restBeats, durationLines, scale, digitCenter }
      })
      layouts.forEach(({ event, accidental, beams, restBeats, durationLines, scale, digitCenter }, index) => {
        const label = event.kind === 'rest' ? '0' : String(event.degree)
        const glyphs = `${accidental ? `<tspan x="${digitCenter - 11 * scale}" text-anchor="end">${accidental}</tspan>` : ''}<tspan x="${digitCenter}" text-anchor="middle">${label}</tspan>`
        content.push(`<text data-measure="${measure.number}" data-kind="${event.kind}" data-start="${event.start / TICKS_PER_BEAT}" data-duration="${event.duration / TICKS_PER_BEAT}"${event.kind === 'note' ? ` data-pitch="${event.pitch}" data-degree="${event.degree}" data-accidental="${event.accidental}" data-octave="${event.octave}"` : ''} data-dotted="${event.dotted}" data-tie-start="${event.tieStart}" data-tie-stop="${event.tieStop}" x="${digitCenter}" y="${y}" text-anchor="middle" dominant-baseline="middle" font-family="serif" font-size="${22 * scale}" fill="#111">${glyphs}</text>`)
        for (let beat = 1; beat < restBeats; beat += 1) {
          content.push(`<text class="rest-beat" x="${digitCenter + 24 * beat * scale}" y="${y}" text-anchor="middle" dominant-baseline="middle" font-family="serif" font-size="${22 * scale}" fill="#111">0</text>`)
        }
        if (event.kind === 'note' && event.octave !== 4) {
          const dotY = event.octave > 4 ? y - 18 * scale : y + (beams ? 23 + (beams - 1) * 6 : 18) * scale
          const dotCount = Math.abs(event.octave - 4)
          for (let dot = 0; dot < dotCount; dot += 1) {
            content.push(`<circle class="octave-dot" cx="${digitCenter}" cy="${dotY + (event.octave > 4 ? -dot * 5 : dot * 5) * scale}" r="${1.8 * scale}" fill="#111"/>`)
          }
        }
        for (let beam = 0; beam < beams; beam += 1) {
          const underlineY = y + (13 + beam * 6) * scale
          content.push(`<line x1="${digitCenter - 8 * scale}" y1="${underlineY}" x2="${digitCenter + 8 * scale}" y2="${underlineY}" stroke="#111" stroke-width="${1.4 * scale}"/>`)
        }
        for (let line = 0; line < durationLines; line += 1) {
          const lineX = digitCenter + (13 + line * 12) * scale
          content.push(`<line class="duration-line" x1="${lineX}" y1="${y}" x2="${lineX + 8 * scale}" y2="${y}" stroke="#111" stroke-width="${1.2 * scale}"/>`)
        }
        if (event.dotted && restBeats === 1) {
          content.push(`<circle class="augmentation-dot" cx="${digitCenter + (14 + durationLines * 12) * scale}" cy="${y - 2 * scale}" r="${2 * scale}" fill="#111"/>`)
        }
        const tieY = y - 26 - Math.max(0, event.octave - 4) * 5
        if (event.tieStart) {
          const next = layouts[index + 1]
          const endX = next?.event.noteId === event.noteId ? next.digitCenter - 9 * next.scale : x2 - 4
          const startX = digitCenter + 9 * scale
          content.push(`<path class="note-tie" d="M ${startX} ${tieY} Q ${(startX + endX) / 2} ${tieY - 8} ${endX} ${tieY}" fill="none" stroke="#111" stroke-width="1"/>`)
        }
        if (event.tieStop && layouts[index - 1]?.event.noteId !== event.noteId) {
          const endX = digitCenter - 9 * scale
          content.push(`<path class="note-tie" d="M ${x1 + 4} ${tieY} Q ${(x1 + 4 + endX) / 2} ${tieY - 8} ${endX} ${tieY}" fill="none" stroke="#111" stroke-width="1"/>`)
        }
      })
    })
    content.push('</svg>')
    pages.push(content.join(''))
  }
  return pages
}

export function renderNumberedScoreSvgDocument(pages: string[], pageSize: keyof typeof PRINT_PAGE_SIZES, title = '简谱') {
  if (!pages.length) throw new Error('至少需要一页简谱才能导出 SVG。')
  const page = PRINT_PAGE_SIZES[pageSize]
  const gap = 24
  const renderedPages = pages.map((svg, index) => {
    const openingTag = svg.match(/<svg\b[^>]*>/)?.[0]
    const viewBox = openingTag?.match(/\bviewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/)
    const closingTag = svg.lastIndexOf('</svg>')
    if (!openingTag || !viewBox || closingTag < svg.indexOf(openingTag) + openingTag.length) {
      throw new Error('简谱页面不是有效的 SVG。')
    }
    const width = Number(viewBox[1])
    const height = Number(viewBox[2])
    if (width !== page.width || !Number.isFinite(height) || height <= 0) {
      throw new Error('简谱 SVG 页面尺寸与所选页面不匹配。')
    }
    const content = svg.slice(svg.indexOf(openingTag) + openingTag.length, closingTag)
      .replace(/^\s*<rect width="100%" height="100%" fill="white"\s*\/>/, '')
    return { height, content, index }
  })
  const contentHeight = renderedPages.reduce((sum, rendered) => sum + rendered.height, 0)
  const height = contentHeight + gap * (pages.length - 1)
  const widthMm = page.widthMm
  const heightMm = (height / page.width * widthMm).toFixed(1)
  const escapedTitle = xmlText(title)
  const description = `共 ${pages.length} 页中文简谱。`
  const groups = renderedPages.map(({ height: pageHeight, content, index }) => {
    const offset = renderedPages.slice(0, index).reduce((sum, rendered) => sum + rendered.height + gap, 0)
    return `<g transform="translate(0 ${offset})" aria-label="第 ${index + 1} 页"><rect width="${page.width}" height="${pageHeight}" fill="white"/>${content}</g>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" viewBox="0 0 ${page.width} ${height}" role="img" aria-labelledby="numbered-score-title numbered-score-description"><title id="numbered-score-title">${escapedTitle}</title><desc id="numbered-score-description">${description}</desc>${groups}</svg>`
}

export function numberedScoreHtml(pages: string[], title: string, pageSize: keyof typeof PRINT_PAGE_SIZES) {
  const page = PRINT_PAGE_SIZES[pageSize]
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${xmlText(title)}</title><style>@page{size:${page.label} portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#f1f5f9;color:#111;font-family:Arial,sans-serif}.page{width:${page.widthMm - 24}mm;max-width:100%;margin:16px auto;padding:8px;background:#fff;page-break-after:always;break-after:page}.page:last-child{page-break-after:auto;break-after:auto}svg{display:block;width:100%;height:auto}@media print{body{background:#fff}.page{width:100%;margin:0;padding:0;break-inside:avoid;page-break-inside:avoid}}</style></head><body>${pages.map(svg => `<section class="page">${svg}</section>`).join('')}</body></html>`
}
