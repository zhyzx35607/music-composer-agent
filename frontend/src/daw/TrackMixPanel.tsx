import { trackMixIdentity, normalizeTrackMixSettings, type TrackMixSettings } from './trackMix'
import type { Score } from './score'

type Props = {
  score: Score
  settings: TrackMixSettings
  onChange: (settings: TrackMixSettings) => void
}

export default function TrackMixPanel({ score, settings, onChange }: Props) {
  const normalized = normalizeTrackMixSettings(score, settings)
  const soloActive = normalized.some(control => control.solo)

  const update = (index: number, change: Partial<TrackMixSettings[number]>) => {
    onChange(normalized.map((control, i) => i === index ? { ...control, ...change } : control))
  }

  return <section className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="track-mix-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="track-mix-title" className="text-sm font-semibold">逐轨混音</h2>
        <p className="mt-1 text-xs leading-5 text-slate-500">调整音量，或静音、独奏单条轨道。设置与原始音符和 MIDI 分开保存。</p>
      </div>
      {soloActive && <span className="rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-medium text-violet-700">独奏模式：其他轨道暂时静音</span>}
    </div>
    <div className="mt-3 divide-y divide-slate-100">
      {score.tracks.map((track, index) => {
        const control = normalized[index]
        return <div key={trackMixIdentity(score.tracks, index)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[minmax(120px,1fr)_minmax(150px,2fr)_auto_auto]">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-800" title={track.name}>{track.name}</div>
            <div className="mt-0.5 text-[10px] text-slate-400">{track.notes.length} 个音符</div>
          </div>
          <label className="col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1">
            <span className="shrink-0 text-[11px] text-slate-500">音量</span>
            <input aria-label={`${track.name} 音量`} className="min-w-0 flex-1 accent-violet-600" type="range" min="0" max="1" step="0.01" value={control.volume}
              onChange={event => update(index, { volume: Number(event.target.value) })} />
            <span className="w-9 text-right text-[11px] tabular-nums text-slate-500">{Math.round(control.volume * 100)}%</span>
          </label>
          <button type="button" aria-label={`${control.muted ? '取消静音' : '静音'} ${track.name}`} aria-pressed={control.muted}
            onClick={() => update(index, { muted: !control.muted })}
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium ${control.muted ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {control.muted ? '已静音' : '静音'}
          </button>
          <button type="button" aria-label={`${control.solo ? '取消独奏' : '独奏'} ${track.name}`} aria-pressed={control.solo}
            onClick={() => update(index, { solo: !control.solo })}
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium ${control.solo ? 'border-violet-200 bg-violet-50 text-violet-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {control.solo ? '独奏中' : '独奏'}
          </button>
        </div>
      })}
    </div>
  </section>
}
