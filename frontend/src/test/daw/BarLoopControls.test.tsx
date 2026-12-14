import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import BarLoopControls from '../../daw/BarLoopControls'

describe('小节循环控制', () => {
  it('calls the separate export action for the selected bar range', () => {
    const onExportRange = vi.fn()
    render(<BarLoopControls totalBars={8} startBar={2} endBar={3} enabled={false}
      onRangeChange={vi.fn()} onEnabledChange={vi.fn()} onReset={vi.fn()} onExportRange={onExportRange} />)

    fireEvent.click(screen.getByRole('button', { name: '导出所选小节 MIDI' }))

    expect(onExportRange).toHaveBeenCalledOnce()
  })
})
