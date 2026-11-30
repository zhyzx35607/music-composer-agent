import { measureBeats, parseScore, type Note, type Score } from './score'

export interface LocalRevision {
  id: string
  parent_id: string | null
  title: string
  music_sha256: string
  score: Score
}
export interface ImportedNode {
  id: string
  parent_id: string | null
  title: string
  music_sha256?: string
  plan_sha256?: string
}
export interface Difference {
  added: number
  removed: number
  modified: number
  measures: number[]
  tempoChanged: boolean
  meterChanged: boolean
  tracksChanged: boolean
}

const signature = (note: Note) => `${note.pitch}:${note.start}:${note.duration}:${note.velocity}`
const location = (note: Note) => String(note.start)
const trackInfo = (track: Score['tracks'][number]) => [track.name, track.program, track.channel, track.role, track.instrument]
const byKey = (notes: Note[], key: (note: Note) => string) => {
  const groups = new Map<string, Note[]>()
  for (const note of notes) {
    const id = key(note)
    const group = groups.get(id) ?? []
    group.push(note)
    groups.set(id, group)
  }
  return groups
}

export function compareScores(before: Score, after: Score): Difference {
  const measures = new Set<number>()
  const bar = (note: Note, score: Score) => {
    const length = measureBeats(score.time_signature)
    const last = Math.ceil((note.start + note.duration) / length)
    for (let i = Math.floor(note.start / length) + 1; i <= last; i++) measures.add(i)
  }
  let added = 0, removed = 0, modified = 0
  for (let i = 0; i < Math.max(before.tracks.length, after.tracks.length); i++) {
    const left = byKey(before.tracks[i]?.notes ?? [], location)
    const right = byKey(after.tracks[i]?.notes ?? [], location)
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      const old = left.get(key) ?? []
      const next = right.get(key) ?? []
      const unmatchedOld: Note[] = []
      const unmatchedNext = byKey(next, signature)
      for (const note of old) {
        const match = unmatchedNext.get(signature(note))
        if (match?.length) match.pop()
        else unmatchedOld.push(note)
      }
      const changed = [...unmatchedNext.values()].flat()
      const changedByPitch = new Map<string, Note[]>()
      for (const note of changed) {
        const id = String(note.pitch)
        const group = changedByPitch.get(id) ?? []
        group.push(note)
        changedByPitch.set(id, group)
      }
      const remainingOld: Note[] = []
      let pairs = 0
      for (const note of unmatchedOld) {
        const matchingPitch = changedByPitch.get(String(note.pitch))
        if (matchingPitch?.length) { matchingPitch.pop(); pairs++ }
        else remainingOld.push(note)
      }
      const unmatchedChanged = [...changedByPitch.values()].flat()
      pairs += Math.min(remainingOld.length, unmatchedChanged.length)
      modified += pairs
      removed += unmatchedOld.length - pairs
      added += changed.length - pairs
      unmatchedOld.forEach(note => bar(note, before))
      changed.forEach(note => bar(note, after))
    }
  }
  return { added, removed, modified, measures: [...measures].sort((a, b) => a - b),
    tempoChanged: before.tempo_bpm !== after.tempo_bpm, meterChanged: before.time_signature !== after.time_signature,
    tracksChanged: JSON.stringify(before.tracks.map(trackInfo)) !== JSON.stringify(after.tracks.map(trackInfo)) }
}

export async function captureRevision(score: Score, parent: string | null, title: string): Promise<LocalRevision> {
  if (!globalThis.crypto?.subtle) throw new Error('Version evidence requires HTTPS or localhost')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(score)))
  const digest = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('')
  return { id: crypto.randomUUID(), parent_id: parent, title, music_sha256: digest, score }
}

export interface TreeRow<T> { node: T; depth: number }
export function flattenTree<T extends ImportedNode>(nodes: readonly T[]): TreeRow<T>[] {
  const children = new Map<string | null, T[]>()
  const known = new Set(nodes.map(node => node.id))
  for (const node of nodes) {
    const parent = node.parent_id && known.has(node.parent_id) ? node.parent_id : null
    const siblings = children.get(parent) ?? []
    siblings.push(node)
    children.set(parent, siblings)
  }
  const visited = new Set<string>()
  const result: TreeRow<T>[] = []
  const visit = (roots: T[]) => {
    const stack = roots.map(node => ({ node, depth: 0 })).reverse()
    while (stack.length) {
      const entry = stack.pop()!
      if (visited.has(entry.node.id)) continue
      visited.add(entry.node.id)
      result.push(entry)
      const descendants = children.get(entry.node.id) ?? []
      for (const node of [...descendants].reverse()) stack.push({ node, depth: entry.depth + 1 })
    }
  }
  visit(children.get(null) ?? [])
  for (const node of nodes) if (!visited.has(node.id)) visit([node])
  return result
}

export function parseLineage(value: unknown): ImportedNode[] {
  if (!value || typeof value !== 'object') return []
  const list = (value as { nodes?: unknown }).nodes
  if (!Array.isArray(list)) return []
  const ids = new Set<string>()
  const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value) ? value : undefined
  return list.slice(0, 500).flatMap((node): ImportedNode[] => {
    if (!node || typeof node.id !== 'string' || ids.has(node.id)) return []
    ids.add(node.id)
    return [{ id: node.id, parent_id: typeof node.parent_id === 'string' ? node.parent_id : null,
      title: typeof node.title === 'string' ? node.title : node.id,
      music_sha256: digest(node.music_sha256), plan_sha256: digest(node.plan_sha256) }]
  })
}

const STORAGE_KEY = 'composer-v2.revisions'
export function loadRevisions(): LocalRevision[] {
  try {
    const stored: Array<{ id: string; score: unknown }> = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    const lineage = parseLineage({ nodes: stored })
    return lineage.flatMap(node => {
      const candidate = stored.find((entry: { id: string; score: unknown }) => entry.id === node.id)
      if (!node.music_sha256) return []
      if (!candidate) return []
      return [{ ...node, music_sha256: node.music_sha256, score: parseScore(candidate.score) }]
    })
  } catch {
    return []
  }
}

export function storeRevisions(revisions: LocalRevision[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(revisions))
}
