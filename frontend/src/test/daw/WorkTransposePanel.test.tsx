import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import WorkTransposePanel from '../../daw/WorkTransposePanel'
import { demoScore } from '../../daw/score'

describe('作品整体转调面板', () => {
  it('将半音按钮调整限制在 MIDI 移调输入范围内', () => {
    const score = demoScore()
    render(<WorkTransposePanel
      score={score}
      trackIndex={0}
      onPreview={vi.fn()}
      onCancelPreview={vi.fn()}
      onApply={vi.fn()}
    />)

    const semitoneInput = screen.getByLabelText('转调半音数')
    fireEvent.change(semitoneInput, { target: { value: '-127' } })
    fireEvent.click(screen.getByRole('button', { name: '降低一个半音' }))
    expect(semitoneInput).toHaveValue(-127)

    fireEvent.change(semitoneInput, { target: { value: '127' } })
    fireEvent.click(screen.getByRole('button', { name: '升高一个半音' }))
    expect(semitoneInput).toHaveValue(127)
  })
})
