import { measureBeats, type Note, type Score } from './score'

export const LEAD_SHEET_KEYS = [
  'Cb major', 'Gb major', 'Db major', 'Ab major', 'Eb major', 'Bb major', 'F major', 'C major',
  'G major', 'D major', 'A major', 'E major', 'B major', 'F# major', 'C# major',
  'Ab minor', 'Eb minor', 'Bb minor', 'F minor', 'C minor', 'G minor', 'D minor', 'A minor',
  'E minor', 'B minor', 'F# minor', 'C# minor', 'G# minor', 'D# minor', 'A# minor',
]

export interface LeadSheetOptions {
  key?: string
  title?: string
  composer?: string
  quantize?: 4 | 8 | 16 | 32
  sections?: Record<number, string>
}
export interface NotationEvent {
  pitch: number | null
  start: number
  duration: number
  type: string
  dots: number
  tieStart: boolean
  tieStop: boolean
}
export interface LeadMeasure {
  number: number
  start: number
  chord: string
  section: string
  events: NotationEvent[]
}
export interface LeadSheet {
  title: string
  composer: string
  key: string
  fifths: number
  tempo: number
  meter: string
  barBeats: number
  trackName: string
  notes: Note[]
  measures: LeadMeasure[]
}

const letters = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
const naturalPitches = [0, 2, 4, 5, 7, 9, 11]
const sharpNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const flatNames = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const durations: Array<[number, string, number]> = [
  [6, 'whole', 1], [4, 'whole', 0], [3, 'half', 1], [2, 'half', 0],
  [1.5, 'quarter', 1], [1, 'quarter', 0], [0.75, 'eighth', 1], [0.5, 'eighth', 0],
  [0.375, '16th', 1], [0.25, '16th', 0], [0.1875, '32nd', 1], [0.125, '32nd', 0],
]
export function normalizeLeadSheetKey(value: string): string {
  if (LEAD_SHEET_KEYS.includes(value)) return value
  const match = /^([A-G](?:#|b)?)(?:\s+(minor|major|dorian|phrygian|lydian|mixolydian|locrian|pentatonic))?/i.exec(value.trim())
  if (!match) return 'C major'
  const key = match[1] + (match[2]?.toLowerCase() === 'minor' ? ' minor' : ' major')
  return LEAD_SHEET_KEYS.includes(key) ? key : 'C major'
}
const escapeXml = (value: string | number) => String(value)
  .replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]!)
  .replace(/'/g, '&apos;')
function signature(fifths: number): Record<string, number> {
  const order = fifths < 0 ? ['B', 'E', 'A', 'D', 'G', 'C', 'F'] : ['F', 'C', 'G', 'D', 'A', 'E', 'B']
  return Object.fromEntries(order.slice(0, Math.abs(fifths)).map(letter => [letter, Math.sign(fifths)]))
}

function spell(pitch: number, fifths: number) {
  const expected = signature(fifths)
  const candidates = letters.flatMap((step, index) => [-1, 0, 1].filter(alter =>
    (naturalPitches[index] + alter + 12) % 12 === pitch % 12).map(alter => ({ step, index, alter })))
  candidates.sort((a, b) => {
    const rank = (note: typeof a) => note.alter === (expected[note.step] ?? 0) ? 0
      : note.alter === 0 ? 1 : Math.sign(note.alter) === Math.sign(fifths || 1) ? 2 : 3
    return rank(a) - rank(b)
  })
  const note = candidates[0]
  return { ...note, octave: (pitch - naturalPitches[note.index] - note.alter) / 12 - 1,
    position: ((pitch - naturalPitches[note.index] - note.alter) / 12 - 1) * 7 + note.index }
}

function inferChord(score: Score, start: number, length: number, key: string, fifths: number) {
  const weights = Array<number>(12).fill(0)
  for (const track of score.tracks.filter(track => !track.is_drum)) for (const note of track.notes) {
    weights[note.pitch % 12] += Math.max(0, Math.min(start + length, note.start + note.duration) - Math.max(start, note.start))
  }
  if (!weights.some(Boolean)) return 'N.C.'
  const tonicText = key.split(' ')[0]
  const letterIndex = letters.indexOf(tonicText[0])
  const tonic = (naturalPitches[letterIndex] + (tonicText.includes('#') ? 1 : tonicText.includes('b') ? -1 : 0) + 12) % 12
  const minor = key.endsWith('minor')
  const scale = minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]
  const candidates = scale.map((degree, index) => {
    const root = (tonic + degree) % 12
    const third = (scale[(index + 2) % 7] - degree + 12) % 12
    const fifth = (scale[(index + 4) % 7] - degree + 12) % 12
    const members = [root, (root + third) % 12, (root + fifth) % 12]
    return { root, suffix: fifth === 6 ? 'dim' : third === 3 ? 'm' : '',
      score: weights.reduce((sum, weight, pitch) => sum + weight * (members.includes(pitch) ? 1 : -0.65), 0) + weights[root] * 0.12 + (index === 0 ? 0.025 : 0) }
  })
  candidates.sort((a, b) => b.score - a.score)
  return (fifths < 0 ? flatNames : sharpNames)[candidates[0].root] + candidates[0].suffix
}

