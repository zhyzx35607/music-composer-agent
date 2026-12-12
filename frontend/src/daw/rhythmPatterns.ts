import { MAX_BEATS, type Note } from './score'

export interface RhythmPattern {
  id: string
  name: string
  length: number
  notes: { offset: number; duration: number }[]
}

const STORAGE_KEY = 'music-composer.rhythm-patterns.v1'
let fallbackId = 0

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function validateRange(startBeat: number, endBeat: number): void {
  if (!isFiniteNumber(startBeat) || !isFiniteNumber(endBeat) || startBeat < 0 ||
      endBeat <= startBeat || endBeat > MAX_BEATS) {
    throw new Error(`选段范围必须在 0 到 ${MAX_BEATS} 拍内，且结束拍晚于开始拍`)
  }
}

function validateNote(note: Note): void {
  if (!note || !Number.isInteger(note.pitch) || note.pitch < 0 || note.pitch > 127 ||
      !isFiniteNumber(note.start) || note.start < 0 || note.start > MAX_BEATS ||
      !isFiniteNumber(note.duration) || note.duration <= 0 || note.duration > 32 ||
      note.start + note.duration > MAX_BEATS || !Number.isInteger(note.velocity) ||
      note.velocity < 1 || note.velocity > 127) {
    throw new Error('音符参数无效')
  }
}

function isRhythmPattern(value: unknown): value is RhythmPattern {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<RhythmPattern>
  const { id, name, length, notes } = candidate
  return typeof id === 'string' && id.length > 0 &&
    typeof name === 'string' && name.trim().length > 0 &&
    isFiniteNumber(length) && length > 0 && length <= MAX_BEATS &&
    Array.isArray(notes) && notes.length > 0 && notes.every(note =>
      Boolean(note) && isFiniteNumber(note.offset) && note.offset >= 0 &&
      isFiniteNumber(note.duration) && note.duration > 0 && note.offset + note.duration <= length)
}

function validatePattern(pattern: RhythmPattern): void {
  if (!isRhythmPattern(pattern)) throw new Error('节奏型参数无效')
}

function newPatternId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  fallbackId += 1
  return `rhythm-${Date.now().toString(36)}-${fallbackId.toString(36)}`
}

export function loadRhythmPatterns(): RhythmPattern[] {
  try {
    const stored = globalThis.localStorage.getItem(STORAGE_KEY)
    if (!stored) return []
    const value: unknown = JSON.parse(stored)
    return Array.isArray(value) ? value.filter(isRhythmPattern) : []
  } catch {
    return []
  }
}

export function extractRhythmPattern(
  name: string,
  notes: Note[],
  startBeat: number,
  endBeat: number,
): Omit<RhythmPattern, 'id'> {
  validateRange(startBeat, endBeat)
  if (typeof name !== 'string' || !name.trim()) throw new Error('节奏型名称不能为空')
  if (!Array.isArray(notes)) throw new Error('音符列表无效')
  notes.forEach(validateNote)

  const length = endBeat - startBeat
  const selectedNotes = notes
    .filter(note => note.start >= startBeat && note.start < endBeat)
    .sort((left, right) => left.start - right.start)
  if (!selectedNotes.length) throw new Error('选段内没有可保存的音符')

  return {
    name: name.trim(),
    length,
    notes: selectedNotes.map(note => ({
      offset: note.start - startBeat,
      duration: Math.min(note.duration, endBeat - note.start),
    })),
  }
}

export function saveRhythmPattern(
  name: string,
  notes: Note[],
  startBeat: number,
  endBeat: number,
): RhythmPattern {
  const pattern: RhythmPattern = {
    id: newPatternId(),
    ...extractRhythmPattern(name, notes, startBeat, endBeat),
  }
  const patterns = [...loadRhythmPatterns(), pattern]
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(patterns))
  } catch {
    throw new Error('节奏型保存失败，请检查本地存储空间')
  }
  return pattern
}

export function applyRhythmPattern(
  pattern: RhythmPattern,
  targetNotes: Note[],
  startBeat: number,
  endBeat: number,
): Note[] {
  validatePattern(pattern)
  validateRange(startBeat, endBeat)
  if (!Array.isArray(targetNotes)) throw new Error('目标音符列表无效')
  targetNotes.forEach(validateNote)
  if (pattern.length > endBeat - startBeat) throw new Error('节奏型长度超出目标选段范围')

  const selectedTargets = targetNotes
    .map((note, index) => ({ note, index }))
    .filter(({ note }) => note.start >= startBeat && note.start < endBeat)
    .sort((left, right) => left.note.start - right.note.start || left.index - right.index)
  if (selectedTargets.length !== pattern.notes.length) {
    throw new Error('节奏型与目标选段的音符数量不一致')
  }

  const patternNotes = pattern.notes
    .map((note, index) => ({ note, index }))
    .sort((left, right) => left.note.offset - right.note.offset || left.index - right.index)
  const result = targetNotes.slice()
  selectedTargets.forEach(({ note: target, index }, targetIndex) => {
    const rhythm = patternNotes[targetIndex].note
    result[index] = {
      ...target,
      start: startBeat + rhythm.offset,
      duration: rhythm.duration,
    }
  })
  return result
}
