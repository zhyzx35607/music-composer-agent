import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { beatAt, clamp, findNote, isBlackKey, pitchName, type Note, type Score, type Selection, trackColor } from './score'

const ROW = 18
const LABEL = 58
const HEAD = 30
const DEFAULT_MIN_PITCH = 36
const DEFAULT_MAX_PITCH = 84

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
  onAudition: (track: number, note: Note) => void
  onEditStart: () => void
  onEditEnd: () => void
  onEditCancel: () => void
}

interface Drag {
  pointer: number
  selection: Selection
  note: Note
  initial: Note
  x: number
  y: number
  resize: boolean
}

export default function PianoRoll({ score, activeTrack, selected, cursor, muted, snap, zoom,
  onSelect, onAdd, onUpdate, onSeek, onAudition, onEditStart, onEditEnd, onEditCancel }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [dimensions, setDimensions] = useState({ width: 900, height: 620 })
  const [drag, setDrag] = useState<Drag | null>(null)
  const beatWidth = zoom
  const maxBeat = Math.max(score.total_beats, Math.min(64, score.total_beats * 1.5))
  const notes = score.tracks[activeTrack]?.notes ?? []
  const minPitch = Math.min(DEFAULT_MIN_PITCH, ...notes.map(note => note.pitch))
  const maxPitch = Math.max(DEFAULT_MAX_PITCH, ...notes.map(note => note.pitch))
  const rows = maxPitch - minPitch + 1
  const gridTop = HEAD
  const gridLeft = LABEL
  const gridHeight = rows * ROW

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const resize = () => {
      const rect = element.getBoundingClientRect()
      setDimensions({ width: Math.max(600, rect.width), height: Math.max(400, rect.height) })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const ratio = window.devicePixelRatio || 1
    element.width = dimensions.width * ratio
    element.height = dimensions.height * ratio
    const context = element.getContext('2d')
    if (!context) return
    context.scale(ratio, ratio)
    context.clearRect(0, 0, dimensions.width, dimensions.height)
    context.fillStyle = '#10131c'
    context.fillRect(0, 0, dimensions.width, dimensions.height)
    context.fillStyle = '#161a25'
    context.fillRect(0, 0, dimensions.width, HEAD)
    context.fillStyle = '#1b202c'
    context.fillRect(0, 0, LABEL, dimensions.height)
    context.font = '10px system-ui'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const bar = score.time_signature === '6/8' ? 3 : Number(score.time_signature.split('/')[0]) * 4 / Number(score.time_signature.split('/')[1])
    const visibleRows = Math.ceil((dimensions.height - gridTop) / ROW)
    for (let index = 0; index < visibleRows; index++) {
      const pitch = maxPitch - index
      const y = gridTop + index * ROW
      const black = isBlackKey(pitch)
      context.fillStyle = black ? '#191c27' : '#202430'
      context.fillRect(gridLeft, y, dimensions.width - gridLeft, ROW)
      context.fillStyle = black ? '#292d39' : '#f0f2f6'
      context.fillRect(0, y, LABEL - 5, ROW - 1)
      context.strokeStyle = '#303544'
      context.lineWidth = 1
      context.beginPath()
      context.moveTo(gridLeft, y + ROW)
      context.lineTo(dimensions.width, y + ROW)
      context.stroke()
      if (pitch % 12 === 0 || pitch % 12 === 5) {
        context.fillStyle = black ? '#e5e7eb' : '#697386'
        context.textAlign = 'right'
        context.fillText(pitchName(pitch), LABEL - 10, y + ROW / 2)
      }
    }
    score.section_markers.forEach(marker => {
      const startBeat = Math.max(0, marker.startBeat)
      const endBeat = Math.min(maxBeat, marker.endBeat)
      if (endBeat <= startBeat) return
      const startX = gridLeft + startBeat * beatWidth
      const endX = gridLeft + endBeat * beatWidth
      const visibleStartX = Math.max(gridLeft, startX)
      const visibleEndX = Math.min(dimensions.width, endX)
      if (visibleEndX <= visibleStartX) return

      context.globalAlpha = 0.12
      context.fillStyle = '#8b5cf6'
      context.fillRect(visibleStartX, 0, visibleEndX - visibleStartX, Math.min(dimensions.height, gridTop + gridHeight))
      context.globalAlpha = 1
      context.strokeStyle = '#a78bfa'
      context.lineWidth = 1
      context.beginPath()
      if (startX >= gridLeft && startX <= dimensions.width) {
        context.moveTo(startX, gridTop)
        context.lineTo(startX, Math.min(dimensions.height, gridTop + gridHeight))
      }
      if (endX >= gridLeft && endX <= dimensions.width) {
        context.moveTo(endX, gridTop)
        context.lineTo(endX, Math.min(dimensions.height, gridTop + gridHeight))
      }
      context.stroke()
      context.fillStyle = '#c4b5fd'
      context.textAlign = 'left'
      context.textBaseline = 'middle'
      context.font = '9px system-ui'
      context.fillText(marker.name, visibleStartX + 3, 8, Math.max(0, visibleEndX - visibleStartX - 6))
    })
    context.textAlign = 'center'
    for (let beat = 0; beat <= maxBeat; beat += bar) {
      const x = gridLeft + beat * beatWidth
      context.strokeStyle = beat % (bar * 4) === 0 ? '#556078' : '#3a4050'
      context.beginPath()
      context.moveTo(x, gridTop)
      context.lineTo(x, Math.min(dimensions.height, gridTop + gridHeight))
      context.stroke()
      context.fillStyle = '#b9c0ce'
      context.fillText(String(Math.floor(beat / bar) + 1), x + beatWidth * bar / 2, HEAD * 0.75)
    }
    const subdivisions = beatWidth >= 74 ? 4 : beatWidth >= 42 ? 2 : 1
    for (let beat = 0; beat <= maxBeat; beat += 1 / subdivisions) {
      if (Math.abs(beat / bar - Math.round(beat / bar)) < 1e-8) continue
      const x = gridLeft + beat * beatWidth
      context.strokeStyle = beat * subdivisions % 4 === 0 ? '#3a4050' : '#2b303c'
      context.beginPath()
      context.moveTo(x, gridTop)
      context.lineTo(x, Math.min(dimensions.height, gridTop + gridHeight))
      context.stroke()
    }
    score.tracks[activeTrack]?.notes.forEach((note, noteIndex) => {
      const x = gridLeft + note.start * beatWidth
      const y = gridTop + (maxPitch - note.pitch) * ROW + 2
      const width = Math.max(5, note.duration * beatWidth - 2)
      const height = ROW - 4
      const isSelected = selected?.track === activeTrack && selected.note === noteIndex
      context.globalAlpha = muted.has(activeTrack) ? 0.32 : 0.92
      context.fillStyle = trackColor(activeTrack)
      context.beginPath()
      context.roundRect(x, y, width, height, 4)
      context.fill()
      if (isSelected) {
        context.strokeStyle = '#fff'
        context.lineWidth = 2
        context.stroke()
      }
      context.fillStyle = '#15202b'
      context.textAlign = 'left'
      context.font = '10px system-ui'
      if (width > 36) context.fillText(pitchName(note.pitch), x + 5, y + height / 2, width - 9)
      context.globalAlpha = 1
    })
    if (cursor >= 0) {
      const x = gridLeft + cursor * beatWidth
      context.strokeStyle = '#fb7185'
      context.lineWidth = 2
      context.beginPath()
      context.moveTo(x, HEAD)
      context.lineTo(x, dimensions.height)
      context.stroke()
      context.fillStyle = '#fb7185'
      context.beginPath()
      context.moveTo(x - 5, 0)
      context.lineTo(x + 5, 0)
      context.lineTo(x, 8)
      context.fill()
    }
  }, [activeTrack, cursor, dimensions, gridHeight, maxBeat, maxPitch, minPitch, muted, score, selected, beatWidth])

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
    const pitch = clamp(maxPitch - Math.floor((y - gridTop) / ROW), minPitch, maxPitch)
    const selection = findNote(score, beat, pitch, activeTrack)
    if (selection?.track === activeTrack) {
      const note = score.tracks[activeTrack].notes[selection.note]
      onSelect(selection)
      onAudition(activeTrack, note)
      onEditStart()
      setDrag({ pointer: event.pointerId, selection, note, initial: note, x, y,
        resize: x > LABEL + (note.start + note.duration) * beatWidth - 10 })
      event.currentTarget.setPointerCapture(event.pointerId)
    } else {
      if (!score.tracks[activeTrack]) return
      const note = { pitch, start: beat, duration: snap, velocity: 82 }
      onAdd(activeTrack, note)
      void onSeek(beat)
    }
  }

  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag || drag.pointer !== event.pointerId) return
    const { x, y } = coords(event)
    if (y < HEAD) return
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
    const moved = Math.hypot(x - drag.x, y - drag.y) >= 4
    if (!moved && event.altKey) {
      onUpdate(drag.selection, null)
      onEditEnd()
    } else if (moved) onEditEnd()
    else onEditCancel()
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

  const deleteAtPointer = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.preventDefault()
    const { x, y } = coords(event)
    if (x < LABEL || y < HEAD) return
    const beat = (x - LABEL) / beatWidth
    const pitch = maxPitch - Math.floor((y - HEAD) / ROW)
    const note = score.tracks[activeTrack]?.notes.findLastIndex(item =>
      item.pitch === pitch && beat >= item.start && beat < item.start + item.duration) ?? -1
    if (note !== -1) onUpdate({ track: activeTrack, note }, null)
  }

  return <canvas ref={canvas} className="block h-[560px] w-full touch-none rounded-xl bg-[#10131c] outline-none"
    style={{ height: Math.max(560, gridHeight + HEAD) }}
    aria-label="所选轨道钢琴卷帘" role="img" tabIndex={0}
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
    onPointerCancel={() => { if (drag) onEditEnd(); setDrag(null) }} onKeyDown={keyDown}
    onContextMenu={deleteAtPointer}
  />
}
