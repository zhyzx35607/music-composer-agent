import { useEffect, useState } from 'react'
import { FolderOpen, Save, Trash2 } from 'lucide-react'
import { deleteDraft, listDrafts, loadDraft, saveDraft, type WorkstationDraft } from './drafts'
import type { Score } from './score'

type DraftParameters = WorkstationDraft['parameters']

export default function DraftsPanel({ score, parameters, onOpenDraft, onNotify }: {
  score: Score
  parameters: DraftParameters
  onOpenDraft: (draft: WorkstationDraft) => void
  onNotify: (message: string) => void
}) {
  const [drafts, setDrafts] = useState<WorkstationDraft[]>([])
  const [title, setTitle] = useState(score.title)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { setTitle(score.title) }, [score.title])

  const refreshDrafts = async () => {
    try {
      const values = await listDrafts()
      setDrafts(values)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取草稿列表。')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void refreshDrafts() }, [])

  const createDraft = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    try {
      const draftTitle = title.trim() || score.title || '未命名草稿'
      await saveDraft({ title: draftTitle, score: structuredClone(score), parameters: structuredClone(parameters) })
      await refreshDrafts()
      onNotify(`草稿“${draftTitle}”已另存；原“保存作品”内容不变`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法保存草稿。')
    } finally {
      setBusy(false)
    }
  }

  const openDraft = async (id: string) => {
    setBusy(true)
    try {
      const draft = await loadDraft(id)
      if (!draft) throw new Error('草稿不存在或已被删除。')
      onOpenDraft(draft)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法打开草稿。')
      await refreshDrafts()
    } finally {
      setBusy(false)
    }
  }

  const removeDraft = async (draft: WorkstationDraft) => {
    setBusy(true)
    try {
      await deleteDraft(draft.id)
      await refreshDrafts()
      onNotify(`草稿“${draft.title}”已删除`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法删除草稿。')
    } finally {
      setBusy(false)
    }
  }

  return <section className="rounded-2xl border border-violet-200 bg-violet-50/60 p-4 shadow-sm" aria-labelledby="drafts-heading">
    <div className="mb-3">
      <h2 id="drafts-heading" className="text-sm font-semibold text-slate-800">独立草稿</h2>
      <p className="mt-1 text-xs text-slate-600">另存多个命名草稿，包含乐谱、和弦、编曲与混音；不会覆盖“保存作品”，空白乐谱也可保存。打开后可继续试听段落、导出整曲或单段 MIDI。</p>
    </div>
    <form className="flex flex-wrap items-end gap-2" onSubmit={event => void createDraft(event)}>
      <label className="grid min-w-48 flex-1 gap-1 text-xs font-medium text-slate-600">草稿名称
        <input aria-label="草稿名称" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={title}
          maxLength={140} onChange={event => setTitle(event.target.value)} placeholder="输入草稿名称" />
      </label>
      <button type="submit" className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-60" disabled={busy}>
        <Save className="mr-1 inline" size={14} />另存为草稿
      </button>
    </form>
    {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
    {loading ? <p role="status" className="mt-3 text-xs text-slate-500">正在读取草稿…</p>
      : drafts.length ? <ul className="mt-3 divide-y divide-violet-100 rounded-lg border border-violet-100 bg-white">
        {drafts.map(draft => <li key={draft.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-slate-800">{draft.title}</p>
            <p className="mt-0.5 text-[10px] text-slate-500">保存于 {Number.isNaN(Date.parse(draft.savedAt)) ? draft.savedAt : new Date(draft.savedAt).toLocaleString('zh-CN')}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" className="tool" disabled={busy} onClick={() => void openDraft(draft.id)}><FolderOpen size={14} />重新打开</button>
            <button type="button" className="tool text-rose-700" aria-label={`删除草稿 ${draft.title}`} disabled={busy}
              onClick={() => void removeDraft(draft)}><Trash2 size={14} />删除</button>
          </div>
        </li>)}
      </ul> : <p role="status" className="mt-3 rounded-lg border border-dashed border-violet-200 bg-white/70 p-3 text-xs text-slate-600">暂无草稿。保存草稿后，可在这里重新打开或删除。</p>}
  </section>
}
