import { Download } from 'lucide-react'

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
  error?: string
  notice?: string
}

export default function SelectedTrackMidiPanel({ fileName, tracks, selectedTrackIndexes, onSelectionChange, onDownload, error, notice }: Props) {
  const musicTracks = tracks.filter(track => !track.isConductor)
  const conductorTracks = tracks.filter(track => track.isConductor)
  const selectedTracks = musicTracks.filter(track => selectedTrackIndexes.includes(track.index))
  const selectedNoteCount = selectedTracks.reduce((total, track) => total + track.noteCount, 0)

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
    {error && <p role="alert" data-testid="selected-track-midi-error" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
  </section>
}
