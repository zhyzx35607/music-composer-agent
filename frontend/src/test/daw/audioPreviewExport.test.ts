import { expect, it } from 'vitest'
import { audioPreviewTrackIndexes } from '../../daw/audioPreviewExport'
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
