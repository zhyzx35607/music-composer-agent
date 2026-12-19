import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'

const MIN_PRACTICE_TEMPO_PERCENT = 25
const MAX_PRACTICE_TEMPO_PERCENT = 300
const PRACTICE_TEMPO_PRESETS = [50, 75, 100, 125, 150]

export type SelectedTrackMidiTrack = {
  index: number
  name: string
  instrument: string
  noteCount: number
  isConductor: boolean
}

type Props = {
  fileName: string
  tracks: SelectedTrackMidiTrack[]
  selectedTrackIndexes: number[]
  onSelectionChange: (indexes: number[]) => void
  onDownload: () => void
  measureCount: number
  startMeasure: number
  endMeasure: number
  onMeasureRangeChange: (start: number, end: number) => void
  onExcerptDownload: () => void
  tempoRatio?: number
  onTempoRatioChange?: (ratio: number) => void
  onPracticeDownload?: () => void
  error?: string
  notice?: string
}

export default function SelectedTrackMidiPanel({ fileName, tracks, selectedTrackIndexes, onSelectionChange, onDownload,
  measureCount, startMeasure, endMeasure, onMeasureRangeChange, onExcerptDownload,
  tempoRatio = 1, onTempoRatioChange = () => {}, onPracticeDownload = () => {}, error, notice }: Props) {
  const [tempoPercentInput, setTempoPercentInput] = useState(() => String(tempoRatio * 100))
  const [startMeasureInput, setStartMeasureInput] = useState(() => String(startMeasure))
  const [endMeasureInput, setEndMeasureInput] = useState(() => String(endMeasure))
  const musicTracks = tracks.filter(track => !track.isConductor)
  const conductorTracks = tracks.filter(track => track.isConductor)
  const selectedTracks = musicTracks.filter(track => selectedTrackIndexes.includes(track.index))
  const selectedNoteCount = selectedTracks.reduce((total, track) => total + track.noteCount, 0)
  const tempoPercent = Number(tempoPercentInput)
  const isTempoPercentValid = tempoPercentInput.trim() !== '' && Number.isInteger(tempoPercent)
    && tempoPercent >= MIN_PRACTICE_TEMPO_PERCENT && tempoPercent <= MAX_PRACTICE_TEMPO_PERCENT
  const measureRangeError = getMeasureRangeError(startMeasureInput, endMeasureInput, measureCount)
  const isMeasureRangeValid = measureRangeError === ''
  const startMeasureValue = Number(startMeasureInput)
  const endMeasureValue = Number(endMeasureInput)
  const hasValidStartMeasure = startMeasureInput.trim() !== '' && Number.isInteger(startMeasureValue)
    && startMeasureValue >= 1 && startMeasureValue <= measureCount
  const hasValidEndMeasure = endMeasureInput.trim() !== '' && Number.isInteger(endMeasureValue)
    && endMeasureValue >= 1 && endMeasureValue <= measureCount

  useEffect(() => {
    setTempoPercentInput(String(tempoRatio * 100))
  }, [tempoRatio])

  useEffect(() => {
    setStartMeasureInput(String(startMeasure))
  }, [startMeasure])

  useEffect(() => {
    setEndMeasureInput(String(endMeasure))
  }, [endMeasure])

  const changeStartMeasure = (value: string) => {
    setStartMeasureInput(value)
    if (!getMeasureRangeError(value, endMeasureInput, measureCount)) {
      onMeasureRangeChange(Number(value), Number(endMeasureInput))
    }
  }

  const changeEndMeasure = (value: string) => {
    setEndMeasureInput(value)
    if (!getMeasureRangeError(startMeasureInput, value, measureCount)) {
      onMeasureRangeChange(Number(startMeasureInput), Number(value))
    }
  }

  const changeTempoPercent = (value: string) => {
    setTempoPercentInput(value)
    const nextPercent = Number(value)
    if (value.trim() && Number.isInteger(nextPercent)
      && nextPercent >= MIN_PRACTICE_TEMPO_PERCENT && nextPercent <= MAX_PRACTICE_TEMPO_PERCENT) {
      onTempoRatioChange(nextPercent / 100)
    }
  }

  const selectTempoPreset = (percent: number) => {
    setTempoPercentInput(String(percent))
    onTempoRatioChange(percent / 100)
  }

  const toggleTrack = (trackIndex: number) => {
    const nextSelection = selectedTrackIndexes.includes(trackIndex)
      ? selectedTrackIndexes.filter(index => index !== trackIndex)
      : [...selectedTrackIndexes, trackIndex]
    onSelectionChange(musicTracks.filter(track => nextSelection.includes(track.index)).map(track => track.index))
  }

  return <section data-testid="selected-track-midi-panel" aria-labelledby="selected-track-midi-title" className="rounded-2xl border border-violet-200 bg-violet-50/40 p-4 shadow-sm sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <h2 id="selected-track-midi-title" className="text-sm font-semibold text-slate-900">选择原始声部，下载伴奏 MIDI</h2>
        <p data-testid="selected-track-midi-source" className="mt-1 break-all text-xs font-medium text-slate-700">原文件：{fileName}</p>
        <p className="mt-1 text-xs leading-5 text-slate-500">勾选要保留的原始轨道，可取消主旋律、只留下伴奏。下载只筛选上传文件，不包含工作站中的移调、量化或其他编辑，也不会改写源文件。</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" data-testid="selected-track-midi-select-all" className="tool" disabled={selectedTracks.length === musicTracks.length}
          onClick={() => onSelectionChange(musicTracks.map(track => track.index))}>全选声部</button>
        <button type="button" data-testid="selected-track-midi-clear" className="tool" disabled={!selectedTracks.length}
          onClick={() => onSelectionChange([])}>清空选择</button>
      </div>
    </div>
    <fieldset className="mt-4 space-y-2" aria-label="要保留的原始 MIDI 轨道">
      <legend className="mb-2 text-xs font-medium text-slate-600">保留声部（可多选）</legend>
      {musicTracks.map(track => {
        const selected = selectedTrackIndexes.includes(track.index)
        return <label key={track.index} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${selected ? 'border-violet-300 bg-white' : 'border-slate-200 bg-white/60 hover:bg-white'}`}>
          <input type="checkbox" data-testid={`selected-track-midi-track-${track.index}`} aria-label={`保留原始轨道 ${track.index + 1}：${track.name}`}
            checked={selected} onChange={() => toggleTrack(track.index)} className="mt-0.5 accent-violet-600" />
          <span className="min-w-0 flex-1">
            <span className="block break-words text-xs font-semibold text-slate-800">{track.name}</span>
            <span className="mt-1 block break-words text-[11px] leading-5 text-slate-500">原轨 {track.index + 1} · 乐器：{track.instrument} · {track.noteCount} 个音符</span>
          </span>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${selected ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-500'}`}>{selected ? '保留' : '不保留'}</span>
        </label>
      })}
    </fieldset>
    {conductorTracks.length > 0 && <div data-testid="selected-track-midi-conductors" className="mt-3 rounded-lg border border-slate-200 bg-white/70 px-3 py-2 text-[11px] leading-5 text-slate-600">
      <p className="font-medium">独立指挥/控制轨自动保留，不参与声部选择</p>
      <p className="break-words">{conductorTracks.map(track => `原轨 ${track.index + 1}「${track.name}」`).join('、')}。原始速度、拍号及控制信息一并保留。</p>
    </div>}
    <div data-testid="midi-section-export" className="mt-4 rounded-xl border border-violet-100 bg-white/70 p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
          <label htmlFor="midi-section-start" className="font-medium">起始小节</label>
          <input id="midi-section-start" data-testid="midi-section-start" type="number" inputMode="numeric"
            aria-label="起始小节" aria-invalid={!hasValidStartMeasure}
            aria-describedby={measureRangeError ? 'midi-section-help midi-section-error' : 'midi-section-help'}
            min={1} max={measureCount} step={1}
            className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right font-semibold"
            value={startMeasureInput} onChange={event => changeStartMeasure(event.target.value)} />
          <span>至</span>
          <label htmlFor="midi-section-end" className="font-medium">结束小节</label>
          <input id="midi-section-end" data-testid="midi-section-end" type="number" inputMode="numeric"
            aria-label="结束小节" aria-invalid={!hasValidEndMeasure || (hasValidStartMeasure && endMeasureValue < startMeasureValue)}
            aria-describedby={measureRangeError ? 'midi-section-help midi-section-error' : 'midi-section-help'}
            min={1} max={measureCount} step={1}
            className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right font-semibold"
            value={endMeasureInput} onChange={event => changeEndMeasure(event.target.value)} />
        </div>
        <button type="button" data-testid="midi-section-download" disabled={!selectedTracks.length || !isMeasureRangeValid}
          onClick={onExcerptDownload}
          className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-slate-300">
          <Download size={14} />下载小节片段 MIDI
        </button>
      </div>
      <p id="midi-section-help" className="mt-2 text-[11px] leading-5 text-slate-500">可选 1 至 {measureCount} 小节；起止小节均包含在片段中。</p>
      <p data-testid="midi-section-preview" aria-live="polite" className="mt-1 text-xs font-medium text-slate-700">
        {isMeasureRangeValid
          ? `片段预览：第 ${startMeasureValue}–${endMeasureValue} 小节（首尾均包含，共 ${endMeasureValue - startMeasureValue + 1} 小节）`
          : '片段预览：当前范围无效'}
      </p>
      {measureRangeError && <p id="midi-section-error" role="alert" className="mt-1 text-xs text-red-700">{measureRangeError}</p>}
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-violet-100 pt-3">
      <div className="min-w-0 flex-1 text-xs leading-5" aria-live="polite">
        {selectedTracks.length ? <p data-testid="selected-track-midi-summary" className="break-words text-slate-700">已选 {selectedTracks.length} / {musicTracks.length} 个声部，共 {selectedNoteCount} 个音符：{selectedTracks.map(track => track.name).join('、')}</p>
          : <p data-testid="selected-track-midi-empty" className="font-medium text-amber-800">尚未选择声部，请至少勾选一个音乐轨道后下载。</p>}
        {notice && <p data-testid="selected-track-midi-notice" className="mt-1 text-emerald-700">{notice}</p>}
      </div>
      <button type="button" data-testid="selected-track-midi-download" disabled={!selectedTracks.length} onClick={onDownload}
        className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-slate-300">
        <Download size={14} />下载所选声部 MIDI
      </button>
    </div>
    <div data-testid="practice-tempo-export-panel" className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-violet-100 pt-3">
      <div className="min-w-0 flex-1 space-y-2 text-xs text-slate-700">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="practice-tempo-ratio" className="font-medium">练习速度</label>
          <input id="practice-tempo-ratio" data-testid="practice-tempo-ratio" type="number" inputMode="numeric"
            aria-label="练习速度百分比" aria-invalid={!isTempoPercentValid}
            aria-describedby={isTempoPercentValid ? 'practice-tempo-help' : 'practice-tempo-help practice-tempo-error'}
            min={MIN_PRACTICE_TEMPO_PERCENT} max={MAX_PRACTICE_TEMPO_PERCENT} step={1}
            className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right font-semibold"
            value={tempoPercentInput} onChange={event => changeTempoPercent(event.target.value)} />
          <span className="font-semibold">%</span>
          <span data-testid="practice-tempo-relative-speed" className="text-slate-600">
            {isTempoPercentValid ? `相对原曲速度 ${tempoPercent}%` : '速度比例无效'}
          </span>
        </div>
        <div role="group" aria-label="常用速度比例" className="flex flex-wrap items-center gap-1.5">
          {PRACTICE_TEMPO_PRESETS.map(percent => <button key={percent} type="button" aria-pressed={isTempoPercentValid && tempoPercent === percent}
            onClick={() => selectTempoPreset(percent)}
            className={`rounded-md border px-2 py-1 font-medium ${isTempoPercentValid && tempoPercent === percent
              ? 'border-violet-300 bg-violet-100 text-violet-800' : 'border-slate-200 bg-white text-slate-600 hover:bg-violet-50'}`}>
            {percent}%
          </button>)}
        </div>
        <p id="practice-tempo-help" className="text-slate-500">可输入 25%–300% 的整数，100% 为原速。练习版保留全部原始轨道与音符，独立于声部筛选。</p>
        {!isTempoPercentValid && <p id="practice-tempo-error" role="alert" className="text-red-700">请输入 25% 至 300% 的整数速度比例。</p>}
      </div>
      <button type="button" data-testid="practice-tempo-download" disabled={!isTempoPercentValid} onClick={onPracticeDownload}
        className="flex items-center gap-2 rounded-lg border border-violet-300 bg-white px-4 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-50 disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-400">
        <Download size={14} />下载练习版本
      </button>
    </div>
    {error && <p role="alert" data-testid="selected-track-midi-error" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
  </section>
}

function getMeasureRangeError(startInput: string, endInput: string, measureCount: number): string {
  if (!Number.isInteger(measureCount) || measureCount < 1) return '当前 MIDI 没有可导出的有效小节。'
  if (startInput.trim() === '') return '请输入起始小节。'
  const start = Number(startInput)
  if (!Number.isInteger(start)) return '起始小节必须是整数。'
  if (start < 1 || start > measureCount) return `起始小节须在 1 至 ${measureCount} 之间。`
  if (endInput.trim() === '') return '请输入结束小节。'
  const end = Number(endInput)
  if (!Number.isInteger(end)) return '结束小节必须是整数。'
  if (end < 1 || end > measureCount) return `结束小节须在 1 至 ${measureCount} 之间。`
  if (end < start) return '结束小节不能早于起始小节。'
  return ''
}
