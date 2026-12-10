import { useState } from 'react'
import { Music2, Play, RefreshCw, Trash2 } from 'lucide-react'
import { CHORD_KEYS, defaultChordSymbols, generateChordAccompaniment, type ChordAccompanimentConfig, type ChordAccompanimentStyle } from './accompaniment'
import { measureBeats, type Score, type Track } from './score'

type Props = {
  score: Score
  sourceTrackName?: string
  config: ChordAccompanimentConfig
  onChange: (config: ChordAccompanimentConfig) => void
  onGenerate: (track: Track, play: boolean) => void
  onDelete: () => void
}

const patternOptions: { id: ChordAccompanimentStyle; label: string; detail: string }[] = [
  { id: 'block', label: '柱式和弦', detail: '每小节同时弹奏和弦音' },
  { id: 'broken', label: '分解和弦', detail: '每小节按节拍依次弹奏' },
]

export default function AccompanimentPanel({ score, sourceTrackName, config, onChange, onGenerate, onDelete }: Props) {
  const [error, setError] = useState('')
  const bars = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
  const hasAccompaniment = score.tracks.some(track => track.name === '钢琴和弦伴奏')

  const generate = (play: boolean) => {
    try {
      onGenerate(generateChordAccompaniment(score, config), play)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法生成和弦伴奏。')
    }
  }

  return <section className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="accompaniment-title">
    <div>
      <h2 id="accompaniment-title" className="flex items-center gap-2 text-sm font-semibold"><Music2 size={16} className="text-violet-700" />和弦伴奏</h2>
      <p className="mt-1 text-xs leading-5 text-slate-500">按小节填写和弦，生成可编辑的钢琴伴奏轨。试听时会与旋律及其他轨道同步播放；生成后可在下方逐轨静音。</p>
      {sourceTrackName && <p className="mt-1 text-xs font-medium text-violet-700">当前旋律轨道：{sourceTrackName}</p>}
    </div>
    <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr]">
      <label className="block text-xs font-medium text-slate-600">调性
        <select aria-label="和弦伴奏调性" value={config.key} onChange={event => {
          const currentDefaults = defaultChordSymbols(config.key, config.chords.length)
          const chords = currentDefaults.every((chord, index) => chord === config.chords[index])
            ? defaultChordSymbols(event.target.value, config.chords.length)
            : config.chords
          onChange({ ...config, key: event.target.value, chords })
        }}
          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
          {CHORD_KEYS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-600">伴奏音区
        <select aria-label="和弦伴奏音区" value={config.octave} onChange={event => onChange({ ...config, octave: Number(event.target.value) })}
          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
          {[2, 3, 4, 5].map(value => <option key={value} value={value}>C{value} 附近</option>)}
        </select>
      </label>
    </div>
    <fieldset className="mt-4">
      <legend className="text-xs font-medium text-slate-600">伴奏节奏型</legend>
      <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
        {patternOptions.map(item => <label key={item.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 ${config.style === item.id ? 'border-violet-400 bg-violet-50' : 'border-slate-200 hover:bg-slate-50'}`}>
          <input type="radio" name="chord-accompaniment-style" aria-label={item.label} value={item.id} checked={config.style === item.id}
            onChange={() => onChange({ ...config, style: item.id })} className="mt-0.5 accent-violet-700" />
          <span><b className="block text-xs text-slate-800">{item.label}</b><span className="mt-0.5 block text-[11px] text-slate-500">{item.detail}</span></span>
        </label>)}
      </div>
    </fieldset>
    <div className="mt-4">
      <div className="mb-2 flex items-end justify-between gap-2">
        <div><h3 className="text-xs font-semibold text-slate-700">逐小节和弦</h3>
          <p className="mt-1 text-[11px] text-slate-500">旋律共 {bars} 小节（{score.time_signature}）；支持大三、小三和属七和弦，例如 C、Am、G7。留空表示该小节休止。</p></div>
        <span className="shrink-0 text-[10px] text-slate-400">调性：{CHORD_KEYS.find(item => item.key === config.key)?.label}</span>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-2" aria-label="按小节编辑和弦">
        {config.chords.map((chord, index) => <label key={index} className="w-[86px] shrink-0 text-[10px] font-medium text-slate-500">
          第 {index + 1} 小节
          <input aria-label={`第 ${index + 1} 小节和弦`} value={chord} maxLength={12}
            onChange={event => onChange({ ...config, chords: config.chords.map((value, row) => row === index ? event.target.value : value) })}
            placeholder="N.C." className="mt-1 block w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-semibold text-slate-900 focus:border-violet-500 focus:outline-none" />
        </label>)}
      </div>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => generate(true)} className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-800"><Play size={14} fill="currentColor" />生成并试听</button>
      <button type="button" onClick={() => generate(false)} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"><RefreshCw size={13} />重新生成轨道</button>
      {hasAccompaniment && <button type="button" onClick={onDelete} className="inline-flex items-center gap-2 rounded-lg border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-50"><Trash2 size={13} />删除和弦伴奏轨</button>}
      <span className="text-[11px] text-slate-500">重复生成会更新现有和弦轨，不会增加副本。</span>
      {error && <span role="alert" className="basis-full text-xs text-rose-700">{error}</span>}
    </div>
  </section>
}
