import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeMidi } from '../../daw/midi'
import { parseMidi } from '../../daw/midiImport'
import { buildBackingScore, parseChord } from '../../backingTracks/arrangement'
import BackingTrackPage from '../../backingTracks/BackingTrackPage'

const audio = vi.hoisted(() => ({ beat: 0 }))
vi.mock('../../daw/synth', () => ({
  Synth: class {
    async play(_score: unknown, from: number) { audio.beat = from }
    position() { return audio.beat }
    stop() {}
    dispose() {}
  },
}))

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); audio.beat = 0 })

describe('backing track', () => {
  it('builds named MIDI parts and changes the rhythm for swing', () => {
    const straight = buildBackingScore(['C', 'Am', 'F', 'G7'], 100, 'straight')
    const swing = buildBackingScore(['C', 'Am', 'F', 'G7'], 100, 'swing')
    expect(straight.tracks.map(track => track.name)).toEqual(['Bass', 'Accompaniment', 'Drums'])
    expect(swing.tracks[0].notes.map(note => note.start)).not.toEqual(straight.tracks[0].notes.map(note => note.start))
    const readBack = parseMidi(encodeMidi(straight).buffer as ArrayBuffer)
    expect(readBack.tracks.map(track => track.name)).toEqual(['Bass', 'Accompaniment', 'Drums'])
  })

  it('accepts the documented chord qualities and rests', () => {
    expect(parseChord('Cm').intervals).toEqual([0, 3, 7])
    expect(parseChord('G7').intervals).toEqual([0, 4, 7, 10])
    expect(parseChord('N.C.').rest).toBe(true)
    expect(parseChord('Cmaj7').intervals).toEqual([0, 4, 7, 11])
    const restBar = buildBackingScore(['-'], 100, 'straight')
    expect(restBar.tracks[0].notes).toHaveLength(0)
    expect(restBar.tracks[1].notes).toHaveLength(0)
    expect(restBar.tracks[2].notes).not.toHaveLength(0)
  })

  it('advances the visible bar cursor and lets each part be muted', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    render(<BackingTrackPage />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Play backing track' }))
      await Promise.resolve()
      await Promise.resolve()
      expect(screen.getByTestId('current-bar')).toHaveTextContent('Bar 1 / 4')
    })
    audio.beat = 4
    act(() => { vi.advanceTimersByTime(30) })
    expect(screen.getByTestId('current-bar')).toHaveTextContent('Bar 2 / 4')
    for (const part of ['bass', 'accompaniment', 'drums']) {
      await act(async () => {
        const mute = screen.getByRole('button', { name: `Mute ${part}` })
        fireEvent.click(mute)
        await Promise.resolve()
      })
    }
    for (const part of ['bass', 'accompaniment', 'drums']) {
      expect(screen.getByRole('button', { name: `Unmute ${part}` })).toHaveAttribute('aria-pressed', 'true')
    }
  })

  it('keeps the generated MIDI URL alive while the download starts', () => {
    vi.useFakeTimers()
    const createObjectURL = vi.fn(() => 'blob:backing-track')
    const revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    render(<BackingTrackPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Download multitrack MIDI' }))
    expect(click).toHaveBeenCalledOnce()
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(revokeObjectURL).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1000) })
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:backing-track')
  })
})
