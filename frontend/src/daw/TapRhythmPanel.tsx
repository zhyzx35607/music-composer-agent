import { useEffect, useRef, useState } from 'react'
import { CircleStop, Eraser, Play, Plus, Radio } from 'lucide-react'
import { Synth } from './synth'
import { DRUM_KEYS, quantizedTaps, selectedTaps, type DrumHitName, type Quantization, type TapEvent } from './tapRhythm'
import type { Note, Score, Track } from './score'

interface Props {
  initialTempo: number
  onAdd: (events: TapEvent[], tempo: number, loopBeats: number) => void
}

const hitOrder: DrumHitName[] = ['kick', 'snare', 'hat']
const instrumentForKey = (code: string): DrumHitName | undefined =>
  hitOrder.find(name => `Key${DRUM_KEYS[name].key}` === code)

function rhythmScore(events: readonly TapEvent[], tempo: number, loopBeats: number): Score {
  const notes: Note[] = events.map(event => ({ pitch: DRUM_KEYS[event.drum].pitch, start: event.beat, duration: 0.12, velocity: event.velocity }))
  const track: Track = { name: 'Tap Rhythm Preview', role: 'drums', instrument: 'standard_drum_kit', channel: 9,
    program: 0, is_drum: true, notes }
  return { version: '1.0', title: 'Tap Rhythm Preview', description: '', tempo_bpm: tempo,
    duration_seconds: loopBeats * 60 / tempo, key: 'C major', time_signature: '4/4', ticks_per_beat: 480,
    total_beats: loopBeats, style: 'Drums', mood: ['original'], chord_progression: ['N.C.'], tracks: [track] }
}

function Timeline({ events, loopBeats, label }: { events: readonly TapEvent[]; loopBeats: number; label: string }) {
  const ticks = Array.from({ length: loopBeats + 1 }, (_, beat) => beat)
  return <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-2">
    <span className="text-[10px] font-medium text-slate-500">{label}</span>
    <div className="relative h-10 min-w-[480px] rounded-md bg-slate-50" role="list" aria-label={label}>
      {ticks.map(beat => <span key={beat} className="absolute top-0 h-full border-l border-slate-200" style={{ left: `${beat / loopBeats * 100}%` }}>
        {beat % 4 === 0 && <span className="absolute left-1 top-0.5 text-[8px] text-slate-400">{beat / 4 + 1}</span>}
      </span>)}
      {events.map((event, index) => <span key={`${event.id}-${index}`} role="listitem"
        aria-label={`${DRUM_KEYS[event.drum].label} at ${event.beat.toFixed(2)} beats`}
        title={`${DRUM_KEYS[event.drum].label} · beat ${event.beat.toFixed(2)}`}
        className="absolute top-4 size-3 -translate-x-1/2 rounded-full ring-2 ring-white"
        style={{ left: `${event.beat / loopBeats * 100}%`, backgroundColor: DRUM_KEYS[event.drum].color }} />)}
    </div>
  </div>
}

