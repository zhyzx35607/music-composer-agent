import { useEffect, useRef, useState } from 'react'
import { Check, Download, Headphones, Pause, Sparkles } from 'lucide-react'
import { barRangeToBeats, totalBarsFor } from './barLoop'
import { measureBeats, pitchName, type Note, type Score } from './score'
import { buildSectionExcerpt } from './songSections'
import { applyVariationPreview, createVariationPreview, type BeatRange, type VariationId, type VariationSettings } from './variations'

interface Props {
  score: Score
  trackIndex: number
  onTrackChange: (index: number) => void
  onPreview: (score: Score) => () => void
  onApply: (score: Score) => void
  onExport: (score: Score) => void
}

interface Candidate {
  id: VariationId
  name: string
  change: string
  notes: Note[] | null
}

interface PitchOverflow {
  noteNumber: number
  sourcePitch: number
  targetPitch: number
}

interface GeneratedPreview {
  source: Score
  trackIndex: number
  inputKey: string
  range: BeatRange
  original: Note[]
  candidates: Candidate[]
}

function previewScore(source: Score, trackIndex: number, range: BeatRange, notes: Note[]): Score {
  const totalBeats = range.endBeat - range.startBeat
  const result: Score = {
    ...source,
    total_beats: totalBeats,
    duration_seconds: totalBeats * 60 / source.tempo_bpm,
    tracks: [{ ...source.tracks[trackIndex], notes: notes.map(note => ({ ...note, start: note.start - range.startBeat })) }],
  }
  delete result.midi_source
  delete result.drum_accompaniment
  return result
}

