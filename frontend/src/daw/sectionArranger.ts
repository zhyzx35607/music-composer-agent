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

export function parseArrangement(value: unknown, score: Score): SongArrangement {
  if (value === undefined || value === null) return emptyArrangement()
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid song arrangement')
  const data = value as Record<string, unknown>
  if (!Array.isArray(data.sections) || !Array.isArray(data.instances)) throw new Error('Invalid song arrangement')

  const barBeats = measureBeats(score.time_signature)
  const sectionIds = new Set<string>()
  const sections = data.sections.map((value): SongSection => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid arrangement section')
    const section = value as Record<string, unknown>
    if (typeof section.id !== 'string' || !section.id || section.id.length > 160 || sectionIds.has(section.id) ||
        typeof section.name !== 'string' || !section.name.trim() || section.name.length > 140 ||
        !Number.isInteger(section.sourceStartBar) || Number(section.sourceStartBar) < 0 ||
        !Number.isInteger(section.barCount) || Number(section.barCount) < 1 || Number(section.barCount) > 168 ||
        !Array.isArray(section.tracks)) throw new Error('Invalid arrangement section')
    sectionIds.add(section.id)
    const trackIds = new Set<number>()
    const tracks = section.tracks.map((value): SectionTrack => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid arrangement track')
      const track = value as Record<string, unknown>
      if (!Number.isInteger(track.trackIndex) || Number(track.trackIndex) < 0 || Number(track.trackIndex) >= score.tracks.length ||
          trackIds.has(Number(track.trackIndex)) || !Array.isArray(track.notes)) throw new Error('Invalid arrangement track')
      const trackIndex = Number(track.trackIndex)
      trackIds.add(trackIndex)
      const notes = track.notes.map((value): Note => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid arrangement note')
        const note = value as Record<string, unknown>
        if (!Number.isInteger(note.pitch) || Number(note.pitch) < 0 || Number(note.pitch) > 127 ||
            typeof note.start !== 'number' || !Number.isFinite(note.start) || note.start < 0 ||
            typeof note.duration !== 'number' || !Number.isFinite(note.duration) || note.duration <= 0 ||
            note.start + note.duration > Number(section.barCount) * barBeats + Number.EPSILON ||
            !Number.isInteger(note.velocity) || Number(note.velocity) < 1 || Number(note.velocity) > 127) {
          throw new Error('Invalid arrangement note')
        }
        return { pitch: Number(note.pitch), start: note.start, duration: note.duration, velocity: Number(note.velocity) }
      })
      return { trackIndex, notes }
    })
    return {
      id: section.id,
      name: section.name.trim(),
      sourceStartBar: Number(section.sourceStartBar),
      barCount: Number(section.barCount),
      tracks,
    }
  })

  const instanceIds = new Set<string>()
  const instances = data.instances.map((value): SectionInstance => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid section instance')
    const instance = value as Record<string, unknown>
    if (typeof instance.id !== 'string' || !instance.id || instance.id.length > 160 || instanceIds.has(instance.id) ||
        typeof instance.sectionId !== 'string' || !sectionIds.has(instance.sectionId)) throw new Error('Invalid section instance')
    instanceIds.add(instance.id)
    return { id: instance.id, sectionId: instance.sectionId }
  })
  return { sections, instances }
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
