import { CHORD_KEYS, type ChordAccompanimentConfig } from './accompaniment'
import { parseArrangement, type SongArrangement } from './sectionArranger'
import { parseSectionTranspositions, type SectionTransposeState } from './sectionTranspose'
import { parseScore, type Score } from './score'
import type { TrackMixSettings } from './trackMix'

export type WorkstationDraft = {
  id: string
  title: string
  savedAt: string
  score: Score
  parameters: {
    chordConfig: ChordAccompanimentConfig
    arrangement: SongArrangement
    trackMix: TrackMixSettings
    trackIndex: number
    sectionTranspositions: SectionTransposeState
  }
}

const STORAGE_KEY = 'music-composer.workstation-drafts.v1'
let fallbackId = 0

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function parseChordConfig(value: unknown): ChordAccompanimentConfig | null {
  const candidate = record(value)
  if (!candidate || typeof candidate.key !== 'string' || !CHORD_KEYS.some(item => item.key === candidate.key) ||
      (candidate.style !== 'block' && candidate.style !== 'broken') ||
      !Number.isInteger(candidate.octave) || Number(candidate.octave) < 2 || Number(candidate.octave) > 5 ||
      !Array.isArray(candidate.chords) || candidate.chords.length > 128 ||
      !candidate.chords.every(chord => typeof chord === 'string' && chord.length <= 12)) return null
  return {
    key: candidate.key,
    chords: candidate.chords as string[],
    style: candidate.style,
    octave: Number(candidate.octave),
  }
}

function parseTrackMix(value: unknown, score: Score): TrackMixSettings | null {
  if (!Array.isArray(value) || value.length > score.tracks.length) return null
  const settings: TrackMixSettings = []
  for (const entry of value) {
    const control = record(entry)
    if (!control || typeof control.volume !== 'number' || !Number.isFinite(control.volume) ||
        control.volume < 0 || control.volume > 1 || typeof control.muted !== 'boolean' ||
        typeof control.solo !== 'boolean') return null
    settings.push({ volume: control.volume, muted: control.muted, solo: control.solo })
  }
  return settings
}

function parseDraft(value: unknown): WorkstationDraft | null {
  try {
    const candidate = record(value)
    if (!candidate || typeof candidate.id !== 'string' || !candidate.id.trim() || candidate.id.length > 200 ||
        typeof candidate.title !== 'string' || candidate.title.length > 500 ||
        typeof candidate.savedAt !== 'string' || !Number.isFinite(Date.parse(candidate.savedAt))) return null
    const parameters = record(candidate.parameters)
    if (!parameters || !Number.isInteger(parameters.trackIndex) || Number(parameters.trackIndex) < 0) return null

    const score = parseScore(candidate.score)
    const chordConfig = parseChordConfig(parameters.chordConfig)
    const trackMix = parseTrackMix(parameters.trackMix, score)
    if (!chordConfig || !trackMix || (score.tracks.length > 0 && Number(parameters.trackIndex) >= score.tracks.length)) {
      return null
    }

    return {
      id: candidate.id,
      title: candidate.title,
      savedAt: candidate.savedAt,
      score,
      parameters: {
        chordConfig,
        arrangement: parseArrangement(parameters.arrangement, score),
        trackMix,
        trackIndex: Number(parameters.trackIndex),
        sectionTranspositions: parseSectionTranspositions(parameters.sectionTranspositions, score),
      },
    }
  } catch {
    return null
  }
}

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function readDrafts(storage: Storage | undefined): WorkstationDraft[] {
  if (!storage) return []
  try {
    const serialized = storage.getItem(STORAGE_KEY)
    if (!serialized) return []
    const value: unknown = JSON.parse(serialized)
    if (!Array.isArray(value)) return []
    const drafts: WorkstationDraft[] = []
    const ids = new Set<string>()
    for (const entry of value) {
      const draft = parseDraft(entry)
      if (!draft || ids.has(draft.id)) continue
      ids.add(draft.id)
      drafts.push(draft)
    }
    return drafts
  } catch {
    return []
  }
}

function newDraftId(existing: ReadonlySet<string>): string {
  let base: string
  try {
    base = globalThis.crypto?.randomUUID?.() ?? ''
  } catch {
    base = ''
  }
  if (!base) {
    fallbackId += 1
    base = `draft-${Date.now().toString(36)}-${fallbackId.toString(36)}-${Math.random().toString(36).slice(2)}`
  }
  if (!existing.has(base)) return base
  let suffix = 1
  while (existing.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

export function listDrafts(): WorkstationDraft[] {
  return readDrafts(browserStorage())
}

export function saveDraft(draft: Omit<WorkstationDraft, 'id' | 'savedAt'>): WorkstationDraft {
  const storage = browserStorage()
  if (!storage) throw new Error('Browser localStorage is unavailable')

  const existing = readDrafts(storage)
  const id = newDraftId(new Set(existing.map(value => value.id)))
  const parsed = parseDraft({ ...draft, id, savedAt: new Date().toISOString() })
  if (!parsed) throw new Error('Invalid workstation draft')
  storage.setItem(STORAGE_KEY, JSON.stringify([...existing, parsed]))
  return parsed
}

export function loadDraft(id: string): WorkstationDraft | null {
  return listDrafts().find(draft => draft.id === id) ?? null
}

export function deleteDraft(id: string): void {
  const storage = browserStorage()
  if (!storage) return
  const remaining = readDrafts(storage).filter(draft => draft.id !== id)
  storage.setItem(STORAGE_KEY, JSON.stringify(remaining))
}
