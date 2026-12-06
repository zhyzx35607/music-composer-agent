import type { Score, Track } from './score'

export interface TrackMixControl {
  volume: number
  muted: boolean
  solo: boolean
}

/** Settings stay aligned with score.tracks and are stored beside (not inside) the score. */
export type TrackMixSettings = TrackMixControl[]

const identityBase = (track: Track) => [track.name, track.role, track.channel, track.program, track.is_drum].join('|')

/** Stable across note edits; the occurrence suffix keeps otherwise identical tracks distinct. */
export function trackMixIdentity(tracks: Track[], index: number): string {
  const base = identityBase(tracks[index])
  const occurrence = tracks.slice(0, index).filter(track => identityBase(track) === base).length
  return `${base}|${occurrence}`
}

export const emptyTrackMixSettings = (): TrackMixSettings => []

function readControl(value: unknown): TrackMixControl {
  if (!value || typeof value !== 'object') return { volume: 1, muted: false, solo: false }
  const control = value as Partial<TrackMixControl>
  return {
    volume: typeof control.volume === 'number' && Number.isFinite(control.volume)
      ? Math.max(0, Math.min(1, control.volume)) : 1,
    muted: control.muted === true,
    solo: control.solo === true,
  }
}

/** Retain only settings for tracks in this score and supply defaults for new tracks. */
export function normalizeTrackMixSettings(score: Score, value?: unknown): TrackMixSettings {
  const saved = Array.isArray(value) ? value : []
  return score.tracks.map((_, index) => readControl(saved[index]))
}

/** Make an immutable playback/export score with the same mute, solo, and volume rules. */
export function applyTrackMix(score: Score, value?: unknown): Score {
  const settings = normalizeTrackMixSettings(score, value)
  const soloActive = settings.some(control => control.solo)
  return {
    ...score,
    tracks: score.tracks.map((track, index) => {
      const control = settings[index]
      const audible = !control.muted && control.volume > 0 && (!soloActive || control.solo)
      return {
        ...track,
        notes: audible ? track.notes.map(note => ({
          ...note,
          // Synth scales amplitude by velocity^1.45, so this preserves linear fader gain.
          velocity: note.velocity * control.volume ** (1 / 1.45),
        })) : [],
      }
    }),
    midi_source: undefined,
  }
}
