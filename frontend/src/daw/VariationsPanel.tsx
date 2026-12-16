import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Download, FileMusic, Pause, Play, Sparkles, Upload } from 'lucide-react'
import { encodeMidi } from './midi'
import { parseMidi } from './midiImport'
import { Synth } from './synth'
import { createVariations, type MelodyVariation } from './variations'
import { pitchName, type Score } from './score'

interface Props { initialScore: Score; onImported: (score: Score, trackIndex: number) => void }
export interface VariationsPanelHandle { openImportDialog: () => void }

function PianoPreview({ score, trackIndex }: { score: Score; trackIndex: number }) {
  const track = score.tracks[trackIndex]
  const notes = track?.notes ?? []
  const width = 720, height = 156, left = 28, top = 8, rowHeight = 2.35
  const low = Math.max(0, Math.min(...notes.map(note => note.pitch), 48) - 2)
  const high = Math.min(127, Math.max(...notes.map(note => note.pitch), 72) + 2)
  const rows = Math.max(1, high - low + 1)
  const gridHeight = Math.min(height - top, rows * rowHeight)
  const beats = Math.max(score.total_beats, 1)
  const plotWidth = width - left
  const pitchY = (pitch: number) => top + (high - pitch) / rows * gridHeight
  const bar = score.time_signature === '6/8' ? 3 : Math.max(1, Number(score.time_signature.split('/')[0]) * 4 / Number(score.time_signature.split('/')[1]))
  return <div className="overflow-x-auto rounded-lg border border-slate-700 bg-[#10131c]">
    <svg viewBox={`0 0 ${width} ${height}`} className="block h-32 min-w-[520px] w-full" role="img" aria-label={`${track?.name ?? '旋律'} 钢琴卷帘预览`}>
      {Array.from({ length: rows }, (_, index) => {
        const pitch = high - index
        return <g key={pitch}>
          {pitch % 12 === 0 && <rect x={left} y={pitchY(pitch)} width={plotWidth} height={gridHeight / rows} fill="#1c2130" />}
          {pitch % 12 === 0 && <text x={left - 5} y={pitchY(pitch) + gridHeight / rows} textAnchor="end" fill="#8892a5" fontSize="8">{pitch}</text>}
        </g>
      })}
      {Array.from({ length: Math.ceil(beats / bar) + 1 }, (_, index) => {
        const x = left + Math.min(beats, index * bar) / beats * plotWidth
        return <line key={index} x1={x} x2={x} y1={top} y2={top + gridHeight} stroke="#454d61" strokeWidth="0.7" />
      })}
      {notes.map((note, index) => <rect key={`${note.pitch}-${note.start}-${index}`} x={left + note.start / beats * plotWidth}
        y={pitchY(note.pitch) + 0.3} width={Math.max(1.2, note.duration / beats * plotWidth - 1)} height={Math.max(1, gridHeight / rows - 0.6)}
        rx="1.5" fill="#a78bfa" />)}
      {!notes.length && <text x={width / 2} y={height / 2} textAnchor="middle" fill="#94a3b8" fontSize="12">此轨道没有音符</text>}
    </svg>
  </div>
}

