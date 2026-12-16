import { useEffect, useMemo, useState } from 'react'
import { Check, Headphones, Music2, Sparkles } from 'lucide-react'
import { CHORD_KEYS, type ChordAccompanimentStyle } from './accompaniment'
import { generateChordSuggestions, type ChordSuggestion } from './chordSuggestions'
import { measureBeats, type Score } from './score'

type Props = {
  score: Score
  onPreview: (suggestion: ChordSuggestion, trackIndex: number, startBar: number,
    endBar: number, style: ChordAccompanimentStyle, octave: number, scoreFingerprint: string) => void
  onSave: (suggestion: ChordSuggestion, trackIndex: number, startBar: number,
    endBar: number, style: ChordAccompanimentStyle, octave: number, scoreFingerprint: string) => void
}

type SuggestionContext = { scoreFingerprint: string; trackIndex: number; key: string; startBar: number; endBar: number }

const sameContext = (left: SuggestionContext | null, right: SuggestionContext) => left !== null
  && left.scoreFingerprint === right.scoreFingerprint && left.trackIndex === right.trackIndex
  && left.key === right.key && left.startBar === right.startBar && left.endBar === right.endBar

const firstMelodyTrack = (score: Score) => score.tracks.findIndex(track => !track.is_drum && track.notes.length > 0)

