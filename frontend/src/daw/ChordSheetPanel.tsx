import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, FileInput, Plus, Printer, Trash2 } from 'lucide-react'
import {
  chordSheetPdf, chordSheetStorageKey, emptyChordSheet, importedChordDraft,
  importChordPro, loadChordSheet, toChordPro,
  type ChordSheet, type SheetLine, type SheetSection,
} from './chordSheet'
import type { Score } from './score'

interface Props { score: Score }
interface PreviewBlock { label: string; lines: SheetLine[] }

function previewChunks(line: SheetLine): SheetLine[] {
  const chunks: SheetLine[] = []
  let absoluteOffset = 0
  const sourceLines = line.text.split('\n')
  sourceLines.forEach((source, lineIndex) => {
    let start = 0
    let chunkIndex = 0
    do {
      let end = Math.min(source.length, start + 90)
      if (end < source.length) {
        const space = source.lastIndexOf(' ', end)
        if (space > start + 45) end = space + 1
      }
      const globalStart = absoluteOffset + start
      const globalEnd = absoluteOffset + end
      const includeEnd = end === source.length
      chunks.push({
        ...line,
        id: `${line.id}-${lineIndex}-${chunkIndex++}`,
        text: source.slice(start, end),
        chords: line.chords.filter(chord => chord.at >= globalStart &&
          (chord.at < globalEnd || includeEnd && chord.at === globalEnd))
          .map(chord => ({ ...chord, at: chord.at - globalStart })),
      })
      start = end
    } while (start < source.length)
    absoluteOffset += source.length + 1
  })
  return chunks
}

function paginate(sheet: ChordSheet): PreviewBlock[][] {
  const pages: PreviewBlock[][] = [[]]
  let remaining = 19
  const lineUnits = (line: SheetLine) => {
    const lyricRows = line.text.split('\n').reduce((count, text) => count + Math.max(1, Math.ceil(text.length / 90)), 0)
    return Math.ceil((1 + lyricRows) / 2)
  }
  for (const section of sheet.sections) {
    let start = 0
    const lines = section.lines.length ? section.lines.flatMap(previewChunks) : [{ id: `${section.id}-empty`, text: '', chords: [] }]
    while (start < lines.length) {
      if (remaining < 2) {
        pages.push([])
        remaining = 20
      }
      const continued = start > 0
      const selected: SheetLine[] = []
      let used = 1
      while (start < lines.length && used + lineUnits(lines[start]) <= remaining) {
        selected.push(lines[start])
        used += lineUnits(lines[start])
        start += 1
      }
      if (!selected.length) {
        if (pages.at(-1)!.length) {
          pages.push([])
          remaining = 20
          continue
        }
        selected.push(lines[start++])
        used += lineUnits(selected[0])
      }
      pages.at(-1)!.push({ label: `${section.label}${continued ? ' (continued)' : ''}`, lines: selected })
      remaining -= used
    }
  }
  return pages
}

