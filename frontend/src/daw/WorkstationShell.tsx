import { useEffect, useState } from 'react'
import Workstation from './Workstation'
import { parseMidi } from './midiImport'
import type { Score } from './score'
import '../index.css'

export default function WorkstationShell() {
  const params = new URLSearchParams(window.location.search)
  const midiUrl = params.get('midi')
  const title = params.get('title')?.trim() || '导入的作品'
  const scoreKey = params.get('key')?.trim()
  const showNumberedScore = params.get('numbered') === '1'
  const requestedAudioFormat = params.get('audioFormat')
  const initialAudioFormat = requestedAudioFormat === 'wav' || requestedAudioFormat === 'mp3' ? requestedAudioFormat : undefined
  const [importedScore, setImportedScore] = useState<Score | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!midiUrl) return
    const controller = new AbortController()
    const loadScore = async () => {
      try {
        const response = await fetch(midiUrl, { signal: controller.signal })
        if (!response.ok) throw new Error('作品文件下载失败')
        const loaded = parseMidi(await response.arrayBuffer(), title)
        if (!controller.signal.aborted) setImportedScore({ ...loaded, ...(scoreKey ? { key: scoreKey } : {}) })
      } catch {
        if (!controller.signal.aborted) setError('无法载入这份作品的 MIDI 文件，请确认文件可下载，或在编辑器中手动导入。')
      }
    }
    void loadScore()
    return () => controller.abort()
  }, [midiUrl, title, scoreKey])

  if (midiUrl && !importedScore) return <main className="mx-auto max-w-xl p-8 text-slate-700">
    {error ? <div role="alert" className="space-y-4">
      <p>{error}</p>
      <a href="./?#/workstation" className="text-violet-700 underline">打开编辑器并手动导入 MIDI</a>
    </div> : <p role="status">正在载入作品音轨…</p>}
  </main>

  return <Workstation initialScore={importedScore ?? undefined} showNumberedScore={showNumberedScore} initialAudioFormat={initialAudioFormat} />
}
