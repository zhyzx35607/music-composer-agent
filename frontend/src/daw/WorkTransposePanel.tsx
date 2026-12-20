import { useEffect, useMemo, useState } from 'react'
import { Check, Headphones, RotateCcw } from 'lucide-react'
import { CHORD_KEYS, CHORD_TRACK_NAME } from './accompaniment'
import { getKeyTransposeSemitones, isDrumTrack, normalizeKey, transposeKey, transposeScore } from './rangeTranspose'
import type { Score } from './score'

type Props = {
  score: Score
  trackIndex: number
  onPreview: (score: Score) => void
  onCancelPreview: () => void
  onApply: (score: Score, semitones: number, syncHarmony: boolean) => void
}

const keyLabel = (key: string) => {
  try {
    const normalized = normalizeKey(key)
    return CHORD_KEYS.find(item => item.key === normalized)?.label ?? normalized
  } catch {
    return key
  }
}
const keyMode = (key: string) => /\sminor$/i.test(key)
const keyForShift = (key: string, semitones: number) => {
  try {
    return transposeKey(key, semitones)
  } catch {
    return key
  }
}
const clampSemitones = (semitones: number) => Math.max(-127, Math.min(127, semitones))

export default function WorkTransposePanel({ score, trackIndex, onPreview, onCancelPreview, onApply }: Props) {
  const melodyTracks = useMemo(() => score.tracks.flatMap((track, index) =>
    isDrumTrack(track) || track.name === CHORD_TRACK_NAME ? [] : [{ track, index }]), [score.tracks])
  const normalizedSourceKey = (() => {
    try {
      return normalizeKey(score.key)
    } catch {
      return null
    }
  })()
  const availableKeys = useMemo(() => CHORD_KEYS.filter(item => item.minor === keyMode(normalizedSourceKey ?? score.key)), [normalizedSourceKey, score.key])
  const sourceKey = normalizedSourceKey
  const [scope, setScope] = useState<'all' | 'track'>('track')
  const [method, setMethod] = useState<'semitones' | 'key'>('semitones')
  const [semitones, setSemitones] = useState(1)
  const [targetKey, setTargetKey] = useState<string>(() => availableKeys.find(item => item.key === normalizedSourceKey)?.key ?? availableKeys[0]?.key ?? 'C major')
  const [previewedScore, setPreviewedScore] = useState<Score | null>(null)
  const selectedTrack = melodyTracks.find(item => item.index === trackIndex)

  useEffect(() => {
    setTargetKey(availableKeys.find(item => item.key === normalizedSourceKey)?.key ?? availableKeys[0]?.key ?? 'C major')
  }, [availableKeys, normalizedSourceKey])

  const candidate = useMemo(() => {
    if (!melodyTracks.length) return { score: null, semitones: 0, outOfRange: [], error: null as string | null }
    if (scope === 'track' && !selectedTrack) {
      return { score: null, semitones: 0, outOfRange: [], error: '请先在钢琴卷帘选择一条可移调的旋律轨。' }
    }
    try {
      if (!sourceKey) throw new Error(`无法识别调性“${score.key}”，请先选择标准大调或小调。`)
      const amount = method === 'key' ? getKeyTransposeSemitones(score.key, targetKey) : semitones
      if (!Number.isInteger(amount)) throw new Error('请输入整数半音。')
      const result = transposeScore(score, amount, scope === 'all' ? null : trackIndex,
        method === 'key' ? targetKey : undefined, { syncHarmony: scope === 'all' })
      return { score: result.score, semitones: amount, outOfRange: result.outOfRange, error: null }
    } catch (cause) {
      return { score: null, semitones: 0, outOfRange: [], error: cause instanceof Error ? cause.message : '无法计算转调结果。' }
    }
  }, [score, sourceKey, melodyTracks.length, method, targetKey, semitones, scope, trackIndex, selectedTrack])

  useEffect(() => {
    if (previewedScore && previewedScore !== candidate.score) {
      setPreviewedScore(null)
      onCancelPreview()
    }
  }, [candidate.score, onCancelPreview, previewedScore])

  const targetKeyForDisplay = method === 'key' ? targetKey : keyForShift(score.key, candidate.semitones)
  const inputClass = 'w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-violet-400'
  const hasPreview = Boolean(candidate.score && previewedScore === candidate.score)
  const cancelPreview = () => {
    setPreviewedScore(null)
    onCancelPreview()
  }
  const restoreOriginalPitch = () => {
    setMethod('semitones')
    setSemitones(0)
  }

  return <section className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm" aria-labelledby="work-transpose-title" data-testid="work-transpose-panel">
    <div className="mb-4">
      <h2 id="work-transpose-title" className="text-sm font-semibold">作品转调</h2>
      <p className="mt-1 text-[11px] text-slate-500">先试听结果，再确认应用。整部作品模式会同步转调调性、和弦进行和已有钢琴和弦轨；当前旋律轨模式只移调所选轨。鼓轨保持不变。</p>
    </div>

    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      <label className="text-xs text-slate-600">转调范围
        <select aria-label="转调范围" className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-2 py-2" value={scope}
          onChange={event => setScope(event.target.value as 'all' | 'track')}>
          <option value="all">整部作品（全部旋律轨）</option>
          <option value="track" disabled={!selectedTrack}>当前选中旋律轨</option>
        </select>
      </label>
      {scope === 'track' && <p className="self-end rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="transpose-selected-track">
        当前选中轨：{selectedTrack?.track.name ?? '无可移调的旋律轨'}
      </p>}
      <label className="text-xs text-slate-600">转调方式
        <select aria-label="转调方式" className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-2 py-2" value={method}
          onChange={event => setMethod(event.target.value as 'semitones' | 'key')}>
          <option value="semitones">按半音调整</option>
          <option value="key">转到目标调</option>
        </select>
      </label>
      {method === 'key' ? <label className="text-xs text-slate-600">目标调
        <select aria-label="目标调" className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-2 py-2" value={targetKey} onChange={event => setTargetKey(event.target.value)}>
          {availableKeys.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label> : <div>
        <label className="text-xs text-slate-600">调整半音
          <input aria-label="转调半音数" className={`${inputClass} ml-2`} type="number" min="-127" max="127" step="1" value={semitones}
            onChange={event => setSemitones(Number(event.target.value))} />
        </label>
        <div className="mt-2 flex gap-2">
          <button type="button" className="tool" aria-label="降低一个半音" onClick={() => setSemitones(value => clampSemitones(value - 1))}>−1 半音</button>
          <button type="button" className="tool" aria-label="升高一个半音" onClick={() => setSemitones(value => clampSemitones(value + 1))}>+1 半音</button>
        </div>
      </div>}
      <button type="button" className="tool self-end" onClick={restoreOriginalPitch}>恢复原音高</button>
    </div>

    <p className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-xs font-medium text-violet-900" data-testid="transpose-key-summary">
      原调：{keyLabel(score.key)} · 目标调：{keyLabel(targetKeyForDisplay)}
    </p>
    {!melodyTracks.length && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">作品中没有可转调的旋律轨。</p>}
    {candidate.error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-700">{candidate.error}</p>}
    {candidate.outOfRange.length > 0 && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-700">转调后有 {candidate.outOfRange.length} 个音符超出 MIDI 音高范围 0–127，无法试听或应用。</p>}
    <div className="mt-3 flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
      <button type="button" className="tool" disabled={!candidate.score} onClick={() => {
        if (!candidate.score) return
        setPreviewedScore(candidate.score)
        onPreview(candidate.score)
      }}><Headphones size={14} />试听转调结果</button>
      <button type="button" className="tool" disabled={!hasPreview} onClick={cancelPreview}><RotateCcw size={14} />撤销预览</button>
      <button type="button" className="tool" disabled={!hasPreview || !candidate.score} onClick={() => {
        if (!candidate.score) return
        setPreviewedScore(null)
        onApply(candidate.score, candidate.semitones, scope === 'all')
      }}><Check size={14} />确认并应用转调</button>
    </div>
  </section>
}