export default function ChordSuggestionsPanel({ score, onPreview, onSave }: Props) {
  const bars = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
  const melodyTracks = useMemo(() => score.tracks.flatMap((track, index) =>
    !track.is_drum && track.notes.length ? [{ track, index }] : []), [score.tracks])
  const scoreFingerprint = JSON.stringify({ title: score.title, key: score.key,
    time_signature: score.time_signature, total_beats: score.total_beats,
    tracks: score.tracks.map(track => ({ name: track.name, is_drum: track.is_drum, notes: track.notes })) })
  const [trackIndex, setTrackIndex] = useState(() => firstMelodyTrack(score))
  const [key, setKey] = useState(() => CHORD_KEYS.find(item => item.key.toLowerCase() === score.key.toLowerCase())?.key ?? '')
  const [startBar, setStartBar] = useState(1)
  const [endBar, setEndBar] = useState(Math.min(4, bars))
  const [style, setStyle] = useState<ChordAccompanimentStyle>('block')
  const [octave, setOctave] = useState(4)
  const [suggestions, setSuggestions] = useState<ChordSuggestion[]>([])
  const [suggestionContext, setSuggestionContext] = useState<SuggestionContext | null>(null)
  const [selected, setSelected] = useState(0)
  const [error, setError] = useState('')
  const currentContext = { scoreFingerprint, trackIndex, key, startBar, endBar }
  const currentSuggestions = sameContext(suggestionContext, currentContext) ? suggestions : []

  useEffect(() => {
    if (!melodyTracks.some(item => item.index === trackIndex)) setTrackIndex(melodyTracks[0]?.index ?? -1)
  }, [melodyTracks, trackIndex])
  useEffect(() => {
    setSuggestions([])
    setSelected(0)
    setError('')
  }, [scoreFingerprint])
  useEffect(() => {
    setStartBar(1)
    setEndBar(Math.min(4, bars))
    setSuggestions([])
    setSelected(0)
    setError('')
  }, [bars])
  useEffect(() => {
    setKey(CHORD_KEYS.find(item => item.key.toLowerCase() === score.key.toLowerCase())?.key ?? '')
  }, [score.key])

  const clearSuggestions = () => { setSuggestions([]); setSuggestionContext(null); setSelected(0); setError('') }
  const generate = () => {
    try {
      const result = generateChordSuggestions(score, trackIndex, key, startBar, endBar)
      setSuggestions(result)
      setSuggestionContext(currentContext)
      setSelected(0)
      setError('')
    } catch (cause) {
      setSuggestions([])
      setSuggestionContext(null)
      setError(cause instanceof Error ? cause.message : '无法生成和弦建议。')
    }
  }
  const useSuggestion = (action: 'preview' | 'save') => {
    if (!sameContext(suggestionContext, currentContext)) {
      clearSuggestions()
      setError('作品或建议条件已变化，请重新生成和弦建议。')
      return
    }
    const suggestion = currentSuggestions[selected]
    if (!suggestion) return
    const callback = action === 'preview' ? onPreview : onSave
    callback(suggestion, trackIndex, startBar, endBar, style, octave, scoreFingerprint)
  }
  const inputClass = 'mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900'

  return <section className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5" aria-label="和弦建议">
    <div>
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} className="text-violet-700" />为旋律生成和弦建议</h2>
      <p className="mt-1 text-xs leading-5 text-slate-500">选择旋律轨、小节范围和调性，生成不同走向的和弦；试听不会改动作品，应用后会写入可编辑的独立钢琴伴奏轨。</p>
    </div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <label className="block text-xs font-medium text-slate-600">旋律轨道
        <select aria-label="建议旋律轨道" value={trackIndex} onChange={event => { setTrackIndex(Number(event.target.value)); clearSuggestions() }} className={inputClass}>
          {melodyTracks.length ? melodyTracks.map(({ track, index }) => <option key={index} value={index}>{track.name}</option>)
            : <option value={-1}>没有可用的旋律轨</option>}
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-600">调性
        <select aria-label="建议调性" value={key} onChange={event => { setKey(event.target.value); clearSuggestions() }} className={inputClass}>
          <option value="">请选择调性</option>
          {CHORD_KEYS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs font-medium text-slate-600">起始小节
          <input aria-label="建议起始小节" type="number" min={1} max={bars} step={1} value={startBar}
            onChange={event => { const value = Number(event.target.value); setStartBar(value); if (value > endBar) setEndBar(value); clearSuggestions() }} className={inputClass} />
        </label>
        <label className="block text-xs font-medium text-slate-600">结束小节
          <input aria-label="建议结束小节" type="number" min={1} max={bars} step={1} value={endBar}
            onChange={event => { const value = Number(event.target.value); setEndBar(value); if (value < startBar) setStartBar(value); clearSuggestions() }} className={inputClass} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs font-medium text-slate-600">和弦节奏
          <select aria-label="建议伴奏节奏型" value={style} onChange={event => setStyle(event.target.value as ChordAccompanimentStyle)} className={inputClass}>
            <option value="block">柱式</option><option value="broken">分解</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-slate-600">伴奏音区
          <select aria-label="建议伴奏音区" value={octave} onChange={event => setOctave(Number(event.target.value))} className={inputClass}>
            {[2, 3, 4, 5].map(value => <option key={value} value={value}>C{value}</option>)}
          </select>
        </label>
      </div>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" onClick={generate} disabled={!melodyTracks.length || !key}
        className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50">
        <Music2 size={14} />生成和弦建议
      </button>
      <span className="text-[11px] text-slate-500">{key ? `作品共 ${bars} 小节；按旋律音符时值匹配和弦音并推荐 4 种走向。` : '作品调性无法识别，请先明确选择建议调性。'}</span>
    </div>
    {currentSuggestions.length > 0 && <fieldset className="mt-4">
      <legend className="mb-2 text-xs font-semibold text-slate-700">选择一个方案（{startBar}–{endBar} 小节）</legend>
      <div className="grid gap-2 lg:grid-cols-2">
        {currentSuggestions.map((suggestion, index) => <label key={`${suggestion.name}-${suggestion.chords.join('-')}`}
          className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${selected === index ? 'border-violet-400 bg-violet-50' : 'border-slate-200 hover:bg-slate-50'}`}>
          <input type="radio" name="chord-suggestion" aria-label={`和弦方案 ${index + 1}`} checked={selected === index}
            onChange={() => setSelected(index)} className="mt-0.5 accent-violet-700" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800">
              <span>{suggestion.name} · {suggestion.romanNumerals.join(' – ')}</span>
              <span className="shrink-0 text-[10px] font-medium text-violet-700">旋律匹配 {Math.round(suggestion.fit * 100)}%</span>
            </span>
            <span className="mt-1 block break-words text-sm font-semibold tracking-wide text-slate-700">{suggestion.chords.join('  ·  ')}</span>
          </span>
        </label>)}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => useSuggestion('preview')} className="inline-flex items-center gap-2 rounded-lg border border-violet-200 px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-50">
          <Headphones size={14} />试听建议
        </button>
        <button type="button" onClick={() => useSuggestion('save')} className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-800">
          <Check size={14} />应用为伴奏轨
        </button>
      </div>
    </fieldset>}
    {error && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}
  </section>
}