/** Quantize the highest simultaneous melody voice and fill complete measures. */
export function buildLeadSheet(score: Score, trackIndex = 0, options: LeadSheetOptions = {}): LeadSheet {
  const track = score.tracks[trackIndex]
  if (!track || track.is_drum || !track.notes.length) throw new Error('Choose a melody track containing pitched notes')
  const key = normalizeLeadSheetKey(options.key ?? score.key)
  const keyIndex = LEAD_SHEET_KEYS.indexOf(key)
  if (keyIndex < 0) throw new Error('Choose a supported major or minor key signature')
  const fifths = keyIndex % 15 - 7
  const grid = 4 / (options.quantize ?? 16)
  const barBeats = measureBeats(score.time_signature)
  const source = track.notes.map(note => {
    const start = Math.max(0, Math.round(note.start / grid) * grid)
    const end = Math.max(start + grid, Math.round((note.start + note.duration) / grid) * grid)
    return { ...note, start, duration: end - start }
  }).sort((a, b) => a.start - b.start || b.pitch - a.pitch)
  const notes: Note[] = []
  for (const note of source) {
    const previous = notes.at(-1)
    if (previous?.start === note.start) continue
    if (previous && previous.start + previous.duration > note.start) previous.duration = note.start - previous.start
    notes.push({ ...note })
  }
  const end = Math.max(...notes.map(note => note.start + note.duration))
  const count = Math.max(1, Math.ceil(end / barBeats))
  const measures: LeadMeasure[] = Array.from({ length: count }, (_, index) => ({
    number: index + 1, start: index * barBeats,
    chord: score.chord_progression[index % score.chord_progression.length] && score.chord_progression[index % score.chord_progression.length] !== 'N.C.'
      ? score.chord_progression[index % score.chord_progression.length]
      : inferChord(score, index * barBeats, barBeats, key, fifths),
    section: options.sections?.[index + 1] ?? (index === 0 ? 'A' : ''), events: [],
  }))
  const add = (pitch: number | null, from: number, to: number) => {
    let cursor = from
    while (cursor < to - 1e-7) {
      const measure = measures[Math.floor((cursor + 1e-7) / barBeats)]
      const available = Math.min(to, measure.start + barBeats) - cursor
      const [duration, type, dots] = durations.find(([length]) => length <= available + 1e-7) ?? durations.at(-1)!
      measure.events.push({ pitch, start: cursor, duration, type, dots,
        tieStop: pitch !== null && cursor > from, tieStart: pitch !== null && cursor + duration < to - 1e-7 })
      cursor += duration
    }
  }
  let cursor = 0
  for (const note of notes) {
    if (note.start > cursor) add(null, cursor, note.start)
    add(note.pitch, note.start, note.start + note.duration)
    cursor = note.start + note.duration
  }
  if (cursor < count * barBeats) add(null, cursor, count * barBeats)
  return { title: options.title?.trim() || score.title, composer: options.composer?.trim() ?? '', key,
    fifths, tempo: score.tempo_bpm, meter: score.time_signature, barBeats, trackName: track.name, notes, measures }
}