export default function SectionVariationPanel({ score, trackIndex, onTrackChange, onPreview, onApply, onExport }: Props) {
  const beatsPerBar = measureBeats(score.time_signature)
  const totalBars = totalBarsFor(score.total_beats, beatsPerBar)
  const [startBar, setStartBar] = useState('1')
  const [endBar, setEndBar] = useState(() => String(Math.min(4, totalBars)))
  const [transpose, setTranspose] = useState('2')
  const [swing, setSwing] = useState('66')
  const [simplifyGrid, setSimplifyGrid] = useState('0.5')
  const [generated, setGenerated] = useState<GeneratedPreview | null>(null)
  const [selected, setSelected] = useState<VariationId | 'original'>('original')
  const [error, setError] = useState('')
  const cancelPreview = useRef<(() => void) | null>(null)

  useEffect(() => {
    setStartBar(current => String(Math.min(Math.max(Number(current) || 1, 1), totalBars)))
    setEndBar(current => String(Math.min(Math.max(Number(current) || Math.min(4, totalBars), 1), totalBars)))
  }, [totalBars])

  const stopPreview = () => {
    const cancel = cancelPreview.current
    cancelPreview.current = null
    cancel?.()
  }
  const invalidate = () => {
    stopPreview()
    setGenerated(null)
    setSelected('original')
    setError('')
  }
  useEffect(() => {
    invalidate()
  }, [score, trackIndex])
  useEffect(() => () => {
    cancelPreview.current?.()
    cancelPreview.current = null
  }, [])

  const start = /^\d+$/.test(startBar) ? Number(startBar) : NaN
  const end = /^\d+$/.test(endBar) ? Number(endBar) : NaN
  const semitones = /^-?\d+$/.test(transpose) ? Number(transpose) : NaN
  const swingPercent = /^\d+$/.test(swing) ? Number(swing) : NaN
  const grid = Number(simplifyGrid)
  const validRange = start >= 1 && end >= start && end <= totalBars
  const range = validRange ? barRangeToBeats({ startBar: start, endBar: end }, beatsPerBar, score.total_beats) : null
  const track = score.tracks[trackIndex]
  const pitchOverflows: PitchOverflow[] = range && track && Number.isInteger(semitones)
    ? track.notes.flatMap((note, index) => {
      if (note.start >= range.endBeat || note.start + note.duration <= range.startBeat) return []
      const targetPitch = note.pitch + semitones
      return targetPitch < 0 || targetPitch > 127
        ? [{ noteNumber: index + 1, sourcePitch: note.pitch, targetPitch }]
        : []
    })
    : []
  const selectedNoteCount = range ? track?.notes.filter(note => note.start < range.endBeat && note.start + note.duration > range.startBeat).length ?? 0 : 0
  const validationError = !track || !track.notes.length ? '请选择一条包含音符的有音高轨道。'
    : track.is_drum ? '鼓轨不支持段落变奏，请选择有音高的轨道。'
      : !validRange ? `请输入 1–${totalBars} 之间的起止小节，结束小节不能早于起始小节。`
        : !Number.isInteger(semitones) || semitones < -12 || semitones > 12 ? '移调半音须为 -12–12 之间的整数。'
          : !Number.isInteger(swingPercent) || swingPercent < 50 || swingPercent > 75 ? '摇摆比例须为 50–75 之间的整数。'
            : ![0.25, 0.5, 1].includes(grid) ? '请选择有效的简化网格。'
              : !selectedNoteCount ? '所选小节没有音符，请选择其他范围。' : ''
  const inputKey = JSON.stringify([startBar, endBar, transpose, swing, simplifyGrid])
  const current = generated?.source === score && generated.trackIndex === trackIndex && generated.inputKey === inputKey ? generated : null
  const selectedCandidate = current?.candidates.find(candidate => candidate.id === selected)
  const activeNotes = selected === 'original' ? current?.original : selectedCandidate?.notes

  const generate = () => {
    if (validationError || !range) return
    try {
      const settings: VariationSettings = { transpose: semitones, swing: swingPercent, simplifyGrid: grid }
      const candidates: Candidate[] = [
        { id: 'transpose', name: '移调候选', change: `${semitones >= 0 ? '+' : ''}${semitones} 个半音`, notes: pitchOverflows.length ? null : createVariationPreview(score, trackIndex, range, 'transpose', settings) },
        { id: 'swing', name: '摇摆候选', change: `${swingPercent}% 弱拍摇摆`, notes: createVariationPreview(score, trackIndex, range, 'swing', settings) },
        { id: 'simplify', name: '简化候选', change: `${grid === 0.25 ? '1/16' : grid === 0.5 ? '1/8' : '1/4'} 节奏网格`, notes: createVariationPreview(score, trackIndex, range, 'simplify', settings) },
      ]
      stopPreview()
      setGenerated({ source: score, trackIndex, inputKey, range, candidates,
        original: createVariationPreview(score, trackIndex, range, 'transpose', { ...settings, transpose: 0 }) })
      setSelected('transpose')
      setError('')
    } catch {
      setError('无法生成段落变奏，请检查轨道音符和选区。')
    }
  }
  const select = (id: VariationId | 'original') => {
    stopPreview()
    setSelected(id)
    setError('')
  }
  const play = () => {
    if (!current || !activeNotes?.length) return
    stopPreview()
    cancelPreview.current = onPreview(previewScore(score, trackIndex, current.range, activeNotes))
  }
  const apply = () => {
    if (!current || !selectedCandidate?.notes) return
    const notes = selectedCandidate.notes
    try {
      const next = applyVariationPreview(score, trackIndex, current.range, notes)
      invalidate()
      onApply(next)
    } catch {
      setError('无法应用段落变奏，请重新生成候选。')
    }
  }
  const exportSection = () => {
    if (!current || !activeNotes?.length) return
    try {
      const variedScore = selectedCandidate?.notes
        ? applyVariationPreview(score, trackIndex, current.range, selectedCandidate.notes)
        : score
      onExport(buildSectionExcerpt(variedScore, {
        id: 'section-variation-export',
        name: `${track.name} 第${start}–${end}小节`,
        startBeat: current.range.startBeat,
        endBeat: current.range.endBeat,
      }))
      setError('')
    } catch {
      setError('无法导出所选段落，请重新生成候选。')
    }
  }
  const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 outline-none focus:border-violet-400'

  return <section data-testid="section-variation-panel" className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm" aria-labelledby="section-variation-heading">
    <div className="mb-4">
      <h2 id="section-variation-heading" className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} className="text-violet-500" />段落变奏</h2>
      <p className="mt-1 text-[11px] text-slate-500">针对当前作品的一条轨道选择小节，生成候选并与原段落对比试听。生成和试听不会修改作品。</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="block text-xs text-slate-600">变奏轨道
        <select aria-label="段落变奏轨道" data-testid="section-variation-track" className={inputClass} value={trackIndex} onChange={event => { invalidate(); onTrackChange(Number(event.target.value)) }}>
          {score.tracks.map((value, index) => <option key={index} value={index} disabled={value.is_drum || !value.notes.length}>{value.name}{value.is_drum ? '（鼓轨）' : !value.notes.length ? '（无音符）' : ''}</option>)}
        </select>
      </label>
      <label className="block text-xs text-slate-600">起始小节（包含）
        <input aria-label="段落变奏起始小节" data-testid="section-variation-start-bar" className={inputClass} type="number" min="1" max={totalBars} step="1" value={startBar} onChange={event => { invalidate(); setStartBar(event.target.value) }} />
      </label>
      <label className="block text-xs text-slate-600">结束小节（包含）
        <input aria-label="段落变奏结束小节" data-testid="section-variation-end-bar" className={inputClass} type="number" min="1" max={totalBars} step="1" value={endBar} onChange={event => { invalidate(); setEndBar(event.target.value) }} />
      </label>
    </div>
    <div className="mt-3 grid gap-3 sm:grid-cols-3">
      <label className="block text-xs text-slate-600">移调半音（−12 至 +12）
        <input aria-label="段落变奏移调半音" data-testid="section-variation-transpose" className={inputClass} type="number" min="-12" max="12" step="1" value={transpose} onChange={event => { invalidate(); setTranspose(event.target.value) }} />
      </label>
      <label className="block text-xs text-slate-600">摇摆比例（50–75%）
        <input aria-label="段落变奏摇摆比例" data-testid="section-variation-swing" className={inputClass} type="number" min="50" max="75" step="1" value={swing} onChange={event => { invalidate(); setSwing(event.target.value) }} />
      </label>
      <label className="block text-xs text-slate-600">简化网格
        <select aria-label="段落变奏简化网格" data-testid="section-variation-grid" className={inputClass} value={simplifyGrid} onChange={event => { invalidate(); setSimplifyGrid(event.target.value) }}>
          <option value="0.25">1/16 音符</option><option value="0.5">1/8 音符</option><option value="1">1/4 音符</option>
        </select>
      </label>
    </div>
    {pitchOverflows.length > 0 && <div data-testid="section-variation-pitch-overflow" role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
      <p>所选移调会超出 MIDI 音高范围（0–127），移调候选不可试听、应用或导出：</p>
      <ul className="mt-1 list-inside list-disc">{pitchOverflows.map(note => <li key={`${note.noteNumber}-${note.sourcePitch}`}>音符 {note.noteNumber}：{pitchName(note.sourcePitch)}（{note.sourcePitch}）→ {note.targetPitch}</li>)}</ul>
    </div>}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <p className="text-[11px] text-slate-500">作品共 {totalBars} 小节 · 选区内 {selectedNoteCount} 个音符。跨界音符只变换选区内部分，选区外部分保留。</p>
      <button type="button" data-testid="section-variation-generate" className="tool" disabled={!!validationError} onClick={generate}><Sparkles size={14} />生成 3 个段落变奏</button>
    </div>
    {validationError && <p role="alert" className="mt-2 text-xs text-amber-700">{validationError}</p>}
    {error && <p role="alert" className="mt-2 text-xs text-red-600">{error}</p>}
    {current ? <div className="mt-4 border-t border-violet-100 pt-4">
      <div className="grid gap-2 sm:grid-cols-4" role="group" aria-label="段落变奏候选">
        <button type="button" aria-label="原段落" data-testid="section-variation-original" aria-pressed={selected === 'original'} onClick={() => select('original')}
          className={`rounded-xl border p-3 text-left text-xs ${selected === 'original' ? 'border-violet-400 bg-violet-50 text-violet-800' : 'border-slate-200 text-slate-600'}`}>
          <b className="block">原段落</b><span className="mt-1 block text-[11px]">保留原有音高和节奏</span>
        </button>
        {current.candidates.map(candidate => <button key={candidate.id} type="button" aria-label={`段落${candidate.name}`} data-testid={`section-variation-${candidate.id}-candidate`} aria-pressed={selected === candidate.id} onClick={() => select(candidate.id)}
          className={`rounded-xl border p-3 text-left text-xs ${selected === candidate.id ? 'border-violet-400 bg-violet-50 text-violet-800' : 'border-slate-200 text-slate-600'}`}>
          <b className="block">{candidate.name}</b><span className="mt-1 block text-[11px]">{candidate.notes ? candidate.change : `${candidate.change} · 音高越界`}</span>
        </button>)}
      </div>
      <p data-testid="section-variation-status" className="mt-3 text-xs text-slate-600" aria-live="polite">当前选择：{selectedCandidate?.name ?? '原段落'} · {selectedCandidate && !selectedCandidate.notes ? '音高越界，无法试听、应用或导出' : `${activeNotes?.length ?? 0} 个音符 · 尚未应用`}。试听仅播放“{track.name}”第 {start}–{end} 小节。</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" data-testid="section-variation-preview" className="tool" disabled={!activeNotes?.length} onClick={play}><Headphones size={14} />试听所选段落</button>
        <button type="button" data-testid="section-variation-stop" className="tool" onClick={stopPreview}><Pause size={14} />停止段落试听</button>
        <button type="button" data-testid="section-variation-apply" className="tool" disabled={!selectedCandidate?.notes?.length} onClick={apply}><Check size={14} />确认应用段落变奏</button>
        <button type="button" data-testid="section-variation-export" className="tool" disabled={!activeNotes?.length} onClick={exportSection}><Download size={14} />导出所选段落 MIDI</button>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">导出的 MIDI 包含所选范围内全部轨道，并仅将当前候选应用到所选轨道；导出不会修改作品。确认应用后仅替换所选轨道的所选小节，可撤销，并请点击“保存作品”保存修改。</p>
    </div> : <p data-testid="section-variation-empty" className="mt-3 text-[11px] text-slate-400">尚无有效候选。作品、轨道、范围或设置改变后，需要重新生成。</p>}
  </section>
}
