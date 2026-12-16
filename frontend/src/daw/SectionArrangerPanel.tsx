import { useState } from 'react'
import { ArrowDown, ArrowUp, Download, Music2, Plus, Repeat2, Trash2, Unlink } from 'lucide-react'
import { addInstance, addSection, createSection, duplicateInstance, removeInstance, replaceSection, reorderInstance, type SongArrangement } from './sectionArranger'
import { measureBeats, type Score } from './score'

interface SectionArrangerPanelProps {
  score: Score
  arrangement: SongArrangement
  playbackBeat: number
  onChange: (arrangement: SongArrangement) => void
  onExport: () => void
  onSeek: (beat: number) => void
}

export default function SectionArrangerPanel({ score, arrangement, playbackBeat, onChange, onExport, onSeek }: SectionArrangerPanelProps) {
  const [name, setName] = useState('主歌')
  const [startBar, setStartBar] = useState('1')
  const [barCount, setBarCount] = useState('2')
  const [editingInstanceId, setEditingInstanceId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const barTotal = Math.ceil(score.total_beats / measureBeats(score.time_signature))

  const updateSection = (sectionId: string, trackIndex: number, noteIndex: number, pitch: number) => {
    const section = arrangement.sections.find(value => value.id === sectionId)
    const track = section?.tracks.find(value => value.trackIndex === trackIndex)
    if (!section || !track) return
    const tracks = section.tracks.map(value => value.trackIndex === trackIndex
      ? { ...value, notes: value.notes.map((note, index) => index === noteIndex ? { ...note, pitch } : note) }
      : value)
    onChange(replaceSection(arrangement, { ...section, tracks }))
  }

  const create = () => {
    try {
      const firstBar = Number(startBar)
      const bars = Number(barCount)
      if (!Number.isInteger(firstBar) || firstBar < 1) throw new Error('起始小节必须是正整数')
      onChange(addSection(arrangement, createSection(score, name, firstBar - 1, bars)))
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法创建段落')
    }
  }

  const sections = new Map(arrangement.sections.map(section => [section.id, section]))
  const tracksInRange = score.tracks.map((track, index) => ({ track, index }))
  const barBeats = measureBeats(score.time_signature)
  let timelineBeat = 0
  const timeline = arrangement.instances.flatMap((instance, index) => {
    const section = sections.get(instance.sectionId)
    if (!section) return []
    const startBeat = timelineBeat
    timelineBeat += section.barCount * barBeats
    return [{ section, index, startBeat, endBeat: timelineBeat }]
  })

  return <section aria-label="编排歌曲段落" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Music2 size={16} className="text-violet-600" />段落编排</h2>
        <p className="mt-1 text-[10px] text-slate-500">从乐曲中创建可重复使用的段落，再按歌曲顺序排列和重复。</p>
      </div>
      <div className="flex gap-2">
        <button type="button" className="tool" onClick={onExport} disabled={!arrangement.instances.length}>
          <Download size={13} />导出编曲 MIDI
        </button>
      </div>
    </div>

    <div className="flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
      <label className="grid gap-1 text-[10px] text-slate-500">段落名称
        <input aria-label="段落名称" className="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label className="grid gap-1 text-[10px] text-slate-500">起始小节
        <input aria-label="起始小节" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={startBar} onChange={event => setStartBar(event.target.value)} />
      </label>
      <label className="grid gap-1 text-[10px] text-slate-500">小节数
        <input aria-label="小节数" className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-900" type="number" min="1" max={barTotal} step="1" value={barCount} onChange={event => setBarCount(event.target.value)} />
      </label>
      <button type="button" className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700" onClick={create}>
        <Plus size={13} />创建段落
      </button>
      {error && <p role="alert" className="basis-full text-xs text-red-600">{error}</p>}
    </div>

    {timeline.length > 0 && <div className="mt-3">
      <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
        <span>歌曲时间线 · 点击段落可跳转</span>
        <span>{timelineBeat / barBeats} 小节</span>
      </div>
      <div role="group" aria-label="编曲时间线" className="flex gap-2 overflow-x-auto pb-1">
        {timeline.map(({ section, index, startBeat, endBeat }) => {
          const length = endBeat - startBeat
          const progress = Math.max(0, Math.min(100, (playbackBeat - startBeat) / length * 100))
          const current = playbackBeat >= startBeat - 1e-6 && playbackBeat < endBeat - 1e-6
          return <button key={arrangement.instances[index].id} type="button"
            aria-label={`跳转到第 ${index + 1} 段：${section.name}`}
            aria-current={current ? 'step' : undefined}
            title={`${section.name} · ${section.barCount} 小节 · 点击跳转`}
            onClick={() => onSeek(startBeat)}
            className={`relative flex min-h-[68px] shrink-0 flex-col justify-between overflow-hidden rounded-lg border px-3 py-2 text-left ${current ? 'border-violet-400 bg-violet-50 ring-1 ring-violet-300' : 'border-slate-200 bg-slate-50 hover:border-violet-300'}`}
            style={{ width: `${Math.max(8, section.barCount * 3.5)}rem` }}>
            <span className="text-[9px] text-slate-500">第 {index + 1} 段</span>
            <span className="truncate text-xs font-semibold text-slate-800">{section.name}</span>
            <span className="text-[9px] text-slate-500">{section.barCount} 小节</span>
            <span className="absolute inset-x-0 bottom-0 h-1 bg-slate-200">
              <span className="block h-full bg-violet-500" style={{ width: `${progress}%` }} />
            </span>
          </button>
        })}
      </div>
    </div>}

    {arrangement.instances.length ? <>
      <p className="mt-3 text-[10px] text-slate-500">当前歌曲顺序 · 上移或下移只调整位置，不修改段落内容</p>
      <ol aria-label="编曲段落实例" className="mt-2 space-y-2">
      {arrangement.instances.map((instance, index) => {
        const section = sections.get(instance.sectionId)
        if (!section) return null
        const rowName = `${section.name}段落实例 ${index + 1}`
        const editorName = `编辑段落内容：${section.name}`
        const editing = editingInstanceId === instance.id
        return <li key={instance.id} aria-label={`${section.name}段落实例 ${index + 1}`} className="rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="mr-auto min-w-32">
              <p className="text-xs font-semibold text-slate-800">第 {index + 1} 段 · {section.name}</p>
              <p className="text-[10px] text-slate-500">{section.barCount} 小节 · 来源第 {section.sourceStartBar + 1}–{section.sourceStartBar + section.barCount} 小节</p>
            </div>
            <button type="button" className="tool !p-1.5" aria-label={`将${section.name}上移`} title="上移" disabled={index === 0} onClick={() => onChange(reorderInstance(arrangement, index, index - 1))}><ArrowUp size={13} /></button>
            <button type="button" className="tool !p-1.5" aria-label={`将${section.name}下移`} title="下移" disabled={index === arrangement.instances.length - 1} onClick={() => onChange(reorderInstance(arrangement, index, index + 1))}><ArrowDown size={13} /></button>
            <button type="button" className="tool !p-1.5" aria-label={`在歌曲末尾添加${section.name}的关联重复`} title="在歌曲末尾添加与原段落关联的重复" onClick={() => onChange(addInstance(arrangement, section.id))}><Repeat2 size={13} />末尾关联重复</button>
            <button type="button" className="tool !p-1.5" aria-label={`在${section.name}段落后添加关联副本`} title="紧邻添加同一段落的关联副本，编辑会同步" onClick={() => onChange(duplicateInstance(arrangement, index, false))}>相邻关联副本</button>
            <button type="button" className="tool !p-1.5" aria-label={`在${section.name}段落后添加独立副本`} title="创建深度独立快照，保留小节范围和音符，可单独编辑" onClick={() => onChange(duplicateInstance(arrangement, index, true))}><Unlink size={13} />相邻独立副本</button>
            <button type="button" className="tool !p-1.5 text-red-600" aria-label={`移除${rowName}`} title="从歌曲中移除" onClick={() => onChange(removeInstance(arrangement, index))}><Trash2 size={13} />移除</button>
            <button type="button" className="tool !p-1.5" aria-label={editorName} aria-expanded={editing} onClick={() => setEditingInstanceId(editing ? null : instance.id)}>{editing ? '关闭编辑器' : '编辑内容'}</button>
          </div>
          {editing && <div role="region" aria-label={editorName} className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-4">
            {section.tracks.map(sectionTrack => {
              const sourceTrack = tracksInRange[sectionTrack.trackIndex]?.track
              if (!sourceTrack || !sectionTrack.notes.length) return null
              return <fieldset key={sectionTrack.trackIndex} className="min-w-0 rounded-lg bg-slate-50 p-2">
                <legend className="px-1 text-[10px] font-semibold text-slate-500">{sourceTrack.name}</legend>
                <div className="space-y-1">
                  {sectionTrack.notes.map((note, noteIndex) => <label key={`${sectionTrack.trackIndex}-${noteIndex}`} className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span>音符 {noteIndex + 1} · 第 {note.start.toFixed(2)} 拍</span>
                    <span className="flex items-center gap-1">音高
                      <input aria-label={`段落音符音高（${sourceTrack.name}音符 ${noteIndex + 1}）`} className="w-14 rounded border border-slate-200 bg-white px-1 py-0.5 text-xs text-slate-800" type="number" min="0" max="127" value={note.pitch} onChange={event => {
                        const pitch = Number(event.target.value)
                        if (Number.isInteger(pitch) && pitch >= 0 && pitch <= 127) updateSection(section.id, sectionTrack.trackIndex, noteIndex, pitch)
                      }} />
                    </span>
                  </label>)}
                </div>
              </fieldset>
            })}
          </div>}
        </li>
      })}
      </ol>
    </> : <p className="mt-3 rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500">创建一个段落以开始编曲。</p>}
  </section>
}
