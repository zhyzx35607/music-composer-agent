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
    await user.upload(screen.getByLabelText('Upload melody MIDI'), midi)
    await waitFor(() => expect(onImported).toHaveBeenCalledOnce(), { onTimeout: () => new Error(screen.queryByRole('alert')?.textContent ?? 'MIDI import did not reach the editor') })

    fireEvent.click(screen.getByRole('button', { name: 'Generate 3 variations' }))
    expect(screen.getByRole('button', { name: /Transposed.*\+2 semitones/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Swing.*66% swing/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Simplified.*1\/8 notes/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Swing.*66% swing/ }))
    expect(screen.getByRole('button', { name: /Swing.*66% swing/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Download Swing MIDI' })).toBeInTheDocument()
  })
})
