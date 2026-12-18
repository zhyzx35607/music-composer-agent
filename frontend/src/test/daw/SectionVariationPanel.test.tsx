import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SectionVariationPanel from '../../daw/SectionVariationPanel'
import { demoScore, type Note, type Score } from '../../daw/score'

function scoreWithNotes(notes: Note[]): Score {
  const score = demoScore()
  return {
    ...score,
    tracks: score.tracks.map((track, index) => index === 0 ? { ...track, notes } : track),
  }
}

function callbacks() {
  return {
    onTrackChange: vi.fn(),
    onPreview: vi.fn(() => vi.fn()),
    onApply: vi.fn(),
  }
}

const rhythmCases: { id: 'swing' | 'simplify'; expectedNotes: Note[] }[] = [
  {
    id: 'swing',
    expectedNotes: [
      { pitch: 60, start: 0.66, duration: 0.25, velocity: 80 },
      { pitch: 64, start: 1.25, duration: 0.25, velocity: 82 },
    ],
  },
  {
    id: 'simplify',
    expectedNotes: [
      { pitch: 60, start: 0.5, duration: 0.5, velocity: 80 },
      { pitch: 64, start: 1.5, duration: 0.5, velocity: 82 },
    ],
  },
]

describe('段落变奏面板', () => {
  it('以中文提示拒绝超出范围的摇摆比例', () => {
    const score = scoreWithNotes([{ pitch: 60, start: 0, duration: 0.5, velocity: 80 }])
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('段落变奏摇摆比例'), { target: { value: '80' } })

    expect(screen.getByRole('alert')).toHaveTextContent('摇摆比例须为 50–75 之间的整数。')
    expect(screen.getByTestId('section-variation-generate')).toBeDisabled()
    expect(screen.queryByTestId('section-variation-swing-candidate')).not.toBeInTheDocument()
  })

  it.each(rhythmCases)('选择、试听并应用 $id 节奏候选', ({ id, expectedNotes }) => {
    const selectedNotes: Note[] = [
      { pitch: 60, start: 0.5, duration: 0.25, velocity: 80 },
      { pitch: 64, start: 1.25, duration: 0.25, velocity: 82 },
    ]
    const outsideNote: Note = { pitch: 67, start: 20, duration: 0.5, velocity: 83 }
    const score = scoreWithNotes([...selectedNotes, outsideNote])
    const original = structuredClone(score)
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.click(screen.getByTestId('section-variation-generate'))
    const candidate = screen.getByTestId(`section-variation-${id}-candidate`)
    expect(candidate).toBeEnabled()
    fireEvent.click(candidate)
    expect(candidate).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByTestId('section-variation-preview'))

    expect(actions.onPreview).toHaveBeenCalledOnce()
    expect(actions.onPreview.mock.calls[0][0].tracks[0].notes).toEqual(expectedNotes)
    expect(actions.onApply).not.toHaveBeenCalled()
    expect(score).toEqual(original)

    fireEvent.click(screen.getByTestId('section-variation-apply'))

    expect(actions.onApply).toHaveBeenCalledOnce()
    expect(actions.onApply.mock.calls[0][0].tracks[0].notes).toEqual([...expectedNotes, outsideNote])
    expect(score).toEqual(original)
  })

  it('isolates preview to the selected track and range without applying edits', () => {
    const score = scoreWithNotes([
      { pitch: 60, start: 0, duration: 0.5, velocity: 80 },
      { pitch: 62, start: 4, duration: 0.5, velocity: 81 },
      { pitch: 64, start: 6, duration: 0.5, velocity: 82 },
      { pitch: 67, start: 8, duration: 0.5, velocity: 83 },
    ])
    const original = structuredClone(score)
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('段落变奏起始小节'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('段落变奏结束小节'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('section-variation-generate'))
    fireEvent.click(screen.getByTestId('section-variation-preview'))

    expect(actions.onPreview).toHaveBeenCalledOnce()
    const preview = actions.onPreview.mock.calls[0][0]
    expect(preview.total_beats).toBe(4)
    expect(preview.tracks).toHaveLength(1)
    expect(preview.tracks[0].name).toBe(score.tracks[0].name)
    expect(preview.tracks[0].notes).toEqual([
      { pitch: 64, start: 0, duration: 0.5, velocity: 81 },
      { pitch: 66, start: 2, duration: 0.5, velocity: 82 },
    ])
    expect(actions.onApply).not.toHaveBeenCalled()
    expect(score).toEqual(original)
  })

  it('applies only the selected range and preserves outside material and other tracks', () => {
    const score = scoreWithNotes([
      { pitch: 60, start: 0, duration: 0.5, velocity: 80 },
      { pitch: 62, start: 3.5, duration: 2, velocity: 81 },
      { pitch: 64, start: 4.25, duration: 0.5, velocity: 82 },
      { pitch: 65, start: 7.5, duration: 1.5, velocity: 83 },
      { pitch: 67, start: 8.5, duration: 0.5, velocity: 84 },
    ])
    const originalTrack = structuredClone(score.tracks[0])
    const otherTracks = score.tracks.slice(1)
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('段落变奏起始小节'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('段落变奏结束小节'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('section-variation-generate'))
    fireEvent.click(screen.getByTestId('section-variation-apply'))

    expect(actions.onApply).toHaveBeenCalledOnce()
    const applied = actions.onApply.mock.calls[0][0]
    expect(applied.tracks[0].notes.filter(note => note.start < 4 || note.start >= 8)).toEqual([
      originalTrack.notes[0],
      { ...originalTrack.notes[1], duration: 0.5 },
      { ...originalTrack.notes[3], start: 8, duration: 1 },
      originalTrack.notes[4],
    ])
    expect(applied.tracks[0].notes.filter(note => note.start >= 4 && note.start < 8)).toEqual([
      { pitch: 64, start: 4, duration: 1.5, velocity: 81 },
      { pitch: 66, start: 4.25, duration: 0.5, velocity: 82 },
      { pitch: 67, start: 7.5, duration: 0.5, velocity: 83 },
    ])
    expect(applied.tracks.slice(1)).toEqual(otherTracks)
    expect(score.tracks[0]).toEqual(originalTrack)
  })

  it('cancels only the playback returned by its own audition', () => {
    const score = scoreWithNotes([{ pitch: 60, start: 0, duration: 0.5, velocity: 80 }])
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.click(screen.getByTestId('section-variation-generate'))
    fireEvent.click(screen.getByTestId('section-variation-preview'))
    const cancel = actions.onPreview.mock.results[0].value
    fireEvent.click(screen.getByTestId('section-variation-stop'))

    expect(cancel).toHaveBeenCalledOnce()
  })

  it('allows a note crossing the selected boundary and describes the preserved remainder', () => {
    const score = scoreWithNotes([{ pitch: 60, start: 3.5, duration: 1, velocity: 80 }])
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('段落变奏起始小节'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('段落变奏结束小节'), { target: { value: '2' } })

    expect(screen.getByTestId('section-variation-generate')).toBeEnabled()
    expect(screen.getByText(/选区内 1 个音符/)).toBeInTheDocument()
    expect(screen.getByText(/跨界音符只变换选区内部分，选区外部分保留/)).toBeInTheDocument()
  })

  it('invalidates candidates when settings or the source score change', () => {
    const score = scoreWithNotes([{ pitch: 60, start: 0, duration: 0.5, velocity: 80 }])
    const actions = callbacks()
    const { rerender } = render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.click(screen.getByTestId('section-variation-generate'))
    expect(screen.getByTestId('section-variation-apply')).toBeEnabled()
    fireEvent.change(screen.getByLabelText('段落变奏移调半音'), { target: { value: '3' } })
    expect(screen.getByTestId('section-variation-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('section-variation-apply')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('section-variation-generate'))
    const editedScore = scoreWithNotes([{ pitch: 61, start: 0, duration: 0.5, velocity: 80 }])
    rerender(<SectionVariationPanel score={editedScore} trackIndex={0} {...actions} />)
    expect(screen.getByTestId('section-variation-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('section-variation-apply')).not.toBeInTheDocument()
  })

  it('keeps the selected bar range valid when a shorter score is loaded', () => {
    const score = scoreWithNotes([{ pitch: 60, start: 0, duration: 0.5, velocity: 80 }])
    const actions = callbacks()
    const { rerender } = render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    expect(screen.getByLabelText('段落变奏结束小节')).toHaveValue(4)
    rerender(<SectionVariationPanel score={{ ...score, total_beats: 8 }} trackIndex={0} {...actions} />)

    expect(screen.getByLabelText('段落变奏结束小节')).toHaveValue(2)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
