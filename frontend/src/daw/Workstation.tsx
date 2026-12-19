import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, Download, FileJson, FileMusic, GitBranch, Gauge, Headphones, Pause, Play, Plus, RotateCcw, Save, SlidersHorizontal, Sparkles, Upload } from 'lucide-react'
import PianoRoll from './PianoRoll'
import BarLoopControls from './BarLoopControls'
import AccompanimentPanel from './AccompanimentPanel'
import BackingBandPanel from './BackingBandPanel'
import TapRhythmPanel from './TapRhythmPanel'
import VariationsPanel, { type VariationsPanelHandle } from './VariationsPanel'
import SectionVariationPanel from './SectionVariationPanel'
import LeadSheetPanel from './LeadSheetPanel'
import ChordSheetPanel from './ChordSheetPanel'
import SectionArrangerPanel from './SectionArrangerPanel'
import SongSectionMarkersPanel from './SongSectionMarkersPanel'
import DrumAccompanimentPanel from './DrumAccompanimentPanel'
import TrackMixPanel from './TrackMixPanel'
import SelectedTrackMidiPanel from './SelectedTrackMidiPanel'
import { exportSelectedMidiMeasureExcerpt, inspectMidiMeasureCount } from './selectedTrackMidi'
import RhythmPatternsPanel from './RhythmPatternsPanel'
import HarmonyVariantsPanel from './HarmonyVariantsPanel'
import RangeTransposePanel from './RangeTransposePanel'
import WorkTransposePanel from './WorkTransposePanel'
import PracticeExcerptPanel from './PracticeExcerptPanel'
import DraftsPanel from './DraftsPanel'
import ChordSuggestionsPanel from './ChordSuggestionsPanel'
import type { ChordProgressionApplyRequest, ChordProgressionPreviewRequest } from './ChordProgressionPreviewPanel'
import { buildSuggestedChordTrack } from './chordSuggestions'
import type { HarmonyVariant } from './harmonyVariants'
import { applyRhythmPattern, loadRhythmPatterns, saveRhythmPattern, type RhythmPattern } from './rhythmPatterns'
import { quantizeTrackNotes, type QuantizeGrid } from './quantizePreview'
import { DRUM_ACCOMPANIMENT_GENERATOR, DRUM_ACCOMPANIMENT_TRACK, withDrumAccompaniment } from './drumAccompaniment'
import { CHORD_TRACK_NAME, defaultChordAccompaniment, parseChordAccompanimentConfig, resizeChordConfig, type ChordAccompanimentConfig } from './accompaniment'
import { analyzeLocally, AXES, readReport, type Metrics } from './analysis'
import { encodeAccompanimentMidi, encodeMidi, exportSelectedMidiTracks } from './midi'
import { inspectMidiTracks, parseMidi, type MidiTrackInfo } from './midiImport'
import { transposeChordConfig } from './rangeTranspose'
import { parseSectionTranspositions, restoreAndClearSectionTranspose, transposeSection, type SectionTransposeEntry, type SectionTransposeState } from './sectionTranspose'
import { emptyArrangement, flattenArrangement, parseArrangement, type SongArrangement } from './sectionArranger'
import { addSectionMarker, buildSectionExcerpt, formatSectionMarkers, parseSectionMarkers, removeSectionMarker, updateSectionMarker, type SectionMarker } from './songSections'
import { captureRevision, compareScores, flattenTree, loadRevisions, parseLineage, storeRevisions, type ImportedNode, type LocalRevision } from './revisions'
import { Synth, type MetronomeSettings } from './synth'
import { barRangeToBeats, normalizeBarRange, totalBarsFor, type BarRange } from './barLoop'
import { emptyTrackMixSettings, normalizeTrackMixSettings, type TrackMixSettings } from './trackMix'
import { renderTrackMixWav } from './trackMixWav'
import { renderTrackMixMp3 } from './trackMixMp3'
import { audioPreviewTrackMix, buildAudioPreviewScore, hasNonEmptyAccompaniment, playbackMuteOverlay } from './audioPreviewExport'
import { exportMidiAtTempo } from './practiceTempoExport'
import { clamp, demoScore, editNote, measureBeats, parseScore, pitchName, setVoice, trackColor, voiceFor, withTiming, type DrumAccompanimentConfig, type Note, type Score, type Selection, type Voice } from './score'
import { DRUM_KEYS, type TapEvent } from './tapRhythm'
import { buildNumberedScore, numberedScoreHtml, NUMBERED_SCORE_TONICS, PRINT_PAGE_SIZES, renderNumberedScoreSvg, renderNumberedScoreSvgDocument } from './numberedScore'
import type { WorkstationDraft } from './drafts'

const snapOptions = [[0.25, '1/16'], [0.5, '1/8'], [1, '1/4'], [1 / 3, '三连音']] as const
const voiceOptions: Voice[] = ['piano', 'electric', 'strings', 'bass', 'drums']
const voiceLabels: Record<Voice, string> = { piano: '钢琴', electric: '电钢琴', strings: '弦乐', bass: '贝斯', drums: '鼓组' }
const axisLabels: Record<keyof Metrics, string> = {
  in_key_ratio: '调性契合', rhythm_regularity: '节奏稳定性', harmonic_variety: '和声多样性', voice_balance: '声部均衡',
}
const warningLabels: Record<string, string> = {
  'Key not recognized by the browser analysis.': '浏览器分析无法识别当前调性。',
  'Many pitched notes are outside the declared key.': '许多有音高的音符不在标注调性内。',
  'Some note values are outside straight and triplet subdivisions.': '部分音符时值不符合常规或三连音细分。',
  'One part dominates the pitched tracks by duration and velocity.': '某个声部在时值和力度上明显占主导。',
}
const PROJECT_STORAGE_KEY = 'composer-v2.project'
const copy = <T,>(value: T): T => structuredClone(value)
const sectionTransposeFingerprint = (score: Score, transpositions: SectionTransposeState) =>
  JSON.stringify({ score, sectionTranspositions: transpositions })
const chordSuggestionsFingerprint = (score: Score) => JSON.stringify({ title: score.title, key: score.key,
  time_signature: score.time_signature, tempo_bpm: score.tempo_bpm, total_beats: score.total_beats,
  tracks: score.tracks.map(track => ({ name: track.name, is_drum: track.is_drum, notes: track.notes })) })
const volumesFor = (score: Score, settings: TrackMixSettings) => new Map(normalizeTrackMixSettings(score, settings).map((control, index) => [index, control.volume]))
const mutedFor = (score: Score, settings: TrackMixSettings) => {
  const controls = normalizeTrackMixSettings(score, settings)
  const soloActive = controls.some(control => control.solo)
  return new Set(controls.flatMap((control, index) => control.muted || control.volume === 0 || (soloActive && !control.solo) ? [index] : []))
}
const defaultMixFor = (score: Score): TrackMixSettings => normalizeTrackMixSettings(score,
  score.tracks.map(track => ({ volume: 1, muted: track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR && score.drum_accompaniment?.muted === true, solo: false })))
