import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { beatAt, clamp, findNote, isBlackKey, pitchName, type Score, type Selection, type Note, trackColor } from './score'

const ROW = 18
const LABEL = 58
const HEAD = 30
const MIN_PITCH = 36
const MAX_PITCH = 84

interface Props {
  score: Score
  activeTrack: number
  selected: Selection | null
  cursor: number
  muted: ReadonlySet<number>
  snap: number
  zoom: number
  onSelect: (selection: Selection | null) => void
  onAdd: (track: number, note: Note) => void
  onUpdate: (selection: Selection, note: Note | null) => void
  onSeek: (beat: number) => void
}

export default function PianoRoll({ score, activeTrack, selected, cursor, muted, snap, zoom,
  onSelect, onAdd, onUpdate, onSeek }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [dimensions, setDimensions] = useState({ width: 900, height: 620 })
  const [drag, setDrag] = useState<{ pointer: number; selection: Selection; note: Note; initial: Note; x: number; y: number; resize: boolean } | null>(null)
  const beatWidth = zoom
  const maxBeat = Math.max(score.total_beats, Math.min(64, score.total_beats * 1.5))
  const rows = MAX_PITCH - MIN_PITCH + 1
  const gridTop = HEAD
  const gridLeft = LABEL
  const gridWidth = maxBeat * beatWidth
  const gridHeight = rows * ROW

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const resize = () => {
      const rect = el.getBoundingClientRect()
      setDimensions({ width: Math.max(600, rect.width), height: Math.max(400, rect.height) })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ratio = window.devicePixelRatio || 1
    el.width = dimensions.width * ratio
    el.height = dimensions.height * ratio
    const ctx = el.getContext('2d')
    if (!ctx) return
    ctx.scale(ratio, ratio)
    ctx.clearRect(0, 0, dimensions.width, dimensions.height)
    ctx.fillStyle = '#10131c'
    ctx.fillRect(0, 0, dimensions.width, dimensions.height)
    ctx.fillStyle = '#161a25'
    ctx.fillRect(0, 0, dimensions.width, HEAD)
    ctx.fillStyle = '#1b202c'
    ctx.fillRect(0, 0, LABEL, dimensions.height)
    ctx.font = '10px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const bar = score.time_signature === '6/8' ? 3 : Number(score.time_signature.split('/')[0]) * 4 / Number(score.time_signature.split('/')[1])
    const visibleRows = Math.ceil((dimensions.height - gridTop) / ROW)
    for (let i = 0; i < visibleRows; i++) {
      const pitch = MAX_PITCH - i
      const y = gridTop + i * ROW
      const black = isBlackKey(pitch)
      ctx.fillStyle = black ? '#191c27' : '#202430'
      ctx.fillRect(gridLeft, y, dimensions.width - gridLeft, ROW)
      ctx.fillStyle = black ? '#292d39' : '#f0f2f6'
      ctx.fillRect(0, y, LABEL - 5, ROW - 1)
      ctx.strokeStyle = '#303544'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(gridLeft, y + ROW)
      ctx.lineTo(dimensions.width, y + ROW)
      ctx.stroke()
      if (pitch % 12 === 0 || pitch % 12 === 5) {
        ctx.fillStyle = black ? '#e5e7eb' : '#697386'
        ctx.textAlign = 'right'
        ctx.fillText(pitchName(pitch), LABEL - 10, y + ROW / 2)
      }
    }
    ctx.textAlign = 'center'
    for (let beat = 0; beat <= maxBeat; beat += bar) {
      const x = gridLeft + beat * beatWidth
      ctx.strokeStyle = beat % (bar * 4) === 0 ? '#556078' : '#3a4050'
      ctx.beginPath()
      ctx.moveTo(x, gridTop)
      ctx.lineTo(x, Math.min(dimensions.height, gridTop + gridHeight))
      ctx.stroke()
      ctx.fillStyle = '#b9c0ce'
      ctx.fillText(String(Math.floor(beat / bar) + 1), x + beatWidth * bar / 2, HEAD / 2)
    }
    const subdivisions = beatWidth >= 74 ? 4 : beatWidth >= 42 ? 2 : 1
    for (let beat = 0; beat <= maxBeat; beat += 1 / subdivisions) {
      if (Math.abs(beat / bar - Math.round(beat / bar)) < 1e-8) continue
      const x = gridLeft + beat * beatWidth
      ctx.strokeStyle = beat * subdivisions % 4 === 0 ? '#3a4050' : '#2b303c'
      ctx.beginPath()
      ctx.moveTo(x, gridTop)
      ctx.lineTo(x, Math.min(dimensions.height, gridTop + gridHeight))
      ctx.stroke()
    }
    score.tracks.forEach((track, trackIndex) => {
      track.notes.forEach((note, noteIndex) => {
        if (note.pitch < MIN_PITCH || note.pitch > MAX_PITCH) return
        const x = gridLeft + note.start * beatWidth
        const y = gridTop + (MAX_PITCH - note.pitch) * ROW + 2
        const width = Math.max(5, note.duration * beatWidth - 2)
        const height = ROW - 4
        const isSelected = selected?.track === trackIndex && selected.note === noteIndex
        ctx.globalAlpha = muted.has(trackIndex) ? 0.32 : 0.92
        ctx.fillStyle = trackColor(trackIndex)
        ctx.beginPath()
        ctx.roundRect(x, y, width, height, 4)
        ctx.fill()
        if (isSelected) {
          ctx.strokeStyle = '#fff'
          ctx.lineWidth = 2
          ctx.stroke()
        }
        ctx.fillStyle = '#15202b'
        ctx.textAlign = 'left'
        ctx.font = '10px system-ui'
        if (width > 36) ctx.fillText(pitchName(note.pitch), x + 5, y + height / 2, width - 9)
        ctx.globalAlpha = 1
      })
    })
    if (cursor >= 0) {
      const x = gridLeft + cursor * beatWidth
      ctx.strokeStyle = '#fb7185'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x, HEAD)
      ctx.lineTo(x, dimensions.height)
      ctx.stroke()
      ctx.fillStyle = '#fb7185'
      ctx.beginPath()
      ctx.moveTo(x - 5, 0)
      ctx.lineTo(x + 5, 0)
      ctx.lineTo(x, 8)
      ctx.fill()
    }
  }, [activeTrack, cursor, dimensions, gridHeight, maxBeat, muted, score, selected, beatWidth])

  const coords = (event: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return
    const { x, y } = coords(event)
    if (y < HEAD) {
      onSeek(clamp((x - LABEL) / beatWidth, 0, maxBeat))
      return
    }
    if (x < LABEL || y > gridTop + gridHeight) return
    const beat = clamp(beatAt((x - LABEL) / beatWidth, snap), 0, maxBeat)
    const pitch = clamp(MAX_PITCH - Math.floor((y - gridTop) / ROW), MIN_PITCH, MAX_PITCH)
    const hit = findNote(score, beat, pitch, activeTrack)
    if (hit) {
      const note = score.tracks[hit.track].notes[hit.note]
      onSelect(hit)
      setDrag({ pointer: event.pointerId, selection: hit, note, initial: note, x, y,
        resize: x > LABEL + (note.start + note.duration) * beatWidth - 10 })
      event.currentTarget.setPointerCapture(event.pointerId)
    } else {
      const note = { pitch, start: beat, duration: snap, velocity: 82 }
      onAdd(activeTrack, note)
      onSelect({ track: activeTrack, note: score.tracks[activeTrack].notes.length })
      void onSeek(beat)
    }
  }

  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag || drag.pointer !== event.pointerId) return
    const { x, y } = coords(event)
    const deltaX = x - drag.x
    const deltaY = y - drag.y
    if (Math.abs(deltaX) < 3 && Math.abs(deltaY) < 3) return
    if (drag.resize) {
      onUpdate(drag.selection, { ...drag.initial,
        duration: Math.max(snap, beatAt(drag.initial.duration + deltaX / beatWidth, snap)) })
    } else {
      const start = Math.max(0, beatAt(drag.initial.start + deltaX / beatWidth, snap))
      const pitch = clamp(drag.initial.pitch - Math.round(deltaY / ROW), 0, 127)
      onUpdate(drag.selection, { ...drag.initial, start, pitch })
    }
  }

  const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag || drag.pointer !== event.pointerId) return
    const { x, y } = coords(event)
    if (Math.hypot(x - drag.x, y - drag.y) < 4 && event.altKey) onUpdate(drag.selection, null)
    setDrag(null)
  }

  const keyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (!selected) return
    const note = score.tracks[selected.track]?.notes[selected.note]
    if (!note) return
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      onUpdate(selected, null)
    } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault()
      const delta = event.shiftKey ? 4 : 1
      onUpdate(selected, { ...note,
        pitch: clamp(note.pitch + (event.key === 'ArrowUp' ? delta : event.key === 'ArrowDown' ? -delta : 0), 0, 127),
        start: clamp(beatAt(note.start + (event.key === 'ArrowRight' ? snap : event.key === 'ArrowLeft' ? -snap : 0), snap), 0, maxBeat),
      })
    }
  }

  return <canvas ref={canvas} className="block h-[560px] w-full touch-none rounded-xl bg-[#10131c] outline-none"
    aria-label="Multitrack piano roll" role="img" tabIndex={0}
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
    onPointerCancel={() => setDrag(null)} onKeyDown={keyDown}
      onContextMenu={event => { event.preventDefault(); const { x, y } = coords(event)
      const hit = findNote(score, (x - LABEL) / beatWidth, MAX_PITCH - Math.floor((y - HEAD) / ROW), activeTrack)
      if (hit) onUpdate(hit, null)
    }}
  />
}
