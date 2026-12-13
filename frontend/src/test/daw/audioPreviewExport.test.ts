import { expect, it } from 'vitest'
import { audioPreviewTrackIndexes, hasNonEmptyAccompaniment, playbackMuteOverlay } from '../../daw/audioPreviewExport'
import type { Track } from '../../daw/score'

const track = (name: string, role: string, generated_by?: string): Track => ({
  name, role, instrument: '', channel: 0, program: 0, is_drum: false, notes: [], generated_by,
})

it('omits accompaniment tracks marked by name, role, or generator', () => {
  const score = {
    tracks: [
      track('旋律', 'melody'),
      track('轻节奏鼓轨', 'other'),
      track('声部', 'rhythm'),
      track('声部', 'percussion'),
      track('声部', 'other', 'editor-chord-suggestions'),
    ],
  }

  expect(audioPreviewTrackIndexes(score, false)).toEqual([0])
  expect(audioPreviewTrackIndexes(score, true)).toEqual([0, 1, 2, 3, 4])
})

it('only offers accompaniment playback when a classified accompaniment track has notes', () => {
  const score = {
    tracks: [
      { ...track('旋律', 'melody'), notes: [{ start: 0, duration: 1, pitch: 60, velocity: 1 }] },
      { ...track('和弦伴奏', 'other'), notes: [{ start: 0, duration: 1, pitch: 48, velocity: 1 }] },
    ],
  }

  expect(hasNonEmptyAccompaniment(score)).toBe(true)
  expect(hasNonEmptyAccompaniment({ tracks: [track('和弦伴奏', 'other')] })).toBe(false)
  expect(hasNonEmptyAccompaniment({ tracks: [score.tracks[0]] })).toBe(false)
})

it('adds only non-accompaniment tracks to the playback mute overlay', () => {
  const score = { tracks: [track('旋律', 'melody'), track('和弦伴奏', 'other'), track('鼓组', 'drums')] }
  const savedMutedTracks = new Set([2])

  expect(playbackMuteOverlay(score, savedMutedTracks, true)).toEqual(new Set([0, 2]))
  expect(playbackMuteOverlay(score, savedMutedTracks, false)).toEqual(new Set([2]))
  expect(savedMutedTracks).toEqual(new Set([2]))
})
