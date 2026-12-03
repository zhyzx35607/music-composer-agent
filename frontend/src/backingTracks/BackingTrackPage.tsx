import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Music2, Play, Plus, Square, Volume2, VolumeX } from 'lucide-react'
import { encodeMidi } from '../daw/midi'
import { Synth } from '../daw/synth'
import type { Groove } from './arrangement'
import { buildBackingScore } from './arrangement'

const PARTS = ['Bass', 'Accompaniment', 'Drums'] as const
const COLORS = ['#0f766e', '#7c3aed', '#ea580c']

export default function BackingTrackPage() {
  const [chords, setChords] = useState(['C', 'Am', 'F', 'G'])
  const [bpm, setBpm] = useState(100)
  const [groove, setGroove] = useState<Groove>('straight')
  const [muted, setMuted] = useState<Set<number>>(() => new Set())
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [error, setError] = useState('')
  const synth = useRef<Synth | null>(null)
  const cursorTimer = useRef<number | undefined>(undefined)
  const playbackRevision = useRef(0)

  const result = useMemo(() => {
    try { return { score: buildBackingScore(chords, bpm, groove), error: '' } }
    catch (reason) { return { score: null, error: reason instanceof Error ? reason.message : 'Check the chord progression.' } }
  }, [chords, bpm, groove])
  const barIndex = Math.min(chords.length - 1, Math.floor(position / 4))
  const totalBeats = chords.length * 4

  const clearCursorTimer = () => {
    window.clearInterval(cursorTimer.current)
    cursorTimer.current = undefined
  }

  const stopPlayback = () => {
    playbackRevision.current++
    clearCursorTimer()
    synth.current?.stop()
    setPlaying(false)
  }

  const startPlayback = async (fromBeat = 0, mutedParts = muted) => {
    if (!result.score) return
    const revision = ++playbackRevision.current
    clearCursorTimer()
    try {
      if (!synth.current) synth.current = new Synth()
      await synth.current.play(result.score, fromBeat, mutedParts)
      if (revision !== playbackRevision.current) return
      setError('')
      setPosition(fromBeat)
      setPlaying(true)
      cursorTimer.current = window.setInterval(() => {
        const beat = synth.current?.position() ?? fromBeat
        setPosition(beat)
        if (beat >= totalBeats) {
          clearCursorTimer()
          synth.current?.stop()
          playbackRevision.current++
          setPlaying(false)
        }
      }, 30)
    } catch (reason) {
      if (revision !== playbackRevision.current) return
      setPlaying(false)
      setError(reason instanceof Error ? reason.message : 'Could not start browser audio.')
    }
  }

  useEffect(() => () => {
    playbackRevision.current++
    clearCursorTimer()
    synth.current?.dispose()
  }, [])

  const updateChord = (index: number, value: string) => {
    stopPlayback()
    setChords(current => current.map((chord, i) => i === index ? value : chord))
  }

  const chooseGroove = (value: Groove) => {
    stopPlayback()
    setGroove(value)
    setPosition(0)
  }

  const toggleMute = (index: number) => {
    const beat = playing ? synth.current?.position() ?? position : position
    const next = new Set(muted)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    setMuted(next)
    if (playing) void startPlayback(beat, next)
  }

  const downloadMidi = () => {
    if (!result.score) return
    const file = new Blob([encodeMidi(result.score)], { type: 'audio/midi' })
    const url = URL.createObjectURL(file)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `backing-track-${groove}-${bpm}bpm.mid`
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <section className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8" aria-labelledby="backing-title">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-5">
        <div>
          <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-teal-800">
            <Music2 size={14} /> Play along
          </div>
          <h1 id="backing-title" className="font-heading text-3xl font-bold text-slate-900 sm:text-4xl">Chord backing track</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">Enter one chord per 4/4 bar, choose a groove, and play a bass, chord and drum accompaniment for your melody.</p>
        </div>
        <button type="button" onClick={downloadMidi} disabled={!result.score} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-slate-700 disabled:opacity-40">
          <Download size={17} /> Download multitrack MIDI
        </button>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Chord progression</h2>
              <p className="mt-1 text-xs text-slate-500">Major: C · minor: Am or Cm · dominant seventh: G7 · rest: N.C. or -</p>
            </div>
            <button type="button" disabled={chords.length >= 32} onClick={() => { stopPlayback(); setChords(value => [...value, 'C']) }} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <Plus size={15} /> Add bar
            </button>
          </div>

          <ol className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Editable chord bars">
            {chords.map((chord, index) => {
              const active = playing && barIndex === index
              return <li key={index} aria-current={active ? 'step' : undefined} className={`relative rounded-xl border p-3 transition-colors ${active ? 'border-teal-500 bg-teal-50 ring-2 ring-teal-100' : 'border-slate-200 bg-slate-50/70'}`}>
                <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <span>Bar {index + 1}</span>
                  <button type="button" aria-label={`Remove bar ${index + 1}`} disabled={chords.length <= 1} onClick={() => { stopPlayback(); setChords(value => value.filter((_, i) => i !== index)) }} className="rounded px-1 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30">×</button>
                </div>
                <input aria-label={`Chord for bar ${index + 1}`} value={chord} maxLength={5} onChange={event => updateChord(index, event.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-center text-lg font-semibold text-slate-900 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100" />
              </li>
            })}
          </ol>
          <p className="mt-3 min-h-5 text-xs text-rose-700" role="status">{result.error}</p>
        </div>

        <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Feel and tempo</h2>
            <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Groove">
              <button type="button" aria-pressed={groove === 'straight'} onClick={() => chooseGroove('straight')} className={`rounded-xl border px-3 py-3 text-left ${groove === 'straight' ? 'border-teal-600 bg-teal-50 text-teal-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                <span className="block text-sm font-semibold">Straight</span><span className="mt-1 block text-xs opacity-75">Even eighth notes</span>
              </button>
              <button type="button" aria-pressed={groove === 'swing'} onClick={() => chooseGroove('swing')} className={`rounded-xl border px-3 py-3 text-left ${groove === 'swing' ? 'border-teal-600 bg-teal-50 text-teal-900' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                <span className="block text-sm font-semibold">Swing</span><span className="mt-1 block text-xs opacity-75">Triplet ride and walking bass</span>
              </button>
            </div>
          </div>
          <div>
            <label htmlFor="backing-tempo" className="flex items-center justify-between text-sm font-semibold text-slate-700">Tempo <span className="font-normal text-slate-500">BPM</span></label>
            <div className="mt-3 flex items-center gap-3">
              <input id="backing-tempo" aria-label="Tempo BPM" type="range" min="40" max="220" value={bpm} onChange={event => { stopPlayback(); setBpm(Number(event.target.value)); setPosition(0) }} className="w-full accent-teal-700" />
              <input aria-label="Tempo value" type="number" min="40" max="220" value={bpm} onChange={event => { const next = Number(event.target.value); if (next >= 40 && next <= 220) { stopPlayback(); setBpm(next); setPosition(0) } }} className="w-20 rounded-lg border border-slate-200 px-2 py-2 text-center text-sm font-semibold" />
            </div>
            <div className="mt-1 flex justify-between text-[11px] text-slate-400"><span>40</span><span>220 BPM</span></div>
          </div>
        </div>
      </div>

      <div className="mt-5 rounded-2xl bg-slate-950 p-5 text-white shadow-lg sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400">Playback</div>
            <div data-testid="current-bar" className="mt-1 text-xl font-semibold" aria-live="polite">Bar {Math.min(barIndex + 1, chords.length)} <span className="text-sm font-normal text-slate-400">/ {chords.length}</span></div>
          </div>
          <div className="flex gap-2">
            {!playing
              ? <button type="button" onClick={() => void startPlayback()} disabled={!result.score} className="inline-flex items-center gap-2 rounded-xl bg-teal-400 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-teal-300 disabled:opacity-40"><Play size={17} fill="currentColor" /> Play backing track</button>
              : <button type="button" onClick={stopPlayback} className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-slate-950 hover:bg-slate-200"><Square size={15} fill="currentColor" /> Stop</button>}
          </div>
        </div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-label="Backing track progress" aria-valuemin={0} aria-valuemax={totalBeats} aria-valuenow={Math.min(Math.floor(position), totalBeats)}>
          <div className="h-full rounded-full bg-teal-400 transition-[width] duration-75" style={{ width: `${Math.min(100, position / totalBeats * 100)}%` }} />
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-3">
          {PARTS.map((part, index) => <button key={part} type="button" aria-pressed={muted.has(index)} aria-label={`${muted.has(index) ? 'Unmute' : 'Mute'} ${part.toLowerCase()}`} onClick={() => toggleMute(index)} className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors ${muted.has(index) ? 'border-slate-700 bg-slate-900 text-slate-500' : 'border-slate-700 bg-slate-900 hover:bg-slate-800'}`}>
            <span className="flex items-center gap-3"><i className="size-2.5 rounded-full" style={{ background: muted.has(index) ? '#475569' : COLORS[index] }} /><span><span className="block text-sm font-semibold">{part}</span><span className="text-xs text-slate-400">{index === 0 ? 'Low line' : index === 1 ? 'Chord voicings' : 'Acoustic kit'}</span></span></span>
            {muted.has(index) ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </button>)}
        </div>
        {error && <p className="mt-4 text-sm text-rose-300" role="alert">{error}</p>}
      </div>
    </section>
  )
}
