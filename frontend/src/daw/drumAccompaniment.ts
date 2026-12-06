import { measureBeats, type DrumAccompanimentConfig, type Score, type Track } from './score'

export const DRUM_ACCOMPANIMENT_TRACK = '鼓组伴奏'

export function defaultDrumAccompaniment(score: Score): DrumAccompanimentConfig {
  return {
    enabled: true,
    pattern: 'pop',
    bpm: score.tempo_bpm,
    intensity: 96,
    volume: 0.8,
    startBar: 1,
    endBar: Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature))),
    muted: false,
  }
}

export function createDrumTrack(score: Score, settings: DrumAccompanimentConfig): Track {
  const beatsPerBar = measureBeats(score.time_signature)
  const firstBeat = (settings.startBar - 1) * beatsPerBar
  const lastBeat = Math.min(settings.endBar * beatsPerBar, score.total_beats)
  const notes: Track['notes'] = []
  const hit = (pitch: number, barOffset: number, beat: number, accent: number) => {
    const absoluteBeat = firstBeat + barOffset + beat
    if (beat >= beatsPerBar || absoluteBeat >= lastBeat) return
    const velocity = Math.max(1, Math.min(127, Math.round(settings.intensity * settings.volume * accent)))
    notes.push({ pitch, start: absoluteBeat, duration: 0.1, velocity })
  }

  if (settings.enabled) {
    const quarterCount = Math.ceil(beatsPerBar)
    const kickBeats = settings.pattern === 'pop' ? [0, 2] : [0, 1.5, 2, 3]
    for (let bar = settings.startBar; bar <= settings.endBar; bar++) {
      const offset = (bar - settings.startBar) * beatsPerBar
      for (const beat of kickBeats) hit(36, offset, beat, beat === 0 ? 1 : 0.9)
      const snareBeats = quarterCount >= 4 ? [1, 3] : [1]
      for (const beat of snareBeats) hit(38, offset, beat, beat === 3 ? 0.98 : 0.88)
      for (let beat = 0; beat < beatsPerBar; beat += 0.5) {
        const rockAccent = settings.pattern === 'rock' && beat % 1 === 0 ? 0.92 : 0.7
        hit(42, offset, beat, beat % 1 === 0 ? rockAccent : 0.58)
      }
      if (settings.pattern === 'rock' && bar === settings.startBar) hit(49, offset, 0, 0.78)
    }
  }

  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  return {
    name: DRUM_ACCOMPANIMENT_TRACK,
    role: 'drums',
    instrument: 'standard_drum_kit',
    channel: 9,
    program: 0,
    is_drum: true,
    notes,
  }
}

export function withDrumAccompaniment(score: Score, settings: DrumAccompanimentConfig): Score {
  const tracks = score.tracks.filter(track => track.name !== DRUM_ACCOMPANIMENT_TRACK)
  if (tracks.length >= 32) throw new Error('作品已有 32 条轨道，无法再添加鼓轨')
  const track = createDrumTrack(score, settings)
  return {
    ...score,
    tempo_bpm: settings.bpm,
    duration_seconds: score.total_beats * 60 / settings.bpm,
    tracks: [...tracks, track],
    drum_accompaniment: { ...settings },
  }
}
