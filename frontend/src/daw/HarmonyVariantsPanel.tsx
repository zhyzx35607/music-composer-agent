import { useEffect, useState } from 'react'
import { Check, Headphones, Music2, Sparkles } from 'lucide-react'
import { generateHarmonyVariants, type HarmonyVariant } from './harmonyVariants'
import type { Note, Score } from './score'

interface Props {
  score: Score
  sourceTrackIndex: number
  startBeat: number
  endBeat: number
  onPreview: (notes: Note[]) => void
  onApply: (variant: HarmonyVariant) => void
}

interface GeneratedVariants {
  contextKey: string
  variants: HarmonyVariant[]
}

const VARIANT_LABELS: Record<string, string> = {
  'lower-third': '下方三度',
  'lower-sixth': '下方六度',
  'upper-third': '上方三度',
}

function variantLabel(variant: HarmonyVariant) {
  return VARIANT_LABELS[variant.id] ?? '和声方案'
}

export default function HarmonyVariantsPanel({
  score,
  sourceTrackIndex,
  startBeat,
  endBeat,
  onPreview,
  onApply,
}: Props) {
  const sourceTrack = score.tracks[sourceTrackIndex]
  const contextKey = JSON.stringify([
    sourceTrackIndex,
    startBeat,
    endBeat,
    score.key,
    score.time_signature,
    score.tempo_bpm,
    score.total_beats,
    sourceTrack,
  ])
  const [generated, setGenerated] = useState<GeneratedVariants | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    setGenerated(null)
    setSelectedId(null)
    setError('')
  }, [contextKey])

  const currentVariants = generated?.contextKey === contextKey ? generated.variants : []
  const selectedVariant = currentVariants.find(variant => variant.id === selectedId)
  const hasNotesInRange = sourceTrack?.notes.some(note => note.start >= startBeat && note.start < endBeat)
  const validRange = Number.isFinite(startBeat) && Number.isFinite(endBeat)
    && startBeat >= 0 && endBeat > startBeat && endBeat <= score.total_beats
  const canGenerate = Boolean(sourceTrack && !sourceTrack.is_drum && hasNotesInRange && validRange)

  const generate = () => {
    if (!canGenerate) return
    try {
      const variants = generateHarmonyVariants(score, sourceTrackIndex, startBeat, endBeat).slice(0, 3)
      setGenerated({ contextKey, variants })
      setSelectedId(variants[0]?.id ?? null)
      setError(variants.length ? '' : '当前范围没有可生成的和声方案。')
    } catch {
      setGenerated(null)
      setSelectedId(null)
      setError('无法生成和声方案，请检查所选轨道和范围。')
    }
  }

  const preview = (notes: Note[]) => {
    try {
      onPreview(notes)
      setError('')
    } catch {
      setError('无法试听此方案。')
    }
  }

  const apply = (variant: HarmonyVariant) => {
    try {
      onApply(variant)
      setGenerated(null)
      setSelectedId(null)
      setError('')
    } catch {
      setError('无法应用此方案，请重新生成后重试。')
    }
  }

  return <section data-testid="harmony-variants-panel" className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm" aria-labelledby="harmony-variants-heading">
    <div>
      <h2 id="harmony-variants-heading" className="flex items-center gap-2 text-sm font-semibold">
        <Sparkles size={16} className="text-violet-700" />和声变体
      </h2>
      <p className="mt-1 text-xs leading-5 text-slate-500">
        为{sourceTrack ? `“${sourceTrack.name}”` : '所选轨道'}生成最多 3 个方案。生成和试听不会修改作品，应用后才会写入。
      </p>
    </div>

    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        data-testid="harmony-variants-generate"
        onClick={generate}
        disabled={!canGenerate}
        className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Music2 size={14} />生成方案
      </button>
      {!canGenerate && <span className="text-[11px] text-slate-500">
        {!sourceTrack ? '找不到所选轨道。' : sourceTrack.is_drum ? '请选择有音高的轨道。' : !validRange ? '当前拍点范围无效。' : '所选范围内没有音符。'}
      </span>}
    </div>

    {currentVariants.length > 0 && <fieldset className="mt-4 space-y-2">
      <legend className="mb-2 text-xs font-semibold text-slate-700">选择一个和声方案</legend>
      {currentVariants.map((variant, index) => <article
        key={variant.id}
        className={`rounded-xl border p-3 ${selectedId === variant.id ? 'border-violet-400 bg-violet-50' : 'border-slate-200'}`}
      >
        <div className="flex items-start gap-2">
          <input
            type="radio"
            name="harmony-variant"
            aria-label={`和声方案 ${index + 1}：${variantLabel(variant)}`}
            checked={selectedId === variant.id}
            onChange={() => setSelectedId(variant.id)}
            className="mt-0.5 accent-violet-700"
          />
          <div className="min-w-0 flex-1">
            <h3 className="text-xs font-semibold text-slate-800">{variantLabel(variant)}</h3>
            <p className="mt-1 text-[11px] text-slate-500">{variant.notes.length} 个和声音符</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid={`harmony-variant-preview-${index + 1}`}
                onClick={() => { setSelectedId(variant.id); preview(variant.notes) }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-white"
              >
                <Headphones size={13} />试听
              </button>
              <button
                type="button"
                data-testid={`harmony-variant-apply-${index + 1}`}
                onClick={() => apply(variant)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-800"
              >
                <Check size={13} />应用此方案
              </button>
            </div>
          </div>
        </div>
      </article>)}
    </fieldset>}

    {selectedVariant && <p className="mt-3 text-[11px] text-slate-500" aria-live="polite">
      已选择“{variantLabel(selectedVariant)}”，尚未应用。
    </p>}
    {error && <p role="status" className="mt-3 text-xs text-rose-700">{error}</p>}
  </section>
}
