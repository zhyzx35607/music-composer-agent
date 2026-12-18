import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import RangeTransposePanel from '../../daw/RangeTransposePanel'
import { demoScore, type Score } from '../../daw/score'

function scoreWithLead(pitches: number[]): Score {
  const score = demoScore()
  score.tracks[0].notes = pitches.map((pitch, index) => ({
    pitch,
    start: index * 0.5,
    duration: 0.25,
    velocity: 90 + index,
  }))
  score.tracks[3].notes = [{ pitch: 36, start: 0, duration: 0.25, velocity: 110 }]
  return score
}

const callbacks = () => ({
  onTrackChange: vi.fn(),
  onPreviewOriginal: vi.fn(),
  onPreviewTransposed: vi.fn(),
  onSaveAsNew: vi.fn(),
  onExportMidi: vi.fn(),
})

describe('音域移调面板', () => {
  it('显示所选有音高轨道音域和完整适配候选，并把新乐谱交给试听、另存和导出', () => {
    const score = scoreWithLead([60, 72])
    const actions = callbacks()
    render(<RangeTransposePanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('目标音域最低音'), { target: { value: '62' } })
    fireEvent.change(screen.getByLabelText('目标音域最高音'), { target: { value: '74' } })
    expect(within(screen.getByText('移调前最低音').parentElement!).getByText('C4')).toBeInTheDocument()
    expect(within(screen.getByText('移调前最高音').parentElement!).getByText('C5')).toBeInTheDocument()
    expect(screen.getByText('1 个音符')).toBeInTheDocument()

    const candidate = screen.getByRole('button', { name: '+2 半音 · D4–D5' })
    fireEvent.click(candidate)
    expect(candidate).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: '试听原版' }))
    fireEvent.click(screen.getByRole('button', { name: '试听移调版' }))
    fireEvent.click(screen.getByRole('button', { name: '另存为独立版本' }))
    fireEvent.click(screen.getByRole('button', { name: '导出移调 MIDI' }))

    expect(actions.onPreviewOriginal).toHaveBeenCalledOnce()
    for (const action of [actions.onPreviewTransposed, actions.onSaveAsNew, actions.onExportMidi]) {
      const [transposed, offset] = action.mock.calls[0]
      expect(offset).toBe(2)
      expect(transposed.tracks[0].notes.map(note => note.pitch)).toEqual([62, 74])
      expect(transposed.tracks[0].notes.map(note => [note.start, note.duration, note.velocity])).toEqual([
        [0, 0.25, 90], [0.5, 0.25, 91],
      ])
      expect(transposed.tracks[3].notes).toEqual(score.tracks[3].notes)
    }
    expect(score.tracks[0].notes.map(note => note.pitch)).toEqual([60, 72])
  })

  it('跨度过大时说明整体移调限制，仍允许手动偏移试听', () => {
    const score = scoreWithLead([48, 72])
    const actions = callbacks()
    render(<RangeTransposePanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('目标音域最低音'), { target: { value: '60' } })
    fireEvent.change(screen.getByLabelText('目标音域最高音'), { target: { value: '71' } })
    expect(screen.getByText(/所选轨道音域跨度为 24 半音，目标音域跨度为 11 半音/)).toBeInTheDocument()
    expect(screen.getByText(/无法仅靠整体移调让所有音符落入其中/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /半音 ·/ })).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('自选移调半音数'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: '试听移调版' }))
    expect(actions.onPreviewTransposed).toHaveBeenCalledOnce()
    expect(actions.onPreviewTransposed.mock.calls[0][0].tracks[0].notes.map(note => note.pitch)).toEqual([60, 84])
  })

  it('恢复原始音高只将移调量归零，不修改原作品', () => {
    const score = scoreWithLead([60, 72])
    const actions = callbacks()
    render(<RangeTransposePanel score={score} trackIndex={0} {...actions} />)

    fireEvent.change(screen.getByLabelText('自选移调半音数'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: '恢复原始音高' }))

    expect(screen.getByLabelText('自选移调半音数')).toHaveValue(0)
    expect(score.tracks[0].notes.map(note => note.pitch)).toEqual([60, 72])
    fireEvent.click(screen.getByRole('button', { name: '试听移调版' }))
    expect(actions.onPreviewTransposed).toHaveBeenCalledWith(expect.anything(), 0)
    expect(actions.onPreviewTransposed.mock.calls[0][0].tracks[0].notes.map(note => note.pitch)).toEqual([60, 72])
  })

  it('不提供鼓轨作为有音高轨道候选，也不允许选择鼓轨移调', () => {
    const score = scoreWithLead([60, 72])
    const actions = callbacks()
    const { rerender } = render(<RangeTransposePanel score={score} trackIndex={0} {...actions} />)
    expect(screen.queryByRole('option', { name: 'Kit' })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('移调有音高轨道'), { target: { value: '2' } })
    expect(actions.onTrackChange).toHaveBeenCalledWith(2)

    rerender(<RangeTransposePanel score={score} trackIndex={3} {...actions} />)
    expect(screen.getByText('鼓轨不参与移调，请选择有音高的轨道。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '试听移调版' })).not.toBeInTheDocument()
    expect(actions.onTrackChange).toHaveBeenCalledOnce()
    expect(actions.onTrackChange).toHaveBeenCalledWith(2)
  })
})
