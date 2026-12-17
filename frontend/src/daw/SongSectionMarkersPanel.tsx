import { useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Check, Download, Music2, Pencil, Play, Plus, Repeat2, Trash2, X } from 'lucide-react'
import type { SectionMarker } from './songSections'
import { measureBeats } from './score'

interface SongSectionMarkersPanelProps {
  markers: SectionMarker[]
  totalBeats: number
  timeSignature: string
  tempoBpm: number
  playbackBeat: number
  selectedMarkerId: string | null
  selectedMarkerSemitones: number
  hasSelectedMarkerSnapshot: boolean
  transposeCandidate: { markerId: string; markerName: string; semitones: number } | null
  transposeCandidateIsStale: boolean
  transposeCandidateSaving: boolean
  transposeAmount: number
  onAdd: (name: string, startBeat: number, endBeat: number) => void
  onUpdate: (id: string, name: string, startBeat: number, endBeat: number) => void
  onDelete: (id: string) => void
  onSeek: (beat: number) => void
  onSelect: (id: string) => void
  onTranspose: (id: string, semitones: number) => void
  onPreviewTranspose: (marker: SectionMarker, semitones: number) => void
  onRestore: (id: string) => void
  onConfirmTransposeCandidate: () => void
  onDiscardTransposeCandidate: () => void
  onTransposeAmountChange: (semitones: number) => void
  onExport: () => void
  onPreview: (marker: SectionMarker) => void
  onLoopPreview: (marker: SectionMarker) => void
  onCancelPreview: (marker: SectionMarker) => void
  onExportMarker: (marker: SectionMarker) => void
}

