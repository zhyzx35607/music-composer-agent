import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import BarLoopControls from '../../daw/BarLoopControls'

describe('小节循环控件', () => {
  it('拒绝无效起始小节并显示中文提示，合法输入后清除提示', () => {
    const onRangeChange = vi.fn()
    render(<BarLoopControls totalBars={4} startBar={2} endBar={3} enabled={false}
      onRangeChange={onRangeChange} onEnabledChange={vi.fn()} onReset={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('循环起始小节'), { target: { value: '4' } })

    expect(screen.getByRole('alert')).toHaveTextContent('无效段落：起始小节必须为 1 至 3 的整数。')
    expect(onRangeChange).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('循环起始小节'), { target: { value: '1' } })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(onRangeChange).toHaveBeenCalledOnce()
    expect(onRangeChange).toHaveBeenCalledWith(1, 3)
  })
})