function saveFile(content: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function safeName(value: string) {
  return value.normalize('NFKD').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'song'
}

const createId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

export default function ChordSheetPanel({ score }: Props) {
  const storageKey = chordSheetStorageKey(score.title)
  const [sheet, setSheet] = useState(() => loadChordSheet(score))
  const [activeLineId, setActiveLineId] = useState('')
  const [chordName, setChordName] = useState('C')
  const [chordPosition, setChordPosition] = useState(0)
  const [error, setError] = useState('')
  const importRef = useRef<HTMLInputElement>(null)
  const firstLine = sheet.sections[0]?.lines[0]
  const activeLine = sheet.sections.flatMap(section => section.lines).find(line => line.id === activeLineId) ?? firstLine
  const activeLineIdInUse = activeLine?.id ?? ''
  const pages = useMemo(() => paginate(sheet), [sheet])
  const availableChords = score.chord_progression.filter(chord => chord !== 'N.C.')

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(sheet)) }
    catch { setError('Could not save this sheet in browser storage') }
  }, [sheet, storageKey])

  const changeSection = (sectionId: string, update: (section: SheetSection) => SheetSection) => {
    setSheet(current => ({ ...current, sections: current.sections.map(section => section.id === sectionId ? update(section) : section) }))
  }
  const changeLine = (lineId: string, update: (line: SheetLine) => SheetLine) => {
    setSheet(current => ({ ...current, sections: current.sections.map(section => ({
      ...section, lines: section.lines.map(line => line.id === lineId ? update(line) : line),
    })) }))
  }
  const addSection = () => {
    const section: SheetSection = { id: createId(), label: 'Verse', lines: [{ id: createId(), text: '', chords: [] }] }
    setSheet(current => ({ ...current, sections: [...current.sections, section] }))
    setActiveLineId(section.lines[0].id)
  }
  const addLine = (section: SheetSection) => {
    const line = { id: createId(), text: '', chords: [] }
    changeSection(section.id, current => ({ ...current, lines: [...current.lines, line] }))
    setActiveLineId(line.id)
  }
  const removeSection = (sectionId: string) => {
    setSheet(current => {
      const sections = current.sections.filter(section => section.id !== sectionId)
      if (sections.length) return { ...current, sections }
      const initial = emptyChordSheet(score)
      return { ...current, sections: initial.sections }
    })
  }
  const placeChord = () => {
    if (!activeLine || !chordName.trim()) return
    const position = Math.max(0, Math.min(activeLine.text.length, Math.trunc(chordPosition)))
    changeLine(activeLine.id, line => ({ ...line, chords: [...line.chords, { id: createId(), name: chordName.trim(), at: position }].sort((a, b) => a.at - b.at) }))
    setError('')
  }
  const importFile = async (file?: File) => {
    if (!file) return
    try {
      if (file.size > 1_000_000) throw new Error('ChordPro files must be smaller than 1 MB')
      setSheet(importChordPro(await file.text(), emptyChordSheet(score)))
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not read ChordPro file')
    } finally {
      if (importRef.current) importRef.current.value = ''
    }
  }
  const importComposition = () => {
    if (!availableChords.length) return
    const draft = importedChordDraft(score)
    const importedSection = draft.sections[0]
    if (!importedSection) return
    setSheet(current => {
      const isBlank = current.sections.length === 1 && current.sections[0].label === 'Verse' &&
        current.sections[0].lines.length === 1 && current.sections[0].lines[0].text === '' && !current.sections[0].lines[0].chords.length
      return { ...current, sections: isBlank ? [importedSection] : [...current.sections, importedSection] }
    })
    setActiveLineId(draft.sections[0]?.lines[0]?.id ?? '')
  }
  const downloadChordPro = () => saveFile(toChordPro(sheet), 'text/plain;charset=utf-8', `${safeName(sheet.title)}.pro`)
  const downloadPdf = () => {
    const pdf = chordSheetPdf(sheet)
    const buffer = new ArrayBuffer(pdf.byteLength)
    new Uint8Array(buffer).set(pdf)
    saveFile(buffer, 'application/pdf', `${safeName(sheet.title)}-rehearsal-sheet.pdf`)
  }

  return <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-labelledby="chord-sheet-title" data-testid="chord-sheet-editor">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
      <div><h2 id="chord-sheet-title" className="text-sm font-semibold">Lyric &amp; chord sheet</h2>
        <p className="mt-1 text-[10px] text-slate-500">Saved with {score.title} in this browser · lyrics stay separate from the arrangement</p></div>
      <div className="flex flex-wrap gap-2">
        <input ref={importRef} className="hidden" type="file" accept=".pro,.cho,.chordpro,text/plain" aria-label="Import ChordPro" onChange={event => void importFile(event.target.files?.[0])} />
        <button className="tool" onClick={() => importRef.current?.click()}><FileInput size={13} />Import ChordPro</button>
        <button className="tool" onClick={downloadChordPro}><Download size={13} />Download ChordPro</button>
        <button className="tool" onClick={downloadPdf}><Printer size={13} />Download PDF</button>
      </div>
    </div>

    <div className="grid gap-3 border-b p-4 sm:grid-cols-3">
      <label className="text-[10px] text-slate-500">Song title
        <input aria-label="Sheet title" className="mt-1 block w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" value={sheet.title} onChange={event => setSheet(current => ({ ...current, title: event.target.value }))} />
      </label>
      <label className="text-[10px] text-slate-500">Key
        <input aria-label="Sheet key" className="mt-1 block w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" value={sheet.key} onChange={event => setSheet(current => ({ ...current, key: event.target.value }))} />
      </label>
      <label className="text-[10px] text-slate-500">Tempo (BPM)
        <input aria-label="Sheet tempo" className="mt-1 block w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs" type="number" min="20" max="300" value={sheet.tempo} onChange={event => setSheet(current => ({ ...current, tempo: Math.min(300, Math.max(20, Number(event.target.value) || 20)) }))} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <button className="tool" onClick={addSection}><Plus size={13} />Add section</button>
        <button className="tool" onClick={importComposition} disabled={!availableChords.length}>Import composition chords ({availableChords.length})</button>
        <span className="text-[10px] text-slate-500">Import makes an editable chord draft and leaves the score untouched.</span>
      </div>
    </div>

    <div className="space-y-4 border-b p-4">
      {sheet.sections.map((section, sectionIndex) => <fieldset key={section.id} className="rounded-xl border border-slate-200 p-3">
        <legend className="sr-only">Section {sectionIndex + 1}</legend>
        <div className="mb-3 flex items-center gap-2">
          <label className="min-w-0 flex-1 text-[10px] text-slate-500">Section label {sectionIndex + 1}
            <input aria-label={`Section label ${sectionIndex + 1}`} className="mt-1 block w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold" value={section.label} onChange={event => changeSection(section.id, current => ({ ...current, label: event.target.value }))} />
          </label>
          <button className="tool mt-4 !p-2" aria-label={`Remove ${section.label || `section ${sectionIndex + 1}`}`} onClick={() => removeSection(section.id)}><Trash2 size={13} /></button>
        </div>
        <div className="space-y-3">
          {section.lines.map((line, lineIndex) => <div key={line.id} className={`rounded-lg p-2 ${activeLineIdInUse === line.id ? 'bg-violet-50 ring-1 ring-violet-200' : 'bg-slate-50'}`}>
            <label className="block text-[10px] text-slate-500">Lyrics {sectionIndex + 1}.{lineIndex + 1}
              <textarea aria-label={`Lyrics ${sectionIndex + 1}.${lineIndex + 1}`} rows={2} value={line.text} onFocus={() => { setActiveLineId(line.id); setChordPosition(0) }} onChange={event => {
                const text = event.target.value
                changeLine(line.id, current => ({ ...current, text, chords: current.chords.map(chord => ({ ...chord, at: Math.min(chord.at, text.length) })) }))
              }} className="mt-1 block w-full resize-y rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs" placeholder="Write a lyric line. Chords can be placed over any word." />
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {line.chords.map(chord => <span key={chord.id} className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-[10px] text-violet-800 ring-1 ring-violet-200">
                <b>{chord.name}</b><label className="sr-only">Position of {chord.name}</label>
                <input aria-label={`Position of ${chord.name}`} type="number" min="0" max={line.text.length} value={chord.at} onFocus={() => setActiveLineId(line.id)} onChange={event => {
                  const at = Math.max(0, Math.min(line.text.length, Number(event.target.value) || 0))
                  changeLine(line.id, current => ({ ...current, chords: current.chords.map(value => value.id === chord.id ? { ...value, at } : value).sort((a, b) => a.at - b.at) }))
                }} className="w-10 bg-transparent text-center text-[10px] outline-none" />
                <button type="button" aria-label={`Remove ${chord.name} chord`} onClick={() => changeLine(line.id, current => ({ ...current, chords: current.chords.filter(value => value.id !== chord.id) }))}>×</button>
              </span>)}
              <button className="tool !px-2 !py-1" onClick={() => addLine(section)}><Plus size={11} />Add lyric line</button>
            </div>
          </div>)}
        </div>
      </fieldset>)}
    </div>

    <div className="grid gap-3 border-b bg-slate-50 p-4 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end">
      <label className="text-[10px] text-slate-500">Chord symbol
        <input aria-label="Chord symbol" value={chordName} onChange={event => setChordName(event.target.value)} className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs" placeholder="e.g. Am7" />
      </label>
      <label className="text-[10px] text-slate-500">Chord position (character)
        <input aria-label="Chord position" type="number" min="0" max={activeLine?.text.length ?? 0} value={chordPosition} onChange={event => setChordPosition(Math.max(0, Number(event.target.value) || 0))} className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs" />
      </label>
      <button className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700" onClick={placeChord} disabled={!activeLine}>Place chord</button>
      <p className="text-[10px] text-slate-500 sm:col-span-3">Choose a lyric line, then place a chord at its character position; 0 starts the line.</p>
    </div>

    {error && <p role="alert" className="border-b border-red-100 bg-red-50 p-2 text-xs text-red-700">{error}</p>}

    <div className="bg-slate-100 p-3 sm:p-5">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-700"><Printer size={14} className="text-violet-600" />Live print preview</div>
      <div data-testid="chord-sheet-preview" className="space-y-5">
        {pages.map((page, pageIndex) => <article key={pageIndex} data-testid={`chord-sheet-page-${pageIndex + 1}`} className="mx-auto min-h-[297mm] w-[210mm] max-w-full bg-white px-8 py-10 shadow-md sm:px-12 sm:py-12 print:break-after-page print:shadow-none">
          {pageIndex === 0 && <header className="mb-8 border-b border-slate-300 pb-4 text-center">
            <h3 className="font-serif text-2xl font-bold text-slate-900">{sheet.title || 'Untitled song'}</h3>
            <p className="mt-2 text-xs text-slate-600">{sheet.key} · ♩ = {sheet.tempo} BPM</p>
          </header>}
          <div className="space-y-5">
            {page.map((block, blockIndex) => <section key={`${block.label}-${blockIndex}`} className="space-y-2">
              <h4 className="border-b border-slate-200 pb-1 font-serif text-sm font-bold uppercase tracking-wide text-slate-800">{block.label || 'Section'}</h4>
              {block.lines.map(line => <div key={line.id} className="min-h-10 break-inside-avoid font-mono text-xs leading-5">
                <div className="relative h-5 whitespace-pre" aria-label="Chords over lyrics">
                  {line.chords.map(chord => <span key={chord.id} data-testid="preview-chord" className="absolute top-0 font-mono text-xs font-bold text-violet-800" style={{ left: `${chord.at}ch` }}>{chord.name}</span>)}
                </div>
                <p data-testid="preview-lyrics-line" className="whitespace-pre-wrap text-slate-900">{line.text || '\u00a0'}</p>
              </div>)}
            </section>)}
          </div>
        </article>)}
      </div>
    </div>
    <style>{`@media print { body * { visibility: hidden; } [data-testid="chord-sheet-preview"], [data-testid="chord-sheet-preview"] * { visibility: visible; } [data-testid="chord-sheet-preview"] { position: absolute; inset: 0; width: 100%; background: white !important; } [data-testid^="chord-sheet-page-"] { margin: 0; box-shadow: none !important; } }`}</style>
  </section>
}