export default function TapRhythmPanel({ initialTempo, onAdd }: Props) {
  const [tempo, setTempo] = useState(initialTempo)
  const [bars, setBars] = useState(1)
  const [countIn, setCountIn] = useState(true)
  const [quantization, setQuantization] = useState<Quantization>('eighth')
  const [retainOriginal, setRetainOriginal] = useState(false)
  const [events, setEvents] = useState<TapEvent[]>([])
  const [countdown, setCountdown] = useState<number | null>(null)
  const [recording, setRecording] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const synthRef = useRef<Synth | null>(null)
  const recordingRef = useRef(false)
  const recordStartRef = useRef(0)
  const loopMsRef = useRef(0)
  const eventIdRef = useRef(0)
  const countTimerRef = useRef<number | undefined>(undefined)
  const recordTimerRef = useRef<number | undefined>(undefined)
  const previewTimerRef = useRef<number | undefined>(undefined)
  const loopBeats = bars * 4
  const quantized = quantizedTaps(events, quantization, loopBeats)
  const added = selectedTaps(events, quantization, loopBeats, retainOriginal)

  useEffect(() => setTempo(initialTempo), [initialTempo])

  const stopPreview = () => {
    window.clearTimeout(previewTimerRef.current)
    previewTimerRef.current = undefined
    synthRef.current?.stop()
    setPreviewing(false)
  }

  const stopRecording = () => {
    window.clearInterval(countTimerRef.current)
    window.clearTimeout(recordTimerRef.current)
    countTimerRef.current = undefined
    recordTimerRef.current = undefined
    recordingRef.current = false
    setCountdown(null)
    setRecording(false)
  }

  useEffect(() => () => {
    window.clearInterval(countTimerRef.current)
    window.clearTimeout(recordTimerRef.current)
    window.clearTimeout(previewTimerRef.current)
    synthRef.current?.dispose()
  }, [])

  useEffect(() => {
    const capture = (event: KeyboardEvent) => {
      const drum = instrumentForKey(event.code)
      if (!drum || !recordingRef.current || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) return
      event.preventDefault()
      const now = performance.now()
      const beat = Math.max(0, Math.min(loopBeats - 0.001, (now - recordStartRef.current) / loopMsRef.current * loopBeats))
      const tap: TapEvent = { id: eventIdRef.current++, drum, beat, velocity: 96 }
      setEvents(current => [...current, tap])
      const instance = synthRef.current ?? (synthRef.current = new Synth())
      void instance.preview('drums', { pitch: DRUM_KEYS[drum].pitch, start: 0, duration: 0.12, velocity: tap.velocity }).catch(() => {})
    }
    window.addEventListener('keydown', capture)
    return () => window.removeEventListener('keydown', capture)
  }, [loopBeats])

  const record = () => {
    stopRecording()
    stopPreview()
    setEvents([])
    const instance = synthRef.current ?? (synthRef.current = new Synth())
    if (countIn) {
      void instance.preview('drums', { pitch: 46, start: 0, duration: 0.1, velocity: 74 }).catch(() => {})
    }
    const beatMs = 60_000 / tempo
    const countBeats = countIn ? 4 : 0
    const started = performance.now()
    recordStartRef.current = started + countBeats * beatMs
    loopMsRef.current = loopBeats * beatMs
    eventIdRef.current = 0
    if (!countBeats) {
      recordingRef.current = true
      setRecording(true)
      recordTimerRef.current = window.setTimeout(stopRecording, loopMsRef.current)
      return
    }
    let lastClick = 0
    setCountdown(countBeats)
    countTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - started
      const countBeat = Math.floor(elapsed / beatMs)
      if (countBeat < countBeats && countBeat !== lastClick) {
        lastClick = countBeat
        setCountdown(countBeats - countBeat)
        void instance.preview('drums', { pitch: countBeat === 0 ? 46 : 42, start: 0, duration: 0.1, velocity: 72 }).catch(() => {})
      }
      if (elapsed >= countBeats * beatMs) {
        window.clearInterval(countTimerRef.current)
        countTimerRef.current = undefined
        setCountdown(null)
        recordingRef.current = true
        setRecording(true)
        recordTimerRef.current = window.setTimeout(stopRecording, loopMsRef.current)
      }
    }, 10)
  }

  const preview = async (source: readonly TapEvent[]) => {
    stopPreview()
    const instance = synthRef.current ?? (synthRef.current = new Synth())
    try {
      await instance.play(rhythmScore(source, tempo, loopBeats), 0, new Set())
      setPreviewing(true)
      previewTimerRef.current = window.setTimeout(stopPreview, loopBeats * 60_000 / tempo)
    } catch {
      setPreviewing(false)
    }
  }

  const clear = () => {
    stopRecording()
    stopPreview()
    setEvents([])
  }

  const add = () => {
    if (!added.length) return
    stopRecording()
    stopPreview()
    onAdd(added, tempo, loopBeats)
    setEvents([])
  }

  return <section aria-label="Tap rhythm recorder" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Radio size={15} className="text-violet-600" />Tap a rhythm</h2>
        <p className="mt-1 text-[11px] text-slate-500">Record a short drum loop with your keyboard, preview both timings, then add it to the arrangement.</p>
      </div>
      <span aria-live="polite" className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${recording ? 'bg-red-50 text-red-700' : countdown ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>
        {recording ? 'Recording · tap A / S / H' : countdown ? `Count-in · ${countdown}` : previewing ? 'Previewing loop' : 'Ready'}
      </span>
    </div>

    <div className="mt-4 flex flex-wrap items-end gap-3">
      <label className="text-[10px] text-slate-500">Tempo BPM<input aria-label="Rhythm tempo BPM" disabled={recording || countdown !== null} className="mt-1 block w-20 rounded-lg bg-slate-50 px-2 py-1.5 font-semibold text-slate-800" type="number" min="40" max="220" value={tempo} onChange={event => setTempo(Math.max(40, Math.min(220, Number(event.target.value) || 40)))} /></label>
      <label className="text-[10px] text-slate-500">Loop length<select aria-label="Loop length" disabled={recording || countdown !== null} className="mt-1 block rounded-lg bg-slate-50 px-2 py-1.5 text-slate-800" value={bars} onChange={event => setBars(Number(event.target.value))}><option value="1">1 bar</option><option value="2">2 bars</option><option value="4">4 bars</option></select></label>
      <label className="text-[10px] text-slate-500">Count-in<select aria-label="Count-in" disabled={recording || countdown !== null} className="mt-1 block rounded-lg bg-slate-50 px-2 py-1.5 text-slate-800" value={countIn ? '1' : '0'} onChange={event => setCountIn(event.target.value === '1')}><option value="1">1 bar</option><option value="0">Off</option></select></label>
      <label className="text-[10px] text-slate-500">Quantization<select aria-label="Quantization" className="mt-1 block rounded-lg bg-slate-50 px-2 py-1.5 text-slate-800" value={quantization} onChange={event => setQuantization(event.target.value as Quantization)}><option value="off">Off</option><option value="eighth">Eighth note</option><option value="sixteenth">Sixteenth note</option></select></label>
      <label className="flex items-center gap-1.5 pb-1 text-[10px] text-slate-600"><input aria-label="Retain original timing" type="checkbox" checked={retainOriginal} onChange={event => setRetainOriginal(event.target.checked)} className="accent-violet-600" />Retain original timing</label>
    </div>

    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" aria-label="Record" className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700" onClick={() => void record()} disabled={recording || countdown !== null}><span className="size-2 rounded-full bg-white" />Record</button>
      <button type="button" aria-label="Stop recording" className="tool" onClick={stopRecording} disabled={!recording && countdown === null}><CircleStop size={14} />Stop recording</button>
      <button type="button" aria-label="Clear" className="tool" onClick={clear}><Eraser size={14} />Clear</button>
      <button type="button" aria-label="Preview original loop" className="tool" onClick={() => void preview(events)} disabled={!events.length}><Play size={13} />Preview original</button>
      <button type="button" aria-label="Preview quantized loop" className="tool" onClick={() => void preview(quantized)} disabled={!events.length}><Play size={13} />Preview quantized</button>
      <button type="button" aria-label="Add loop to arrangement" className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700" onClick={add} disabled={!added.length || recording || countdown !== null}><Plus size={14} />Add to arrangement</button>
    </div>
    <p className="mt-2 text-[10px] text-slate-400">Keyboard: <kbd className="rounded bg-slate-100 px-1">A</kbd> kick · <kbd className="rounded bg-slate-100 px-1">S</kbd> snare · <kbd className="rounded bg-slate-100 px-1">H</kbd> closed hat. A count-in click starts the loop after one bar.</p>

    <div role="group" aria-label="Rhythm timeline" className="mt-3 space-y-2 overflow-x-auto rounded-xl border border-slate-100 p-3">
      <div className="flex min-w-[580px] items-center justify-between text-[9px] font-semibold uppercase tracking-wider text-slate-400"><span>Loop timeline · {loopBeats} beats</span><span>{events.length} taps</span></div>
      <div className="min-w-[580px] space-y-2">
        <Timeline events={events} loopBeats={loopBeats} label="Original taps" />
        <Timeline events={quantized} loopBeats={loopBeats} label={`After ${quantization} quantization`} />
      </div>
      {events.length > 0 && <p className="min-w-[580px] text-[9px] text-slate-400">{retainOriginal ? 'Adding captured timing as tapped.' : `Adding ${quantization === 'off' ? 'unquantized' : quantization + '-note quantized'} timing.`}</p>}
    </div>
  </section>
}
