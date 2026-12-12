import { useEffect, useState } from 'react'
import { Headphones, Play, Save, Sparkles } from 'lucide-react'
import type { RhythmPattern } from './rhythmPatterns'

interface Props {
  patterns: readonly RhythmPattern[]
  bars: number
  noteCountForRange: (startBar: number, endBar: number) => number
  onSave: (name: string, startBar: number, endBar: number) => void
  onApply: (patternId: string, startBar: number, endBar: number) => void
  onPreview: (startBar: number, endBar: number) => void
}

export default function RhythmPatternsPanel({
  patterns,
  bars,
  noteCountForRange,
  onSave,
  onApply,
  onPreview,
}: Props) {
  const barTotal = Math.max(1, Math.floor(Number.isFinite(bars) ? bars : 1))
  const [name, setName] = useState('')
  const [startBar, setStartBar] = useState('1')
  const [endBar, setEndBar] = useState(String(barTotal))
  const [selectedPatternId, setSelectedPatternId] = useState(patterns[0]?.id ?? '')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    setStartBar(current => {
      const value = Number(current)
      return Number.isInteger(value) && value > barTotal ? String(barTotal) : current
    })
    setEndBar(current => {
      const value = Number(current)
      return Number.isInteger(value) && value > barTotal ? String(barTotal) : current
    })
  }, [barTotal])

  useEffect(() => {
    if (patterns.some(pattern => pattern.id === selectedPatternId)) return
    setSelectedPatternId(patterns[0]?.id ?? '')
  }, [patterns, selectedPatternId])

  const start = /^\d+$/.test(startBar) ? Number(startBar) : 0
  const end = /^\d+$/.test(endBar) ? Number(endBar) : 0
  const validRange = Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start && end <= barTotal
  const hasPatterns = patterns.length > 0
  const selectedPattern = patterns.find(pattern => pattern.id === selectedPatternId)
  const canSave = validRange && name.trim().length > 0
  const canApply = validRange && Boolean(selectedPattern)

  let rangeNoteCount: number | undefined
  if (validRange) {
    try {
      rangeNoteCount = noteCountForRange(start, end)
    } catch {
      rangeNoteCount = undefined
    }
  }

  const clearFeedback = () => {
    setError('')
    setNotice('')
  }
  const run = (action: () => void, successMessage: string, fallbackMessage: string) => {
    try {
      action()
      setError('')
      setNotice(successMessage)
    } catch (cause) {
      setNotice('')
      setError(cause instanceof Error ? cause.message : fallbackMessage)
    }
  }

  const inputClass = 'mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 outline-none focus:border-violet-400'

  return <section data-testid="rhythm-patterns-panel" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="rhythm-patterns-heading">
    <div className="mb-4">
      <h2 id="rhythm-patterns-heading" className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={15} className="text-violet-600" />个人节奏型</h2>
      <p className="mt-1 text-[11px] text-slate-500">选择作品中的小节范围，保存其中的节奏，或将已保存的节奏应用到其他小节。</p>
    </div>

    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-xs text-slate-600">起始小节
        <input data-testid="rhythm-start-bar" aria-label="起始小节" aria-invalid={!validRange} className={inputClass} type="number" min="1" max={barTotal} step="1" value={startBar}
          onChange={event => { setStartBar(event.target.value); clearFeedback() }} />
      </label>
      <label className="block text-xs text-slate-600">结束小节
        <input data-testid="rhythm-end-bar" aria-label="结束小节" aria-invalid={!validRange} className={inputClass} type="number" min="1" max={barTotal} step="1" value={endBar}
          onChange={event => { setEndBar(event.target.value); clearFeedback() }} />
      </label>
    </div>
    <p className="mt-2 text-[10px] text-slate-500">小节编号从 1 开始，所选范围包含起始和结束小节。{validRange && rangeNoteCount !== undefined ? `当前范围含 ${rangeNoteCount} 个音符。` : ''}</p>

    <div className="mt-3 rounded-xl bg-slate-50 p-3">
      <label className="block text-xs text-slate-600">节奏型名称
        <input data-testid="rhythm-pattern-name" aria-label="节奏型名称" className={inputClass} type="text" maxLength={60} placeholder="例如：主歌律动" value={name}
          onChange={event => { setName(event.target.value); clearFeedback() }} />
      </label>
      <button data-testid="rhythm-pattern-save" type="button" className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-40"
        disabled={!canSave} onClick={() => run(() => onSave(name.trim(), start, end), '节奏型已保存。', '无法保存此节奏型。')}>
        <Save size={13} />命名并保存当前范围节奏
      </button>
    </div>

    <div className="mt-3">
      {hasPatterns ? <>
        <label className="block text-xs text-slate-600">选择个人节奏型
          <select data-testid="rhythm-pattern-select" aria-label="选择个人节奏型" className={inputClass} value={selectedPatternId}
            onChange={event => { setSelectedPatternId(event.target.value); clearFeedback() }}>
            {patterns.map(pattern => <option key={pattern.id} value={pattern.id}>{pattern.name}</option>)}
          </select>
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          <button data-testid="rhythm-pattern-apply" type="button" className="tool" disabled={!canApply}
            onClick={() => selectedPattern && run(() => onApply(selectedPattern.id, start, end), '节奏型已应用到所选范围。', '无法应用此节奏型。')}>
            <Sparkles size={13} />应用到范围
          </button>
          <button data-testid="rhythm-range-preview" type="button" className="tool" disabled={!validRange}
            onClick={() => run(() => onPreview(start, end), '已开始试听所选范围。', '无法试听所选范围。')}>
            <Headphones size={13} />试听范围
          </button>
        </div>
      </> : <div className="rounded-lg border border-dashed border-violet-200 bg-violet-50/60 p-3 text-xs text-slate-600">
        <p className="font-medium text-slate-700">还没有个人节奏型</p>
        <p className="mt-1 leading-relaxed">先在上方选好小节范围，输入名称并点击“命名并保存当前范围节奏”，之后即可在这里选择并应用。</p>
        <button data-testid="rhythm-range-preview" type="button" className="tool mt-2" disabled={!validRange}
          onClick={() => run(() => onPreview(start, end), '已开始试听所选范围。', '无法试听所选范围。')}>
          <Play size={13} />试听范围
        </button>
      </div>}
    </div>

    {!validRange && <p role="alert" className="mt-3 text-xs text-amber-700">请输入作品范围内的有效小节：起始小节和结束小节须为 1–{barTotal} 之间的整数，且结束不早于起始。</p>}
    {error && <p role="alert" data-testid="rhythm-pattern-error" className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-700">{error}</p>}
    {notice && <p role="status" className="mt-3 text-xs text-emerald-700">{notice}</p>}
  </section>
}
