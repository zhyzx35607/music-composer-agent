import { beforeEach, describe, expect, it } from 'vitest'
import { defaultChordAccompaniment } from '../../daw/accompaniment'
import { deleteDraft, listDrafts, loadDraft, saveDraft, type WorkstationDraft } from '../../daw/drafts'
import { emptyArrangement } from '../../daw/sectionArranger'
import { demoScore } from '../../daw/score'

const emptyDraft = (title = 'Untitled'): Omit<WorkstationDraft, 'id' | 'savedAt'> => {
  const score = demoScore()
  score.tracks = score.tracks.map(track => ({ ...track, notes: [] }))
  return {
    title,
    score,
    parameters: {
      chordConfig: defaultChordAccompaniment(score),
      arrangement: emptyArrangement(),
      trackMix: [],
      trackIndex: 0,
    },
  }
}

describe('workstation drafts', () => {
  beforeEach(() => localStorage.clear())

  it('persists a draft and supports repeated reads', () => {
    const saved = saveDraft(emptyDraft('Saved song'))

    expect(saved.id).toBeTruthy()
    expect(saved.savedAt).toBeTruthy()
    expect(listDrafts()).toEqual([saved])
    expect(loadDraft(saved.id)).toEqual(saved)
    expect(loadDraft(saved.id)).toEqual(saved)
  })

  it('keeps drafts with duplicate titles separate', () => {
    const first = saveDraft(emptyDraft('Same title'))
    const second = saveDraft(emptyDraft('Same title'))

    expect(second.id).not.toBe(first.id)
    expect(listDrafts()).toHaveLength(2)
    expect(listDrafts().map(draft => draft.title)).toEqual(['Same title', 'Same title'])
    expect(loadDraft(first.id)).toEqual(first)
    expect(loadDraft(second.id)).toEqual(second)
  })

  it('allows saving a score with no notes', () => {
    const saved = saveDraft(emptyDraft('Blank composition'))

    expect(saved.score.tracks.every(track => track.notes.length === 0)).toBe(true)
    expect(loadDraft(saved.id)?.score).toEqual(saved.score)
  })

  it('deletes only the selected draft', () => {
    const first = saveDraft(emptyDraft('First'))
    const second = saveDraft(emptyDraft('Second'))

    deleteDraft(first.id)

    expect(loadDraft(first.id)).toBeNull()
    expect(listDrafts()).toEqual([second])
  })

  it('skips malformed records without discarding valid drafts', () => {
    const valid = saveDraft(emptyDraft('Valid'))
    const key = Object.keys(localStorage)[0]
    const stored = JSON.parse(localStorage.getItem(key)!) as unknown[]
    localStorage.setItem(key, JSON.stringify([
      ...stored,
      { ...valid, id: 'malformed-score', score: { version: '1.0', tracks: [] } },
      null,
    ]))

    expect(listDrafts()).toEqual([valid])
    expect(loadDraft('malformed-score')).toBeNull()

    const next = saveDraft(emptyDraft('Next'))
    expect(listDrafts()).toEqual([valid, next])
  })
})
