import { measureBeats, type Note, type Score } from './score'

export interface SectionTrack {
  trackIndex: number
  notes: Note[]
}

export interface SongSection {
  id: string
  name: string
  sourceStartBar: number
  barCount: number
  tracks: SectionTrack[]
}

export interface SectionInstance {
  id: string
  sectionId: string
}

export interface SongArrangement {
  sections: SongSection[]
  instances: SectionInstance[]
}

const id = (kind: string) => `${kind}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
const clone = <T,>(value: T): T => structuredClone(value)

export function emptyArrangement(): SongArrangement {
  return { sections: [], instances: [] }
}

export function createSection(score: Score, name: string, startBar: number, barCount: number): SongSection {
  if (!Number.isInteger(startBar) || startBar < 0 || !Number.isInteger(barCount) || barCount < 1) {
    throw new Error('Choose a non-negative start bar and a positive whole number of bars')
  }
  const barBeats = measureBeats(score.time_signature)
  const start = startBar * barBeats
  const end = start + barCount * barBeats
  if (end > score.total_beats + Number.EPSILON) throw new Error('Section range exceeds the composition')
  return {
    id: id('section'), name: name.trim() || 'Untitled section', sourceStartBar: startBar, barCount,
    tracks: score.tracks.map((track, trackIndex) => ({
      trackIndex,
      notes: track.notes.flatMap(note => {
        const noteStart = Math.max(note.start, start)
        const noteEnd = Math.min(note.start + note.duration, end)
        return noteEnd > noteStart
          ? [{ ...note, start: noteStart - start, duration: noteEnd - noteStart }]
          : []
      }),
    })),
  }
}

export function addSection(arrangement: SongArrangement, section: SongSection): SongArrangement {
  return {
    sections: [...arrangement.sections, clone(section)],
    instances: [...arrangement.instances, { id: id('instance'), sectionId: section.id }],
  }
}

export function addInstance(arrangement: SongArrangement, sectionId: string): SongArrangement {
  if (!arrangement.sections.some(section => section.id === sectionId)) throw new Error('Section no longer exists')
  return { ...arrangement, instances: [...arrangement.instances, { id: id('instance'), sectionId }] }
}

export function replaceSection(arrangement: SongArrangement, section: SongSection): SongArrangement {
  if (!arrangement.sections.some(value => value.id === section.id)) throw new Error('Section no longer exists')
  return { ...arrangement, sections: arrangement.sections.map(value => value.id === section.id ? clone(section) : value) }
}

export function reorderInstance(arrangement: SongArrangement, from: number, to: number): SongArrangement {
  if (from < 0 || from >= arrangement.instances.length || to < 0 || to >= arrangement.instances.length) return arrangement
  const instances = arrangement.instances.slice()
  const [instance] = instances.splice(from, 1)
  instances.splice(to, 0, instance)
  return { ...arrangement, instances }
}

export function removeInstance(arrangement: SongArrangement, index: number): SongArrangement {
  if (index < 0 || index >= arrangement.instances.length) return arrangement
  return { ...arrangement, instances: arrangement.instances.filter((_, current) => current !== index) }
}

export function duplicateInstance(arrangement: SongArrangement, index: number, independent: boolean): SongArrangement {
  const selected = arrangement.instances[index]
  if (!selected) return arrangement
  const source = arrangement.sections.find(section => section.id === selected.sectionId)
  if (!source) throw new Error('Section no longer exists')
  const instance = { id: id('instance'), sectionId: source.id }
  const sections = arrangement.sections.slice()
  if (independent) {
    const section = clone(source)
    section.id = id('section')
    section.name = `${source.name} copy`
    sections.push(section)
    instance.sectionId = section.id
  }
  const instances = arrangement.instances.slice()
  instances.splice(index + 1, 0, instance)
  return { sections, instances }
}

export function flattenArrangement(score: Score, arrangement: SongArrangement): Score {
  if (!arrangement.instances.length) return score
  const barBeats = measureBeats(score.time_signature)
  const sections = new Map(arrangement.sections.map(section => [section.id, section]))
  const tracks = score.tracks.map(track => ({ ...track, notes: [] as Note[] }))
  let offset = 0
  for (const instance of arrangement.instances) {
    const section = sections.get(instance.sectionId)
    if (!section) throw new Error('Arrangement contains a missing section')
    for (const sectionTrack of section.tracks) {
      const track = tracks[sectionTrack.trackIndex]
      if (!track) continue
      for (const note of sectionTrack.notes) track.notes.push({ ...note, start: offset + note.start })
    }
    offset += section.barCount * barBeats
  }
  return {
    ...score,
    tracks,
    total_beats: offset,
    duration_seconds: offset * 60 / score.tempo_bpm,
    midi_source: undefined,
  }
}
