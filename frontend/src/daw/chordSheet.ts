import type { Score } from './score'

export interface SheetChord {
  id: string
  name: string
  at: number
}

export interface SheetLine {
  id: string
  text: string
  chords: SheetChord[]
}

export interface SheetSection {
  id: string
  label: string
  lines: SheetLine[]
}

export interface ChordSheet {
  title: string
  key: string
  tempo: number
  sections: SheetSection[]
}

const makeId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
const SECTION_KINDS: Record<string, string> = {
  '主歌': 'verse', '副歌': 'chorus', '桥段': 'bridge', '前副歌': 'pre_chorus',
  '前奏': 'intro', '尾奏': 'outro', '间奏': 'interlude', '尾句': 'tag',
}
const sectionKind = (label: string) => {
  const normalized = label.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return SECTION_KINDS[label.trim()] ?? (['verse', 'chorus', 'bridge', 'pre_chorus', 'intro', 'outro', 'interlude', 'tag'].includes(normalized)
    ? normalized : null)
}

export const chordSheetStorageKey = (title: string) =>
  `composer-v2.chord-sheet:${encodeURIComponent(title.trim().toLocaleLowerCase())}`

export function emptyChordSheet(score: Pick<Score, 'title' | 'key' | 'tempo_bpm'>): ChordSheet {
  return {
    title: score.title,
    key: score.key,
    tempo: score.tempo_bpm,
    sections: [{ id: makeId(), label: '主歌', lines: [{ id: makeId(), text: '', chords: [] }] }],
  }
}

function isChordSheet(value: unknown): value is ChordSheet {
  if (!value || typeof value !== 'object') return false
  const sheet = value as Partial<ChordSheet>
  return typeof sheet.title === 'string' && typeof sheet.key === 'string' &&
    typeof sheet.tempo === 'number' && Array.isArray(sheet.sections) && sheet.sections.every(section =>
      !!section && typeof section.id === 'string' && typeof section.label === 'string' && Array.isArray(section.lines) && section.lines.every(line =>
        !!line && typeof line.id === 'string' && typeof line.text === 'string' && Array.isArray(line.chords) && line.chords.every(chord =>
          !!chord && typeof chord.id === 'string' && typeof chord.name === 'string' && Number.isInteger(chord.at) && chord.at >= 0,
        ),
      ),
    )
}

export function loadChordSheet(score: Pick<Score, 'title' | 'key' | 'tempo_bpm'>): ChordSheet {
  const initial = emptyChordSheet(score)
  try {
    const saved = localStorage.getItem(chordSheetStorageKey(score.title))
    if (!saved) return initial
    const parsed: unknown = JSON.parse(saved)
    return isChordSheet(parsed) ? parsed : initial
  } catch {
    return initial
  }
}

export function importChordPro(source: string, fallback: ChordSheet): ChordSheet {
  const sheet: ChordSheet = { ...fallback, sections: [] }
  let current: SheetSection = { id: makeId(), label: '主歌', lines: [] }
  const finishSection = () => {
    if (current.lines.length) sheet.sections.push(current)
  }
  const chordProLabel = (tag: string) => ({
    verse: '主歌', chorus: '副歌', bridge: '桥段', pre_chorus: '前副歌',
    intro: '前奏', outro: '尾奏', interlude: '间奏', tag: '尾句',
  }[tag] ?? tag.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase()))
  const addLine = (sourceLine: string) => {
    const line: SheetLine = { id: makeId(), text: '', chords: [] }
    const chordPattern = /\[([^\]]+)\]/g
    let cursor = 0
    let match: RegExpExecArray | null
    while ((match = chordPattern.exec(sourceLine))) {
      line.text += sourceLine.slice(cursor, match.index)
      line.chords.push({ id: makeId(), name: match[1].trim(), at: line.text.length })
      cursor = match.index + match[0].length
    }
    line.text += sourceLine.slice(cursor)
    current.lines.push(line)
  }

  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) continue
    const meta = /^\{([a-z_]+):\s*(.*?)\s*\}$/i.exec(raw.trim())
    if (meta) {
      const kind = meta[1].toLowerCase()
      const value = meta[2]
      if (kind === 'title') sheet.title = value
      else if (kind === 'key') sheet.key = value
      else if (kind === 'tempo') {
        const tempo = Number(value)
        if (Number.isFinite(tempo) && tempo >= 20 && tempo <= 300) sheet.tempo = tempo
      } else if (kind.startsWith('start_of_')) {
        finishSection()
        current = { id: makeId(), label: value || chordProLabel(kind.slice('start_of_'.length)), lines: [] }
      } else if (kind.startsWith('end_of_')) {
        finishSection()
        current = { id: makeId(), label: '主歌', lines: [] }
      } else if (kind === 'comment' || kind === 'c') {
        finishSection()
        current = { id: makeId(), label: value || '段落', lines: [] }
      }
      continue
    }
    addLine(raw)
  }
  finishSection()
  if (!sheet.sections.length) sheet.sections = [{ id: makeId(), label: '主歌', lines: [{ id: makeId(), text: '', chords: [] }] }]
  return sheet
}