const filename = (title: string) => title.normalize('NFKD').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '').slice(0, 80) || '作品'
type AudioFormat = 'wav' | 'mp3'
type AudioExportRange = 'all' | 'range' | 'loop'
type OriginalMidiSource = { fileName: string; buffer: ArrayBuffer; tracks: MidiTrackInfo[]; measureCount: number }
type WorkSnapshot = { score: Score; chordConfig: ChordAccompanimentConfig; sectionTranspositions: SectionTransposeState; trackIndex: number }
type SectionTransposeCandidate = {
  score: Score
  sectionTranspositions: SectionTransposeState
  sourceScore: Score
  sourceSectionTranspositions: SectionTransposeState
  marker: SectionMarker
  semitones: number
  sourceFingerprint: string
}
function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const firstMelodyTrack = (score: Score) => Math.max(0, score.tracks.findIndex(track => !track.is_drum && track.notes.length > 0))
const pitchRange = (notes: Note[]) => notes.reduce((range, note) => ({
  low: Math.min(range.low, note.pitch), high: Math.max(range.high, note.pitch),
}), { low: 127, high: 0 })
const tonicFor = (score: Score) => {
  const tonic = score.key.match(/^\s*([A-G](?:[#b♯♭])?)/i)?.[1].replace('♯', '#').replace('♭', 'b')
  const normalized = tonic ? tonic[0].toUpperCase() + tonic.slice(1) : 'C'
  return NUMBERED_SCORE_TONICS.some(([key]) => key === normalized) ? normalized : 'C'
}

function Radar({ values }: { values: Metrics }) {
  const center = 90, radius = 66
  const point = (index: number, scale: number) => {
    const angle = Math.PI * 2 * index / AXES.length - Math.PI / 2
    return [center + Math.cos(angle) * radius * scale, center + Math.sin(angle) * radius * scale]
  }
  const polygon = AXES.map(([key], index) => point(index, values[key]).join(',')).join(' ')
  return <div className="flex flex-wrap items-center justify-center gap-3">
    <svg viewBox="0 0 180 180" role="img" aria-label="理论分析雷达图">
      {[.25, .5, .75, 1].map(scale => <polygon key={scale} points={AXES.map((_, i) => point(i, scale).join(',')).join(' ')} fill="none" stroke="#e2e8f0" />)}
      <polygon points={polygon} fill="#8b5cf633" stroke="#8b5cf6" strokeWidth="2" />
      {AXES.map(([key], i) => { const [x, y] = point(i, 1.23); return <text key={key} x={x} y={y} fill="#64748b" fontSize="8" textAnchor="middle" dominantBaseline="middle">{axisLabels[key]}</text> })}
    </svg>
    <div className="min-w-32 flex-1 space-y-2">{AXES.map(([key]) => <div key={key}>
      <div className="flex justify-between text-[10px] text-slate-500"><span>{axisLabels[key]}</span><b>{Math.round(values[key] * 100)}%</b></div>
      <div className="h-1 overflow-hidden rounded bg-slate-100"><div className="h-full bg-violet-500" style={{ width: `${values[key] * 100}%` }} /></div>
    </div>)}</div>
  </div>
}

export default function Workstation({ initialScore, showNumberedScore = false, initialAudioFormat }: { initialScore?: Score; showNumberedScore?: boolean; initialAudioFormat?: AudioFormat }) {
  const [score, setScore] = useState<Score>(() => initialScore ?? demoScore())
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(() => score.section_markers[0]?.id ?? null)
  const [sectionTransposeAmount, setSectionTransposeAmount] = useState(2)
  const [sectionTranspositions, setSectionTranspositions] = useState<SectionTransposeState>({})
  const [transposeCandidate, setTransposeCandidate] = useState<SectionTransposeCandidate | null>(null)
  const [transposeCandidateSaving, setTransposeCandidateSaving] = useState(false)
  const sectionTransposeSourceFingerprint = sectionTransposeFingerprint(score, sectionTranspositions)
  const sectionTransposeSourceFingerprintRef = useRef(sectionTransposeSourceFingerprint)
  sectionTransposeSourceFingerprintRef.current = sectionTransposeSourceFingerprint
  const transposeCandidateRef = useRef(transposeCandidate)
  transposeCandidateRef.current = transposeCandidate
  const transposeCandidateSavingRef = useRef(false)
  const chordSuggestionScore = useRef(score)
  chordSuggestionScore.current = score
  const [chordConfig, setChordConfig] = useState<ChordAccompanimentConfig>(() => defaultChordAccompaniment(score))
  const [arrangement, setArrangement] = useState<SongArrangement>(emptyArrangement)
  const [past, setPast] = useState<WorkSnapshot[]>([])
  const [future, setFuture] = useState<WorkSnapshot[]>([])
  const [trackIndex, setTrackIndex] = useState(() => firstMelodyTrack(score))
  const [rhythmPatterns, setRhythmPatterns] = useState<RhythmPattern[]>(loadRhythmPatterns)
  const [chordSourceTrackIndex, setChordSourceTrackIndex] = useState(() => firstMelodyTrack(score))
  const [numberedScoreOpen, setNumberedScoreOpen] = useState(showNumberedScore)
  const [numberedTrackIndex, setNumberedTrackIndex] = useState(() => firstMelodyTrack(score))
  const [numberedTonic, setNumberedTonic] = useState(() => tonicFor(score))
  const [numberedPageSize, setNumberedPageSize] = useState<keyof typeof PRINT_PAGE_SIZES>('A4')
  const [numberedTitle, setNumberedTitle] = useState('')
  const [numberedPreviewReady, setNumberedPreviewReady] = useState(showNumberedScore)
  const [trackMix, setTrackMix] = useState<TrackMixSettings>(() => normalizeTrackMixSettings(score, emptyTrackMixSettings()))
  const [selection, setSelection] = useState<Selection | null>(null)
  const [snap, setSnap] = useState(.25)
  const [quantizeOpen, setQuantizeOpen] = useState(false)
  const [quantizeGrid, setQuantizeGrid] = useState<QuantizeGrid>(0.5)
  const [zoom, setZoom] = useState(30)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [chordPreviewPlaying, setChordPreviewPlaying] = useState(false)
  const [accompanimentOnly, setAccompanimentOnly] = useState(false)
  const [barLoopRange, setBarLoopRange] = useState<BarRange>(() => ({
    startBar: 1,
    endBar: totalBarsFor(score.total_beats, measureBeats(score.time_signature)),
  }))
  const [barLoopEnabled, setBarLoopEnabled] = useState(false)
  const [barLoopWraps, setBarLoopWraps] = useState(0)
  const [metronomeEnabled, setMetronomeEnabled] = useState(false)
  const [metronomeSettings, setMetronomeSettings] = useState<MetronomeSettings>(() => ({
    beatsPerMeasure: measureBeats(score.time_signature), accentSound: 'high',
  }))
  const [revisions, setRevisions] = useState<LocalRevision[]>(loadRevisions)
  const revisionsRef = useRef(revisions)
  revisionsRef.current = revisions
  const [selectedRevision, setSelectedRevision] = useState<string | null>(null)
  const [imported, setImported] = useState<ImportedNode[]>([])
  const [report, setReport] = useState<Metrics | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [titleEdit, setTitleEdit] = useState(false)
  const [titleInput, setTitleInput] = useState('')
  const [hasSavedProject, setHasSavedProject] = useState(() => localStorage.getItem(PROJECT_STORAGE_KEY) !== null)
  const [pendingMidiScore, setPendingMidiScore] = useState<Score | null>(null)
  const [pendingMidiTrack, setPendingMidiTrack] = useState(0)
  const [midiImportError, setMidiImportError] = useState('')
  const [midiImportOpen, setMidiImportOpen] = useState(false)
  const [midiEditorError, setMidiEditorError] = useState('')
  const [originalMidiSource, setOriginalMidiSource] = useState<OriginalMidiSource | null>(null)
  const [selectedMidiTrackIndexes, setSelectedMidiTrackIndexes] = useState<number[]>([])
  const [selectedMidiStartMeasure, setSelectedMidiStartMeasure] = useState(1)
  const [selectedMidiEndMeasure, setSelectedMidiEndMeasure] = useState(1)
  const [selectedMidiTempoRatio, setSelectedMidiTempoRatio] = useState(1)
  const [selectedMidiTransposeSemitones, setSelectedMidiTransposeSemitones] = useState(0)
  const [selectedMidiError, setSelectedMidiError] = useState('')
  const [selectedMidiNotice, setSelectedMidiNotice] = useState('')
  const [variationsSourceVersion, setVariationsSourceVersion] = useState(0)
  const [audioExportOpen, setAudioExportOpen] = useState(Boolean(initialAudioFormat))
  const [audioExportFormat, setAudioExportFormat] = useState<AudioFormat>(initialAudioFormat ?? 'wav')
  const [audioExportFilename, setAudioExportFilename] = useState('')
  const [audioExportTrack, setAudioExportTrack] = useState('all')
  const [audioExportRange, setAudioExportRange] = useState<AudioExportRange>('all')
  const [audioExportStart, setAudioExportStart] = useState('0')
  const [audioExportEnd, setAudioExportEnd] = useState('')
  const [includeAccompaniment, setIncludeAccompaniment] = useState(true)
  const [audioExporting, setAudioExporting] = useState(false)
  const [audioPreview, setAudioPreview] = useState<{ url: string; name: string } | null>(null)
  const [audioTrackExports, setAudioTrackExports] = useState<{ url: string; name: string; trackName: string }[]>([])
  const synth = useRef<Synth | null>(null)
  const playbackRequest = useRef(0)
  const playbackPending = useRef(false)
  const playbackStartBeat = useRef(0)
  const auditionSynth = useRef<Synth | null>(null)
  const editSession = useRef<WorkSnapshot | null>(null)
  const scoreFile = useRef<HTMLInputElement>(null)
  const midiFile = useRef<HTMLInputElement>(null)
  const reportFile = useRef<HTMLInputElement>(null)
  const variationsRef = useRef<HTMLDivElement>(null)
  const sectionVariationRef = useRef<HTMLDivElement>(null)
  const variationsImportRef = useRef<VariationsPanelHandle>(null)
  const arrangerRef = useRef<HTMLDivElement>(null)
  const practiceExcerptRef = useRef<HTMLDivElement>(null)
  const chordSheetRef = useRef<HTMLDivElement>(null)
  const accompanimentRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const playbackTarget = useRef<Score>(score)
  const analysis = useMemo(() => analyzeLocally(score), [score])
  const numberedResult = useMemo(() => buildNumberedScore(score, numberedTrackIndex, numberedTonic),
    [score, numberedTrackIndex, numberedTonic])
  const numberedTitleValue = numberedTitle.trim() || score.title
  const numberedTrackName = score.tracks[numberedTrackIndex]?.name ?? ''
  const numberedPages = useMemo(() => numberedResult.errors.length ? [] : renderNumberedScoreSvg(numberedResult, {
    title: numberedTitleValue,
    tonic: NUMBERED_SCORE_TONICS.find(([key]) => key === numberedTonic)?.[1] ?? numberedTonic,
    trackName: numberedTrackName,
    pageSize: numberedPageSize,
  }), [numberedResult, numberedTitleValue, numberedTonic, numberedTrackName, numberedPageSize])
  const playbackScore = useMemo(() => arrangement.instances.length ? flattenArrangement(score, arrangement) : score,
    [score, arrangement])
  const playbackScoreRef = useRef(playbackScore)
  playbackScoreRef.current = playbackScore
  const selectedSection = score.section_markers.find(marker => marker.id === selectedSectionId)
  const selectedSectionRange = selectedSection ? {
    startBar: Math.floor(selectedSection.startBeat / measureBeats(score.time_signature)) + 1,
    endBar: Math.max(Math.floor(selectedSection.startBeat / measureBeats(score.time_signature)) + 1,
      Math.ceil(selectedSection.endBeat / measureBeats(score.time_signature))),
  } : null
  const barLoopTotalBars = totalBarsFor(playbackScore.total_beats, measureBeats(playbackScore.time_signature))
  const boundedBarLoop = normalizeBarRange(barLoopRange.startBar, barLoopRange.endBar, barLoopTotalBars)
  const harmonyVariantRange = barRangeToBeats(boundedBarLoop, measureBeats(score.time_signature), score.total_beats)
  const audioExportLoopBeats = barRangeToBeats(boundedBarLoop, measureBeats(playbackScore.time_signature), playbackScore.total_beats)
  const audioExportLoopStart = audioExportLoopBeats.startBeat * 60 / playbackScore.tempo_bpm
  const audioExportLoopEnd = audioExportLoopBeats.endBeat * 60 / playbackScore.tempo_bpm
  const audioExportBaseName = filename((audioExportFilename.trim() || score.title).replace(/\.(?:wav|mp3)$/i, ''))
  const audioExportDuration = audioExportRange === 'loop'
    ? audioExportLoopEnd - audioExportLoopStart
    : audioExportRange === 'range'
      ? audioExportEnd.trim()
        ? Math.max(0, Number(audioExportEnd) - Number(audioExportStart))
        : Math.max(0, playbackScore.duration_seconds - Number(audioExportStart))
      : playbackScore.duration_seconds
  const audioExportTimeRange = () => audioExportRange === 'all' ? {} : audioExportRange === 'loop'
    ? { startSeconds: audioExportLoopStart, endSeconds: audioExportLoopEnd }
    : {
      startSeconds: audioExportStart.trim() ? Number(audioExportStart) : Number.NaN,
      endSeconds: audioExportEnd.trim() ? Number(audioExportEnd) : undefined,
    }
  const metrics = report ?? analysis.metrics
  const chosen = selection && score.tracks[selection.track]?.notes[selection.note]
  const quantizeTrack = score.tracks[trackIndex]
  const quantizedNotes = useMemo(() => quantizeTrackNotes(quantizeTrack?.notes ?? [], quantizeGrid),
    [quantizeTrack, quantizeGrid])
  const duration = playbackScore.duration_seconds
  useEffect(() => () => {
    if (audioPreview) URL.revokeObjectURL(audioPreview.url)
  }, [audioPreview])
  useEffect(() => () => {
    audioTrackExports.forEach(file => URL.revokeObjectURL(file.url))
  }, [audioTrackExports])
  useEffect(() => {
    setAudioPreview(null)
    setAudioTrackExports(current => current.length ? [] : current)
  }, [playbackScore, score.title, trackMix])
  useEffect(() => {
    if (audioExportRange !== 'loop') return
    setAudioPreview(null)
    setAudioTrackExports(current => current.length ? [] : current)
  }, [audioExportRange, boundedBarLoop.startBar, boundedBarLoop.endBar])
  useEffect(() => {
    const bars = Math.max(1, Math.ceil(score.total_beats / measureBeats(score.time_signature)))
    setChordConfig(current => resizeChordConfig(current, bars))
  }, [score.total_beats, score.time_signature])
  useEffect(() => {
    if (selectedSectionId && score.section_markers.some(marker => marker.id === selectedSectionId)) return
    setSelectedSectionId(score.section_markers[0]?.id ?? null)
  }, [score.section_markers, selectedSectionId])
  useEffect(() => {
    const beatsPerMeasure = measureBeats(score.time_signature)
    setMetronomeSettings(current => current.beatsPerMeasure === beatsPerMeasure
      ? current : { ...current, beatsPerMeasure })
  }, [score.time_signature])
  useEffect(() => {
    setBarLoopRange(current => normalizeBarRange(current.startBar, current.endBar,
      totalBarsFor(playbackScore.total_beats, measureBeats(playbackScore.time_signature))))
  }, [playbackScore.total_beats, playbackScore.time_signature])
  const drumTrackIndex = score.tracks.findIndex(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)
  const drumPanelScore = useMemo(() => {
    const control = trackMix[drumTrackIndex]
    if (!score.drum_accompaniment || !control || control.muted === score.drum_accompaniment.muted) return score
    return { ...score, drum_accompaniment: { ...score.drum_accompaniment, muted: control.muted } }
  }, [score, trackMix, drumTrackIndex])
  const silent = useMemo(() => mutedFor(score, trackMix), [score, trackMix])
  const tree = useMemo(() => flattenTree(revisions), [revisions])
  const revision = revisions.find(entry => entry.id === selectedRevision)
  const parent = revision?.parent_id ? revisions.find(entry => entry.id === revision.parent_id) : undefined
  const diff = parent && revision ? compareScores(parent.score, revision.score) : null
  const notify = (value: string) => { setMessage(value); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setMessage(''), 3000) }
  const applyWorkTranspose = (nextScore: Score, semitones: number, syncHarmony: boolean) => {
    try {
      const nextChordConfig = syncHarmony ? transposeChordConfig(chordConfig, semitones) : chordConfig

      stop()
      commit(nextScore, nextChordConfig)
      setPosition(0)
      setError('')
      notify(syncHarmony ? `转调已应用，作品已从 ${score.key} 转到 ${nextScore.key}` : `已将当前旋律轨移调 ${semitones} 个半音`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法应用转调结果。')
    }
  }
  const commit = (next: Score, nextChordConfig = chordConfig,
    nextSectionTranspositions = sectionTranspositions) => {
    if (editSession.current) {
      setFuture([]); setScore(withTiming(next)); setChordConfig(nextChordConfig)
      setSectionTranspositions(nextSectionTranspositions); setSelection(null)
      return
    }
    setPast(values => [...values.slice(-99), { score: copy(score), chordConfig: copy(chordConfig), sectionTranspositions: copy(sectionTranspositions), trackIndex }])
    setFuture([]); setScore(withTiming(next)); setChordConfig(nextChordConfig)
    setSectionTranspositions(nextSectionTranspositions); setSelection(null)
  }
  const addSongSection = (name: string, startBeat: number, endBeat: number) => {
    try {
      const section_markers = addSectionMarker(score.section_markers, name, startBeat, endBeat, score.total_beats)
      commit({ ...score, section_markers })
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法添加段落标记。') }
  }
  const updateSongSection = (id: string, name: string, startBeat: number, endBeat: number) => {
    try {
      const section_markers = updateSectionMarker(score.section_markers, id, { name, startBeat, endBeat }, score.total_beats)
      const currentMarker = score.section_markers.find(marker => marker.id === id)
      const updatedMarker = section_markers.find(marker => marker.id === id)
      const rangeChanged = currentMarker && updatedMarker &&
        (currentMarker.startBeat !== updatedMarker.startBeat || currentMarker.endBeat !== updatedMarker.endBeat)
      const transposeResult = rangeChanged
        ? restoreAndClearSectionTranspose(score, sectionTranspositions, id)
        : { score, sectionTranspositions }
      commit({ ...transposeResult.score, section_markers }, chordConfig, transposeResult.sectionTranspositions)
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法更新段落标记。') }
  }
  const deleteSongSection = (id: string) => {
    const section_markers = removeSectionMarker(score.section_markers, id)
    const transposeResult = restoreAndClearSectionTranspose(score, sectionTranspositions, id)
    commit({ ...transposeResult.score, section_markers }, chordConfig, transposeResult.sectionTranspositions)
    setError('')
  }
  const transposeSongSection = (id: string, semitones: number) => {
    if (transposeCandidateSavingRef.current) return
    const marker = score.section_markers.find(item => item.id === id)
    if (!marker) return
    try {
      const result = transposeSection(score, marker.startBeat, marker.endBeat, semitones)
      const existing = sectionTranspositions[id]
      const entry: SectionTransposeEntry = {
        originalPitches: existing?.originalPitches ?? result.originalPitches,
        semitones: (existing?.semitones ?? 0) + semitones,
      }
      const candidate: SectionTransposeCandidate = {
        score: result.score,
        sectionTranspositions: { ...sectionTranspositions, [id]: entry },
        sourceScore: copy(score),
        sourceSectionTranspositions: copy(sectionTranspositions),
        marker: copy(marker),
        semitones,
        sourceFingerprint: sectionTransposeSourceFingerprint,
      }
      setTransposeCandidate(candidate)
      playSongSectionPreview(candidate.score, candidate.marker)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法移调所选段落。')
    }
  }
  const confirmTransposeCandidate = async () => {
    const candidate = transposeCandidateRef.current
    if (!candidate || transposeCandidateSavingRef.current) return
    if (sectionTransposeSourceFingerprintRef.current !== candidate.sourceFingerprint) {
      setError('原乐谱已变化，请丢弃此候选并重新生成。')
      return
    }
    transposeCandidateSavingRef.current = true
    setTransposeCandidateSaving(true)
    try {
      const title = `${candidate.sourceScore.title} — ${candidate.marker.name} ${candidate.semitones > 0 ? '+' : ''}${candidate.semitones} 半音`
      const revision = await captureRevision(candidate.score, revisionsRef.current.at(-1)?.id ?? null, title)
      if (sectionTransposeSourceFingerprintRef.current !== candidate.sourceFingerprint ||
          transposeCandidateRef.current !== candidate) {
        setError('原乐谱已变化，请丢弃此候选并重新生成。')
        return
      }
      const next = [...revisionsRef.current, revision]
      storeRevisions(next)
      revisionsRef.current = next
      setRevisions(next)
      setSelectedRevision(revision.id)
      setTransposeCandidate(null)
      setError('')
      notify(`移调候选已保存为版本“${title}”`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法保存移调候选版本。')
    } finally {
      transposeCandidateSavingRef.current = false
      setTransposeCandidateSaving(false)
    }
  }
  const discardTransposeCandidate = () => {
    const candidate = transposeCandidateRef.current
    if (!candidate || transposeCandidateSavingRef.current) return
    setTransposeCandidate(null)
    setError('')
    playSongSectionPreview(candidate.sourceScore, candidate.marker)
  }
  const restoreSongSection = (id: string) => {
    if (!sectionTranspositions[id]) return
    stop()
    const result = restoreAndClearSectionTranspose(score, sectionTranspositions, id)
    commit(result.score, chordConfig, result.sectionTranspositions)
    setError('')
    notify('所选段落已恢复原音高')
  }
  const beginEdit = () => { editSession.current ??= { score: copy(score), chordConfig: copy(chordConfig), sectionTranspositions: copy(sectionTranspositions), trackIndex } }
  const endEdit = () => {
    const initial = editSession.current
    if (!initial) return
    editSession.current = null
    setPast(values => [...values.slice(-99), initial])
    setFuture([])
  }
  const cancelEdit = () => { editSession.current = null }
  const auditionNote = (track: number, note: Note) => {
    const controls = normalizeTrackMixSettings(score, trackMix)
    const soloActive = controls.some(control => control.solo)
    const control = controls[track]
    if (!control || control.muted || control.volume === 0 || (soloActive && !control.solo)) return
    const instance = synth.current ?? (auditionSynth.current ??= new Synth())
    void instance.preview(voiceFor(score.tracks[track]), {
      ...note, velocity: note.velocity * control.volume ** (1 / 1.45),
    }).catch(() => {})
  }
  const stop = () => {
    playbackRequest.current++
    playbackPending.current = false
    synth.current?.stop()
    synth.current?.dispose()
    synth.current = null
    setPlaying(false)
    setChordPreviewPlaying(false)
  }
  const playScore = async (target: Score, from: number, settings = trackMix,
    clicks: MetronomeSettings | null | undefined = metronomeEnabled ? metronomeSettings : undefined,
    loopOverride?: boolean, rangeOverride?: BarRange, accompanimentOnlyOverride = accompanimentOnly,
    chordPreview = false) => {
    stop()
    const request = playbackRequest.current
    playbackPending.current = true
    const range = normalizeBarRange((rangeOverride ?? barLoopRange).startBar, (rangeOverride ?? barLoopRange).endBar,
      totalBarsFor(target.total_beats, measureBeats(target.time_signature)))
    const loopBeats = barRangeToBeats(range, measureBeats(target.time_signature), target.total_beats)
    const loopRequested = loopOverride ?? barLoopEnabled
    const loop = loopRequested && loopBeats.endBeat > loopBeats.startBeat
      ? { startBeat: loopBeats.startBeat, endBeat: loopBeats.endBeat,
        getScore: () => playbackScoreRef.current,
        onLoop: () => setBarLoopWraps(count => count + 1) }
      : undefined
    const startBeat = loop && (from < loop.startBeat || from >= loop.endBeat) ? loop.startBeat : from
    if (loopRequested) setBarLoopWraps(0)
    playbackStartBeat.current = startBeat
    playbackTarget.current = target
    try {
      const instance = new Synth(); synth.current = instance
      const controls = normalizeTrackMixSettings(target, settings)
      await instance.play(target, startBeat, playbackMuteOverlay(target, mutedFor(target, controls), accompanimentOnlyOverride), volumesFor(target, controls), clicks ?? undefined, loop)
      if (request !== playbackRequest.current) return
      playbackPending.current = false
      setPlaying(true)
      setChordPreviewPlaying(chordPreview)
    } catch (cause) {
      if (request === playbackRequest.current) {
        playbackPending.current = false
        setError(cause instanceof Error ? cause.message : '播放失败')
      }
    }
  }
  const currentPlaybackBeat = (target: Score) => playbackPending.current
    ? playbackStartBeat.current
    : synth.current?.position() ?? position * target.tempo_bpm / 60
  const play = async () => playScore(playbackScore, position * playbackScore.tempo_bpm / 60, trackMix,
    metronomeEnabled ? metronomeSettings : undefined)
  const pause = () => {
    const target = playbackTarget.current
    const beat = currentPlaybackBeat(target)
    setPosition(beat * 60 / target.tempo_bpm); stop()
  }
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => {
      const target = playbackTarget.current
      const beat = synth.current?.position() ?? 0
      setPosition(beat * 60 / target.tempo_bpm)
      if (beat >= target.total_beats) { setPosition(target.duration_seconds); stop() }
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])
  useEffect(() => () => { synth.current?.dispose(); auditionSynth.current?.dispose(); window.clearTimeout(timer.current) }, [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
      if (event.code === 'Space') { event.preventDefault(); playing ? pause() : void play() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const seek = (beat: number) => {
    const seconds = beat * 60 / playbackScore.tempo_bpm
    setPosition(seconds)
    if (playing || playbackPending.current) {
      playbackTarget.current = playbackScore
      playbackStartBeat.current = beat
      if (playbackPending.current) {
        void playScore(playbackScore, beat, trackMix, metronomeEnabled ? metronomeSettings : undefined)
      } else {
        const range = normalizeBarRange(barLoopRange.startBar, barLoopRange.endBar, barLoopTotalBars)
        const loop = barLoopEnabled ? { ...barRangeToBeats(range, measureBeats(playbackScore.time_signature), playbackScore.total_beats),
          getScore: () => playbackScoreRef.current, onLoop: () => setBarLoopWraps(count => count + 1) } : undefined
        const loopStart = loop && (beat < loop.startBeat || beat >= loop.endBeat) ? loop.startBeat : beat
        playbackStartBeat.current = loopStart
        void synth.current?.play(playbackScore, loopStart, playbackMuteOverlay(playbackScore, silent, accompanimentOnly), volumesFor(playbackScore, trackMix),
          metronomeEnabled ? metronomeSettings : undefined, loop)
      }
    }
  }
  const changeBarLoopRange = (startBar: number, endBar: number) => {
    const next = normalizeBarRange(startBar, endBar, barLoopTotalBars)
    setBarLoopRange(next)
    if (barLoopEnabled && (playing || playbackPending.current)) {
      const beat = currentPlaybackBeat(playbackTarget.current)
      void playScore(playbackScore, beat, trackMix, metronomeEnabled ? metronomeSettings : undefined, true, next)
    }
  }
  const toggleBarLoop = (enabled: boolean) => {
    setBarLoopEnabled(enabled)
    setBarLoopWraps(0)
    if (playing || playbackPending.current) {
      const beat = currentPlaybackBeat(playbackTarget.current)
      void playScore(playbackScore, beat, trackMix, metronomeEnabled ? metronomeSettings : undefined, enabled)
    }
  }
  const restoreWholeSongPlayback = () => {
    setBarLoopEnabled(false)
    setBarLoopWraps(0)
    setPosition(0)
    void playScore(playbackScore, 0, trackMix, metronomeEnabled ? metronomeSettings : undefined, false)
  }
  const loopPreviewSongSection = (marker: SectionMarker) => {
    setSelectedSectionId(marker.id)
    const beatsPerBar = measureBeats(playbackScore.time_signature)
    const range = normalizeBarRange(Math.floor(marker.startBeat / beatsPerBar) + 1,
      Math.ceil(marker.endBeat / beatsPerBar), barLoopTotalBars)
    const loopStartBeat = barRangeToBeats(range, beatsPerBar, playbackScore.total_beats).startBeat
    setBarLoopRange(range)
    setBarLoopEnabled(true)
    setPosition(loopStartBeat * 60 / playbackScore.tempo_bpm)
    void playScore(playbackScore, loopStartBeat, trackMix,
      metronomeEnabled ? metronomeSettings : undefined, true, range)
  }
  const updateTrackMix = (settings: TrackMixSettings) => {
    const next = normalizeTrackMixSettings(score, settings)
    setTrackMix(next)
    if (playing) synth.current?.setTrackVolumes(playbackMuteOverlay(score, mutedFor(score, next), accompanimentOnly), volumesFor(score, next))
  }
  const changeAccompanimentMode = (only: boolean) => {
    if (only === accompanimentOnly) return
    setAccompanimentOnly(only)
    if (!playing && !playbackPending.current) return
    const target = playbackTarget.current
    const beat = currentPlaybackBeat(target)
    setPosition(beat * 60 / target.tempo_bpm)
    void playScore(target, beat, trackMix, metronomeEnabled ? metronomeSettings : undefined,
      barLoopEnabled, undefined, only)
  }
  const restartWithMetronome = (enabled: boolean, settings = metronomeSettings) => {
    setMetronomeEnabled(enabled)
    if (!playing && !playbackPending.current) return
    const target = playbackTarget.current
    const beat = currentPlaybackBeat(target)
    setPosition(beat * 60 / target.tempo_bpm)
      void playScore(target, beat, trackMix, enabled ? settings : null, barLoopEnabled)
  }
  const changeMetronomeSettings = (settings: MetronomeSettings) => {
    setMetronomeSettings(settings)
    if ((playing || playbackPending.current) && metronomeEnabled) {
      const target = playbackTarget.current
      const beat = currentPlaybackBeat(target)
      setPosition(beat * 60 / target.tempo_bpm)
      void playScore(target, beat, trackMix, settings, barLoopEnabled)
    }
  }
  const changeTempo = (bpm: number) => {
    if (bpm < 40 || bpm > 220) return
    const next = withTiming({ ...score, tempo_bpm: bpm,
      ...(score.drum_accompaniment ? { drum_accompaniment: { ...score.drum_accompaniment, bpm } } : {}) })
    commit(next)
    if (playing || playbackPending.current) {
      const beat = currentPlaybackBeat(playbackTarget.current)
      const target = arrangement.instances.length ? flattenArrangement(next, arrangement) : next
      setPosition(beat * 60 / bpm)
      void playScore(target, beat, trackMix, metronomeEnabled ? metronomeSettings : undefined, barLoopEnabled)
    }
  }
  const changeTimeSignature = (meter: string) => {
    const beatsPerMeasure = measureBeats(meter)
    const totalBeats = Math.ceil(score.total_beats / beatsPerMeasure) * beatsPerMeasure
    const next = withTiming({ ...score, time_signature: meter, total_beats: totalBeats })
    const nextMetronomeSettings = { ...metronomeSettings, beatsPerMeasure }
    setMetronomeSettings(nextMetronomeSettings)
    commit(next)
    if (playing || playbackPending.current) {
      const beat = currentPlaybackBeat(playbackTarget.current)
      const target = arrangement.instances.length ? flattenArrangement(next, arrangement) : next
      setPosition(beat * 60 / target.tempo_bpm)
      void playScore(target, beat, trackMix, metronomeEnabled ? nextMetronomeSettings : undefined, barLoopEnabled)
    }
  }
  const add = (track: number, note: Note) => {
    const next = copy(score); next.tracks[track].notes.push(note); next.tracks[track].notes.sort((a, b) => a.start - b.start)
    commit(next); setSelection({ track, note: next.tracks[track].notes.indexOf(note) })
    auditionNote(track, note)
  }
  const addTapRhythm = (events: TapEvent[], bpm: number, loopBeats: number) => {
    stop()
    const next = copy(score)
    let drumTrack = next.tracks.findIndex(track => track.is_drum)
    if (drumTrack < 0) {
      if (next.tracks.length >= 32) { setError('作品已达到 32 条音轨上限，无法添加节奏采样。'); return }
      next.tracks.push({ name: '节奏采样', role: 'drums', instrument: 'standard_drum_kit',
        channel: 9, program: 0, is_drum: true, notes: [] })
      drumTrack = next.tracks.length - 1
    }
    const start = next.total_beats
    next.tracks[drumTrack].notes.push(...events.map(event => ({
      pitch: DRUM_KEYS[event.drum].pitch, start: start + event.beat, duration: 0.12, velocity: event.velocity,
    })))
    next.tempo_bpm = bpm
    next.total_beats = Math.max(next.total_beats, start + loopBeats)
    commit(withTiming(next))
    setTrackMix(normalizeTrackMixSettings(next, trackMix))
    setTrackIndex(drumTrack)
    setPosition(start * 60 / bpm)
    notify(`已将 ${loopBeats / 4} 小节节奏采样添加到“${next.tracks[drumTrack].name}”`)
  }
  const rhythmRangeToBeats = (startBar: number, endBar: number) =>
    barRangeToBeats({ startBar, endBar }, measureBeats(score.time_signature), score.total_beats)
  const saveRhythm = (name: string, startBar: number, endBar: number) => {
    const track = score.tracks[trackIndex]
    if (!track) throw new Error('请先选择有效音轨')
    const range = rhythmRangeToBeats(startBar, endBar)
    saveRhythmPattern(name, track.notes, range.startBeat, range.endBeat)
    setRhythmPatterns(loadRhythmPatterns())
  }
  const applyRhythm = (patternId: string, startBar: number, endBar: number) => {
    const track = score.tracks[trackIndex]
    const pattern = rhythmPatterns.find(value => value.id === patternId)
    if (!track) throw new Error('请先选择有效音轨')
    if (!pattern) throw new Error('所选节奏型不存在')
    const range = rhythmRangeToBeats(startBar, endBar)
    const next = copy(score)
    next.tracks[trackIndex].notes = applyRhythmPattern(pattern, track.notes, range.startBeat, range.endBeat)
    stop()
    commit(next)
  }
  const previewRhythmRange = (startBar: number, endBar: number) => {
    const range = rhythmRangeToBeats(startBar, endBar)
    if (range.endBeat <= range.startBeat) throw new Error('所选小节范围内没有可试听的拍点')
    const target = copy(score)
    target.tracks = target.tracks.map(track => ({
      ...track,
      notes: track.notes
        .filter(note => note.start < range.endBeat && note.start + note.duration > range.startBeat)
        .map(note => ({ ...note, duration: Math.min(note.duration, range.endBeat - note.start) })),
    }))
    target.total_beats = range.endBeat
    target.duration_seconds = range.endBeat * 60 / target.tempo_bpm
    setPosition(range.startBeat * 60 / target.tempo_bpm)
    void playScore(target, range.startBeat, trackMix,
      metronomeEnabled ? metronomeSettings : undefined, false)
  }
  const previewHarmonyVariant = (notes: Note[]) => {
    const sourceTrack = score.tracks[trackIndex]
    const { startBeat, endBeat } = harmonyVariantRange
    if (!sourceTrack || sourceTrack.is_drum || endBeat <= startBeat) throw new Error('请选择有效的旋律轨道和拍点范围')
    const notesInRange = (sourceNotes: Note[]) => sourceNotes
      .filter(note => note.start >= startBeat && note.start < endBeat)
      .map(note => ({ ...note, duration: Math.min(note.duration, endBeat - note.start) }))
    const previewScore: Score = {
      ...score,
      total_beats: endBeat,
      duration_seconds: endBeat * 60 / score.tempo_bpm,
      tracks: [
        { ...sourceTrack, notes: notesInRange(sourceTrack.notes) },
        { name: '和声试听', role: 'harmony', instrument: 'acoustic_grand_piano',
          channel: 0, program: 0, is_drum: false, notes: notesInRange(notes) },
      ],
      midi_source: undefined,
    }
    setPosition(startBeat * 60 / score.tempo_bpm)
    void playScore(previewScore, startBeat, normalizeTrackMixSettings(previewScore, emptyTrackMixSettings()),
      metronomeEnabled ? metronomeSettings : undefined, false, undefined, false)
  }
  const applyHarmonyVariant = (variant: HarmonyVariant) => {
    if (score.tracks.length >= 32) throw new Error('作品已达到 32 条轨道上限，无法添加和声变体。')
    const channel = Array.from({ length: 16 }, (_, index) => index)
      .find(index => index !== 9 && !score.tracks.some(track => track.channel === index))
    if (channel === undefined) throw new Error('所有旋律 MIDI 通道均已占用，请先释放一个通道。')
    const track = {
      name: `和声变体 · ${variant.label}`,
      role: 'harmony',
      instrument: 'acoustic_grand_piano',
      channel,
      program: 0,
      is_drum: false,
      notes: copy(variant.notes)
        .filter(note => note.start >= harmonyVariantRange.startBeat && note.start < harmonyVariantRange.endBeat)
        .map(note => ({ ...note, duration: Math.min(note.duration, harmonyVariantRange.endBeat - note.start) }))
        .sort((left, right) => left.start - right.start),
    }
    stop()
    const next = withTiming({ ...copy(score), tracks: [...copy(score.tracks), track], midi_source: undefined })
    commit(next)
    setTrackMix(normalizeTrackMixSettings(next, trackMix))
    setTrackIndex(next.tracks.length - 1)
    setPosition(0)
    notify('和声变体已添加为独立音轨')
  }
  const generateChordTrack = (track: Score['tracks'][number], preview: boolean) => {
    stop()
    const tracks = copy(score.tracks)
    let trackToSelect = tracks.findIndex(existing => existing.name === CHORD_TRACK_NAME)
    if (trackToSelect < 0) {
      if (tracks.length >= 32) { setError('作品已达到 32 条轨道上限，无法添加和弦伴奏。'); return }
      tracks.push(track)
      trackToSelect = tracks.length - 1
    } else tracks[trackToSelect] = track
    const next = withTiming({ ...copy(score), tracks })
    commit(next)
    setTrackMix(normalizeTrackMixSettings(next, trackMix))
    setTrackIndex(trackToSelect)
    setPosition(0)
    if (preview) void playScore(next, 0)
    notify('和弦伴奏轨已更新，可在钢琴卷帘中编辑音符')
  }
  const openChordAccompaniment = (index: number) => {
    setTrackIndex(index)
    setChordSourceTrackIndex(index)
    setSelection(null)
    accompanimentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const deleteChordTrack = () => {
    const removedTracks = score.tracks.filter(track => track.name === CHORD_TRACK_NAME)
    if (!removedTracks.length) return
    stop()
    const tracks = score.tracks.filter(track => track.name !== CHORD_TRACK_NAME)
    const next = withTiming({ ...copy(score), tracks })
    commit(next)
    const remainingMix = normalizeTrackMixSettings(score, trackMix)
      .filter((_, index) => score.tracks[index].name !== CHORD_TRACK_NAME)
    setTrackMix(normalizeTrackMixSettings(next, remainingMix))
    const removedBeforeSelection = score.tracks.slice(0, trackIndex).filter(track => track.name === CHORD_TRACK_NAME).length
    const removedBeforeSource = score.tracks.slice(0, chordSourceTrackIndex).filter(track => track.name === CHORD_TRACK_NAME).length
    setTrackIndex(Math.max(0, Math.min(trackIndex - removedBeforeSelection, tracks.length - 1)))
    setChordSourceTrackIndex(Math.max(0, Math.min(chordSourceTrackIndex - removedBeforeSource, tracks.length - 1)))
    setPosition(0)
    notify('和弦伴奏轨已删除')
  }
  const previewChordSuggestion = async (request: ChordProgressionPreviewRequest) => {
    const currentScore = chordSuggestionScore.current
    if (chordSuggestionsFingerprint(currentScore) !== request.scoreFingerprint) {
      throw new Error('作品内容已变化，请重新生成和弦建议。')
    }
    const melody = currentScore.tracks[request.trackIndex]
    if (!melody || melody.is_drum) throw new Error('请选择一条旋律轨。')
    setPosition(request.startBeat * 60 / request.score.tempo_bpm)
    setError('')
    await playScore(request.score, request.startBeat, defaultMixFor(request.score), null, false, undefined, false, true)
  }
  const saveChordSuggestion = (request: ChordProgressionApplyRequest) => {
    const currentScore = chordSuggestionScore.current
    if (chordSuggestionsFingerprint(currentScore) !== request.scoreFingerprint) {
      throw new Error('作品内容已变化，请重新生成和弦建议。')
    }
    const accompaniment = buildSuggestedChordTrack(currentScore, request.suggestion,
      request.startBar, request.endBar, request.style, request.octave)
    const next = copy(currentScore)
    const trackToSelect = next.tracks.findIndex(track => track.name === CHORD_TRACK_NAME)
    if (trackToSelect < 0 && next.tracks.length >= 32) {
      throw new Error('作品已达到 32 条音轨上限，无法添加和弦伴奏。')
    }
    if (trackToSelect < 0) next.tracks.push(accompaniment)
    else next.tracks[trackToSelect] = accompaniment
    stop()
    const updated = withTiming(next)
    commit(updated)
    setTrackMix(normalizeTrackMixSettings(updated, trackMix))
    setTrackIndex(trackToSelect < 0 ? updated.tracks.length - 1 : trackToSelect)
    setPosition(0)
    setError('')
    notify('和弦伴奏已写入独立音轨；点击“保存作品”后可在之后重新打开')
  }
  const previewDrumAccompaniment = (settings: DrumAccompanimentConfig) => {
    try {
      const target = withDrumAccompaniment(playbackScore, settings)
      const drumIndex = target.tracks.findIndex(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)
      const controls = normalizeTrackMixSettings(target, trackMix)
      if ((!settings.enabled || settings.muted) && drumIndex >= 0) controls[drumIndex] = { ...controls[drumIndex], muted: true }
      const startBeat = (settings.startBar - 1) * measureBeats(target.time_signature)
      const endBeat = Math.min(target.total_beats, settings.endBar * measureBeats(target.time_signature))
      const preview = { ...target, total_beats: endBeat, duration_seconds: endBeat * 60 / target.tempo_bpm }
      setPosition(startBeat * 60 / target.tempo_bpm)
      void playScore(preview, startBeat, controls)
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法试听鼓组伴奏') }
  }
  const saveDrumAccompaniment = (settings: DrumAccompanimentConfig) => {
    try {
      const next = withTiming(withDrumAccompaniment(score, settings))
      stop()
      commit(next)
      const controls = normalizeTrackMixSettings(next, trackMix)
      const drumIndex = next.tracks.findIndex(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)
      if (drumIndex >= 0) controls[drumIndex] = { ...controls[drumIndex], muted: settings.muted }
      setTrackMix(controls)
      setTrackIndex(drumIndex >= 0 ? drumIndex : Math.max(0, next.tracks.length - 1))
      setPosition(0)
      setError('')
      notify('鼓轨已加入作品；点击“保存作品”后可在之后重新打开')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存鼓组伴奏') }
  }
  const setDrumMuted = (value: boolean) => {
    const drumIndex = score.tracks.findIndex(track => track.generated_by === DRUM_ACCOMPANIMENT_GENERATOR)
    if (drumIndex < 0) return
    updateTrackMix(trackMix.map((control, index) => index === drumIndex ? { ...control, muted: value } : control))
    if (score.drum_accompaniment) setScore({ ...score, drum_accompaniment: { ...score.drum_accompaniment, muted: value } })
  }
  const edit = (selected: Selection, note: Note | null) => {
    const next = editNote(score, selected, note); commit(next)
    if (note) setSelection(selected)
  }
  const undo = () => {
    const value = past.at(-1)
    if (!value) return
    setFuture(current => [{ score: copy(score), chordConfig: copy(chordConfig), sectionTranspositions: copy(sectionTranspositions), trackIndex }, ...current])
    setScore(copy(value.score))
    setChordConfig(copy(value.chordConfig))
    setSectionTranspositions(copy(value.sectionTranspositions))
    setTrackIndex(Math.max(0, Math.min(value.trackIndex, value.score.tracks.length - 1)))
    setPast(current => current.slice(0, -1))
    setSelection(null)
  }
  const redo = () => {
    const value = future[0]
    if (!value) return
    setPast(current => [...current, { score: copy(score), chordConfig: copy(chordConfig), sectionTranspositions: copy(sectionTranspositions), trackIndex }])
    setScore(copy(value.score))
    setChordConfig(copy(value.chordConfig))
    setSectionTranspositions(copy(value.sectionTranspositions))
    setTrackIndex(Math.max(0, Math.min(value.trackIndex, value.score.tracks.length - 1)))
    setFuture(current => current.slice(1))
    setSelection(null)
  }
  const importJson = async (file?: File) => {
    if (!file) return
    try {
      if (file.size > 5e6) throw new Error('JSON 文件最大不能超过 5 MB。')
      const parsed = JSON.parse(await file.text())
      if (file.name.toLowerCase().includes('lineage')) { setImported(parseLineage(parsed)); notify('版本记录已载入') }
      else {
        const loaded = parseScore(parsed)
        setVariationsSourceVersion(version => version + 1)
        commit(loaded, defaultChordAccompaniment(loaded), {}); setChordConfig(defaultChordAccompaniment(loaded)); setTrackMix(defaultMixFor(loaded)); setArrangement(emptyArrangement()); setPosition(0); setReport(null); setChordSourceTrackIndex(firstMelodyTrack(loaded)); notify('作品已载入')
      }
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法载入 JSON 文件。') }
    finally { if (scoreFile.current) scoreFile.current.value = '' }
  }
  const importMidiFile = async (file?: File) => {
    if (!file) return
    setPendingMidiScore(null)
    setMidiImportOpen(false)
    setOriginalMidiSource(null)
    setSelectedMidiTrackIndexes([])
    setSelectedMidiStartMeasure(1)
    setSelectedMidiEndMeasure(1)
    setSelectedMidiTempoRatio(1)
    setSelectedMidiTransposeSemitones(0)
    setMidiImportError('')
    setMidiEditorError('')
    setSelectedMidiError('')
    setSelectedMidiNotice('')
    try {
      if (file.size > 10_000_000) throw new Error('MIDI 文件不能超过 10 MB。')
      const buffer = await file.arrayBuffer()
      const tracks = inspectMidiTracks(buffer)
      let measureCount = 0
      try { measureCount = inspectMidiMeasureCount(buffer) } catch { /* unsupported divisions remain available for full-track export */ }
      setOriginalMidiSource({ fileName: file.name, buffer, tracks, measureCount })
      setSelectedMidiEndMeasure(measureCount || 1)
      setSelectedMidiTrackIndexes(tracks.filter(track => !track.isConductor).map(track => track.index))
      setMidiImportOpen(true)
      try {
        const loaded = parseMidi(buffer, file.name)
        setPendingMidiScore(loaded)
        setPendingMidiTrack(firstMelodyTrack(loaded))
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : '工作站无法读取此文件。'
        setMidiEditorError(`原始轨道仍可选择下载，但暂不能在工作站中编辑：${reason}`)
      }
    } catch (cause) {
      setMidiImportError(cause instanceof Error ? cause.message : '无法读取此 MIDI 文件，请确认文件格式有效。')
    } finally { if (midiFile.current) midiFile.current.value = '' }
  }
  const downloadSelectedMidiTracks = () => {
    if (!originalMidiSource) return
    setSelectedMidiError('')
    setSelectedMidiNotice('')
    const selectedTracks = originalMidiSource.tracks.filter(track => !track.isConductor && selectedMidiTrackIndexes.includes(track.index))
    if (!selectedTracks.length) {
      setSelectedMidiError('请至少选择一个音乐轨道后下载。')
      return
    }
    try {
      const bytes = exportSelectedMidiTracks(originalMidiSource.buffer, selectedMidiTrackIndexes, selectedMidiTransposeSemitones)
      const name = filename(originalMidiSource.fileName.replace(/\.(?:mid|midi)$/i, ''))
      saveBlob(new Blob([bytes], { type: 'audio/midi' }), `${name}-所选声部.mid`)
      setSelectedMidiNotice(`已下载 ${selectedTracks.length} 个原始声部，源文件未改动。`)
    } catch (cause) {
      setSelectedMidiError(cause instanceof Error ? cause.message : '无法导出所选 MIDI 声部，请重新选择后重试。')
    }
  }
  const downloadPracticeMidi = () => {
    if (!originalMidiSource) return
    setSelectedMidiError('')
    setSelectedMidiNotice('')
    try {
      const bytes = exportMidiAtTempo(originalMidiSource.buffer, selectedMidiTempoRatio)
      const name = filename(originalMidiSource.fileName.replace(/\.(?:mid|midi)$/i, ''))
      const ratioLabel = Number.isInteger(selectedMidiTempoRatio) ? String(selectedMidiTempoRatio) : String(selectedMidiTempoRatio).replace('.', '_')
      saveBlob(new Blob([bytes], { type: 'audio/midi' }), `${name}-练习-${ratioLabel}x.mid`)
      setSelectedMidiNotice(`已下载全部 ${originalMidiSource.tracks.length} 条原始轨道的 ${selectedMidiTempoRatio}× 练习版本，源文件未改动。`)
    } catch (cause) {
      setSelectedMidiError(cause instanceof Error ? cause.message : '无法导出练习 MIDI，请调整速度后重试。')
    }
  }
  const downloadSelectedMidiMeasureExcerpt = () => {
    if (!originalMidiSource) return
    setSelectedMidiError('')
    setSelectedMidiNotice('')
    const selectedTracks = originalMidiSource.tracks.filter(track => !track.isConductor && selectedMidiTrackIndexes.includes(track.index))
    if (!selectedTracks.length) {
      setSelectedMidiError('请至少选择一个音乐轨道后导出小节片段。')
      return
    }
    try {
      const bytes = exportSelectedMidiMeasureExcerpt(originalMidiSource.buffer, selectedMidiTrackIndexes,
        selectedMidiStartMeasure, selectedMidiEndMeasure, selectedMidiTransposeSemitones)
      const name = filename(originalMidiSource.fileName.replace(/\.(?:mid|midi)$/i, ''))
      saveBlob(new Blob([bytes], { type: 'audio/midi' }), `${name}-第${selectedMidiStartMeasure}-${selectedMidiEndMeasure}小节练习片段.mid`)
      setSelectedMidiNotice(`已下载第 ${selectedMidiStartMeasure}–${selectedMidiEndMeasure} 小节片段，保留 ${selectedTracks.length} 个所选声部及速度、拍号信息。`)
    } catch (cause) {
      setSelectedMidiError(cause instanceof Error ? cause.message : '无法导出所选小节片段，请检查范围后重试。')
    }
  }
  const confirmMidiImport = () => {
    const loaded = pendingMidiScore
    const selectedTrack = loaded?.tracks[pendingMidiTrack]
    if (!loaded || !selectedTrack) return
    stop()
    commit(loaded, defaultChordAccompaniment(loaded), {})
    setVariationsSourceVersion(version => version + 1)
    setChordConfig(defaultChordAccompaniment(loaded))
    setTrackMix(defaultMixFor(loaded))
    setArrangement(emptyArrangement())
    setPosition(0)
    setTrackIndex(pendingMidiTrack)
    setChordSourceTrackIndex(pendingMidiTrack)
    setReport(null)
    setPendingMidiScore(null)
    setMidiImportOpen(false)
    setMidiImportError('')
    notify(`已导入 ${loaded.tracks.length} 条 MIDI 轨道，正在编辑“${selectedTrack.name}”`)
  }
  const importReport = async (file?: File) => {
    if (!file) return
    try {
      const result = readReport(JSON.parse(await file.text()))
      if (!result) throw new Error('理论分析报告缺少有效的评分数据。')
      setReport(result); setError(''); notify('理论分析报告已载入')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法载入理论分析报告。') }
    finally { if (reportFile.current) reportFile.current.value = '' }
  }
  const saveRevision = async () => {
    try {
      const value = await captureRevision(score, revisions.at(-1)?.id ?? null, score.title)
      const next = [...revisions, value]; setRevisions(next); storeRevisions(next); setSelectedRevision(value.id)
      notify(`SHA-256: ${value.music_sha256.slice(0, 12)}…`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法保存版本。') }
  }
  const saveProject = () => {
    try {
      localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify({ score, selected_track: trackIndex, arrangement, track_mix: trackMix,
        chord_accompaniment: chordConfig, section_transpositions: sectionTranspositions,
        bar_loop: { start_bar: boundedBarLoop.startBar, end_bar: boundedBarLoop.endBar, enabled: barLoopEnabled } }))
      setHasSavedProject(true)
      setError('')
      notify('作品已保存到此浏览器')
    } catch (cause) {
      const storageFull = typeof cause === 'object' && cause !== null && 'name' in cause && cause.name === 'QuotaExceededError'
      setError(storageFull
        ? '浏览器本地存储空间不足，无法保存此作品。请先导出 MIDI 或 music.json 文件。'
        : cause instanceof Error ? cause.message : '无法保存作品到此浏览器。')
    }
  }
  const reopenProject = () => {
    try {
      const saved = localStorage.getItem(PROJECT_STORAGE_KEY)
      if (!saved) throw new Error('此浏览器中没有已保存的作品。')
      const project = JSON.parse(saved) as { score?: unknown; selected_track?: unknown; arrangement?: unknown; track_mix?: unknown;
        chord_accompaniment?: unknown; section_transpositions?: unknown;
        bar_loop?: { start_bar?: unknown; end_bar?: unknown; enabled?: unknown } }
      const next = parseScore(project.score ?? project)
      const nextArrangement = parseArrangement(project.arrangement, next)
      const nextChordConfig = parseChordAccompanimentConfig(project.chord_accompaniment, next)
      const nextSectionTranspositions = parseSectionTranspositions(project.section_transpositions, next)
      const nextBarCount = totalBarsFor(next.total_beats, measureBeats(next.time_signature))
      const nextBarLoop = normalizeBarRange(
        typeof project.bar_loop?.start_bar === 'number' ? project.bar_loop.start_bar : 1,
        typeof project.bar_loop?.end_bar === 'number' ? project.bar_loop.end_bar : nextBarCount,
        nextBarCount,
      )
      const track = typeof project.selected_track === 'number' && project.selected_track >= 0 && project.selected_track < next.tracks.length
        ? project.selected_track : 0
      stop()
      commit(next, nextChordConfig, nextSectionTranspositions)
      setVariationsSourceVersion(version => version + 1)
      setTrackMix(normalizeTrackMixSettings(next, project.track_mix ?? defaultMixFor(next)))
      setArrangement(nextArrangement)
      setChordConfig(nextChordConfig)
      setBarLoopRange(nextBarLoop)
      setBarLoopEnabled(project.bar_loop?.enabled === true)
      setBarLoopWraps(0)
      setTrackIndex(track)
      setChordSourceTrackIndex(firstMelodyTrack(next))
      setPosition(0)
      setReport(null)
      setSelection(null)
      notify('作品已重新打开')
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法重新打开作品。') }
  }
  const openDraft = (draft: WorkstationDraft) => {
    try {
      const next = withTiming(parseScore(draft.score))
      const nextChordConfig = parseChordAccompanimentConfig(draft.parameters.chordConfig, next)
      const nextArrangement = parseArrangement(draft.parameters.arrangement, next)
      const nextSectionTranspositions = parseSectionTranspositions(draft.parameters.sectionTranspositions, next)
      const nextTrack = Number.isInteger(draft.parameters.trackIndex) && draft.parameters.trackIndex >= 0 &&
        draft.parameters.trackIndex < next.tracks.length ? draft.parameters.trackIndex : firstMelodyTrack(next)
      stop()
      editSession.current = null
      setPast([])
      setFuture([])
      setScore(next)
      setChordConfig(nextChordConfig)
      setSectionTranspositions(nextSectionTranspositions)
      setArrangement(nextArrangement)
      setTrackMix(normalizeTrackMixSettings(next, draft.parameters.trackMix))
      setTrackIndex(nextTrack)
      setChordSourceTrackIndex(firstMelodyTrack(next))
      setPosition(0)
      setBarLoopRange({ startBar: 1, endBar: totalBarsFor(next.total_beats, measureBeats(next.time_signature)) })
      setBarLoopEnabled(false)
      setBarLoopWraps(0)
      setReport(null)
      setSelection(null)
      setSelectedSectionId(null)
      setSelectedRevision(null)
      setNumberedTrackIndex(firstMelodyTrack(next))
      setNumberedTonic(tonicFor(next))
      setNumberedTitle('')
      setNumberedPreviewReady(false)
      setPendingMidiScore(null)
      setVariationsSourceVersion(version => version + 1)
      setError('')
      notify(`已打开草稿“${draft.title}”；原“保存作品”内容未被覆盖`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法打开草稿。')
    }
  }
  const exportSectionMarkers = () => {
    const beatsPerBar = measureBeats(score.time_signature)
    const ranges = score.section_markers.map(marker => {
      const firstBar = Math.floor(marker.startBeat / beatsPerBar) + 1
      const lastBar = Math.max(firstBar, Math.ceil(marker.endBeat / beatsPerBar))
      return `${marker.name}\t第 ${firstBar}–${lastBar} 小节`
    })
    const content = [formatSectionMarkers(score.section_markers, beatsPerBar), '', '段落名称\t小节范围', ...ranges].join('\n')
    saveBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), `${filename(score.title)}-段落清单.txt`)
  }
  const playSongSectionPreview = (source: Score, marker: SectionMarker) => {
    const excerpt = buildSectionExcerpt(source, marker)
    setPosition(0)
    void playScore(excerpt, 0, trackMix, null, false, undefined, false)
  }
  const previewSongSection = (marker: SectionMarker) => playSongSectionPreview(score, marker)
  const previewTransposedSongSection = (marker: SectionMarker, semitones: number) => {
    try {
      const result = transposeSection(score, marker.startBeat, marker.endBeat, semitones)
      playSongSectionPreview(result.score, marker)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法试听移调预览。')
    }
  }
  const exportSongSectionMidi = (marker: SectionMarker) => {
    try {
      const excerpt = buildSectionExcerpt(score, marker)
      if (!excerpt.tracks.some(track => track.notes.length > 0)) {
        setError('所选段落没有可导出的音符。')
        return
      }
      saveBlob(new Blob([encodeMidi(excerpt)], { type: 'audio/midi' }), `${filename(excerpt.title)}.mid`)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法导出段落 MIDI。')
    }
  }
  const exportJson = () => saveBlob(new Blob([JSON.stringify(score, null, 2)], { type: 'application/json' }), `${filename(score.title)}.music.json`)
  const exportMidi = () => {
    if (!playbackScore.tracks.length) {
      setError('当前乐曲为空，请先添加或导入音轨和音符。')
      return
    }
    if (!playbackScore.tracks.some(track => track.notes.length > 0)) {
      setError('当前乐曲没有可导出的音符，请先添加音符或调整编曲段落。')
      return
    }
    try {
      saveBlob(new Blob([encodeMidi(playbackScore)], { type: 'audio/midi' }), `${filename(score.title)}.mid`)
      setError('')
      notify('已导出 MIDI，可在编曲软件中继续编辑或分享')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法导出 MIDI，请检查乐曲后重试。')
    }
  }
  const exportAccompanimentMidi = () => {
    try {
      const midi = encodeAccompanimentMidi(score, arrangement)
      saveBlob(new Blob([midi], { type: 'audio/midi' }), `${filename(score.title)}-伴奏.mid`)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法导出伴奏 MIDI。')
    }
  }
  const exportNumberedScoreHtml = () => {
    if (numberedResult.errors.length || !numberedPages.length) return
    const html = numberedScoreHtml(numberedPages, numberedTitleValue, numberedPageSize)
    saveBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `${filename(numberedTitleValue)}-简谱.html`)
  }
  const exportNumberedScoreSvg = () => {
    if (numberedResult.errors.length || !numberedPages.length) return
    const svg = renderNumberedScoreSvgDocument(numberedPages, numberedPageSize, numberedTitleValue)
    saveBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${filename(numberedTitleValue)}-简谱.svg`)
  }
  const printNumberedScore = () => {
    if (numberedResult.errors.length || !numberedPages.length) return
    const printWindow = window.open('', '_blank')
    if (!printWindow) {
      setError('无法打开打印预览，请允许浏览器打开新窗口后重试。')
      return
    }
    printWindow.document.open()
    printWindow.document.write(numberedScoreHtml(numberedPages, numberedTitleValue, numberedPageSize))
    printWindow.document.close()
    printWindow.focus()
    window.setTimeout(() => printWindow.print(), 250)
  }
  const transpositionTitle = (semitones: number) => `${score.title}（移调版 ${semitones > 0 ? '+' : ''}${semitones} 半音）`
  const previewOriginal = () => { setPosition(0); void playScore(playbackScore, 0) }
  const previewQuantizedTrack = (notes: Note[]) => {
    const selectedTrack = score.tracks[trackIndex]
    if (!selectedTrack) return
    const target = copy(score)
    target.tracks = [{ ...selectedTrack, notes: copy(notes) }]
    delete target.midi_source
    setPosition(0)
    void playScore(withTiming(target), 0, defaultMixFor(target), null)
  }
  const cancelQuantization = () => {
    stop()
    setQuantizeOpen(false)
  }
  const applyQuantization = () => {
    if (!quantizeTrack || quantizedNotes.movedCount === 0) return
    const next = copy(score)
    next.tracks[trackIndex].notes = copy(quantizedNotes.notes)
    stop()
    commit(next)
    setQuantizeOpen(false)
    notify(`已将 ${quantizedNotes.movedCount} 个音符对齐到${quantizeGrid === 0.5 ? '八分' : '十六分'}音符网格；点击“保存作品”保存修改`)
  }
  const previewTransposed = (target: Score, _semitones: number) => {
    try {
      setPosition(0)
      void playScore(target, 0)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法试听移调版') }
  }
  const saveTransposedAsNew = async (target: Score, semitones: number) => {
    try {
      const title = transpositionTitle(semitones)
      const value = await captureRevision({ ...target, title }, null, title)
      const next = [...revisions, value]
      setRevisions(next); storeRevisions(next); setSelectedRevision(value.id)
      notify(`已另存为“${title}”，原作品未更改`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法另存移调作品') }
  }
  const exportTransposedMidi = (target: Score, semitones: number) => {
    try {
      const titled = { ...target, title: transpositionTitle(semitones) }
      saveBlob(new Blob([encodeMidi(titled)], { type: 'audio/midi' }), `${filename(titled.title)}.mid`)
      notify('移调 MIDI 已导出')
    } catch (cause) { setError(cause instanceof Error ? cause.message : '无法导出移调 MIDI') }
  }
  const exportAudio = async () => {
    setAudioExporting(true)
    try {
      const selectedIndex = audioExportTrack === 'all' ? undefined : Number(audioExportTrack)
      const selectedTrack = selectedIndex === undefined ? undefined : playbackScore.tracks[selectedIndex]
      const sourceScore = selectedTrack ? { ...playbackScore, tracks: [selectedTrack] } : playbackScore
      const range = buildAudioPreviewScore(sourceScore, {
        ...audioExportTimeRange(),
        includeAccompaniment: selectedTrack ? true : includeAccompaniment,
      })
      const exportMix = selectedIndex === undefined
        ? audioPreviewTrackMix(playbackScore, trackMix, includeAccompaniment)
        : [trackMix[selectedIndex]]
      const blob = audioExportFormat === 'wav'
        ? renderTrackMixWav(range, exportMix)
        : await renderTrackMixMp3(range, exportMix)
      setAudioPreview({ url: URL.createObjectURL(blob), name: `${audioExportBaseName}.${audioExportFormat}` })
      setAudioTrackExports([])
      notify(`${audioExportFormat.toUpperCase()} 预览已生成`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `无法导出 ${audioExportFormat.toUpperCase()}`)
    } finally {
      setAudioExporting(false)
    }
  }
  const exportAudioTracks = async () => {
    setAudioExporting(true)
    const generated: { url: string; name: string; trackName: string }[] = []
    try {
      const names = playbackScore.tracks.map(track => filename(track.name))
      const duplicateNames = new Set(names.filter((name, index) => names.indexOf(name) !== index))
      const range = buildAudioPreviewScore(playbackScore, {
        ...audioExportTimeRange(),
        includeAccompaniment: true,
      })
      for (const [index, track] of range.tracks.entries()) {
        const blob = audioExportFormat === 'wav'
          ? renderTrackMixWav({ ...range, tracks: [track] }, [trackMix[index]])
          : await renderTrackMixMp3({ ...range, tracks: [track] }, [trackMix[index]])
        const suffix = duplicateNames.has(names[index]) ? `-轨道${index + 1}` : ''
        generated.push({
          url: URL.createObjectURL(blob),
          name: `${audioExportBaseName}-${names[index]}${suffix}.${audioExportFormat}`,
          trackName: track.name,
        })
      }
      setAudioPreview(null)
      setAudioTrackExports(generated)
      notify(`已生成 ${generated.length} 条独立音轨`)
    } catch (cause) {
      generated.forEach(file => URL.revokeObjectURL(file.url))
      setError(cause instanceof Error ? cause.message : `无法导出 ${audioExportFormat.toUpperCase()} 音轨`)
    } finally {
      setAudioExporting(false)
    }
  }
  const exportTree = () => saveBlob(new Blob([JSON.stringify({ nodes: revisions.map(({ score: _score, ...node }) => node), head: revisions.at(-1)?.id ?? null }, null, 2)], { type: 'application/json' }), 'revision-lineage.json')

  const barLength = measureBeats(score.time_signature)
  const playhead = position * playbackScore.tempo_bpm / 60
  const noteUpdate = (key: 'velocity' | 'duration', value: number) => {
    if (!selection || !chosen) return
    edit(selection, { ...chosen, [key]: value })
  }
  const selectedTrackMidiPanel = originalMidiSource && <SelectedTrackMidiPanel fileName={originalMidiSource.fileName}
    tracks={originalMidiSource.tracks} selectedTrackIndexes={selectedMidiTrackIndexes}
    onSelectionChange={indexes => { setSelectedMidiTrackIndexes(indexes); setSelectedMidiError(''); setSelectedMidiNotice('') }}
    measureCount={originalMidiSource.measureCount} startMeasure={selectedMidiStartMeasure} endMeasure={selectedMidiEndMeasure}
    onMeasureRangeChange={(startMeasure, endMeasure) => {
      setSelectedMidiStartMeasure(startMeasure)
      setSelectedMidiEndMeasure(endMeasure)
      setSelectedMidiError('')
      setSelectedMidiNotice('')
    }} onExcerptDownload={downloadSelectedMidiMeasureExcerpt}
    onDownload={downloadSelectedMidiTracks} tempoRatio={selectedMidiTempoRatio}
    onTempoRatioChange={ratio => { setSelectedMidiTempoRatio(ratio); setSelectedMidiError(''); setSelectedMidiNotice('') }}
    transposeSemitones={selectedMidiTransposeSemitones}
    onTransposeSemitonesChange={semitones => {
      setSelectedMidiTransposeSemitones(semitones)
      setSelectedMidiError('')
      setSelectedMidiNotice('')
    }}
    onRestoreOriginalPitch={() => { setSelectedMidiError(''); setSelectedMidiNotice('') }}
    onPracticeDownload={downloadPracticeMidi} error={selectedMidiError} notice={selectedMidiNotice} />
  return <main className="daw min-h-screen bg-[#f6f7f9] px-3 py-4 text-slate-900 sm:px-5">
    <input className="hidden" ref={scoreFile} type="file" accept=".json,application/json" aria-label="打开乐谱或版本记录" onChange={event => void importJson(event.target.files?.[0])} />
    <input className="hidden" ref={midiFile} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" aria-label="选择要导入的 MIDI 文件" onChange={event => void importMidiFile(event.target.files?.[0])} />
    <input className="hidden" ref={reportFile} type="file" accept=".json,application/json" aria-label="打开理论分析报告" onChange={event => void importReport(event.target.files?.[0])} />
    {midiImportError && <div role="alert" className="mx-auto mb-3 flex max-w-[1480px] items-center justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{midiImportError}<button onClick={() => setMidiImportError('')} aria-label="关闭 MIDI 导入错误">×</button></div>}
    {midiImportOpen && originalMidiSource && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4" onMouseDown={event => { if (event.target === event.currentTarget) setMidiImportOpen(false) }}>
      <section role="dialog" aria-modal="true" aria-labelledby="midi-import-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div><h2 id="midi-import-title" className="text-base font-semibold">检测到 MIDI 轨道</h2>
            <p className="mt-1 break-all text-xs text-slate-500">{pendingMidiScore ? `${pendingMidiScore.title} · ${pendingMidiScore.tempo_bpm} BPM · ${pendingMidiScore.time_signature} 拍` : originalMidiSource.fileName}</p></div>
          <button type="button" className="tool" aria-label="关闭轨道选择" onClick={() => setMidiImportOpen(false)}>取消</button>
        </div>
        <div className="mt-4">{selectedTrackMidiPanel}</div>
        {pendingMidiScore && <fieldset className="mt-5 space-y-2 border-t border-slate-200 pt-4" aria-label="检测到的轨道">
          <legend className="mb-2 text-xs font-medium text-slate-600">可选：选择要在钢琴卷帘中编辑的轨道（与上方下载多选无关）</legend>
          {pendingMidiScore.tracks.map((track, index) => {
            const range = pitchRange(track.notes)
            const summary = `${track.notes.length} 个音符 · ${pitchName(range.low)}–${pitchName(range.high)}（MIDI ${range.low}–${range.high}）${track.is_drum ? ' · 鼓轨' : ''}`
            return <label key={`${track.name}-${index}`} htmlFor={`midi-import-track-${index}`} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${pendingMidiTrack === index ? 'border-violet-400 bg-violet-50' : 'border-slate-200 hover:bg-slate-50'}`}>
              <input id={`midi-import-track-${index}`} data-testid={`midi-import-track-${index}`} type="radio" name="midi-import-track" aria-label={`${track.name}，${summary}`} value={index} checked={pendingMidiTrack === index} onChange={() => setPendingMidiTrack(index)} className="accent-violet-600" />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{track.name}</span><span className="mt-0.5 block text-[11px] text-slate-500">{summary}</span></span>
            </label>
          })}
        </fieldset>}
        {midiEditorError && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{midiEditorError}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="tool" onClick={() => setMidiImportOpen(false)}>取消</button>
          <button type="button" disabled={!pendingMidiScore} className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-slate-300" onClick={confirmMidiImport}>在工作站中编辑选中轨道</button>
        </div>
      </section>
    </div>}
    {audioExportOpen && <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4" onMouseDown={event => { if (event.target === event.currentTarget && !audioExporting) setAudioExportOpen(false) }}>
      <section role="dialog" aria-modal="true" aria-labelledby="audio-export-title" className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div><h2 id="audio-export-title" className="text-base font-semibold">导出音频</h2><p className="mt-1 text-xs text-slate-500">按当前速度、乐器和混音设置生成文件，不会修改作品或 MIDI。</p></div>
          <button type="button" className="tool" disabled={audioExporting} onClick={() => setAudioExportOpen(false)}>取消</button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-medium text-slate-600">文件格式
            <select aria-label="文件格式" data-testid="audio-export-format" className="rounded-lg border border-slate-200 bg-white px-3 py-2" value={audioExportFormat} onChange={event => { setAudioExportFormat(event.target.value as AudioFormat); setAudioPreview(null); setAudioTrackExports([]) }}>
              <option value="wav">WAV</option><option value="mp3">MP3</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-600">导出轨道
            <select aria-label="导出轨道" data-testid="audio-export-track" className="rounded-lg border border-slate-200 bg-white px-3 py-2" value={audioExportTrack} onChange={event => { setAudioExportTrack(event.target.value); setAudioPreview(null); setAudioTrackExports([]) }}>
              <option value="all">全部轨道</option>
              {playbackScore.tracks.map((track, index) => <option key={`${index}-${track.name}`} value={index}>{track.name}</option>)}
            </select>
          </label>
        </div>
        <label className="mt-4 grid max-w-xs gap-1 text-xs font-medium text-slate-600">导出范围
          <select aria-label="导出范围" data-testid="audio-export-range" className="rounded-lg border border-slate-200 bg-white px-3 py-2" value={audioExportRange} onChange={event => { setAudioExportRange(event.target.value as AudioExportRange); setAudioPreview(null); setAudioTrackExports([]) }}>
            <option value="all">全部作品</option><option value="loop">当前循环区间</option><option value="range">指定时间范围</option>
          </select>
        </label>
        {audioExportRange === 'loop' && <p className="mt-2 text-[11px] text-slate-500">使用当前循环选择：第 {boundedBarLoop.startBar} 至第 {boundedBarLoop.endBar} 小节。</p>}
        <label className="mt-3 grid max-w-xs gap-1 text-xs font-medium text-slate-600">文件名
          <input aria-label="音频文件名" data-testid="audio-export-filename" type="text" value={audioExportFilename} placeholder={score.title} onChange={event => { setAudioExportFilename(event.target.value); setAudioPreview(null); setAudioTrackExports([]) }} className="rounded-lg border border-slate-200 px-3 py-2" />
        </label>
        {audioExportRange === 'range' && <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-medium text-slate-600">起始时间（秒）
            <input aria-label="起始时间（秒）" data-testid="audio-export-start" type="number" min="0" max={playbackScore.duration_seconds} step="0.1" value={audioExportStart} onChange={event => { setAudioExportStart(event.target.value); setAudioPreview(null); setAudioTrackExports([]) }} className="rounded-lg border border-slate-200 px-3 py-2" />
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-600">结束时间（秒）
            <input aria-label="结束时间（秒）" data-testid="audio-export-end" type="number" min="0" max={playbackScore.duration_seconds} step="0.1" placeholder={playbackScore.duration_seconds.toFixed(1)} value={audioExportEnd} onChange={event => { setAudioExportEnd(event.target.value); setAudioPreview(null); setAudioTrackExports([]) }} className="rounded-lg border border-slate-200 px-3 py-2" />
          </label>
          <p className="sm:col-span-2 text-[11px] text-slate-500">结束时间留空时导出至作品结尾，范围需在 0 至 {playbackScore.duration_seconds.toFixed(1)} 秒之间。</p>
        </div>}
        {audioExportTrack === 'all' && <label className="mt-3 inline-flex items-center gap-2 text-xs text-slate-700">
          <input type="checkbox" data-testid="audio-export-accompaniment" aria-label="包含伴奏轨" checked={includeAccompaniment} onChange={event => { setIncludeAccompaniment(event.target.checked); setAudioPreview(null); setAudioTrackExports([]) }} className="accent-violet-600" />
          包含伴奏轨
        </label>}
        <p data-testid="audio-export-summary" className="mt-4 rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">时长：{audioExportDuration.toFixed(1)} 秒 · 格式：{audioExportFormat.toUpperCase()}</p>
        {audioPreview && <div className="mt-4 rounded-xl border border-slate-200 p-3">
          <audio data-testid="audio-preview-player" aria-label="音频预览" controls src={audioPreview.url} className="w-full" />
          <a data-testid="audio-preview-download" href={audioPreview.url} download={audioPreview.name} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700">
            <Download size={14} />下载 {audioPreview.name}
          </a>
        </div>}
        {audioTrackExports.length > 0 && <div data-testid="audio-stem-files" className="mt-4 rounded-xl border border-slate-200 p-3">
          <p className="text-xs font-medium text-slate-700">已生成 {audioTrackExports.length} 条独立音轨</p>
          <ul className="mt-2 space-y-1">
            {audioTrackExports.map((file, index) => <li key={file.name} className="flex items-center justify-between gap-3 text-xs">
              <span className="min-w-0 truncate text-slate-600">{file.trackName}</span>
              <a data-testid={`audio-stem-${index}-download`} href={file.url} download={file.name} className="shrink-0 text-violet-700 hover:underline">下载 {file.name}</a>
            </li>)}
          </ul>
        </div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className="tool" disabled={audioExporting} onClick={() => setAudioExportOpen(false)}>取消</button>
          <button type="button" data-testid="audio-stems-export" className="tool" disabled={audioExporting} onClick={() => void exportAudioTracks()}>{audioExporting ? '正在导出…' : '分别导出全部轨道'}</button>
          <button type="button" data-testid="audio-export-confirm" className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:cursor-wait disabled:opacity-60" disabled={audioExporting} onClick={() => void exportAudio()}>{audioExporting ? '正在导出…' : `导出 ${audioExportFormat.toUpperCase()}`}</button>
        </div>
      </section>
    </div>}
    <div className="mx-auto max-w-[1480px] space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3"><span className="rounded-xl bg-violet-600 p-2.5 text-white"><FileMusic size={21} /></span><div>
          {titleEdit ? <form onSubmit={event => { event.preventDefault(); commit({ ...score, title: titleInput.trim() || '未命名作品' }); setTitleEdit(false) }}>
            <input autoFocus aria-label="作品标题" className="w-56 border-b border-violet-400 text-base font-bold outline-none" value={titleInput} onChange={event => setTitleInput(event.target.value)} />
          </form> : <button type="button" onClick={() => { setTitleInput(score.title); setTitleEdit(true) }} className="max-w-[60vw] truncate text-left font-bold hover:text-violet-700">{score.title} <span className="text-xs text-slate-400">✎</span></button>}
          <p className="text-xs text-slate-500">浏览器音乐工作站 · {score.key} · {score.style}</p>
        </div></div>
        <div className="flex flex-wrap gap-2">
          <button className="tool" onClick={() => scoreFile.current?.click()}><Upload size={14} />打开作品</button>
          <button className="tool" onClick={() => midiFile.current?.click()}><Upload size={14} />导入 MIDI</button>
          <button className="tool" onClick={() => variationsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><Sparkles size={14} />变奏</button>
          <button className="tool" onClick={() => sectionVariationRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}><Sparkles size={14} />段落变奏</button>
          <button data-testid="open-chord-sheets" className="tool" onClick={() => chordSheetRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>和弦谱</button>
          <button className="tool" onClick={() => arrangerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>编曲</button>
          <button data-testid="open-practice-excerpt" className="tool" onClick={() => practiceExcerptRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>练习选段</button>
          <button className="tool" onClick={exportJson}><FileJson size={14} />导出 JSON</button>
          <button className="tool" onClick={exportMidi}><FileMusic size={14} />导出 MIDI</button>
          <button className="tool" onClick={exportAccompanimentMidi}><FileMusic size={14} />导出伴奏 MIDI</button>
          <button data-testid="open-audio-export" className="tool" onClick={() => setAudioExportOpen(true)}><Download size={14} />导出音频</button>
          <button data-testid="numbered-score-toggle" className="tool" aria-expanded={numberedScoreOpen} onClick={() => {
            if (!numberedScoreOpen) {
              const selectedTrack = score.tracks[trackIndex]
              setNumberedTrackIndex(selectedTrack && !selectedTrack.is_drum && selectedTrack.notes.length ? trackIndex : firstMelodyTrack(score))
              setNumberedTonic(tonicFor(score))
              setNumberedPreviewReady(false)
            }
            setNumberedScoreOpen(open => !open)
          }}>导出简谱</button>
          <button className="tool" onClick={undo} disabled={!past.length}><RotateCcw size={14} />撤销</button>
          <button className="tool" onClick={redo} disabled={!future.length}><RotateCcw className="rotate-180" size={14} />重做</button>
          <button className="tool" onClick={reopenProject} disabled={!hasSavedProject}><Upload size={14} />重新打开作品</button>
          <button className="tool" onClick={saveProject}><Save size={14} />保存作品</button>
          <button className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700" onClick={() => void saveRevision()}><Save className="mr-1 inline" size={14} />保存版本</button>
        </div>
      </header>
      {!midiImportOpen && selectedTrackMidiPanel}
      <DraftsPanel score={score} parameters={{ chordConfig, arrangement, trackMix, trackIndex, sectionTranspositions }}
        onOpenDraft={openDraft} onNotify={notify} />
      <div ref={practiceExcerptRef}>
        <PracticeExcerptPanel score={score}
          onPreview={target => { setPosition(0); void playScore(target, 0, defaultMixFor(target)) }}
          onExport={target => {
            saveBlob(new Blob([encodeMidi(target)], { type: 'audio/midi' }), `${filename(target.title)}.mid`)
            notify('练习 MIDI 已导出')
          }} />
      </div>
      <ChordSuggestionsPanel score={score} selectedSectionRange={selectedSectionRange}
        isChordPreviewPlaying={chordPreviewPlaying} onPreview={previewChordSuggestion}
        onStopPreview={stop} onApply={saveChordSuggestion} />
      {numberedScoreOpen && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="numbered-score-heading">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div><h2 id="numbered-score-heading" className="text-sm font-semibold">简谱预览与导出</h2><p className="mt-1 text-xs text-slate-500">选择单声部旋律轨道。支持 4/4 拍、全音符至十六分音符、附点、休止符、升降音、八度点与跨小节延音。</p></div>
          <button className="tool" onClick={() => setNumberedScoreOpen(false)}>关闭</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-xs font-medium text-slate-600">旋律轨道
            <select data-testid="numbered-score-track" aria-label="旋律轨道" className="rounded-lg border border-slate-200 bg-white px-3 py-2" value={numberedTrackIndex} onChange={event => { setNumberedTrackIndex(Number(event.target.value)); setNumberedPreviewReady(true) }}>
              {score.tracks.map((track, index) => <option key={`${index}-${track.name}`} value={index} disabled={track.is_drum}>{track.name}{track.is_drum ? '（鼓组）' : ''}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-600">主音
            <select data-testid="numbered-score-tonic" aria-label="主音" className="rounded-lg border border-slate-200 bg-white px-3 py-2" value={numberedTonic} onChange={event => { setNumberedTonic(event.target.value); setNumberedPreviewReady(true) }}>
              {NUMBERED_SCORE_TONICS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-600">页面尺寸
            <select data-testid="numbered-score-page-size" aria-label="页面尺寸" className="rounded-lg border border-slate-200 bg-white px-3 py-2" value={numberedPageSize} onChange={event => { setNumberedPageSize(event.target.value as keyof typeof PRINT_PAGE_SIZES); setNumberedPreviewReady(true) }}>
              {Object.entries(PRINT_PAGE_SIZES).map(([key, page]) => <option key={key} value={key}>{page.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-medium text-slate-600">简谱标题
            <input data-testid="numbered-score-title" aria-label="简谱标题" placeholder={score.title} className="rounded-lg border border-slate-200 px-3 py-2" value={numberedTitle} onChange={event => { setNumberedTitle(event.target.value); setNumberedPreviewReady(true) }} />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button data-testid="numbered-score-generate" className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700" onClick={() => setNumberedPreviewReady(true)}>生成预览</button>
          <button data-testid="numbered-score-html" className="tool" disabled={!numberedPreviewReady || numberedResult.errors.length > 0 || !numberedPages.length} onClick={exportNumberedScoreHtml}><Download size={13} />下载 HTML</button>
          <button data-testid="numbered-score-svg" className="tool" disabled={!numberedPreviewReady || numberedResult.errors.length > 0 || !numberedPages.length} onClick={exportNumberedScoreSvg}><Download size={13} />导出 SVG</button>
          <button data-testid="numbered-score-print" className="tool" disabled={!numberedPreviewReady || numberedResult.errors.length > 0 || !numberedPages.length} onClick={printNumberedScore}>打印</button>
        </div>
        {numberedPreviewReady && <div data-testid="numbered-score-preview" className="mt-4">
          {numberedResult.errors.length > 0 ? <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <p className="mb-1 font-semibold">无法生成简谱，请修正以下位置：</p><ul className="list-inside list-disc space-y-1">{numberedResult.errors.map((issue, index) => <li key={`${index}-${issue}`}>{issue}</li>)}</ul>
          </div> : <>
            <p className="mb-2 text-xs text-slate-500">共 {numberedResult.measures.length} 小节，拍号 4/4。</p>
            <div className="grid gap-3">{numberedPages.map((svg, index) => <div key={index} className="overflow-hidden rounded border border-slate-200 bg-slate-50 p-2 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:w-full [&_svg]:max-w-[816px]" dangerouslySetInnerHTML={{ __html: svg }} />)}</div>
          </>}
        </div>}
      </section>}
      <div ref={sectionVariationRef}>
        <SectionVariationPanel score={score} trackIndex={trackIndex} onTrackChange={setTrackIndex}
          onPreview={target => {
            setPosition(0)
            void playScore(target, 0, defaultMixFor(target), null, false, undefined, false)
            const request = playbackRequest.current
            return () => {
              if (playbackRequest.current === request) { stop(); setPosition(0) }
            }
          }}
          onApply={next => { stop(); commit(next); setPosition(0); notify('段落变奏已应用，可撤销；请点击“保存作品”保存修改') }} />
      </div>
      <div ref={variationsRef}>
        <VariationsPanel key={variationsSourceVersion} ref={variationsImportRef} initialScore={score} onImported={(loaded, index) => {
          stop(); commit(loaded); setChordConfig(defaultChordAccompaniment(loaded)); setTrackMix(defaultMixFor(loaded)); setArrangement(emptyArrangement()); setPosition(0); setTrackIndex(index); setChordSourceTrackIndex(index); setReport(null); notify('MIDI 旋律已载入')
        }} />
      </div>
      <LeadSheetPanel score={score} onPlaybackStart={stop} />
      <div ref={chordSheetRef}>
        <ChordSheetPanel key={score.title.trim().toLocaleLowerCase()} score={score} />
      </div>
      <WorkTransposePanel score={score} trackIndex={trackIndex}
        onPreview={target => { setPosition(0); void playScore(target, 0, trackMix) }}
        onCancelPreview={() => { stop(); setPosition(0) }}
        onApply={applyWorkTranspose} />
      <div ref={accompanimentRef}>
        <AccompanimentPanel score={score} sourceTrackName={score.tracks[chordSourceTrackIndex]?.role === 'melody' ? score.tracks[chordSourceTrackIndex].name : undefined}
          config={chordConfig} onChange={setChordConfig} onGenerate={generateChordTrack} onDelete={deleteChordTrack} />
      </div>
      <BackingBandPanel score={score} onArrange={arranged => {
        stop(); commit(arranged); setPosition(0); setTrackIndex(Math.max(0, arranged.tracks.length - 3));
        setTrackMix(normalizeTrackMixSettings(arranged, trackMix))
        void playScore(arranged, 0)
      }} />
      <DrumAccompanimentPanel score={drumPanelScore} onPreview={previewDrumAccompaniment} onSave={saveDrumAccompaniment} onMute={setDrumMuted} />
      <TapRhythmPanel initialTempo={score.tempo_bpm} onAdd={addTapRhythm} />
      <div ref={arrangerRef}>
        <SectionArrangerPanel score={score} arrangement={arrangement} playbackBeat={playhead} onSeek={seek}
          onChange={next => { stop(); setPosition(0); setArrangement(next) }}
          onExport={exportMidi} />
      </div>
      <SongSectionMarkersPanel markers={score.section_markers} totalBeats={score.total_beats}
        timeSignature={score.time_signature} tempoBpm={score.tempo_bpm} playbackBeat={playhead} onAdd={addSongSection}
        selectedMarkerId={selectedSectionId}
        selectedMarkerSemitones={selectedSectionId ? sectionTranspositions[selectedSectionId]?.semitones ?? 0 : 0}
        hasSelectedMarkerSnapshot={Boolean(selectedSectionId && sectionTranspositions[selectedSectionId])}
        transposeCandidate={transposeCandidate ? { markerId: transposeCandidate.marker.id, markerName: transposeCandidate.marker.name, semitones: transposeCandidate.semitones } : null}
        transposeCandidateIsStale={Boolean(transposeCandidate && transposeCandidate.sourceFingerprint !== sectionTransposeSourceFingerprint)}
        transposeCandidateSaving={transposeCandidateSaving}
        transposeAmount={sectionTransposeAmount} onTransposeAmountChange={value => {
          if (Number.isInteger(value)) setSectionTransposeAmount(Math.max(1, Math.min(12, value)))
        }}
        onSelect={setSelectedSectionId} onTranspose={transposeSongSection} onPreviewTranspose={previewTransposedSongSection}
        onRestore={restoreSongSection} onConfirmTransposeCandidate={() => void confirmTransposeCandidate()}
        onDiscardTransposeCandidate={discardTransposeCandidate}
        onUpdate={updateSongSection} onDelete={deleteSongSection} onSeek={seek} onExport={exportSectionMarkers}
        onPreview={previewSongSection} onLoopPreview={loopPreviewSongSection}
        onCancelPreview={previewSongSection} onExportMarker={exportSongSectionMidi} />
      {error && <div role="alert" className="flex justify-between rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}<button onClick={() => setError('')} aria-label="关闭错误提示">×</button></div>}
      <TrackMixPanel score={score} settings={trackMix} onChange={updateTrackMix} />
      <RangeTransposePanel score={playbackScore} trackIndex={trackIndex} onTrackChange={index => { setTrackIndex(index); setSelection(null) }}
        onPreviewOriginal={previewOriginal} onPreviewTransposed={previewTransposed}
        onSaveAsNew={saveTransposedAsNew} onExportMidi={exportTransposedMidi} />
      <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3">
            <div className="flex min-w-52 flex-1 items-center gap-2">
              <button aria-label={playing ? '暂停播放' : arrangement.instances.length ? '播放编曲' : '播放作品'} onClick={() => playing ? pause() : void play()} className="rounded-full bg-violet-600 p-2 text-white">{playing ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}</button>
              <button aria-label="停止播放" onClick={() => { stop(); setPosition(0) }} className="rounded-full border p-2 text-slate-600"><span className="block size-2 rounded-sm bg-current" /></button>
              <span className="text-[10px] tabular-nums text-slate-500">{position.toFixed(1)}s</span>
              <input className="min-w-16 flex-1 accent-violet-600" aria-label="播放进度" type="range" min="0" max={duration} step=".05" value={position} onChange={event => seek(Number(event.target.value) * score.tempo_bpm / 60)} />
              <span className="text-[10px] tabular-nums text-slate-500">{duration.toFixed(1)}s</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1 rounded-lg bg-slate-50 px-2 py-1.5"><Gauge size={14} className="text-violet-600" /><input aria-label="作品速度 BPM" className="w-12 bg-transparent text-center font-semibold" type="number" min="40" max="220" value={score.tempo_bpm} onChange={event => changeTempo(Number(event.target.value))} /> BPM</label>
              {hasNonEmptyAccompaniment(playbackScore) && <div role="group" aria-label="播放模式" className="flex items-center rounded-lg bg-slate-50 p-0.5">
                <button type="button" data-testid="playback-mode-full" aria-pressed={!accompanimentOnly} className={`rounded-md px-2 py-1 ${!accompanimentOnly ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`} onClick={() => changeAccompanimentMode(false)}>完整合奏</button>
                <button type="button" data-testid="playback-mode-accompaniment" aria-pressed={accompanimentOnly} className={`rounded-md px-2 py-1 ${accompanimentOnly ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-500'}`} onClick={() => changeAccompanimentMode(true)}>仅伴奏</button>
              </div>}
              <label className="flex items-center gap-1 rounded-lg bg-slate-50 px-2 py-1.5"><input aria-label="节拍器" type="checkbox" checked={metronomeEnabled} onChange={event => restartWithMetronome(event.target.checked)} /><span>节拍器</span></label>
              <label className="flex items-center gap-1 rounded-lg bg-slate-50 px-2 py-1.5"><span>每小节拍数</span><select aria-label="每小节拍数" value={metronomeSettings.beatsPerMeasure} onChange={event => changeMetronomeSettings({ ...metronomeSettings, beatsPerMeasure: Number(event.target.value) })}>{Array.from({ length: 12 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
              <label className="flex items-center gap-1 rounded-lg bg-slate-50 px-2 py-1.5"><span>强拍声音</span><select aria-label="强拍声音" value={metronomeSettings.accentSound} onChange={event => changeMetronomeSettings({ ...metronomeSettings, accentSound: event.target.value as MetronomeSettings['accentSound'] })}><option value="high">高音</option><option value="woodblock">木鱼音</option></select></label>
              <select aria-label="拍号" className="rounded-lg bg-slate-50 px-2 py-1.5" value={score.time_signature} onChange={event => changeTimeSignature(event.target.value)}>
                {['4/4', '3/4', '6/8', '5/4'].map(value => <option key={value}>{value}</option>)}
              </select>
              <label className="flex items-center gap-1 rounded-lg bg-slate-50 px-2 py-1.5"><SlidersHorizontal size={13} />吸附<select aria-label="网格吸附" className="bg-transparent" value={snap} onChange={event => setSnap(Number(event.target.value))}>{snapOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <button type="button" data-testid="quantize-open" aria-expanded={quantizeOpen} disabled={!quantizeTrack || quantizeTrack.is_drum || quantizeTrack.notes.length === 0}
                className="tool !py-1.5" onClick={() => {
                  if (quantizeOpen) cancelQuantization()
                  else { stop(); setQuantizeOpen(true) }
                }}>节拍对齐</button>
              <button aria-label="缩小" className="tool !p-1.5" onClick={() => setZoom(value => Math.max(16, value - 3))}>−</button><span className="text-slate-500">{Math.round(zoom / 30 * 100)}%</span><button aria-label="放大" className="tool !p-1.5" onClick={() => setZoom(value => Math.min(76, value + 3))}><Plus size={13} /></button>
            </div>
          </div>
          {quantizeOpen && <section aria-label="节拍对齐工具" data-testid="quantize-panel" className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-100 bg-violet-50/70 px-4 py-3">
            <div className="min-w-48 flex-1">
              <h3 className="text-xs font-semibold text-slate-800">节拍对齐 · {quantizeTrack?.name ?? '未选择音轨'}</h3>
              <p role="status" data-testid="quantize-moved-count" className="mt-1 text-[10px] text-slate-600">将移动 {quantizedNotes.movedCount} 个音符，音高、力度和时值保持不变</p>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-600">对齐网格
              <select aria-label="节拍对齐网格" data-testid="quantize-grid" className="rounded-lg border border-slate-200 bg-white px-2 py-1.5" value={quantizeGrid}
                onChange={event => setQuantizeGrid(Number(event.target.value) as QuantizeGrid)}>
                <option value={0.5}>八分音符</option><option value={0.25}>十六分音符</option>
              </select>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" data-testid="quantize-preview-original" className="tool" onClick={() => previewQuantizedTrack(quantizeTrack?.notes ?? [])}>试听原版</button>
              <button type="button" data-testid="quantize-preview-aligned" className="tool" onClick={() => previewQuantizedTrack(quantizedNotes.notes)}>试听对齐版</button>
              <button type="button" data-testid="quantize-cancel" className="tool" onClick={cancelQuantization}>取消</button>
              <button type="button" data-testid="quantize-apply" className="rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={quantizedNotes.movedCount === 0} onClick={applyQuantization}>应用对齐</button>
            </div>
          </section>}
          <div className="border-b border-slate-200 p-3">
            <BarLoopControls totalBars={barLoopTotalBars} startBar={boundedBarLoop.startBar} endBar={boundedBarLoop.endBar}
              enabled={barLoopEnabled} onRangeChange={changeBarLoopRange} onEnabledChange={toggleBarLoop}
              onReset={restoreWholeSongPlayback} />
            <output data-testid="bar-loop-wraps" aria-live="polite" className="mt-2 block text-right text-[10px] tabular-nums text-slate-500">
              已循环 {barLoopWraps} 次
            </output>
          </div>
          <div className="flex overflow-x-auto bg-[#171b25]">
            <div className="sticky left-0 z-10 shrink-0 bg-[#171b25]">
              <div className="flex h-[30px] items-center px-3 text-[10px] font-semibold tracking-widest text-slate-500">音轨</div>
              {score.tracks.map((track, index) => <div key={index} className="flex h-[46px] items-center gap-2 border-t border-slate-700 px-2" style={{ width: 220, background: trackIndex === index ? '#252b38' : undefined }}>
                <i className="size-2 shrink-0 rounded-full" style={{ background: trackColor(index) }} /><button className="min-w-0 flex-1 truncate text-left text-xs text-slate-200" aria-pressed={trackIndex === index} onClick={() => { setTrackIndex(index); setSelection(null) }}>{track.name}</button>
                {track.role === 'melody' && track.notes.length > 0 && <button type="button" className="shrink-0 rounded bg-violet-700 px-1.5 py-1 text-[9px] font-semibold text-white hover:bg-violet-600" aria-label={`为旋律「${track.name}」生成和弦伴奏`} onClick={() => openChordAccompaniment(index)}>和弦伴奏</button>}
                <select aria-label={`${track.name} 乐器`} value={voiceFor(track)} className="w-[82px] rounded bg-slate-800 py-1 text-[10px] text-slate-300" onChange={event => commit(setVoice(score, index, event.target.value as Voice))}>{voiceOptions.map(voice => <option key={voice} value={voice}>{voiceLabels[voice]}</option>)}</select>
              </div>)}
              <div className="flex h-10 items-center px-3 text-[10px] text-slate-500">单击添加 · 拖动音符移位 · 拖动边缘调整时长 · Alt+单击删除</div>
            </div>
            <div className="flex-1">
              <div className="flex h-[30px] items-center justify-between border-b border-slate-700 px-3 text-[10px] text-slate-400"><span>钢琴卷帘 · {score.tracks[trackIndex]?.name ?? '未选择音轨'}</span><span>{score.tracks[trackIndex]?.notes.length ?? 0} 个音符</span></div>
              <div className="h-[560px] min-w-[680px] overflow-auto"><div style={{ minWidth: Math.max(900, zoom * Math.max(32, score.total_beats) + 60) }}>
                <PianoRoll score={score} activeTrack={trackIndex} selected={selection} cursor={playhead} muted={silent} snap={snap} zoom={zoom} onSelect={setSelection} onAdd={add} onUpdate={edit} onSeek={seek}
                  onAudition={auditionNote}
                  onEditStart={beginEdit} onEditEnd={endEdit} onEditCancel={cancelEdit} />
              </div></div>
              <div className="flex h-10 items-center justify-between border-t border-slate-700 px-3 text-[10px] text-slate-500">{score.time_signature} · {score.total_beats / barLength} 小节 · {allNoteCount(score)} 个音符
                <button className="text-violet-300 hover:text-white" onClick={() => { const next = copy(score); for (const track of next.tracks) track.notes.push(...track.notes.filter(note => note.start < barLength).map(note => ({ ...note, start: note.start + score.total_beats }))); next.total_beats += barLength; commit(next); notify('已将开头乐句重复并延长 1 小节') }}>延长 1 小节</button>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t p-3 text-[10px] text-slate-500"><span><Headphones className="mr-1 inline text-violet-600" size={14} />本地 Web Audio 合成 · 无需后端或 SoundFont</span><span>支持导入和导出 music_json 与多轨 MIDI</span></div>
        </div>
        <aside className="space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold">音符属性</h2>
            {chosen && selection ? <div className="space-y-4">
              <p className="text-xs text-slate-500">音轨 {selection.track + 1} · 音高 {chosen.pitch} · 起拍 {chosen.start.toFixed(2)}</p>
              <label className="block text-xs text-slate-500">力度 <b className="float-right">{chosen.velocity}</b><input className="mt-2 w-full accent-violet-600" aria-label="音符力度" type="range" min="1" max="127" value={chosen.velocity} onChange={event => noteUpdate('velocity', Number(event.target.value))} /></label>
              <label className="block text-xs text-slate-500">时值 <b className="float-right">{chosen.duration.toFixed(2)} 拍</b><input className="mt-2 w-full accent-violet-600" aria-label="音符时值" type="range" min={snap} max="8" step={snap} value={clamp(chosen.duration, snap, 8)} onChange={event => noteUpdate('duration', Number(event.target.value))} /></label>
              <button className="w-full rounded-lg border border-red-100 py-2 text-xs text-red-600 hover:bg-red-50" onClick={() => edit(selection, null)}>删除音符</button>
            </div> : <p className="rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">单击钢琴卷帘中的空白格添加音符。拖动音符可调整音高或位置，拖动右侧边缘可调整时值。按住 Alt 单击或按 Delete 可删除音符。</p>}
          </section>
          <RhythmPatternsPanel patterns={rhythmPatterns}
            bars={totalBarsFor(score.total_beats, measureBeats(score.time_signature))}
            noteCountForRange={(startBar, endBar) => {
              const track = score.tracks[trackIndex]
              if (!track) return 0
              const range = rhythmRangeToBeats(startBar, endBar)
              return track.notes.filter(note => note.start >= range.startBeat && note.start < range.endBeat).length
            }}
            onSave={saveRhythm} onApply={applyRhythm} onPreview={previewRhythmRange} />
          <HarmonyVariantsPanel score={score} sourceTrackIndex={trackIndex}
            startBeat={harmonyVariantRange.startBeat} endBeat={harmonyVariantRange.endBeat}
            onPreview={previewHarmonyVariant} onApply={applyHarmonyVariant} />
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-1 flex items-center justify-between"><h2 className="flex items-center gap-2 text-sm font-semibold"><Activity size={15} className="text-violet-600" />理论分析评分</h2><button aria-label="导入理论分析报告" title="载入理论分析报告 JSON" className="text-slate-400 hover:text-violet-600" onClick={() => reportFile.current?.click()}><Upload size={14} /></button></div>
            <p className="mb-2 text-[10px] text-slate-400">本地分析 {report ? '· 已导入报告' : '· 浏览器分析'}</p><Radar values={metrics} />
            <div className="mt-2 space-y-1 text-[10px]">{analysis.warnings.length ? analysis.warnings.map((warning, index) => <p key={index} className="rounded bg-amber-50 p-2 text-amber-800">• {warningLabels[warning] ?? warning}</p>) : <p className="rounded bg-emerald-50 p-2 text-emerald-800">✓ 调性契合度和节奏均符合预期。</p>}</div>
            {report && <button className="mt-2 text-[10px] text-violet-600" onClick={() => setReport(null)}>使用浏览器分析</button>}
          </section>
        </aside>
      </section>
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4"><div><h2 className="flex items-center gap-2 text-sm font-semibold"><GitBranch size={15} className="text-violet-600" />版本树</h2><p className="mt-1 text-[10px] text-slate-400">另存的独立版本可在此恢复；版本记录文件不含乐谱，请用上方 MIDI 或 JSON 按钮导出完整作品。</p></div><div className="flex gap-2"><button className="tool" onClick={() => scoreFile.current?.click()}><Upload size={13} />导入版本记录</button><button className="tool" disabled={!revisions.length} onClick={exportTree}><Download size={13} />导出版本记录</button></div></div>
        <div className="grid min-h-36 lg:grid-cols-2"><div className="max-h-56 overflow-y-auto p-3">
          {tree.length || imported.length ? <ol>{tree.map(({ node, depth }) => <li key={node.id}><button className={`flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs hover:bg-violet-50 ${node.id === selectedRevision ? 'bg-violet-50' : ''}`} style={{ paddingLeft: 8 + depth * 16 }} onClick={() => setSelectedRevision(node.id)}><i className="size-2 rounded-full bg-violet-500" /><span className="flex-1 truncate">{node.title}</span><code className="text-[9px] text-slate-400">{node.music_sha256.slice(0, 10)}</code></button>
            {node.id === selectedRevision && <div className="flex gap-3 pb-2 pl-8"><button className="text-[10px] text-violet-600" onClick={() => { commit(node.score); setPosition(0) }}>恢复到编辑器</button><button className="text-[10px] text-red-500" onClick={() => { const next = revisions.filter(item => item.id !== node.id); setRevisions(next); storeRevisions(next); setSelectedRevision(null) }}>删除此版本</button></div>}</li>)}
            {flattenTree(imported).map(({ node, depth }) => <li key={`import-${node.id}`} className="px-2 py-1 text-xs text-slate-500" style={{ paddingLeft: 8 + depth * 16 }}>• {node.title} <code className="text-[9px]">{node.music_sha256?.slice(0, 10)}</code></li>)}</ol> : <div className="flex h-28 flex-col items-center justify-center text-xs text-slate-400"><GitBranch className="mb-2 text-violet-400" size={18} />保存版本后会显示在这里。</div>}
        </div><div className="border-t p-4 lg:border-l lg:border-t-0">
          {revision && diff ? <><p className="mb-3 text-xs font-semibold">{parent?.title ?? '起始版本'} → {revision.title}</p><div className="grid grid-cols-4 gap-2 text-center">{[[diff.added, '新增音符'], [diff.modified, '修改音符'], [diff.removed, '删除音符'], [diff.measures.length, '小节']].map(([value, label]) => <div key={String(label)} className="rounded bg-slate-50 p-2"><b className="block text-lg text-violet-600">{value}</b><span className="text-[9px] text-slate-400">{label}</span></div>)}</div><p className="mt-3 text-[10px] text-slate-500">变更小节：{diff.measures.join('、') || '无'}。{diff.tempoChanged && '速度已变更。'}{diff.meterChanged && '拍号已变更。'}</p></> : <p className="flex h-full items-center justify-center text-center text-xs text-slate-400">选择一个保存的版本以查看乐谱差异。</p>}
        </div></div>
      </section>
      <footer className="flex justify-between text-[10px] text-slate-400"><span>音乐工作站 v2.0 · 浏览器原生编辑器</span><span>音频仅在本地合成，不会上传。</span></footer>
      {message && <div role="status" className="fixed bottom-5 right-5 rounded-xl bg-slate-900 px-4 py-3 text-xs text-white shadow-xl">{message}</div>}
    </div>
  </main>
}
function allNoteCount(score: Score) { return score.tracks.reduce((sum, track) => sum + track.notes.length, 0) }
