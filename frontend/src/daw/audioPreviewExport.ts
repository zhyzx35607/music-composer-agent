import { DRUM_ACCOMPANIMENT_GENERATOR } from './drumAccompaniment'
import { CHORD_TRACK_NAME } from './accompaniment'
import type { Score, Track } from './score'
import type { TrackMixSettings } from './trackMix'

export interface AudioPreviewRange {
  startSeconds?: number
  endSeconds?: number
  includeAccompaniment: boolean
}

const accompanimentName = /伴奏|和弦|节奏|鼓|backing|accompaniment|chord|harmony|drum|percussion/i
const accompanimentRole = /伴奏|和弦|节奏|鼓|accompaniment|backing|chord|harmony|drums?|percussion|rhythm/i
const backingBassName = /伴奏低音|低音伴奏|backing[\s_-]*bass|bass[\s_-]*backing|低音[\s·_-]*脚步/i

export function isAudioPreviewAccompanimentTrack(track: Track): boolean {
  return track.name === CHORD_TRACK_NAME || track.is_drum ||
    accompanimentName.test(track.name) || accompanimentRole.test(track.role) ||
    backingBassName.test(track.name) ||
    track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR ||
    /accompaniment|backing|chord|harmony|drum|percussion/i.test(track.generated_by ?? '')
}

export function audioPreviewTrackIndexes(score: Pick<Score, 'tracks'>, includeAccompaniment: boolean): number[] {
  return score.tracks.flatMap((track, index) =>
    includeAccompaniment || !isAudioPreviewAccompanimentTrack(track) ? [index] : [])
}

export function hasNonEmptyAccompaniment(score: Pick<Score, 'tracks'>): boolean {
  return score.tracks.some(track => track.notes.length > 0 && isAudioPreviewAccompanimentTrack(track))
}

export function playbackMuteOverlay(
  score: Pick<Score, 'tracks'>,
  mutedTracks: ReadonlySet<number>,
  accompanimentOnly: boolean,
): Set<number> {
  const muted = new Set(mutedTracks)
  if (accompanimentOnly) {
    audioPreviewTrackIndexes(score, false).forEach(index => muted.add(index))
  }
  return muted
}

export function audioPreviewTrackMix(
  score: Pick<Score, 'tracks'>,
  settings: TrackMixSettings,
  includeAccompaniment: boolean,
): TrackMixSettings {
  return audioPreviewTrackIndexes(score, includeAccompaniment).map(index => settings[index] ?? {
    volume: 1,
    muted: false,
    solo: false,
  })
}

/** Make an immutable score clipped to the requested playback-time range. */
export function buildAudioPreviewScore(score: Score, range: AudioPreviewRange): Score {
  const secondsPerBeat = 60 / score.tempo_bpm
  const contentEndBeat = Math.max(score.total_beats,
    ...score.tracks.flatMap(track => track.notes.map(note => note.start + note.duration)))
  const contentDuration = contentEndBeat * secondsPerBeat
  const startSeconds = range.startSeconds ?? 0
  const endSeconds = range.endSeconds ?? contentDuration

  if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) ||
      startSeconds < 0 || endSeconds <= startSeconds || endSeconds > contentDuration) {
    throw new Error(`导出范围应在 0 至 ${contentDuration.toFixed(1)} 秒之间，结束时间需晚于起始时间。`)
  }

  const startBeat = startSeconds / secondsPerBeat
  const endBeat = endSeconds / secondsPerBeat
  const trackIndexes = audioPreviewTrackIndexes(score, range.includeAccompaniment)
  const tracks = trackIndexes.map(index => score.tracks[index]).map(track => ({
    ...track,
    notes: track.notes.flatMap(note => {
      const clippedStart = Math.max(note.start, startBeat)
      const clippedEnd = Math.min(note.start + note.duration, endBeat)
      if (clippedEnd <= clippedStart) return []
      return [{
        ...note,
        start: clippedStart - startBeat,
        duration: clippedEnd - clippedStart,
      }]
    }),
  }))

  return {
    ...score,
    total_beats: endBeat - startBeat,
    duration_seconds: endSeconds - startSeconds,
    tracks,
    midi_source: undefined,
  }
}
