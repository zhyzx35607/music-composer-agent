import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import DrumAccompanimentPanel from '../../daw/DrumAccompanimentPanel'
import { defaultDrumAccompaniment } from '../../daw/drumAccompaniment'
import { demoScore } from '../../daw/score'

describe('鼓伴奏面板', () => {
  it('调速保留鼓型、范围与力度，并按作品速度试听和加入', () => {
    const score = { ...demoScore(), total_beats: 32 }
    const callbacks = { onPreview: vi.fn(), onSave: vi.fn(), onMute: vi.fn() }
    const { rerender } = render(<DrumAccompanimentPanel score={score} {...callbacks} />)

    fireEvent.change(screen.getByLabelText('鼓组类型'), { target: { value: 'rock' } })
    fireEvent.change(screen.getByLabelText('鼓组起始小节'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('鼓组结束小节'), { target: { value: '6' } })
    fireEvent.change(screen.getByLabelText('鼓组力度'), { target: { value: '78' } })
    rerender(<DrumAccompanimentPanel score={{ ...score, tempo_bpm: 140 }} {...callbacks} />)

    expect(screen.getByLabelText('鼓组速度 BPM')).toHaveValue(140)
    expect(screen.getByLabelText('鼓组速度 BPM')).toHaveAttribute('readonly')
    fireEvent.click(screen.getByRole('button', { name: '试听鼓型' }))
    fireEvent.click(screen.getByRole('button', { name: '加入作品' }))
    expect(callbacks.onPreview).toHaveBeenCalledWith(expect.objectContaining({ pattern: 'rock', bpm: 140, startBar: 3, endBar: 6, intensity: 78 }))
    expect(callbacks.onSave).toHaveBeenCalledWith(callbacks.onPreview.mock.calls[0][0])

    const saved = { ...score, drum_accompaniment: callbacks.onSave.mock.calls[0][0] }
    rerender(<DrumAccompanimentPanel score={saved} {...callbacks} />)
    expect(screen.getByRole('button', { name: '重新生成鼓轨' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '单独静音鼓轨' }))
    expect(callbacks.onMute).toHaveBeenCalledWith(true)
  })

  it('小节范围随作品长度收缩，非四四拍显示支持范围', () => {
    const score = { ...demoScore(), total_beats: 32 }
    const callbacks = { onPreview: vi.fn(), onSave: vi.fn(), onMute: vi.fn() }
    const saved = { ...score, drum_accompaniment: { ...defaultDrumAccompaniment(score), startBar: 6, endBar: 8 } }
    const { rerender } = render(<DrumAccompanimentPanel score={saved} {...callbacks} />)

    rerender(<DrumAccompanimentPanel score={{ ...saved, total_beats: 16 }} {...callbacks} />)
    fireEvent.click(screen.getByRole('button', { name: '试听鼓型' }))
    expect(callbacks.onPreview).toHaveBeenCalledWith(expect.objectContaining({ startBar: 4, endBar: 4 }))

    rerender(<DrumAccompanimentPanel score={{ ...saved, time_signature: '3/4' }} {...callbacks} />)
    expect(screen.getByRole('status')).toHaveTextContent('鼓组伴奏首版支持 4/4 拍作品')
    expect(screen.getByRole('button', { name: '试听鼓型' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '重新生成鼓轨' })).toBeDisabled()
  })
})
