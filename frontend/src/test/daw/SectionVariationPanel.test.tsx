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
    onExport: vi.fn(),
  }
}

describe('段落变奏面板', () => {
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

  it('exports the selected excerpt with the chosen variation and every track', () => {
    const score = scoreWithNotes([
      { pitch: 60, start: 0, duration: 0.5, velocity: 80 },
      { pitch: 62, start: 3.5, duration: 2, velocity: 81 },
      { pitch: 64, start: 4.25, duration: 0.5, velocity: 82 },
      { pitch: 67, start: 8.5, duration: 0.5, velocity: 83 },
    ])
    score.tracks[1] = { ...score.tracks[1], notes: [
      { pitch: 48, start: 2, duration: 1, velocity: 70 },
      { pitch: 50, start: 5, duration: 1, velocity: 71 },
      { pitch: 52, start: 8, duration: 1, velocity: 72 },
    ] }
    const original = structuredClone(score)
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('段落变奏起始小节'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('段落变奏结束小节'), { target: { value: '2' } })
    fireEvent.click(screen.getByTestId('section-variation-generate'))
    fireEvent.click(screen.getByTestId('section-variation-export'))

    expect(actions.onExport).toHaveBeenCalledOnce()
    const excerpt = actions.onExport.mock.calls[0][0]
    expect(excerpt.total_beats).toBe(4)
    expect(excerpt.tracks).toHaveLength(score.tracks.length)
    expect(excerpt.tracks[0].notes).toEqual([
      { pitch: 64, start: 0, duration: 1.5, velocity: 81 },
      { pitch: 66, start: 0.25, duration: 0.5, velocity: 82 },
    ])
    expect(excerpt.tracks[1].notes).toEqual([{ pitch: 50, start: 1, duration: 1, velocity: 71 }])
    expect(excerpt.section_markers).toEqual([])

    fireEvent.click(screen.getByTestId('section-variation-original'))
    fireEvent.click(screen.getByTestId('section-variation-export'))
    const originalExcerpt = actions.onExport.mock.calls[1][0]
    expect(originalExcerpt.tracks[0].notes).toEqual([
      { pitch: 62, start: 0, duration: 1.5, velocity: 81 },
      { pitch: 64, start: 0.25, duration: 0.5, velocity: 82 },
    ])
    expect(score).toEqual(original)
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

  it('blocks an out-of-range transpose while keeping other candidates usable', () => {
    const score = scoreWithNotes([
      { pitch: 127, start: 0, duration: 0.5, velocity: 80 },
      { pitch: 60, start: 4, duration: 0.5, velocity: 81 },
    ])
    const actions = callbacks()
    render(<SectionVariationPanel score={score} trackIndex={0} {...actions} />)

    expect(screen.getByTestId('section-variation-pitch-overflow')).toHaveTextContent('音符 1：G9（127）→ 129')
    fireEvent.click(screen.getByTestId('section-variation-generate'))

    expect(screen.getByTestId('section-variation-preview')).toBeDisabled()
    expect(screen.getByTestId('section-variation-apply')).toBeDisabled()
    expect(screen.getByTestId('section-variation-export')).toBeDisabled()
    expect(screen.getByTestId('section-variation-status')).toHaveTextContent('音高越界，无法试听、应用或导出')

    fireEvent.click(screen.getByTestId('section-variation-swing-candidate'))
    expect(screen.getByTestId('section-variation-preview')).toBeEnabled()
    expect(screen.getByTestId('section-variation-apply')).toBeEnabled()
    expect(screen.getByTestId('section-variation-export')).toBeEnabled()
    fireEvent.click(screen.getByTestId('section-variation-preview'))
    fireEvent.click(screen.getByTestId('section-variation-export'))

    expect(actions.onPreview).toHaveBeenCalledOnce()
    expect(actions.onExport).toHaveBeenCalledOnce()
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
