import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AccompanimentPanel from '../../daw/AccompanimentPanel'
import { defaultChordAccompaniment, defaultChordSymbols } from '../../daw/accompaniment'
import { demoScore } from '../../daw/score'

describe('和弦伴奏面板', () => {
  it('切换调性时更新默认进行，并保留手动编辑的和弦', () => {
    const score = { ...demoScore(), total_beats: 32 }
    const config = defaultChordAccompaniment(score)
    const onChange = vi.fn()
    const callbacks = { score, config, onChange, onGenerate: vi.fn(), onDelete: vi.fn() }
    const { rerender } = render(<AccompanimentPanel {...callbacks} />)

    fireEvent.change(screen.getByLabelText('和弦伴奏调性'), { target: { value: 'D major' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      key: 'D major', chords: defaultChordSymbols('D major', config.chords.length),
    }))

    const manualConfig = { ...config, key: 'D major', chords: ['D', 'Bm', 'G', 'A', 'D', 'Bm', 'G', 'A'] }
    rerender(<AccompanimentPanel {...callbacks} config={manualConfig} />)
    fireEvent.change(screen.getByLabelText('和弦伴奏调性'), { target: { value: 'A major' } })
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'A major', chords: manualConfig.chords }))
  })
})
