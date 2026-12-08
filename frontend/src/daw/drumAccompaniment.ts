import { measureBeats, type DrumAccompanimentConfig, type Score, type Track } from './score'

export const DRUM_ACCOMPANIMENT_TRACK = '鼓组伴奏'
export const DRUM_ACCOMPANIMENT_GENERATOR = 'music-composer-agent/drum-accompaniment:v1'
export const DRUM_ACCOMPANIMENT_MIDI_MARKER = DRUM_ACCOMPANIMENT_GENERATOR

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
  if (score.time_signature !== '4/4') throw new Error('鼓组伴奏首版仅支持 4/4 拍作品')
  const beatsPerBar = measureBeats(score.time_signature)
  const barCount = Math.max(1, Math.ceil(score.total_beats / beatsPerBar))
  if (settings.pattern !== 'pop' && settings.pattern !== 'rock' && settings.pattern !== 'light') {
    throw new Error('请选择流行、摇滚或轻节奏鼓型')
  }
  if (!Number.isInteger(settings.startBar) || !Number.isInteger(settings.endBar) ||
      settings.startBar < 1 || settings.endBar < settings.startBar || settings.endBar > barCount) {
    throw new Error(`小节范围应为 1 至 ${barCount} 之间的整数，结束小节不能早于起始小节`)
  }
  if (!Number.isInteger(settings.intensity) || settings.intensity < 1 || settings.intensity > 127) {
    throw new Error('鼓组力度应为 1 至 127 之间的整数')
  }
  if (!Number.isFinite(settings.volume) || settings.volume < 0 || settings.volume > 1) {
    throw new Error('鼓组音量应为 0 至 1 之间的数值')
  }
  const firstBeat = (settings.startBar - 1) * beatsPerBar
  const lastBeat = Math.min(settings.endBar * beatsPerBar, score.total_beats)
  const notes: Track['notes'] = []
  const hit = (pitch: number, barOffset: number, beat: number, accent: number) => {
    const absoluteBeat = firstBeat + barOffset + beat
    if (beat >= beatsPerBar || absoluteBeat >= lastBeat) return
    const velocity = Math.max(1, Math.min(127, Math.round(settings.intensity * settings.volume * accent)))
    notes.push({ pitch, start: absoluteBeat, duration: 0.1, velocity })
  }

  if (settings.enabled && settings.volume > 0) {
    for (let bar = settings.startBar; bar <= settings.endBar; bar++) {
      const offset = (bar - settings.startBar) * beatsPerBar
      if (settings.pattern === 'light') {
        for (const beat of [0, 2]) hit(36, offset, beat, beat === 0 ? 1 : 0.88)
        for (const beat of [1, 3]) hit(37, offset, beat, 0.82)
        for (let beat = 0; beat < beatsPerBar; beat++) hit(42, offset, beat, beat === 0 || beat === 2 ? 0.58 : 0.48)
      } else {
        const kickBeats = settings.pattern === 'pop' ? [0, 2] : [0, 1.5, 2.5]
        for (const beat of kickBeats) hit(36, offset, beat, beat === 0 ? 1 : 0.88)
        for (const beat of [1, 3]) hit(38, offset, beat, beat === 1 ? 0.84 : 0.9)
        for (let beat = 0; beat < beatsPerBar; beat += 0.5) {
          const accented = beat % 1 === 0
          const openHat = settings.pattern === 'pop' && bar % 2 === 0 && beat === 3.5
          if (!openHat) hit(42, offset, beat, accented ? (settings.pattern === 'rock' ? 0.76 : 0.64) : 0.48)
        }
        if (settings.pattern === 'pop' && bar % 2 === 0) hit(46, offset, 3.5, 0.62)
        if (settings.pattern === 'rock' && bar % 4 === 1) hit(49, offset, 0, 0.86)
      }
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
    generated_by: DRUM_ACCOMPANIMENT_GENERATOR,
    notes,
  }
}

export function withDrumAccompaniment(score: Score, settings: DrumAccompanimentConfig): Score {
  const tracks = [...score.tracks]
  const targetIndex = tracks.findIndex(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)
  if (targetIndex < 0 && tracks.length >= 32) throw new Error('作品已有 32 条轨道，无法再添加鼓轨')
  const track = createDrumTrack(score, settings)
  if (targetIndex >= 0) tracks[targetIndex] = track
  else tracks.push(track)
  return {
    ...score,
    duration_seconds: score.total_beats * 60 / score.tempo_bpm,
    tracks,
    drum_accompaniment: { ...settings, bpm: score.tempo_bpm },
  }
}
