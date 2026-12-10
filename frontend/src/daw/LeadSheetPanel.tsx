import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Pause, Play, Printer, Square } from 'lucide-react'
import { Synth } from './synth'
import { buildLeadSheet, LEAD_SHEET_KEYS, leadSheetFilename, leadSheetMusicXml, leadSheetSvg, normalizeLeadSheetKey } from './leadSheet'
import type { Score } from './score'

interface Props {
  score: Score
  onPlaybackStart?: () => void
}

function saveFile(content: string, type: string, filename: string) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(new Blob([content], { type }))
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function parseSections(value: string) {
  return Object.fromEntries(value.split('\n').flatMap(line => {
    const match = /^(\d+)\s*:\s*(.+)$/.exec(line.trim())
    return match ? [[Number(match[1]), match[2].trim()]] : []
  }))
}

export default function LeadSheetPanel(props: Props) {
  const { score } = props
  if (!score.tracks.some(track => !track.is_drum && track.notes.length > 0)) {
    return <section className='overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm' aria-labelledby='lead-sheet-title'>
      <div className='border-b p-4'><h2 id='lead-sheet-title' className='text-sm font-semibold'>旋律谱</h2><p className='mt-1 text-[10px] text-slate-500'>{score.title} · {score.tempo_bpm} BPM · {score.time_signature}</p></div>
      <p className='p-4 text-sm text-slate-500'>当前作品没有可记谱的旋律音符。</p>
    </section>
  }
  return <LeadSheetEditor {...props} />
}

