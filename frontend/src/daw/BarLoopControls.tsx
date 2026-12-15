import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Repeat2, RotateCcw } from 'lucide-react'

interface BarLoopControlsProps {
  totalBars: number
  startBar: number
  endBar: number
  enabled: boolean
  onRangeChange: (startBar: number, endBar: number) => void
  onEnabledChange: (enabled: boolean) => void
  onReset: () => void
}

type DragEdge = 'start' | 'end'

export default function BarLoopControls({ totalBars, startBar, endBar, enabled,
  onRangeChange, onEnabledChange, onReset }: BarLoopControlsProps) {
  const ruler = useRef<HTMLDivElement>(null)
  const [dragEdge, setDragEdge] = useState<DragEdge | null>(null)
  const [rangeError, setRangeError] = useState('')
  const bars = Math.max(1, Math.floor(totalBars))
  const start = Math.max(1, Math.min(bars, Math.floor(startBar)))
  const end = Math.max(start, Math.min(bars, Math.floor(endBar)))

  const changeStart = (value: string) => {
    const next = Number(value)
    if (!Number.isInteger(next) || next < 1 || next > end) {
      setRangeError(`无效段落：起始小节必须为 1 至 ${end} 的整数。`)
      return
    }
    setRangeError('')
    onRangeChange(next, end)
  }
  const changeEnd = (value: string) => {
    const next = Number(value)
    if (!Number.isInteger(next) || next < start || next > bars) {
      setRangeError(`无效段落：结束小节必须为 ${start} 至 ${bars} 的整数。`)
      return
    }
    setRangeError('')
    onRangeChange(start, next)
  }
  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>, edge: DragEdge) => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragEdge(edge)
  }
  const moveBoundary = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragEdge || !ruler.current) return
    const rect = ruler.current.getBoundingClientRect()
    const progress = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    if (dragEdge === 'start') {
      const next = Math.max(1, Math.min(end, Math.floor(progress * bars) + 1))
      onRangeChange(next, end)
    } else {
      const next = Math.max(start, Math.min(bars, Math.ceil(progress * bars)))
      onRangeChange(start, next)
    }
  }
  const stopDragging = () => setDragEdge(null)

  return <section data-testid="bar-loop-panel" aria-label="小节循环试听" className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-1.5 text-xs font-semibold text-slate-800"><Repeat2 size={14} className="text-violet-600" />小节循环</h2>
        <p className="mt-0.5 text-[10px] text-slate-500">拖动边界或填写小节，循环播放所选片段。</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-[10px] text-slate-500">起始小节
          <input data-testid="bar-loop-start" aria-label="循环起始小节" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-violet-400"
            type="number" min="1" max={end} step="1" value={start} onChange={event => changeStart(event.target.value)} />
        </label>
        <label className="grid gap-1 text-[10px] text-slate-500">结束小节
          <input data-testid="bar-loop-end" aria-label="循环结束小节" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900 outline-none focus:border-violet-400"
            type="number" min={start} max={bars} step="1" value={end} onChange={event => changeEnd(event.target.value)} />
        </label>
        <button data-testid="bar-loop-toggle" type="button" aria-pressed={enabled}
          className={`inline-flex h-8 items-center gap-1 rounded-lg px-3 text-xs font-medium ${enabled ? 'bg-violet-600 text-white' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
          onClick={() => onEnabledChange(!enabled)}>
          <Repeat2 size={13} />{enabled ? '循环已开启' : '开启循环'}
        </button>
        <button data-testid="bar-loop-reset" type="button" className="tool h-8" onClick={onReset}>
          <RotateCcw size={13} />恢复整曲播放
        </button>
      </div>
    </div>
    {rangeError && <p data-testid="bar-loop-error" role="alert" className="mt-2 text-[11px] text-rose-700">{rangeError}</p>}

    <div className="mt-3 overflow-x-auto pb-1">
      <div ref={ruler} data-testid="bar-loop-ruler" role="group" aria-label={`小节循环时间线，共 ${bars} 小节`}
        className="relative grid h-12 touch-none select-none rounded-lg border border-slate-200 bg-slate-50"
        style={{ gridTemplateColumns: `repeat(${bars}, minmax(1.5rem, 1fr))`, minWidth: `${Math.max(544, bars * 24)}px` }}
        onPointerMove={moveBoundary} onPointerUp={stopDragging} onPointerCancel={stopDragging}>
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-0 rounded bg-violet-200/75 ring-1 ring-inset ring-violet-400/70"
          style={{ left: `${(start - 1) / bars * 100}%`, width: `${(end - start + 1) / bars * 100}%` }} />
        {Array.from({ length: bars }, (_, index) => <div key={index} aria-hidden="true"
          className={`relative z-10 flex items-start border-l px-1 pt-1.5 text-[10px] ${index + 1 >= start && index + 1 <= end ? 'font-semibold text-violet-900' : 'text-slate-500'} ${index + 1 === bars ? 'border-r' : ''}`}>
          {index + 1}
        </div>)}
        <button data-testid="bar-loop-start-handle" type="button" aria-label={`拖动循环起点，第 ${start} 小节`}
          title={`循环起点：第 ${start} 小节`} className="absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-ew-resize touch-none border-l-2 border-violet-700 bg-violet-600/15 outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          style={{ left: `${(start - 1) / bars * 100}%` }} onPointerDown={event => beginDrag(event, 'start')} />
        <button data-testid="bar-loop-end-handle" type="button" aria-label={`拖动循环终点，第 ${end} 小节之后`}
          title={`循环终点：第 ${end} 小节之后`} className="absolute inset-y-0 z-20 w-3 -translate-x-1/2 cursor-ew-resize touch-none border-r-2 border-violet-700 bg-violet-600/15 outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          style={{ left: `${end / bars * 100}%` }} onPointerDown={event => beginDrag(event, 'end')} />
      </div>
    </div>
    <p aria-live="polite" className="mt-1 text-[10px] text-slate-500">{enabled ? '循环播放中：' : '循环已关闭：'}第 {start} 至第 {end} 小节（共 {end - start + 1} 小节）</p>
  </section>
}