function harmony(chord: string) {
  const match = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/.exec(chord)
  if (!match) return '<direction><direction-type><words>' + escapeXml(chord) + '</words></direction-type></direction>'
  const [, root, accidental, suffix, bass, bassAlter] = match
  const kinds: Record<string, string> = { '': 'major', m: 'minor', min: 'minor', maj7: 'major-seventh', m7: 'minor-seventh', '7': 'dominant', dim: 'diminished', aug: 'augmented', sus4: 'suspended-fourth', sus2: 'suspended-second', '6': 'major-sixth', m6: 'minor-sixth', '9': 'dominant-ninth', add9: 'major' }
  const alter = (value: string) => value ? '<root-alter>' + (value === '#' ? 1 : -1) + '</root-alter>' : ''
  const bassXml = bass ? '<bass><bass-step>' + bass + '</bass-step>' + (bassAlter ? '<bass-alter>' + (bassAlter === '#' ? 1 : -1) + '</bass-alter>' : '') + '</bass>' : ''
  const degree = suffix === 'add9' ? '<degree><degree-value>9</degree-value><degree-alter>0</degree-alter><degree-type>add</degree-type></degree>' : ''
  return '<harmony><root><root-step>' + root + '</root-step>' + alter(accidental) + '</root><kind text="' + escapeXml(suffix || 'major') + '">' + (kinds[suffix] ?? 'other') + '</kind>' + bassXml + degree + '</harmony>'
}

export function leadSheetMusicXml(sheet: LeadSheet): string {
  const [beats, beatType] = sheet.meter.split('/')
  const bars = sheet.measures.map((measure, index) => {
    const attributes = index === 0 ? '<attributes><divisions>16</divisions><key><fifths>' + sheet.fifths + '</fifths><mode>' + (sheet.key.endsWith('minor') ? 'minor' : 'major') + '</mode></key><time><beats>' + beats + '</beats><beat-type>' + beatType + '</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>' + sheet.tempo + '</per-minute></metronome></direction-type><sound tempo="' + sheet.tempo + '"/></direction>' : ''
    const section = measure.section ? '<direction placement="above"><direction-type><rehearsal>' + escapeXml(measure.section) + '</rehearsal></direction-type></direction>' : ''
    const events = measure.events.map(event => {
      const pitch = event.pitch === null ? null : spell(event.pitch, sheet.fifths)
      const pitchXml = pitch ? '<pitch><step>' + pitch.step + '</step>' + (pitch.alter ? '<alter>' + pitch.alter + '</alter>' : '') + '<octave>' + pitch.octave + '</octave></pitch>' : '<rest/>'
      const ties = (event.tieStop ? '<tie type="stop"/>' : '') + (event.tieStart ? '<tie type="start"/>' : '')
      const notations = event.tieStart || event.tieStop ? '<notations>' + (event.tieStop ? '<tied type="stop"/>' : '') + (event.tieStart ? '<tied type="start"/>' : '') + '</notations>' : ''
      return '<note>' + pitchXml + '<duration>' + Math.round(event.duration * 16) + '</duration>' + ties + '<type>' + event.type + '</type>' + '<dot/>'.repeat(event.dots) + notations + '</note>'
    }).join('')
    return '<measure number="' + measure.number + '">' + attributes + section + harmony(measure.chord) + events + (index === sheet.measures.length - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : '') + '</measure>'
  }).join('\n')
  return '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n<score-partwise version="4.0"><work><work-title>' + escapeXml(sheet.title) + '</work-title></work><movement-title>' + escapeXml(sheet.title) + '</movement-title><identification><creator type="composer">' + escapeXml(sheet.composer) + '</creator><encoding><software>Music Composer Agent</software></encoding></identification><part-list><score-part id="P1"><part-name>' + escapeXml(sheet.trackName) + '</part-name></score-part></part-list><part id="P1">\n' + bars + '\n</part></score-partwise>\n'
}

function restShape(type: string, x: number, y: number) {
  if (type === 'whole' || type === 'half') return '<rect x="' + (x - 5) + '" y="' + (y + (type === 'whole' ? -20 : -24)) + '" width="11" height="4"/>'
  if (type === 'quarter') return '<path d="M' + (x - 2) + ' ' + (y - 32) + ' l7 10 -6 7 5 7 q-12 -6 -6 7 q-10 -10 0 -13 l-4 -7 6 -6z"/>'
  const flags = type === '32nd' ? 3 : type === '16th' ? 2 : 1
  return '<path d="M' + (x + 4) + ' ' + (y - 27) + ' l-8 29" fill="none" stroke="#172033" stroke-width="1.8"/>' +
    Array.from({ length: flags }, (_, index) => '<circle cx="' + (x - index * 2) + '" cy="' + (y - 25 + index * 7) + '" r="3"/><path d="M' + (x - index * 2) + ' ' + (y - 22 + index * 7) + ' q5 3 5 -5" fill="none" stroke="#172033"/>').join('')
}

