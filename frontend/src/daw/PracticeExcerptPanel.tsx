import { useEffect, useState } from 'react'
import { Download, Headphones } from 'lucide-react'
import { buildPracticeExcerpt, practiceExcerptHasNotes } from './practiceExcerpt'
import { MAX_BEATS, measureBeats, type Score } from './score'

interface Props {
  score: Score
  onPreview: (target: Score) => void
  onExport: (target: Score) => void
}

const firstTrackWithNotes = (score: Score) => score.tracks.findIndex(track => track.notes.length > 0)
const formatDuration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60)
  const remainder = Math.round(seconds % 60)
  return minutes ? `${minutes} 分 ${remainder} 秒` : `${remainder} 秒`
}

export default function PracticeExcerptPanel({ score, onPreview, onExport }: Props) {
  const barTotal = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
  const [startBar, setStartBar] = useState('1')
  const [endBar, setEndBar] = useState(String(barTotal))
  const [repeatCount, setRepeatCount] = useState('4')
  const [restBars, setRestBars] = useState('1')
  const [trackIndexes, setTrackIndexes] = useState<number[]>(() => {
    const first = firstTrackWithNotes(score)
    return first < 0 ? [] : [first]
  })
  const [error, setError] = useState('')

  useEffect(() => {
    setStartBar(current => Number(current) > barTotal ? String(barTotal) : current)
    setEndBar(current => Number(current) > barTotal ? String(barTotal) : current)
    setTrackIndexes(current => {
      const valid = current.filter(index => index < score.tracks.length && score.tracks[index].notes.length > 0)
      if (valid.length) return valid.length === current.length ? current : valid
      const first = firstTrackWithNotes(score)
      return first < 0 ? [] : [first]
    })
  }, [score, barTotal])

  const start = /^\d+$/.test(startBar) ? Number(startBar) : 0
  const end = /^\d+$/.test(endBar) ? Number(endBar) : 0
  const repeats = /^\d+$/.test(repeatCount) ? Number(repeatCount) : 0
  const rests = /^\d+$/.test(restBars) ? Number(restBars) : -1
  const validRange = start >= 1 && end >= start && end <= barTotal
  const validRepeats = repeats >= 1 && repeats <= 64
  const validRests = rests >= 0 && rests <= 32
  const validLengthInputs = validRange && validRepeats && validRests
  const hasNotesInRange = validRange && practiceExcerptHasNotes(score, start, end, trackIndexes)
  const selectedBars = validRange ? end - start + 1 : 0
  const practiceBars = validLengthInputs ? selectedBars * repeats + rests * (repeats - 1) : 0
  const practiceBeats = practiceBars * measureBeats(score.time_signature)
  const withinLengthLimit = practiceBeats <= MAX_BEATS
  const canGenerate = validLengthInputs && withinLengthLimit && trackIndexes.length > 0 && hasNotesInRange
  const practiceSeconds = practiceBars * measureBeats(score.time_signature) * 60 / score.tempo_bpm

  const changeNumber = (setter: (value: string) => void) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setter(event.target.value)
    setError('')
  }
  const changeTrack = (index: number, checked: boolean) => {
    setTrackIndexes(current => checked
      ? current.includes(index) ? current : [...current, index].sort((a, b) => a - b)
      : current.filter(value => value !== index))
    setError('')
  }
  const run = (action: (target: Score) => void) => {
    if (!canGenerate) return
    try {
      const target = buildPracticeExcerpt(score, {
        startBar: start,
        endBar: end,
        trackIndexes,
        repeatCount: repeats,
        restBars: rests,
      })
      setError('')
      action(target)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法生成练习乐句')
    }
  }

  const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 outline-none focus:border-violet-400'

  return <section data-testid="practice-excerpt-panel" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="practice-excerpt-heading">
    <div className="mb-4">
      <h2 id="practice-excerpt-heading" className="text-sm font-semibold">练习选段</h2>
      <p className="mt-1 text-[11px] text-slate-500">截取作品中的小节，选择练习轨道，并设置重复次数与间隔。</p>
    </div>

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <label className="block text-xs text-slate-600">起始小节
        <input data-testid="practice-start-bar" aria-label="起始小节" className={inputClass} type="number" min="1" max={barTotal} step="1" value={startBar} onChange={changeNumber(setStartBar)} />
      </label>
      <label className="block text-xs text-slate-600">结束小节
        <input data-testid="practice-end-bar" aria-label="结束小节" className={inputClass} type="number" min="1" max={barTotal} step="1" value={endBar} onChange={changeNumber(setEndBar)} />
      </label>
      <label className="block text-xs text-slate-600">重复次数
        <input data-testid="practice-repeat-count" aria-label="重复次数" className={inputClass} type="number" min="1" max="64" step="1" value={repeatCount} onChange={changeNumber(setRepeatCount)} />
      </label>
      <label className="block text-xs text-slate-600">间隔小节
        <input data-testid="practice-rest-bars" aria-label="间隔小节" className={inputClass} type="number" min="0" max="32" step="1" value={restBars} onChange={changeNumber(setRestBars)} />
      </label>
    </div>

    <fieldset className="mt-3 rounded-xl bg-slate-50 p-3">
      <legend className="px-1 text-xs font-medium text-slate-600">练习轨道</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {score.tracks.map((track, index) => <label key={`${index}-${track.name}`} className={`flex items-center gap-1.5 text-xs ${track.notes.length ? 'text-slate-700' : 'text-slate-400'}`}>
          <input data-testid={`practice-track-${index}`} aria-label={`${track.name} 轨道`} type="checkbox" checked={trackIndexes.includes(index)} disabled={!track.notes.length}
            onChange={event => changeTrack(index, event.target.checked)} />
          <span>{track.name}</span>
        </label>)}
      </div>
    </fieldset>

    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
      <div data-testid="practice-duration" className="text-xs text-slate-600">
        预计练习长度 <b className="ml-1 text-slate-900">{validLengthInputs ? `${practiceBars} 小节` : '—'}</b>
        <span className="ml-2 text-slate-400">{validLengthInputs ? `约 ${formatDuration(practiceSeconds)} · ${score.tempo_bpm} BPM` : ''}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button data-testid="practice-preview" type="button" className="tool" disabled={!canGenerate} onClick={() => run(onPreview)}><Headphones size={14} />试听练习 MIDI</button>
        <button data-testid="practice-export" type="button" className="tool" disabled={!canGenerate} onClick={() => run(onExport)}><Download size={14} />导出练习 MIDI</button>
      </div>
    </div>
    {!trackIndexes.length && <p className="mt-2 text-xs text-amber-700">请至少选择一条有音符的轨道。</p>}
    {!validRange && <p role="alert" className="mt-2 text-xs text-amber-700">请输入作品范围内的有效小节。</p>}
    {validRange && trackIndexes.length > 0 && !hasNotesInRange && <p role="alert" className="mt-2 text-xs text-amber-700">所选轨道在该范围内没有音符，请调整范围或轨道。</p>}
    {!validRepeats && <p role="alert" className="mt-2 text-xs text-amber-700">重复次数须为 1–64。</p>}
    {!validRests && <p role="alert" className="mt-2 text-xs text-amber-700">间隔小节须为 0–32。</p>}
    {validLengthInputs && !withinLengthLimit && <p role="alert" className="mt-2 text-xs text-amber-700">练习总长度超过编辑器上限（{MAX_BEATS} 拍），请减少重复次数、间隔或选段。</p>}
    {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
  </section>
}