function downloadMidi(score: Score, filename: string) {
  const url = URL.createObjectURL(new Blob([encodeMidi(score)], { type: 'audio/midi' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function melodyTrack(score: Score) {
  const index = score.tracks.findIndex(track => !track.is_drum && track.notes.length > 0 && /melody|lead/i.test(`${track.role} ${track.name}`))
  return index >= 0 ? index : Math.max(0, score.tracks.findIndex(track => !track.is_drum && track.notes.length > 0))
}

function variationLabel(id: MelodyVariation['id'], transpose: number, swing: number, simplifyGrid: number) {
  if (id === 'transpose') {
    const change = transpose > 0 ? `整体升高 ${transpose} 个半音` : transpose < 0 ? `整体降低 ${Math.abs(transpose)} 个半音` : '保持原调'
    return { name: '整体移调', change }
  }
  if (id === 'swing') return { name: '摇摆节奏', change: `弱拍八分音符摇摆比例为 ${swing}%` }
  const gridLabel = simplifyGrid === 0.25 ? '1/16' : simplifyGrid === 0.5 ? '1/8' : '1/4'
  return { name: '节奏简化', change: `节奏对齐至 ${gridLabel} 网格` }
}

const VariationsPanel = forwardRef<VariationsPanelHandle, Props>(function VariationsPanel({ initialScore, onImported }, ref) {
  const [original, setOriginal] = useState(initialScore)
  const [trackIndex, setTrackIndex] = useState(() => melodyTrack(initialScore))
  const [variations, setVariations] = useState<MelodyVariation[]>([])
  const [selected, setSelected] = useState<string>('original')
  const [transpose, setTranspose] = useState(2)
  const [swing, setSwing] = useState(66)
  const [simplifyGrid, setSimplifyGrid] = useState(0.5)
  const [generatedSettings, setGeneratedSettings] = useState({ transpose: 2, swing: 66, simplifyGrid: 0.5 })
  const [error, setError] = useState('')
  const [warning, setWarning] = useState('')
  const [playing, setPlaying] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const synth = useRef<Synth | null>(null)
  useImperativeHandle(ref, () => ({ openImportDialog: () => file.current?.click() }), [])
  const activeScore = selected === 'original' ? original : variations.find(variation => variation.id === selected)?.score ?? original
  const activeVariation = variations.find(variation => variation.id === selected)
  const activeName = selected === 'original' ? '原版' : activeVariation ? variationLabel(activeVariation.id, generatedSettings.transpose, generatedSettings.swing, generatedSettings.simplifyGrid).name : '原版'
  const duration = activeScore.duration_seconds
  const selectedTrack = activeScore.tracks[trackIndex] ?? activeScore.tracks[0]
  const totalNotes = selectedTrack?.notes.length ?? 0

  const stop = () => {
    synth.current?.dispose()
    synth.current = null
    setPlaying(false)
  }
  const play = async () => {
    try {
      stop()
      const instance = new Synth()
      synth.current = instance
      await instance.play(activeScore, 0, new Set(activeScore.tracks.map((_, index) => index).filter(index => index !== trackIndex)))
      setPlaying(true)
      setError('')
    } catch {
      setError('无法试听此旋律，请检查音频播放设置。')
    }
  }
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => {
      if ((synth.current?.position() ?? duration * activeScore.tempo_bpm / 60) >= activeScore.total_beats) stop()
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, duration, activeScore.tempo_bpm, activeScore.total_beats])
  useEffect(() => () => { synth.current?.dispose() }, [])

  const importFile = async (selectedFile?: File) => {
    if (!selectedFile) return
    try {
      if (selectedFile.size > 10_000_000) throw new Error('MIDI 文件不能超过 10 MB。')
      const parsed = parseMidi(await selectedFile.arrayBuffer(), selectedFile.name)
      const index = melodyTrack(parsed)
      setOriginal(parsed)
      setTrackIndex(index)
      setVariations([])
      setSelected('original')
      setError('')
      setWarning('')
      stop()
      onImported(parsed, index)
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes('不能超过') ? cause.message : '无法读取此 MIDI 文件，请确认文件格式有效。')
    } finally {
      if (file.current) file.current.value = ''
    }
  }
  const generate = () => {
    try {
      const settings = { transpose, swing, simplifyGrid }
      const next = createVariations(original, trackIndex, settings)
      const overflow = original.tracks[trackIndex].notes.find(note => note.pitch + transpose < 0 || note.pitch + transpose > 127)
      setGeneratedSettings(settings)
      setVariations(next)
      setSelected(next[0].id)
      setError('')
      setWarning(overflow
        ? `整体移调候选不可用：音高 ${pitchName(overflow.pitch)}（${overflow.pitch}）移调后为 ${overflow.pitch + transpose}，超出 MIDI 音高范围（0–127）。摇摆和节奏简化候选仍可用。`
        : '')
      stop()
    } catch (cause) {
      stop()
      setVariations([])
      setSelected('original')
      setWarning('')
      setError(cause instanceof Error && cause.message.includes('超出 MIDI 音高范围')
        ? `${cause.message}，请调整半音数后重试。`
        : cause instanceof Error && cause.message === 'Choose a track that contains notes' ? '请选择包含音符的轨道。' : '无法生成变奏。')
    }
  }

  return <section className="overflow-hidden rounded-2xl border border-violet-200 bg-white shadow-sm" aria-labelledby="variations-title">
    <input className="hidden" ref={file} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" aria-label="上传旋律 MIDI" onChange={event => void importFile(event.target.files?.[0])} />
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-100 bg-violet-50/70 p-4">
      <div><h2 id="variations-title" className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} className="text-violet-600" />可播放变奏</h2>
        <p className="mt-1 text-[10px] text-slate-500">原始旋律保持不变，可生成并试听移调、摇摆和节奏简化版本。</p></div>
      <button className="tool" onClick={() => file.current?.click()}><Upload size={14} />上传旋律 MIDI</button>
    </div>
    <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[11px] font-medium text-slate-600">旋律轨
            <select aria-label="旋律轨道" className="ml-2 max-w-64 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs" value={trackIndex}
              onChange={event => { const index = Number(event.target.value); setTrackIndex(index); setVariations([]); setSelected('original'); setWarning(''); stop() }}>
              {original.tracks.map((track, index) => <option key={`${track.name}-${index}`} value={index}>{track.name}（{track.notes.length} 个音符）{track.is_drum ? ' · 鼓轨' : ''}</option>)}
            </select>
          </label>
          <span className="text-[10px] text-slate-400">{original.title} · {totalNotes} 个音符 · {original.tempo_bpm} BPM</span>
        </div>
        <PianoPreview score={activeScore} trackIndex={trackIndex} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] text-slate-500"><b className="text-slate-700">{activeName}</b> · {selectedTrack?.name} · {selectedTrack?.notes.length ?? 0} 个音符</p>
          <div className="flex gap-2">
            <button className="tool" aria-label={playing ? '暂停试听旋律' : '试听旋律'} onClick={() => playing ? stop() : void play()}>{playing ? <Pause size={13} /> : <Play size={13} />} {playing ? '暂停' : '试听'}</button>
            <button className="tool" aria-label={`下载 ${activeName} MIDI`} onClick={() => downloadMidi(activeScore, `${activeScore.title.replace(/[^\p{L}\p{N}_-]+/gu, '-')}.mid`)}><Download size={13} />下载 MIDI</button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="选择原版或变奏">
          <button type="button" aria-pressed={selected === 'original'} onClick={() => { setSelected('original'); stop() }} className={`rounded-lg border px-3 py-2 text-left text-xs ${selected === 'original' ? 'border-violet-400 bg-violet-50 text-violet-800' : 'border-slate-200 text-slate-600'}`}>
            <b className="block">原版</b><span className="text-[10px]">原始旋律保持不变</span>
          </button>
          {variations.map(variation => {
            const label = variationLabel(variation.id, generatedSettings.transpose, generatedSettings.swing, generatedSettings.simplifyGrid)
            return <button key={variation.id} type="button" aria-pressed={selected === variation.id} onClick={() => { setSelected(variation.id); stop() }} className={`rounded-lg border px-3 py-2 text-left text-xs ${selected === variation.id ? 'border-violet-400 bg-violet-50 text-violet-800' : 'border-slate-200 text-slate-600'}`}>
              <b className="block">{label.name}</b><span className="text-[10px]">{label.change}</span>
            </button>
          })}
        </div>
      </div>
      <div className="space-y-3 rounded-xl bg-slate-50 p-3">
        <h3 className="text-xs font-semibold">变奏设置</h3>
        <label className="block text-[11px] text-slate-600">移调 <b className="float-right">{transpose > 0 ? '+' : ''}{transpose} 半音</b>
          <input aria-label="变奏移调半音数" className="mt-2 w-full accent-violet-600" type="range" min="-12" max="12" step="1" value={transpose} onChange={event => setTranspose(Number(event.target.value))} />
        </label>
        <label className="block text-[11px] text-slate-600">摇摆节奏 <b className="float-right">{swing}%</b>
          <input aria-label="摇摆节奏幅度" className="mt-2 w-full accent-violet-600" type="range" min="50" max="75" step="1" value={swing} onChange={event => setSwing(Number(event.target.value))} />
          <span className="text-[9px] text-slate-400">将弱拍上的八分音符稍微后移。</span>
        </label>
        <label className="block text-[11px] text-slate-600">节奏简化
          <select aria-label="节奏简化网格" className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs" value={simplifyGrid} onChange={event => setSimplifyGrid(Number(event.target.value))}>
            <option value="0.25">轻度 · 1/16 网格</option><option value="0.5">适中 · 1/8 网格</option><option value="1">强力 · 1/4 网格</option>
          </select>
        </label>
        <button type="button" onClick={generate} className="w-full rounded-lg bg-violet-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-violet-700"><Sparkles className="mr-1 inline" size={14} />生成变奏</button>
        {error && <p role="alert" className="rounded bg-red-50 p-2 text-[10px] text-red-700">{error}</p>}
        {warning && <p role="status" className="rounded bg-amber-50 p-2 text-[10px] text-amber-800">{warning}</p>}
        <p className="flex items-center gap-1 text-[9px] leading-relaxed text-slate-400"><FileMusic size={12} />在浏览器本地合成音频并导出 MIDI，不会上传到服务器。</p>
      </div>
    </div>
  </section>
})

export default VariationsPanel
