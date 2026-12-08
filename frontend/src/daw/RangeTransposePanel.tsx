import { useMemo, useState } from 'react'
import { Download, Headphones, Save } from 'lucide-react'
import { analyzePitchRange, transposeTrack } from './rangeTranspose'
import { pitchName, type Score } from './score'

interface Props {
  score: Score
  trackIndex: number
  onTrackChange: (track: number) => void
  onPreviewOriginal: () => void
  onPreviewTransposed: (score: Score, semitones: number) => void
  onSaveAsNew: (score: Score, semitones: number) => void
  onExportMidi: (score: Score, semitones: number) => void
}

export default function RangeTransposePanel({ score, trackIndex, onTrackChange, onPreviewOriginal,
  onPreviewTransposed, onSaveAsNew, onExportMidi }: Props) {
  const [targetMin, setTargetMin] = useState(60)
  const [targetMax, setTargetMax] = useState(79)
  const [semitones, setSemitones] = useState(0)
  const track = score.tracks[trackIndex]
  const validTarget = Number.isInteger(targetMin) && Number.isInteger(targetMax) && targetMin >= 0 && targetMax <= 127 && targetMin <= targetMax
  const analysis = useMemo(() => {
    if (!validTarget) return null
    return analyzePitchRange(track?.notes ?? [], targetMin, targetMax)
  }, [track, targetMin, targetMax, validTarget])
  const transposed = useMemo(() => {
    if (!track || track.is_drum) return null
    try { return transposeTrack(score, trackIndex, semitones) }
    catch { return null }
  }, [score, trackIndex, semitones, track])
  const melodyTracks = score.tracks.flatMap((item, index) => item.is_drum ? [] : [{ item, index }])
  const selectedCandidate = analysis?.candidates.some(candidate => candidate.semitones === semitones) ?? false
  const inputClass = 'w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-xs outline-none focus:border-violet-400'

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="range-transpose-title">
    <div className="mb-4">
      <h2 id="range-transpose-title" className="text-sm font-semibold">按舒适音域移调</h2>
      <p className="mt-1 text-[11px] text-slate-500">选择旋律轨，查看原曲音域与可行偏移；试听确认后另存新版本或导出 MIDI。</p>
    </div>
    <div className="grid gap-4 xl:grid-cols-[1fr_1fr_1.15fr]">
      <label className="block text-xs text-slate-600">旋律轨
        <select className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs" aria-label="移调旋律轨" value={track?.is_drum ? '' : trackIndex}
          onChange={event => onTrackChange(Number(event.target.value))}>
          <option value="" disabled>{melodyTracks.length ? '请选择旋律轨' : '没有可移调的旋律轨'}</option>
          {melodyTracks.map(({ item, index }) => <option key={index} value={index}>{item.name}</option>)}
        </select>
      </label>
      <div>
        <span className="block text-xs text-slate-600">舒适音域 <span className="text-slate-400">（C4 = 60）</span></span>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <label className="text-[10px] text-slate-500">最低音 <input className={inputClass} aria-label="目标音域最低音" type="number" min="0" max="127" value={targetMin} onChange={event => setTargetMin(Number(event.target.value))} /></label>
          <label className="text-[10px] text-slate-500">最高音 <input className={inputClass} aria-label="目标音域最高音" type="number" min="0" max="127" value={targetMax} onChange={event => setTargetMax(Number(event.target.value))} /></label>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-center">
        <div><span className="block text-[10px] text-slate-400">原曲最低音</span><b className="text-sm">{analysis?.minimumPitch == null ? '—' : pitchName(analysis.minimumPitch)}</b></div>
        <div><span className="block text-[10px] text-slate-400">原曲最高音</span><b className="text-sm">{analysis?.maximumPitch == null ? '—' : pitchName(analysis.maximumPitch)}</b></div>
        <div><span className="block text-[10px] text-slate-400">超出目标音域</span><b className="text-sm">{analysis?.outsideTargetCount ?? '—'}{analysis ? ' 个音符' : ''}</b></div>
      </div>
    </div>

    {!track ? <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">请选择一条旋律轨。</p>
      : track.is_drum ? <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">鼓轨不参与移调，请选择旋律轨。</p>
      : !track.notes.length ? <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">所选轨道没有音符，无法分析音域。</p>
      : !validTarget || !analysis ? <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">请输入有效的 MIDI 音高范围（0–127），且最低音不能高于最高音。</p>
      : <>
        {analysis.canFitByTransposition
          ? <div className="mt-3 rounded-lg bg-emerald-50 p-3">
            <p className="text-xs font-medium text-emerald-800">可整体移调到目标音域。候选偏移量：</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {analysis.candidates.map(candidate => <button key={candidate.semitones} type="button" aria-pressed={semitones === candidate.semitones}
                onClick={() => setSemitones(candidate.semitones)} className={`rounded-lg border px-2.5 py-1.5 text-xs ${semitones === candidate.semitones ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-100'}`}>
                {candidate.semitones > 0 ? '+' : ''}{candidate.semitones} 半音 · {pitchName(candidate.minimumPitch)}–{pitchName(candidate.maximumPitch)}
              </button>)}
              {!analysis.candidates.length && <span className="text-xs text-emerald-800">没有 MIDI 音高范围内的整体移调方案。</span>}
            </div>
          </div>
          : <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">旋律跨度为 {analysis.pitchSpan} 半音，目标音域跨度为 {analysis.targetSpan} 半音。跨度超过目标音域，无法仅靠整体移调让所有音符落入其中；你仍可自行填写偏移量试听。</p>}
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-slate-100 pt-3">
          <div>
            <label className="block text-xs text-slate-600">自选移调量（半音）
              <input className={`${inputClass} ml-2`} aria-label="自选移调半音数" type="number" min="-127" max="127" step="1" value={semitones} onChange={event => setSemitones(Number(event.target.value))} />
            </label>
            {semitones !== 0 && <p className="mt-1 text-[10px] text-slate-400">只改变所选旋律轨的音高；节奏、力度和其他轨道保持不变，鼓轨默认不移调。</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="tool" onClick={onPreviewOriginal}><Headphones size={14} />试听原版</button>
            <button type="button" className="tool" disabled={!transposed} onClick={() => transposed && onPreviewTransposed(transposed, semitones)}><Headphones size={14} />试听移调版</button>
            <button type="button" className="tool" disabled={!transposed} onClick={() => transposed && onSaveAsNew(transposed, semitones)}><Save size={14} />另存为独立版本</button>
            <button type="button" className="tool" disabled={!transposed} onClick={() => transposed && onExportMidi(transposed, semitones)}><Download size={14} />导出移调 MIDI</button>
          </div>
        </div>
        <p className="mt-2 text-[10px] text-slate-400">另存的版本会出现在下方版本树中；原作品保持不变，可在版本树恢复后导出 MIDI。</p>
        {!transposed && <p role="alert" className="mt-2 text-xs text-red-600">此偏移会使音符超出 MIDI 0–127 范围，请调整偏移量。</p>}
        {selectedCandidate && semitones !== 0 && <p className="mt-1 text-[10px] text-emerald-700">该候选可将整条旋律移入目标音域。</p>}
      </>}
  </section>
}
