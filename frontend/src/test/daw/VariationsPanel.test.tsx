import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import VariationsPanel from '../../daw/VariationsPanel'
import { encodeMidi } from '../../daw/midi'
import { demoScore } from '../../daw/score'

describe('playable MIDI variations panel', () => {
  it('imports a melody, generates three selectable changes, and reports the imported score', async () => {
    const user = userEvent.setup()
    const onImported = vi.fn()
    const source = demoScore()
    render(<VariationsPanel initialScore={source} onImported={onImported} />)
    const bytes = encodeMidi(source)
    const midi = new File([bytes], 'uploaded-melody.mid', { type: 'audio/midi' })
    Object.defineProperty(midi, 'arrayBuffer', { value: async () => bytes.buffer })
    await user.upload(screen.getByLabelText('上传旋律 MIDI'), midi)
    await waitFor(() => expect(onImported).toHaveBeenCalledOnce(), { onTimeout: () => new Error(screen.queryByRole('alert')?.textContent ?? 'MIDI import did not reach the editor') })

    fireEvent.click(screen.getByRole('button', { name: '生成变奏' }))
    expect(screen.getByRole('button', { name: /整体移调.*整体升高 2 个半音/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /摇摆节奏.*摇摆比例为 66%/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /节奏简化.*1\/8 网格/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /摇摆节奏.*摇摆比例为 66%/ }))
    expect(screen.getByRole('button', { name: /摇摆节奏.*摇摆比例为 66%/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '下载 摇摆节奏 MIDI' })).toBeInTheDocument()
  })

  it('reports an unavailable transpose while keeping rhythm candidates selectable', () => {
    const source = demoScore()
    const melodyIndex = source.tracks.findIndex(track => !track.is_drum && track.notes.length > 0 && /melody|lead/i.test(`${track.role} ${track.name}`))
    source.tracks[melodyIndex].notes = [{ pitch: 127, start: 0, duration: 1, velocity: 90 }]

    render(<VariationsPanel initialScore={source} onImported={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: '生成变奏' }))

    expect(screen.getByRole('status')).toHaveTextContent('移调候选不可用')
    expect(screen.getByRole('status')).toHaveTextContent('移调后为 129')
    expect(screen.queryByRole('button', { name: /整体移调/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /摇摆节奏.*摇摆比例为 66%/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /节奏简化.*1\/8 网格/ })).toBeInTheDocument()
  })
})