export function toChordPro(sheet: ChordSheet): string {
  const lines = [`{title: ${sheet.title}}`, `{key: ${sheet.key}}`, `{tempo: ${sheet.tempo}}`, '']
  for (const section of sheet.sections) {
    const kind = sectionKind(section.label)
    lines.push(kind ? `{start_of_${kind}: ${section.label}}` : `{comment: ${section.label}}`)
    for (const line of section.lines) {
      let lyric = ''
      let cursor = 0
      const positions = [...new Set(line.chords.map(chord => Math.max(0, Math.min(line.text.length, chord.at))))].sort((a, b) => a - b)
      for (const position of positions) {
        lyric += line.text.slice(cursor, position)
        lyric += line.chords.filter(chord => Math.max(0, Math.min(line.text.length, chord.at)) === position)
          .map(chord => `[${chord.name}]`).join('')
        cursor = position
      }
      lyric += line.text.slice(cursor)
      lines.push(lyric)
    }
    if (kind) lines.push(`{end_of_${kind}}`)
  }
  return lines.join('\n').trimEnd() + '\n'
}

export function importedChordDraft(score: Score): ChordSheet {
  const sheet = emptyChordSheet(score)
  const chords = score.chord_progression.filter(chord => chord.trim() && chord !== 'N.C.')
  if (chords.length) {
    sheet.sections = [{
      id: makeId(), label: '作品和弦',
      lines: chords.map(name => ({ id: makeId(), text: '', chords: [{ id: makeId(), name, at: 0 }] })),
    }]
  }
  return sheet
}

function ascii(value: string) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[♯]/g, '#').replace(/[♭]/g, 'b')
    .replace(/[^\x20-\x7e]/g, '?')
}

function pdfString(value: string) {
  return ascii(value).replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')
}

function wrap(value: string, width = 72) {
  const text = ascii(value)
  const result: string[] = []
  for (let start = 0; start < text.length; start += width) result.push(text.slice(start, start + width))
  return result.length ? result : ['']
}

export function chordSheetPdf(sheet: ChordSheet): Uint8Array {
  const allLines: { text: string; size: number; gap: number; bold?: boolean; sectionHeading?: boolean; chords?: SheetChord[] }[] = [
    { text: sheet.title, size: 20, gap: 28, bold: true },
    { text: `${sheet.key}   ${sheet.tempo} BPM`, size: 11, gap: 24 },
  ]
  for (const section of sheet.sections) {
    allLines.push({ text: section.label, size: 14, gap: 22, bold: true, sectionHeading: true })
    for (const line of section.lines) {
      const wrapped = wrap(line.text)
      wrapped.forEach((text, index) => {
        const start = index * 72
        const end = start + 72
        const chords = line.chords.filter(chord => chord.at >= start && (chord.at < end || index === wrapped.length - 1 && chord.at === line.text.length))
          .map(chord => ({ ...chord, at: chord.at - start }))
        allLines.push({ text, size: 11, gap: 31, chords })
      })
    }
    allLines.push({ text: '', size: 8, gap: 8 })
  }

  const pages: typeof allLines[] = [[]]
  let used = 0
  for (let index = 0; index < allLines.length; index += 1) {
    const line = allLines[index]
    const nextLine = allLines[index + 1]
    const keepSectionHeading = line.sectionHeading && nextLine?.chords !== undefined ? nextLine.gap : 0
    if (used + line.gap + keepSectionHeading > 750 && pages.at(-1)!.length) {
      pages.push([])
      used = 0
    }
    pages.at(-1)!.push(line)
    used += line.gap
  }
  const objects: string[] = []
  const add = (body: string) => { objects.push(body); return objects.length }
  const catalog = add('')
  const pagesObject = add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>')
  const boldFont = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>')
  const pageObjects: number[] = []
  for (const page of pages) {
    let y = 790
    const commands = page.map(line => {
      y -= line.gap
      const fontRef = line.bold ? 'F2' : 'F1'
      const text = `BT /${fontRef} ${line.size} Tf 50 ${y} Td (${pdfString(line.text)}) Tj ET`
      const chordTexts = (line.chords ?? []).map(chord => {
        const x = 50 + Math.max(0, chord.at) * 6.6
        return `BT /F1 11 Tf ${x.toFixed(2)} ${y + 14} Td (${pdfString(chord.name)}) Tj ET`
      })
      return [text, ...chordTexts].join('\n')
    }).join('\n')
    const stream = `${commands}\n`
    const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`)
    const pageObject = add(`<< /Type /Page /Parent ${pagesObject} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R /F2 ${boldFont} 0 R >> >> /Contents ${content} 0 R >>`)
    pageObjects.push(pageObject)
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObject} 0 R >>`
  objects[pagesObject - 1] = `<< /Type /Pages /Kids [${pageObjects.map(page => `${page} 0 R`).join(' ')}] /Count ${pageObjects.length} >>`
  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}
