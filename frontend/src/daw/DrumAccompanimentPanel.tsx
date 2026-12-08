import { useEffect, useState } from 'react'
import { Drum, Play, Save, Volume2, VolumeX } from 'lucide-react'
import { defaultDrumAccompaniment } from './drumAccompaniment'
import { measureBeats, type DrumAccompanimentConfig, type Score } from './score'

type Props = {
  score: Score
  onPreview: (settings: DrumAccompanimentConfig) => void
  onSave: (settings: DrumAccompanimentConfig) => void
  onMute: (muted: boolean) => void
}

export default function DrumAccompanimentPanel({ score, onPreview, onSave, onMute }: Props) {
  const saved = score.drum_accompaniment
  const [settings, setSettings] = useState<DrumAccompanimentConfig>(() => saved ?? defaultDrumAccompaniment(score))
  const barCount = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
  const supported = score.time_signature === '4/4'
  const update = (changes: Partial<DrumAccompanimentConfig>) => setSettings(current => ({ ...current, ...changes }))

  useEffect(() => {
    setSettings(saved ?? defaultDrumAccompaniment(score))
  }, [saved?.enabled, saved?.pattern, saved?.intensity, saved?.volume, saved?.startBar, saved?.endBar, score.title])

  useEffect(() => {
    setSettings(current => ({ ...current, bpm: score.tempo_bpm, muted: saved?.muted ?? false }))
  }, [score.tempo_bpm, saved?.muted])

  useEffect(() => {
    setSettings(current => ({
      ...current,
      startBar: Math.min(current.startBar, barCount),
      endBar: Math.min(current.endBar, barCount),
    }))
  }, [barCount])

  const setStartBar = (value: number) => update({ startBar: value, endBar: Math.max(value, settings.endBar) })
  const setEndBar = (value: number) => update({ endBar: value, startBar: Math.min(value, settings.startBar) })
  const currentSettings = (): DrumAccompanimentConfig => {
    const startBar = Math.max(1, Math.min(Math.round(settings.startBar), barCount))
    const endBar = Math.max(startBar, Math.min(Math.round(settings.endBar), barCount))
    return { ...settings, bpm: score.tempo_bpm, startBar, endBar }
  }

  return <section className="rounded-2xl border border-orange-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="drum-accompaniment-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="drum-accompaniment-title" className="flex items-center gap-2 text-sm font-semibold"><Drum size={16} className="text-orange-600" />鼓组伴奏</h2>
        <p className="mt-1 text-xs leading-5 text-slate-500">与旋律同步试听，满意后加入独立鼓轨。再次生成会更新该鼓轨。</p>
      </div>
      {saved && <button type="button" aria-pressed={saved.muted} onClick={() => onMute(!saved.muted)} className="tool">
        {saved.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}{saved.muted ? '取消鼓轨静音' : '单独静音鼓轨'}
      </button>}
    </div>
    {!supported && <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">鼓组伴奏首版支持 4/4 拍作品。请先将作品拍号改为 4/4。</p>}
    <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="block text-xs font-medium text-slate-600">鼓型
        <select aria-label="鼓组类型" disabled={!supported} value={settings.pattern} onChange={event => update({ pattern: event.target.value as DrumAccompanimentConfig['pattern'] })} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900 disabled:bg-slate-100 disabled:text-slate-400">
          <option value="pop">基础流行</option><option value="rock">摇滚</option><option value="light">轻节奏</option>
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-600">速度 · BPM
        <input aria-label="鼓组速度 BPM" readOnly type="number" value={score.tempo_bpm} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900" />
        <span className="mt-1 block text-[11px] font-normal text-slate-500">跟随作品速度</span>
      </label>
      <label className="flex items-center gap-2 self-end rounded-lg bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
        <input aria-label="启用鼓组伴奏" disabled={!supported} type="checkbox" checked={settings.enabled} onChange={event => update({ enabled: event.target.checked })} className="accent-orange-600" />启用鼓组伴奏
      </label>
      <label className="block text-xs font-medium text-slate-600">起始小节
        <input aria-label="鼓组起始小节" disabled={!supported} type="number" min="1" max={barCount} step="1" value={settings.startBar} onChange={event => setStartBar(Math.max(1, Math.min(barCount, Math.round(Number(event.target.value) || 1))))} className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900 disabled:bg-slate-100 disabled:text-slate-400" />
      </label>
      <label className="block text-xs font-medium text-slate-600">结束小节
        <input aria-label="鼓组结束小节" disabled={!supported} type="number" min={settings.startBar} max={barCount} step="1" value={settings.endBar} onChange={event => setEndBar(Math.max(settings.startBar, Math.min(barCount, Math.round(Number(event.target.value) || settings.startBar))))} className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900 disabled:bg-slate-100 disabled:text-slate-400" />
      </label>
      <label className="block text-xs font-medium text-slate-600">力度 <span className="float-right tabular-nums">{settings.intensity}</span>
        <input aria-label="鼓组力度" disabled={!supported} type="range" min="1" max="127" step="1" value={settings.intensity} onChange={event => update({ intensity: Number(event.target.value) })} className="mt-3 w-full accent-orange-600 disabled:opacity-50" />
      </label>
      <label className="block text-xs font-medium text-slate-600 sm:col-span-2 lg:col-span-3">音量 <span className="float-right tabular-nums">{Math.round(settings.volume * 100)}%</span>
        <input aria-label="鼓组音量" disabled={!supported} type="range" min="0" max="1" step=".05" value={settings.volume} onChange={event => update({ volume: Number(event.target.value) })} className="mt-3 w-full accent-orange-600 disabled:opacity-50" />
      </label>
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" disabled={!supported} onClick={() => onPreview(currentSettings())} className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"><Play size={14} fill="currentColor" />试听鼓型</button>
      <button type="button" disabled={!supported} onClick={() => onSave(currentSettings())} className="inline-flex items-center gap-2 rounded-lg border border-orange-200 px-4 py-2.5 text-xs font-semibold text-orange-800 hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50"><Save size={14} />{saved ? '重新生成鼓轨' : '加入作品'}</button>
      <span className="text-[11px] text-slate-500">当前作品共 {barCount} 小节 · 小节范围包含起止两端</span>
    </div>
  </section>
}