/** Self-contained, scalable engraving used by both the preview and SVG download. */
export function leadSheetSvg(sheet: LeadSheet, activeMeasure = 0): string {
  const pageWidth = 1040, margin = 36, available = pageWidth - margin * 2
  const layouts: Array<{ measure: LeadMeasure; x: number; y: number; width: number; rowStart: boolean }> = []
  let x = margin, row = 0
  for (const measure of sheet.measures) {
    const width = Math.min(available, Math.max(230, 86 + measure.events.length * 24))
    if (x + width > pageWidth - margin + 1) { row++; x = margin }
    const rowStart = x === margin
    layouts.push({ measure, x, y: 156 + row * 190, width, rowStart })
    x += width
  }
  const height = 250 + row * 190
  const body = layouts.map(({ measure, x, y, width, rowStart }) => {
    const lead = rowStart ? 88 + Math.abs(sheet.fifths) * 12 : 22
    const noteWidth = width - lead - 18
    const positions = measure.events.map(event => x + lead +
      ((event.start - measure.start + event.duration / 2) / sheet.barBeats) * noteWidth)
    const seen = new Map<string, number>(), expected = signature(sheet.fifths)
    const events = measure.events.map((event, index) => {
      const nx = positions[index]
      if (event.pitch === null) return restShape(event.type, nx, y)
      const pitch = spell(event.pitch, sheet.fifths)
      const ny = y - (pitch.position - 30) * 5
      const id = pitch.step + pitch.octave
      const previous = seen.get(id) ?? expected[pitch.step] ?? 0
      const accidental = pitch.alter !== previous && !event.tieStop
        ? '<text x="' + (nx - 14) + '" y="' + (ny + 4) + '" font-size="17">' + (pitch.alter === 1 ? '♯' : pitch.alter === -1 ? '♭' : '♮') + '</text>' : ''
      seen.set(id, pitch.alter)
      const ledger: number[] = []
      for (let line = y + 10; line <= ny + 1; line += 10) ledger.push(line)
      for (let line = y - 50; line >= ny - 1; line -= 10) ledger.push(line)
      const down = ny < y - 20, stemX = nx + (down ? -5 : 5), stemEnd = ny + (down ? 30 : -30)
      const flags = event.type === '32nd' ? 3 : event.type === '16th' ? 2 : event.type === 'eighth' ? 1 : 0
      const stem = event.type === 'whole' ? '' : '<path d="M' + stemX + ' ' + ny + ' V' + stemEnd + '" fill="none" stroke="#172033" stroke-width="1.3"/>' +
        Array.from({ length: flags }, (_, flag) => {
          const flagY = stemEnd + flag * (down ? -6 : 6)
          return '<path d="M' + stemX + ' ' + flagY + ' q' + (down ? -12 : 12) + ' ' + (down ? -7 : 7) + ' ' + (down ? -6 : 6) + ' ' + (down ? -17 : 17) + '" fill="none" stroke="#172033" stroke-width="2"/>'
        }).join('')
      const nextX = positions[index + 1] ?? x + width - 5
      const tie = event.tieStart ? '<path d="M' + (nx + 4) + ' ' + (ny + 9) + ' Q' + ((nx + nextX) / 2) + ' ' + (ny + 19) + ' ' + (nextX - 6) + ' ' + (ny + 9) + '" fill="none" stroke="#172033" stroke-width="1.2"/>' : ''
      const tieIn = event.tieStop && index === 0 ? '<path d="M' + (x + lead - 8) + ' ' + (ny + 9) + ' Q' + (nx - 9) + ' ' + (ny + 16) + ' ' + (nx - 3) + ' ' + (ny + 9) + '" fill="none" stroke="#172033"/>' : ''
      return '<g>' + ledger.map(ly => '<path d="M' + (nx - 9) + ' ' + ly + ' h18" stroke="#172033"/>').join('') + accidental +
        '<ellipse cx="' + nx + '" cy="' + ny + '" rx="' + (event.type === 'whole' ? 7 : 5.8) + '" ry="4" transform="rotate(-18 ' + nx + ' ' + ny + ')" fill="' + (event.duration >= 2 ? 'white' : '#172033') + '" stroke="#172033" stroke-width="1.3"/>' +
        stem + (event.dots ? '<circle cx="' + (nx + 11) + '" cy="' + (ny % 10 === y % 10 ? ny - 5 : ny) + '" r="1.7"/>' : '') + tie + tieIn + '</g>'
    }).join('')
    const offsets = sheet.fifths < 0 ? [20, 35, 15, 30, 10, 25, 5] : [40, 25, 45, 30, 15, 35, 20]
    const keySymbols = rowStart ? Array.from({ length: Math.abs(sheet.fifths) }, (_, index) =>
      '<text x="' + (x + 35 + index * 12) + '" y="' + (y - offsets[index] + 5) + '" font-size="18">' + (sheet.fifths < 0 ? '♭' : '♯') + '</text>').join('') : ''
    const meterX = x + 58 + Math.abs(sheet.fifths) * 12
    const [beats, unit] = sheet.meter.split('/')
    return '<g id="measure-' + measure.number + '" data-measure="' + measure.number + '" aria-label="Measure ' + measure.number + ', ' + escapeXml(measure.chord) + '"><rect x="' + x + '" y="' + (y - 94) + '" width="' + width + '" height="156" rx="5" fill="' + (activeMeasure === measure.number ? '#ede9fa' : 'white') + '"/><text x="' + (x + 5) + '" y="' + (y - 49) + '" font-size="10" fill="#64748b">' + measure.number + '</text>' +
      (measure.section ? '<text x="' + (x + 5) + '" y="' + (y - 74) + '" font-size="15" font-weight="bold">' + escapeXml(measure.section) + '</text>' : '') +
      '<text x="' + (x + lead) + '" y="' + (y - 57) + '" font-size="16" font-weight="bold">' + escapeXml(measure.chord) + '</text>' +
      [0, 10, 20, 30, 40].map(offset => '<path d="M' + x + ' ' + (y - offset) + ' h' + width + '" stroke="#64748b" stroke-width="0.7"/>').join('') +
      '<path d="M' + (x + width) + ' ' + (y - 40) + ' v40" stroke="#172033"/>' +
      (rowStart ? '<path transform="translate(' + x + ' ' + (y - 40) + ')" d="M14 52 C-3 39 2 20 15 12 C30 1 23 -18 18 -12 C11 -4 25 37 24 49 C23 65 9 66 9 56 C9 49 18 50 17 56 M18 18 C2 20 3 42 19 42 C35 42 33 22 20 25 C13 27 12 34 17 36" fill="none" stroke="#172033" stroke-width="2.3"/>' + keySymbols +
        '<text x="' + (meterX + 7) + '" y="' + (y - 24) + '" text-anchor="middle" font-size="17" font-weight="bold">' + beats + '</text><text x="' + (meterX + 7) + '" y="' + (y - 5) + '" text-anchor="middle" font-size="17" font-weight="bold">' + unit + '</text>' : '') + events + '</g>'
  }).join('\n')
  const metadata = JSON.stringify({ title: sheet.title, composer: sheet.composer, key: sheet.key, tempo: sheet.tempo, meter: sheet.meter, track: sheet.trackName })
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + pageWidth + ' ' + height + '" width="210mm" height="' + (height / pageWidth * 210).toFixed(1) + 'mm" role="img" aria-label="' + escapeXml(sheet.title) + ' lead sheet"><title>' + escapeXml(sheet.title) + ' lead sheet</title><metadata>' + escapeXml(metadata) + '</metadata><rect width="100%" height="100%" fill="white"/><g font-family="Georgia,serif" fill="#172033"><text x="' + (pageWidth / 2) + '" y="34" text-anchor="middle" font-size="24" font-weight="bold">' + escapeXml(sheet.title) + '</text><text x="' + (pageWidth - margin) + '" y="59" text-anchor="end" font-size="13">' + escapeXml(sheet.composer) + '</text><text x="' + margin + '" y="68" font-size="13">♩ = ' + sheet.tempo + ' · ' + escapeXml(sheet.key) + ' · ' + escapeXml(sheet.meter) + ' · ' + escapeXml(sheet.trackName) + '</text>' + body + '<text x="' + margin + '" y="' + (height - 15) + '" font-size="10" fill="#64748b">Music Composer Agent · Lead sheet</text></g></svg>'
}

export function leadSheetFilename(sheet: LeadSheet, format: 'musicxml' | 'svg'): string {
  const title = sheet.title.normalize('NFKD').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || 'melody'
  return title + '-lead-sheet.' + format
}
