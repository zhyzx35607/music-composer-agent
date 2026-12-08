import { useState } from 'react'
import { Download, Music2, Play } from 'lucide-react'
import { encodeMidi } from './midi'
import { arrangeBackingBand, renderScoreWav, type BandStyle } from './backingBand'
import type { Score } from './score'

type Props = { score: Score; onArrange: (score: Score) => void }
const styles: { id: BandStyle; label: string; detail: string }[] = [
  { id: 'pop', label: '流行', detail: '稳定的底鼓、军鼓和八分音符踩镲' },
  { id: 'rock', label: '摇滚', detail: '有推动感的贝斯与反拍' },
  { id: 'swing', label: '摇摆', detail: '行进贝斯与三连音叮叮镲' },
]

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function BackingBandPanel({ score, onArrange }: Props) {
  const [progression, setProgression] = useState('C Am F G')
  const [style, setStyle] = useState<BandStyle>('pop')
  const [bpm, setBpm] = useState(score.tempo_bpm)
  const [volume, setVolume] = useState(.8)
  const [arranged, setArranged] = useState<Score | null>(null)
  const [error, setError] = useState('')

  const create = () => {
    try {
      const next = arrangeBackingBand(score, progression, style, bpm, volume)
      setArranged(next)
      setError('')
      onArrange(next)
    } catch (cause) {
      setArranged(null)
      setError(cause instanceof Error ? cause.message : '无法为这段旋律编配伴奏。')
    }
  }

  const reset = () => setArranged(null)
  const name = score.title.normalize('NFKD').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || '歌曲'

  return <section className="rounded-2xl border border-teal-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="backing-band-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="backing-band-title" className="flex items-center gap-2 text-sm font-semibold"><Music2 size={16} className="text-teal-700" />添加伴奏乐队</h2>
        <p className="mt-1 text-xs leading-5 text-slate-500">每个四拍小节输入一个和弦，为旋律编配并试听独立的贝斯、和弦和鼓轨。</p>
      </div>
      {arranged && <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => download(new Blob([encodeMidi(arranged)], { type: 'audio/midi' }), `${name}-${style}.mid`)} className="tool"><Download size={13} />分轨 MIDI</button>
        <button type="button" onClick={() => download(renderScoreWav(arranged), `${name}-${style}.wav`)} className="tool"><Download size={13} />可播放 WAV</button>
      </div>}
    </div>
    <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(220px,1.5fr)_repeat(3,minmax(130px,1fr))]">
      <label className="block text-xs font-medium text-slate-600">和弦 · 每个 4/4 小节一个
        <input aria-label="伴奏和弦进行" value={progression} onChange={event => { setProgression(event.target.value); reset() }} placeholder="C Am F G" className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-teal-500 focus:outline-none" />
      </label>
      <label className="block text-xs font-medium text-slate-600">风格
        <select aria-label="伴奏风格" value={style} onChange={event => { setStyle(event.target.value as BandStyle); reset() }} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
          {styles.map(item => <option key={item.id} value={item.id}>{item.label} · {item.detail}</option>)}
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-600">速度 <span className="font-normal text-slate-400">BPM</span>
        <input aria-label="伴奏速度 BPM" type="number" min="40" max="220" value={bpm} onChange={event => { setBpm(Number(event.target.value)); reset() }} className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900" />
      </label>
      <label className="block text-xs font-medium text-slate-600">伴奏音量 <span className="font-normal text-slate-400">{Math.round(volume * 100)}%</span>
        <input aria-label="伴奏音量" type="range" min="0" max="1" step=".05" value={volume} onChange={event => { setVolume(Number(event.target.value)); reset() }} className="mt-3 w-full accent-teal-700" />
      </label>
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" onClick={create} className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"><Play size={14} fill="currentColor" />编配并试听</button>
      <span className="text-[11px] text-slate-500">MIDI 和 WAV 均在本地生成，无需采样音源或 SoundFont。</span>
      {error && <span role="alert" className="basis-full text-xs text-rose-700">{error}</span>}
    </div>
  </section>
}
