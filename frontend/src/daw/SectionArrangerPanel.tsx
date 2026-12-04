import { useState } from 'react'
import { ArrowDown, ArrowUp, Download, Music2, Plus, Repeat2, Trash2, Unlink } from 'lucide-react'
import { addInstance, addSection, createSection, duplicateInstance, removeInstance, replaceSection, reorderInstance, type SongArrangement } from './sectionArranger'
import { measureBeats, type Score } from './score'

interface SectionArrangerPanelProps {
  score: Score
  arrangement: SongArrangement
  playbackBeat: number
  onChange: (arrangement: SongArrangement) => void
  onExport: () => void
  onSeek: (beat: number) => void
}

export default function SectionArrangerPanel({ score, arrangement, playbackBeat, onChange, onExport, onSeek }: SectionArrangerPanelProps) {
  const [name, setName] = useState('Verse')
  const [startBar, setStartBar] = useState('1')
  const [barCount, setBarCount] = useState('2')
  const [editingInstanceId, setEditingInstanceId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const barTotal = Math.ceil(score.total_beats / measureBeats(score.time_signature))

  const updateSection = (sectionId: string, trackIndex: number, noteIndex: number, pitch: number) => {
    const section = arrangement.sections.find(value => value.id === sectionId)
    const track = section?.tracks.find(value => value.trackIndex === trackIndex)
    if (!section || !track) return
    const tracks = section.tracks.map(value => value.trackIndex === trackIndex
      ? { ...value, notes: value.notes.map((note, index) => index === noteIndex ? { ...note, pitch } : note) }
      : value)
    onChange(replaceSection(arrangement, { ...section, tracks }))
  }

  const create = () => {
    try {
      const firstBar = Number(startBar)
      const bars = Number(barCount)
      if (!Number.isInteger(firstBar) || firstBar < 1) throw new Error('Start bar must be a positive whole number')
      onChange(addSection(arrangement, createSection(score, name, firstBar - 1, bars)))
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create section')
    }
  }

  const sections = new Map(arrangement.sections.map(section => [section.id, section]))
  const tracksInRange = score.tracks.map((track, index) => ({ track, index }))
  const barBeats = measureBeats(score.time_signature)
  let timelineBeat = 0
  const timeline = arrangement.instances.flatMap((instance, index) => {
    const section = sections.get(instance.sectionId)
    if (!section) return []
    const startBeat = timelineBeat
    timelineBeat += section.barCount * barBeats
    return [{ section, index, startBeat, endBeat: timelineBeat }]
  })

  return <section aria-label="Arrange song sections" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Music2 size={16} className="text-violet-600" />Arrange</h2>
        <p className="mt-1 text-[10px] text-slate-500">Create reusable sections from the composition, then place and repeat them in song order.</p>
      </div>
      <div className="flex gap-2">
        <button type="button" className="tool" onClick={onExport} disabled={!arrangement.instances.length}>
          <Download size={13} />Export arrangement MIDI
        </button>
      </div>
    </div>

    <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
      <label className="grid gap-1 text-[10px] text-slate-500">Section name
        <input aria-label="Section name" className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label className="grid gap-1 text-[10px] text-slate-500">Start bar
        <input aria-label="Start bar" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={startBar} onChange={event => setStartBar(event.target.value)} />
      </label>
      <label className="grid gap-1 text-[10px] text-slate-500">Bar count
        <input aria-label="Bar count" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={barCount} onChange={event => setBarCount(event.target.value)} />
      </label>
      <button type="button" className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700" onClick={create}>
        <Plus size={13} />Create section
      </button>
      {error && <p role="alert" className="basis-full text-xs text-red-600">{error}</p>}
    </div>

    {timeline.length > 0 && <div className="mt-3">
      <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
        <span>Song timeline · click a section to seek</span>
        <span>{timelineBeat / barBeats} bars</span>
      </div>
      <div role="group" aria-label="Arrangement timeline" className="flex gap-2 overflow-x-auto pb-1">
        {timeline.map(({ section, index, startBeat, endBeat }) => {
          const length = endBeat - startBeat
          const progress = Math.max(0, Math.min(100, (playbackBeat - startBeat) / length * 100))
          const current = playbackBeat >= startBeat - 1e-6 && playbackBeat < endBeat - 1e-6
          return <button key={arrangement.instances[index].id} type="button"
            aria-label={`Seek to section ${index + 1}, ${section.name}`}
            aria-current={current ? 'step' : undefined}
            title={`${section.name} · ${section.barCount} bars · click to seek`}
            onClick={() => onSeek(startBeat)}
            className={`relative flex min-h-[68px] shrink-0 flex-col justify-between overflow-hidden rounded-lg border px-3 py-2 text-left ${current ? 'border-violet-400 bg-violet-50 ring-1 ring-violet-300' : 'border-slate-200 bg-slate-50 hover:border-violet-300'}`}
            style={{ width: `${Math.max(8, section.barCount * 3.5)}rem` }}>
            <span className="text-[9px] text-slate-500">Part {index + 1}</span>
            <span className="truncate text-xs font-semibold text-slate-800">{section.name}</span>
            <span className="text-[9px] text-slate-500">{section.barCount} bars</span>
            <span className="absolute inset-x-0 bottom-0 h-1 bg-slate-200">
              <span className="block h-full bg-violet-500" style={{ width: `${progress}%` }} />
            </span>
          </button>
        })}
      </div>
    </div>}

    {arrangement.instances.length ? <ol aria-label="Arrangement section instances" className="mt-3 space-y-2">
      {arrangement.instances.map((instance, index) => {
        const section = sections.get(instance.sectionId)
        if (!section) return null
        const rowName = `${section.name} instance ${index + 1}`
        const editorName = `Edit section material: ${section.name}`
        const editing = editingInstanceId === instance.id
        return <li key={instance.id} aria-label={`${section.name} section instance ${index + 1}`} className="rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto min-w-32">
              <p className="text-xs font-semibold text-slate-800">{section.name}</p>
              <p className="text-[10px] text-slate-500">{section.barCount} bars · {section.sourceStartBar + 1}–{section.sourceStartBar + section.barCount} source</p>
            </div>
            <button type="button" className="tool !p-1.5" aria-label={`Move ${section.name} earlier`} title="Move earlier" disabled={index === 0} onClick={() => onChange(reorderInstance(arrangement, index, index - 1))}><ArrowUp size={13} /></button>
            <button type="button" className="tool !p-1.5" aria-label={`Move ${section.name} later`} title="Move later" disabled={index === arrangement.instances.length - 1} onClick={() => onChange(reorderInstance(arrangement, index, index + 1))}><ArrowDown size={13} /></button>
            <button type="button" className="tool !p-1.5" aria-label={`Add linked repeat of ${section.name}`} title="Repeat at end, linked to this section" onClick={() => onChange(addInstance(arrangement, section.id))}><Repeat2 size={13} />Repeat</button>
            <button type="button" className="tool !p-1.5" aria-label={`Duplicate linked ${rowName}`} title="Duplicate beside this instance and keep it linked" onClick={() => onChange(duplicateInstance(arrangement, index, false))}>Duplicate linked</button>
            <button type="button" className="tool !p-1.5" aria-label={`Add independent copy of ${section.name}`} title="Create a separately editable copy beside this instance" onClick={() => onChange(duplicateInstance(arrangement, index, true))}><Unlink size={13} />Independent copy</button>
            <button type="button" className="tool !p-1.5 text-red-600" aria-label={`Remove ${rowName}`} title="Remove from song" onClick={() => onChange(removeInstance(arrangement, index))}><Trash2 size={13} />Remove</button>
            <button type="button" className="tool !p-1.5" aria-label={editorName} aria-expanded={editing} onClick={() => setEditingInstanceId(editing ? null : instance.id)}>{editing ? 'Close editor' : 'Edit material'}</button>
          </div>
          {editing && <div role="region" aria-label={editorName} className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-4">
            {section.tracks.map(sectionTrack => {
              const sourceTrack = tracksInRange[sectionTrack.trackIndex]?.track
              if (!sourceTrack || !sectionTrack.notes.length) return null
              return <fieldset key={sectionTrack.trackIndex} className="min-w-0 rounded-lg bg-slate-50 p-2">
                <legend className="px-1 text-[10px] font-semibold text-slate-500">{sourceTrack.name}</legend>
                <div className="space-y-1">
                  {sectionTrack.notes.map((note, noteIndex) => <label key={`${sectionTrack.trackIndex}-${noteIndex}`} className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span>Note {noteIndex + 1} · beat {note.start.toFixed(2)}</span>
                    <span className="flex items-center gap-1">Pitch
                      <input aria-label={`Section note Pitch (${sourceTrack.name} note ${noteIndex + 1})`} className="w-14 rounded border border-slate-200 bg-white px-1 py-0.5 text-xs text-slate-800" type="number" min="0" max="127" value={note.pitch} onChange={event => {
                        const pitch = Number(event.target.value)
                        if (Number.isInteger(pitch) && pitch >= 0 && pitch <= 127) updateSection(section.id, sectionTrack.trackIndex, noteIndex, pitch)
                      }} />
                    </span>
                  </label>)}
                </div>
              </fieldset>
            })}
          </div>}
        </li>
      })}
    </ol> : <p className="mt-3 rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">Create a section to start the arrangement.</p>}
  </section>
}
