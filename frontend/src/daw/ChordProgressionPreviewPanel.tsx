import { useState } from 'react'
import { Check, Headphones, Square, X } from 'lucide-react'
import { buildSuggestedChordTrack, type ChordSuggestion } from './chordSuggestions'
import type { ChordAccompanimentStyle } from './accompaniment'
import { measureBeats, type Note, type Score, type Track } from './score'

export interface ChordProgressionPreviewRequest {
  score: Score
  startBeat: number
  endBeat: number
  suggestion: ChordSuggestion
  trackIndex: number
  startBar: number
  endBar: number
  style: ChordAccompanimentStyle
  octave: number
  scoreFingerprint: string
}

export interface ChordProgressionApplyRequest {
  suggestion: ChordSuggestion
  trackIndex: number
  startBar: number
  endBar: number
  style: ChordAccompanimentStyle
  octave: number
  scoreFingerprint: string
}

export type ChordProgressionPreviewBuildRequest = Omit<ChordProgressionPreviewRequest,
  'score' | 'startBeat' | 'endBeat'> & { sourceScore: Score }

export interface ChordProgressionPreviewPanelProps {
  score: Score
  suggestion: ChordSuggestion | null
  trackIndex: number
  startBar: number
  endBar: number
  style: ChordAccompanimentStyle
  octave: number
  scoreFingerprint?: string
  isChordPreviewPlaying: boolean
  disabled?: boolean
  onPreview: (request: ChordProgressionPreviewRequest) => void | Promise<void>
  onStopPreview: () => void
  onDiscard: () => void
  onApply: (request: ChordProgressionApplyRequest) => void | Promise<void>
}

const clipNotes = (notes: Note[], from: number, to: number): Note[] => notes.flatMap(note => {
  const start = Math.max(from, note.start)
  const end = Math.min(to, note.start + note.duration)
  return end > start ? [{ ...note, start, duration: end - start }] : []
})

/** Build an isolated, range-clipped score for audition without mutating the source score. */
export function buildChordProgressionPreview(request: ChordProgressionPreviewBuildRequest) {
  const { sourceScore, suggestion, trackIndex, startBar, endBar, style, octave } = request
  const melody = sourceScore.tracks[trackIndex]
  if (!melody || melody.is_drum || !melody.notes.length) throw new Error('请选择一条有音符的旋律轨。')

  const barBeats = measureBeats(sourceScore.time_signature)
  const totalBars = Math.max(1, Math.ceil(sourceScore.total_beats / barBeats))
  if (!Number.isInteger(startBar) || !Number.isInteger(endBar) || startBar < 1 || endBar < startBar || endBar > totalBars) {
    throw new Error(`请选择第 1 到第 ${totalBars} 小节范围。`)
  }

  const startBeat = (startBar - 1) * barBeats
  const endBeat = Math.min(sourceScore.total_beats, endBar * barBeats)
  const accompaniment = buildSuggestedChordTrack(sourceScore, suggestion, startBar, endBar, style, octave)
  const tracks: Track[] = [
    { ...melody, notes: clipNotes(melody.notes, startBeat, endBeat) },
    { ...accompaniment, notes: clipNotes(accompaniment.notes, startBeat, endBeat) },
  ]
  const previewScore: Score = {
    ...sourceScore,
    tracks,
    total_beats: endBeat,
    duration_seconds: endBeat * 60 / sourceScore.tempo_bpm,
    midi_source: undefined,
  }

  return { score: previewScore, startBeat, endBeat }
}

const fingerprintFor = (score: Score) => JSON.stringify({ title: score.title, key: score.key,
  time_signature: score.time_signature, tempo_bpm: score.tempo_bpm, total_beats: score.total_beats,
  tracks: score.tracks.map(track => ({ name: track.name, is_drum: track.is_drum, notes: track.notes })) })

export default function ChordProgressionPreviewPanel({ score, suggestion, trackIndex, startBar, endBar,
  style, octave, scoreFingerprint = fingerprintFor(score), isChordPreviewPlaying, disabled = false,
  onPreview, onStopPreview, onDiscard, onApply }: ChordProgressionPreviewPanelProps) {
  const [error, setError] = useState('')
  const actionable = Boolean(suggestion) && !disabled
  const request = suggestion ? {
    suggestion, trackIndex, startBar, endBar, style, octave, scoreFingerprint,
  } : null

  const preview = async () => {
    if (!request) return
    try {
      const built = buildChordProgressionPreview({ ...request, sourceScore: score })
      await onPreview({ ...request, ...built })
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法试听和弦建议。')
    }
  }

  const apply = async () => {
    if (!request) return
    try {
      await onApply(request)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法应用和弦建议。')
    }
  }

  const discard = () => {
    if (isChordPreviewPlaying) onStopPreview()
    setError('')
    onDiscard()
  }

  return <section aria-label="和弦进行试听" className="rounded-xl border border-violet-200 bg-violet-50/50 p-3">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="text-xs font-semibold text-slate-800">试听与应用</h3>
        {suggestion ? <>
          <p className="mt-1 text-[11px] text-slate-600">{suggestion.name} · 第 {startBar}–{endBar} 小节 · {suggestion.fit > 0 ? `${Math.round(suggestion.fit * 100)}% 旋律契合` : '暂无旋律契合度'}</p>
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="建议和弦进行">
            {suggestion.chords.map((chord, index) => <span key={`${index}-${chord}`} className="rounded-md border border-violet-200 bg-white px-2 py-1 text-[11px] font-semibold text-violet-900">
              {startBar + index} · {chord}
            </span>)}
          </div>
        </> : <p className="mt-1 text-[11px] text-slate-500">生成并选择一个方案后，可先试听，再单独决定是否应用。</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {isChordPreviewPlaying
          ? <button type="button" data-testid="chord-progression-preview-stop" onClick={onStopPreview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <Square size={13} />结束试听
          </button>
          : <button type="button" data-testid="chord-progression-preview-play" onClick={() => void preview()} disabled={!actionable}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-white px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50">
            <Headphones size={13} />试听建议
          </button>}
        <button type="button" data-testid="chord-progression-preview-apply" onClick={() => void apply()} disabled={!actionable}
          className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50">
          <Check size={13} />应用为伴奏轨
        </button>
        {suggestion && <button type="button" data-testid="chord-progression-preview-discard" onClick={discard}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
          <X size={13} />放弃建议
        </button>}
      </div>
    </div>
    <p className="mt-2 text-[10px] leading-4 text-slate-500">试听与放弃建议都不会改动原曲；试听只播放所选旋律与临时和弦片段，只有点击“应用为伴奏轨”才会写入作品。</p>
    {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
  </section>
}