function LeadSheetEditor({ score, onPlaybackStart }: Props) {
  const firstMelody = Math.max(0, score.tracks.findIndex(track => !track.is_drum && track.notes.length > 0))
  const [trackIndex, setTrackIndex] = useState(firstMelody)
  const [key, setKey] = useState(() => normalizeLeadSheetKey(score.key))
  const [composer, setComposer] = useState('')
  const [sectionText, setSectionText] = useState('')
  const [quantize, setQuantize] = useState<4 | 8 | 16 | 32>(16)
  const [beat, setBeat] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState('')
  const synth = useRef<Synth | null>(null)
  const previousKey = useRef(score.key)
  const previousTitle = useRef(score.title)
  const sheet = useMemo(() => buildLeadSheet(score, trackIndex, {
    key, composer, quantize, sections: parseSections(sectionText),
  }), [score, trackIndex, key, composer, quantize, sectionText])
  const activeMeasure = Math.min(sheet.measures.length, Math.floor(beat / sheet.barBeats) + 1)
  const muted = useMemo(() => new Set(score.tracks.map((_, index) => index).filter(index => index !== trackIndex)), [score.tracks, trackIndex])

  const stop = (reset = false) => {
    synth.current?.dispose()
    synth.current = null
    setPlaying(false)
    if (reset) setBeat(0)
  }
  const play = async (from = beat) => {
    stop()
    try {
      onPlaybackStart?.()
      const instance = new Synth()
      synth.current = instance
      await instance.play(score, from, muted)
      setPlaying(true)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法播放旋律谱，请检查音频设备后重试。')
    }
  }

  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => {
      const position = synth.current?.position() ?? 0
      setBeat(position)
      if (position >= score.total_beats) stop(true)
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, score.total_beats])
  useEffect(() => {
    stop(true)
    setTrackIndex(Math.max(0, score.tracks.findIndex(track => !track.is_drum && track.notes.length > 0)))
    if (previousKey.current !== score.key) setKey(normalizeLeadSheetKey(score.key))
    if (previousTitle.current !== score.title) {
      setComposer('')
      setSectionText('')
    }
    previousKey.current = score.key
    previousTitle.current = score.title
    return () => { synth.current?.dispose() }
  }, [score])

  return <section className='overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm' aria-labelledby='lead-sheet-title'>
    <div className='flex flex-wrap items-center justify-between gap-3 border-b p-4'>
      <div><h2 id='lead-sheet-title' className='text-sm font-semibold'>旋律谱</h2><p className='mt-1 text-[10px] text-slate-500'>{score.title} · {score.tempo_bpm} BPM · {score.time_signature}</p></div>
      <div className='flex flex-wrap gap-2'>
        <button className='tool' onClick={() => saveFile(leadSheetMusicXml(sheet), 'application/vnd.recordare.musicxml+xml', leadSheetFilename(sheet, 'musicxml'))}><Download size={13} />导出 MusicXML</button>
        <button className='tool' onClick={() => saveFile(leadSheetSvg(sheet), 'image/svg+xml', leadSheetFilename(sheet, 'svg'))}><Printer size={13} />可打印 SVG</button>
      </div>
    </div>
    <div className='grid gap-3 border-b p-4 sm:grid-cols-2 lg:grid-cols-4'>
      <label className='text-[10px] text-slate-500'>旋律轨
        <select aria-label='旋律谱旋律轨' className='mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs' value={trackIndex}
          onChange={event => { stop(true); setTrackIndex(Number(event.target.value)) }}>
          {score.tracks.map((track, index) => <option key={index} value={index} disabled={track.is_drum || !track.notes.length}>{track.name}</option>)}
        </select>
      </label>
      <label className='text-[10px] text-slate-500'>调号
        <select aria-label='旋律谱调号' className='mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs' value={key} onChange={event => setKey(event.target.value)}>
          {(LEAD_SHEET_KEYS.includes(key) ? LEAD_SHEET_KEYS : [key, ...LEAD_SHEET_KEYS]).map(value => <option key={value} value={value}>{value.replace(' major', ' 大调').replace(' minor', ' 小调')}</option>)}
        </select>
      </label>
      <label className='text-[10px] text-slate-500'>作曲者
        <input aria-label='旋律谱作曲者' className='mt-1 block w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs' value={composer} onChange={event => setComposer(event.target.value)} placeholder='作品信息' />
      </label>
      <label className='text-[10px] text-slate-500'>记谱网格
        <select aria-label='旋律谱量化' className='mt-1 block w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs' value={quantize} onChange={event => setQuantize(Number(event.target.value) as 4 | 8 | 16 | 32)}>
          <option value='4'>四分音符</option><option value='8'>八分音符</option><option value='16'>十六分音符</option><option value='32'>三十二分音符</option>
        </select>
      </label>
      <label className='text-[10px] text-slate-500 sm:col-span-2 lg:col-span-4'>段落标记
        <textarea aria-label='旋律谱段落标记' rows={2} value={sectionText} onChange={event => setSectionText(event.target.value)}
          placeholder={'1: 前奏\n5: 副歌'} className='mt-1 block w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs' />
      </label>
    </div>
    <div className='flex flex-wrap items-center gap-2 border-b bg-slate-50 p-3'>
      <button aria-label={playing ? '暂停播放旋律谱' : '播放旋律谱'} className='rounded-full bg-violet-600 p-2 text-white' onClick={() => playing
        ? (() => { const position = synth.current?.position() ?? beat; setBeat(position); stop() })()
        : void play()}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
      <button aria-label='停止播放旋律谱' className='rounded-full border p-2 text-slate-600' onClick={() => stop(true)}><Square size={13} /></button>
      <label className='flex min-w-48 flex-1 items-center gap-2 text-[10px] text-slate-500'><span>第 {activeMeasure} / {sheet.measures.length} 小节</span>
        <input aria-label='旋律谱播放位置' className='min-w-16 flex-1 accent-violet-600' type='range' min='1' max={sheet.measures.length} step='1' value={activeMeasure}
          onChange={event => { const measure = Number(event.target.value); const position = (measure - 1) * sheet.barBeats; setBeat(position); if (playing) void play(position) }} />
      </label>
    </div>
    <div className='overflow-x-auto bg-slate-50 p-3' dangerouslySetInnerHTML={{ __html: leadSheetSvg(sheet, activeMeasure) }} />
    {error && <p role='alert' className='border-t border-red-100 bg-red-50 p-2 text-xs text-red-700'>{error}</p>}
  </section>
}