export default function SongSectionMarkersPanel({ markers, totalBeats, timeSignature, playbackBeat,
  tempoBpm, selectedMarkerId, selectedMarkerSemitones, hasSelectedMarkerSnapshot, transposeCandidate,
  transposeCandidateIsStale, transposeCandidateSaving, transposeAmount,
  onAdd, onUpdate, onDelete, onSeek, onSelect, onTranspose, onPreviewTranspose, onRestore, onTransposeAmountChange,
  onConfirmTransposeCandidate, onDiscardTransposeCandidate, onExport, onPreview, onLoopPreview, onCancelPreview, onExportMarker }: SongSectionMarkersPanelProps) {
  const [name, setName] = useState('主歌')
  const [startBar, setStartBar] = useState('1')
  const [endBar, setEndBar] = useState('2')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [editingStartBar, setEditingStartBar] = useState('1')
  const [editingEndBar, setEditingEndBar] = useState('1')
  const [error, setError] = useState('')
  const beatsPerBar = measureBeats(timeSignature)
  const barTotal = Math.max(1, Math.ceil(totalBeats / beatsPerBar))
  const selectedMarker = markers.find(marker => marker.id === selectedMarkerId)
  const formatBeat = (beat: number) => Number(beat.toFixed(3)).toString()
  const formatDuration = (beatSpan: number) => {
    const seconds = Math.round(beatSpan * 60 / tempoBpm * 10) / 10
    const minutes = Math.floor(seconds / 60)
    const remainingSeconds = (seconds - minutes * 60).toFixed(1)
    return minutes ? `${minutes} 分 ${remainingSeconds} 秒` : `${remainingSeconds} 秒`
  }

  const addMarker = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleanName = name.trim()
    const firstBar = Number(startBar)
    const lastBar = Number(endBar)
    if (!cleanName) {
      setError('请输入段落名称')
      return
    }
    if (!Number.isInteger(firstBar) || !Number.isInteger(lastBar) || firstBar < 1 || lastBar < firstBar || lastBar > barTotal) {
      setError(`小节范围须为 1 至 ${barTotal}，且结束小节不早于起始小节`)
      return
    }
    const startBeat = (firstBar - 1) * beatsPerBar
    const endBeat = Math.min(totalBeats, lastBar * beatsPerBar)
    if (endBeat <= startBeat) {
      setError('所选小节范围没有可用拍数')
      return
    }
    onAdd(cleanName, startBeat, endBeat)
    setError('')
  }

  const beginRename = (marker: SectionMarker) => {
    setEditingId(marker.id)
    setEditingName(marker.name)
    setEditingStartBar(String(Math.floor(marker.startBeat / beatsPerBar) + 1))
    setEditingEndBar(String(Math.max(Math.floor(marker.startBeat / beatsPerBar) + 1, Math.ceil(marker.endBeat / beatsPerBar))))
    setError('')
  }

  const saveEdit = (marker: SectionMarker) => {
    const cleanName = editingName.trim()
    const firstBar = Number(editingStartBar)
    const lastBar = Number(editingEndBar)
    if (!cleanName) {
      setError('请输入段落名称')
      return
    }
    if (!Number.isInteger(firstBar) || !Number.isInteger(lastBar) || firstBar < 1 || lastBar < firstBar || lastBar > barTotal) {
      setError(`小节范围须为 1 至 ${barTotal}，且结束小节不早于起始小节`)
      return
    }
    const startBeat = (firstBar - 1) * beatsPerBar
    const endBeat = Math.min(totalBeats, lastBar * beatsPerBar)
    if (endBeat <= startBeat) {
      setError('所选小节范围没有可用拍数')
      return
    }
    onUpdate(marker.id, cleanName, startBeat, endBeat)
    setEditingId(null)
    setError('')
  }

  return <section role="region" aria-labelledby="song-section-markers-heading" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="song-section-markers-heading" className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Music2 size={16} className="text-violet-600" />歌曲段落标记</h2>
        <p className="mt-1 text-[10px] text-slate-500">按小节标记歌曲段落，可跳转播放或循环试听 · {timeSignature}</p>
      </div>
      <button type="button" className="tool" onClick={onExport}>
        <Download size={13} />导出段落清单
      </button>
    </div>

    <form onSubmit={addMarker} className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
      <label className="grid gap-1 text-[10px] text-slate-500">段落名称
        <input aria-label="段落名称" className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label className="grid gap-1 text-[10px] text-slate-500">起始小节
        <input aria-label="起始小节" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={startBar} onChange={event => setStartBar(event.target.value)} />
      </label>
      <label className="grid gap-1 text-[10px] text-slate-500">结束小节
        <input aria-label="结束小节" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={endBar} onChange={event => setEndBar(event.target.value)} />
      </label>
      <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700">
        <Plus size={13} />添加段落
      </button>
      {error && <p role="alert" className="basis-full text-xs text-red-600">{error}</p>}
    </form>

    {selectedMarker && <div data-testid="section-transpose-panel" className="mt-3 rounded-xl border border-violet-200 bg-violet-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold text-violet-950">段落移调 · {selectedMarker.name}</h3>
          <p className="mt-1 text-[10px] text-violet-800">
            第 {Math.floor(selectedMarker.startBeat / beatsPerBar) + 1}–{Math.max(Math.floor(selectedMarker.startBeat / beatsPerBar) + 1, Math.ceil(selectedMarker.endBeat / beatsPerBar))} 小节
            （{formatBeat(selectedMarker.startBeat)}–{formatBeat(selectedMarker.endBeat)} 拍） · 当前调整 {selectedMarkerSemitones > 0 ? '+' : ''}{selectedMarkerSemitones} 半音
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-[10px] text-slate-600">半音
            <input aria-label="段落移调半音数" className="w-14 rounded-lg border border-violet-200 bg-white px-2 py-1.5 text-center text-xs text-slate-900" type="number" min="1" max="12" step="1" value={transposeAmount} onChange={event => onTransposeAmountChange(Number(event.target.value))} />
          </label>
          <button type="button" className="tool !p-1.5" aria-label="试听降低预览" onClick={() => onPreviewTranspose(selectedMarker, -transposeAmount)}>
            <ArrowDown size={13} />试听降低预览
          </button>
          <button type="button" className="tool !p-1.5" aria-label="试听升高预览" onClick={() => onPreviewTranspose(selectedMarker, transposeAmount)}>
            <ArrowUp size={13} />试听升高预览
          </button>
          <button type="button" className="tool !p-1.5" aria-label="生成降低移调候选" onClick={() => onTranspose(selectedMarker.id, -transposeAmount)}>
            <ArrowDown size={13} />生成降低候选
          </button>
          <button type="button" className="tool !p-1.5" aria-label="生成升高移调候选" onClick={() => onTranspose(selectedMarker.id, transposeAmount)}>
            <ArrowUp size={13} />生成升高候选
          </button>
          <button type="button" className="tool !p-1.5" aria-label="恢复所选段落原音高" disabled={!hasSelectedMarkerSnapshot} onClick={() => onRestore(selectedMarker.id)}>
            恢复原音
          </button>
          <button type="button" className="tool !p-1.5" aria-label="试听所选段落原版" onClick={() => onPreview(selectedMarker)}>
            <Play size={13} />试听原段
          </button>
          <button type="button" className="tool !p-1.5" aria-label="取消预览并返回原段" onClick={() => onCancelPreview(selectedMarker)}>
            <X size={13} />取消预览
          </button>
        </div>
      </div>
    </div>}

    {transposeCandidate && <div data-testid="section-transpose-candidate" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
      <div>
        <h3 className="text-xs font-semibold text-amber-950">移调候选 · {transposeCandidate.markerName}</h3>
        <p className="mt-1 text-[10px] text-amber-800">
          候选调整 {transposeCandidate.semitones > 0 ? '+' : ''}{transposeCandidate.semitones} 半音，已试听；确认前不会修改编辑器中的乐谱。
          {transposeCandidateIsStale && ' 原乐谱已变化，请丢弃此候选并重新生成。'}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="tool !p-1.5" aria-label="确认移调候选并保存为新版本"
          disabled={transposeCandidateIsStale || transposeCandidateSaving} onClick={onConfirmTransposeCandidate}>
          <Check size={13} />{transposeCandidateSaving ? '保存中…' : '确认并保存为新版本'}
        </button>
        <button type="button" className="tool !p-1.5" aria-label="丢弃移调候选" disabled={transposeCandidateSaving} onClick={onDiscardTransposeCandidate}>
          <X size={13} />丢弃候选
        </button>
      </div>
    </div>}

    {markers.length ? <ol aria-label="歌曲段落标记列表" className="mt-3 space-y-2">
      {markers.map(marker => {
        const firstBar = Math.floor(marker.startBeat / beatsPerBar) + 1
        const lastBar = Math.max(firstBar, Math.ceil(marker.endBeat / beatsPerBar))
        const duration = formatDuration(marker.endBeat - marker.startBeat)
        const current = playbackBeat >= marker.startBeat - 1e-6 && playbackBeat < marker.endBeat - 1e-6
        const editing = editingId === marker.id
        return <li key={marker.id} data-testid="section-marker" className={`flex flex-wrap items-center gap-2 rounded-xl border p-3 ${current ? 'border-violet-300 bg-violet-50' : 'border-slate-200'}`}>
          <button type="button" aria-label={`跳转到${marker.name}`} aria-pressed={selectedMarkerId === marker.id} aria-current={current ? 'location' : undefined}
            onClick={() => { onSelect(marker.id); onSeek(marker.startBeat) }}
            className={`mr-auto min-w-32 rounded-lg px-1 py-1 text-left outline-none hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-violet-400 ${selectedMarkerId === marker.id ? 'ring-1 ring-violet-300' : ''}`}>
            {editing ? <span className="text-xs font-semibold text-slate-800">{marker.name}</span> : <span className="block text-xs font-semibold text-slate-800">{marker.name}</span>}
            <span className="block text-[10px] text-slate-500">第 {firstBar}–{lastBar} 小节</span>
            <span className="block text-[10px] text-slate-500">{formatBeat(marker.startBeat)}–{formatBeat(marker.endBeat)} 拍 · {duration}</span>
          </button>
          {editing ? <>
            <label className="sr-only" htmlFor={`section-marker-name-${marker.id}`}>编辑段落名称：{marker.name}</label>
            <input id={`section-marker-name-${marker.id}`} aria-label={`编辑段落名称：${marker.name}`} className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" value={editingName} onChange={event => setEditingName(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter') saveEdit(marker)
              if (event.key === 'Escape') setEditingId(null)
            }} />
            <label className="grid gap-1 text-[10px] text-slate-500">起始小节
              <input aria-label={`编辑起始小节：${marker.name}`} className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={editingStartBar} onChange={event => setEditingStartBar(event.target.value)} onKeyDown={event => {
                if (event.key === 'Enter') saveEdit(marker)
                if (event.key === 'Escape') setEditingId(null)
              }} />
            </label>
            <label className="grid gap-1 text-[10px] text-slate-500">结束小节
              <input aria-label={`编辑结束小节：${marker.name}`} className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={editingEndBar} onChange={event => setEditingEndBar(event.target.value)} onKeyDown={event => {
                if (event.key === 'Enter') saveEdit(marker)
                if (event.key === 'Escape') setEditingId(null)
              }} />
            </label>
            <button type="button" className="tool !p-1.5" aria-label={`保存${marker.name}修改`} onClick={() => saveEdit(marker)}><Check size={13} /></button>
            <button type="button" className="tool !p-1.5" aria-label="取消重命名" onClick={() => setEditingId(null)}><X size={13} /></button>
          </> : <>
            <button type="button" className="tool !p-1.5" aria-label={`试听${marker.name}`} onClick={() => onPreview(marker)}>
              <Play size={13} />试听
            </button>
            <button type="button" className="tool !p-1.5" aria-label={`循环试听${marker.name}`} onClick={() => onLoopPreview(marker)}>
              <Repeat2 size={13} />循环试听
            </button>
            <button type="button" className="tool !p-1.5" aria-label={`导出 ${marker.name} MIDI`} onClick={() => onExportMarker(marker)}>
              <Download size={13} />MIDI
            </button>
            <button type="button" className="tool !p-1.5" aria-label={`重命名${marker.name}`} onClick={() => beginRename(marker)}><Pencil size={13} /></button>
            <button type="button" className="tool !p-1.5" aria-label={`删除${marker.name}`} onClick={() => onDelete(marker.id)}><Trash2 size={13} /></button>
          </>}
        </li>
      })}
    </ol> : <p className="mt-3 rounded-xl border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">还没有段落标记</p>}
  </section>
}
