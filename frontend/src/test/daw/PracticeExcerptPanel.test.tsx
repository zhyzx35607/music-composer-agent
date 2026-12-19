import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PracticeExcerptPanel from '../../daw/PracticeExcerptPanel'
import { demoScore } from '../../daw/score'

describe('练习选段面板', () => {
  it('提示所选小节没有音符并禁用试听和导出', () => {
    const score = demoScore()
    score.tracks[0].notes = [{ pitch: 60, start: 4, duration: 1, velocity: 90 }]
    const onPreview = vi.fn()
    const onExport = vi.fn()
    render(<PracticeExcerptPanel score={score} onPreview={onPreview} onExport={onExport} />)

    fireEvent.change(screen.getByLabelText('结束小节'), { target: { value: '1' } })

    expect(screen.getByText('所选轨道在该范围内没有音符，请调整范围或轨道。')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '试听练习 MIDI' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '导出练习 MIDI' })).toBeDisabled()
    expect(onPreview).not.toHaveBeenCalled()
    expect(onExport).not.toHaveBeenCalled()
  })

  it('显示超限的预计长度并禁用试听和导出', () => {
    const score = demoScore()
    score.total_beats = 4
    render(<PracticeExcerptPanel score={score} onPreview={vi.fn()} onExport={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('重复次数'), { target: { value: '64' } })
    fireEvent.change(screen.getByLabelText('间隔小节'), { target: { value: '32' } })

    expect(screen.getByTestId('practice-duration')).toHaveTextContent('2080 小节')
    expect(screen.getByText(/练习总长度超过编辑器上限（672 拍）/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '试听练习 MIDI' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '导出练习 MIDI' })).toBeDisabled()
  })
})
