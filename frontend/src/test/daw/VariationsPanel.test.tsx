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

    fireEvent.click(screen.getByRole('button', { name: '生成 3 个变奏' }))
    expect(screen.getByRole('button', { name: /整体移调.*整体升高 2 个半音/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /摇摆节奏.*摇摆比例为 66%/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /节奏简化.*1\/8 网格/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /摇摆节奏.*摇摆比例为 66%/ }))
    expect(screen.getByRole('button', { name: /摇摆节奏.*摇摆比例为 66%/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '下载 摇摆节奏 MIDI' })).toBeInTheDocument()
  })
})
