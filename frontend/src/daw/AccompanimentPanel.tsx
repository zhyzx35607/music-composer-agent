import { useState } from 'react'
import { Music2, Play, Plus } from 'lucide-react'
import { generateAccompaniment, type AccompanimentDensity, type AccompanimentStyle } from './accompaniment'
import type { Score, Track } from './score'

type Props = { score: Score; onInsert: (track: Track, play: boolean) => void }

const styles: { id: AccompanimentStyle; label: string; detail: string }[] = [
  { id: 'block', label: 'Block chords', detail: 'Piano chords together' },
  { id: 'broken', label: 'Broken chords', detail: 'Moving piano pattern' },
  { id: 'bass', label: 'Root bass', detail: 'Low notes on chord roots' },
]
const densities: { id: AccompanimentDensity; label: string }[] = [
  { id: 'sparse', label: 'Sparse' }, { id: 'steady', label: 'Steady' }, { id: 'busy', label: 'Busy' },
]

export default function AccompanimentPanel({ score, onInsert }: Props) {
  const [progression, setProgression] = useState('C Am F G7')
  const [barsPerChord, setBarsPerChord] = useState(1)
  const [style, setStyle] = useState<AccompanimentStyle>('block')
  const [octave, setOctave] = useState(3)
  const [density, setDensity] = useState<AccompanimentDensity>('steady')
  const [error, setError] = useState('')

  const insert = (play: boolean) => {
    try {
      if (score.tracks.length >= 32) throw new Error('This composition already has the maximum of 32 tracks.')
      const track = generateAccompaniment(score, { progression, barsPerChord, style, octave, density })
      onInsert(track, play)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not generate accompaniment.')
    }
  }

  return <section className="rounded-2xl border border-violet-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="accompaniment-title">
    <div>
      <h2 id="accompaniment-title" className="flex items-center gap-2 text-sm font-semibold"><Music2 size={16} className="text-violet-700" />Add chord accompaniment</h2>
      <p className="mt-1 text-xs leading-5 text-slate-500">Build a piano or bass part from your chords. It follows the composition's {score.time_signature} meter and {score.tempo_bpm} BPM tempo, then joins as an editable track.</p>
    </div>
    <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1.5fr)_repeat(4,minmax(115px,1fr))]">
      <label className="block text-xs font-medium text-slate-600">Chord progression
        <input aria-label="Chord progression" value={progression} onChange={event => setProgression(event.target.value)} placeholder="C Am F G7" className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-violet-500 focus:outline-none" />
        <span className="mt-1 block font-normal text-slate-400">Major, minor, seventh, and N.C. · separate chords with spaces or bars</span>
      </label>
      <label className="block text-xs font-medium text-slate-600">Bars per chord
        <select aria-label="Bars per chord" value={barsPerChord} onChange={event => setBarsPerChord(Number(event.target.value))} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
          {[1, 2, 4].map(value => <option key={value} value={value}>{value} {value === 1 ? 'bar' : 'bars'}</option>)}
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-600">Style
        <select aria-label="Accompaniment style" value={style} onChange={event => setStyle(event.target.value as AccompanimentStyle)} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
          {styles.map(item => <option key={item.id} value={item.id}>{item.label} · {item.detail}</option>)}
        </select>
      </label>
      <label className="block text-xs font-medium text-slate-600">Register
        <select aria-label="Accompaniment register" value={octave} onChange={event => setOctave(Number(event.target.value))} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
          {[2, 3, 4, 5, 6].map(value => <option key={value} value={value}>C{value} octave</option>)}
        </select>
        <span className="mt-1 block font-normal text-slate-400">Bass sounds one octave below the chosen register</span>
      </label>
      <label className="block text-xs font-medium text-slate-600">Density
        <select aria-label="Accompaniment density" value={density} onChange={event => setDensity(event.target.value as AccompanimentDensity)} className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-900">
          {densities.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" onClick={() => insert(true)} className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-violet-800"><Play size={14} fill="currentColor" />Generate &amp; play</button>
      <button type="button" onClick={() => insert(false)} className="tool"><Plus size={14} />Add track</button>
      <span className="text-[11px] text-slate-500">Generated notes are editable in the piano roll and included in project saves and MIDI exports.</span>
      {error && <span role="alert" className="basis-full text-xs text-rose-700">{error}</span>}
    </div>
  </section>
}
