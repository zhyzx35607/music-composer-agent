import type { Note, Score } from './score'

export interface SectionMarker {
  id: string
  name: string
  startBeat: number
  endBeat: number
}

const MAX_SECTION_MARKERS = 256
const MAX_SECTION_BEAT = 672

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('段落标记格式无效')
  return value as Record<string, unknown>
}

export function validateSectionMarker(value: unknown, totalBeats = MAX_SECTION_BEAT): SectionMarker {
  const marker = record(value)
  if (typeof marker.id !== 'string' || !marker.id.trim() || marker.id.length > 100) {
    throw new Error('段落标记编号无效')
  }
  if (typeof marker.name !== 'string' || !marker.name.trim()) throw new Error('段落名称不能为空')
  const startBeat = marker.startBeat
  const endBeat = marker.endBeat
  if (typeof startBeat !== 'number' || !Number.isFinite(startBeat) || startBeat < 0 ||
      typeof endBeat !== 'number' || !Number.isFinite(endBeat) || endBeat <= startBeat ||
      endBeat > Math.min(MAX_SECTION_BEAT, totalBeats)) {
    throw new Error('段落起止拍数无效')
  }
  return {
    id: marker.id.trim(),
    name: marker.name.trim().replace(/[\t\r\n]+/g, ' ').slice(0, 100),
    startBeat,
    endBeat,
  }
}

export function parseSectionMarkers(value: unknown, totalBeats: number): SectionMarker[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_SECTION_MARKERS) throw new Error('段落标记列表无效')
  const markers = value.map(marker => validateSectionMarker(marker, totalBeats))
  if (new Set(markers.map(marker => marker.id)).size !== markers.length) throw new Error('段落标记编号重复')
  return markers
}

export function addSectionMarker(markers: readonly SectionMarker[], name: string, startBeat: number,
  endBeat: number, totalBeats = MAX_SECTION_BEAT): SectionMarker[] {
  const id = `section-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
  return [...markers, validateSectionMarker({ id, name, startBeat, endBeat }, totalBeats)]
}

export function updateSectionMarker(markers: readonly SectionMarker[], id: string,
  changes: Partial<Pick<SectionMarker, 'name' | 'startBeat' | 'endBeat'>>,
  totalBeats = MAX_SECTION_BEAT): SectionMarker[] {
  return markers.map(marker => marker.id === id
    ? validateSectionMarker({ ...marker, ...changes }, totalBeats)
    : marker)
}

export function removeSectionMarker(markers: readonly SectionMarker[], id: string): SectionMarker[] {
  return markers.filter(marker => marker.id !== id)
}

export function buildSectionExcerpt(score: Score, section: SectionMarker): Score {
  const selected = validateSectionMarker(section, score.total_beats)
  const tracks = score.tracks.map(track => {
    const notes: Note[] = []
    for (const note of track.notes) {
      const start = Math.max(note.start, selected.startBeat)
      const end = Math.min(note.start + note.duration, selected.endBeat)
      if (end > start) {
        notes.push({ ...note, start: start - selected.startBeat, duration: end - start })
      }
    }
    return { ...track, notes }
  })
  const totalBeats = selected.endBeat - selected.startBeat
  const { midi_source: _midiSource, drum_accompaniment: _drumAccompaniment, ...metadata } = score
  return {
    ...metadata,
    title: `${score.title} - ${selected.name}`,
    tracks,
    section_markers: [],
    total_beats: totalBeats,
    duration_seconds: totalBeats * 60 / score.tempo_bpm,
  }
}

function beatPosition(beat: number, beatsPerBar: number) {
  const bar = Math.floor(beat / beatsPerBar) + 1
  const beatInBar = Number((beat % beatsPerBar + 1).toFixed(3))
  return `${bar}.${beatInBar}`
}

export function formatSectionMarkers(markers: readonly SectionMarker[], beatsPerBar: number): string {
  if (!Number.isFinite(beatsPerBar) || beatsPerBar <= 0) throw new Error('每小节拍数无效')
  const rows = [...markers].sort((left, right) => left.startBeat - right.startBeat || left.endBeat - right.endBeat)
  return [
    '歌曲段落清单',
    '段落名称\t起始拍数\t结束拍数\t起始位置（小节.拍）\t结束位置（小节.拍）',
    ...rows.map(marker => `${marker.name}\t${marker.startBeat}\t${marker.endBeat}\t${beatPosition(marker.startBeat, beatsPerBar)}\t${beatPosition(marker.endBeat, beatsPerBar)}`),
  ].join('\n')
}
