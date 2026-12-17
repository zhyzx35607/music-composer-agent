import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workstation from '../../daw/Workstation'
import { parseMidi } from '../../daw/midiImport'
import { demoScore, type Score } from '../../daw/score'

function exportScore(): Score {
  return {
    ...demoScore(),
    title: 'MIDI export regression',
    tempo_bpm: 96,
    time_signature: '3/4',
    total_beats: 12,
    duration_seconds: 7.5,
    section_markers: [],
    tracks: [
      {
        name: 'Melody', role: 'melody', instrument: 'acoustic_grand_piano', channel: 0, program: 0, is_drum: false,
        notes: [
          { pitch: 60, start: 0, duration: 1, velocity: 87 },
          { pitch: 64, start: 3, duration: 1.5, velocity: 92 },
        ],
      },
      {
        name: 'Bass', role: 'bass', instrument: 'synth_bass_1', channel: 1, program: 38, is_drum: false,
        notes: [{ pitch: 36, start: 1.5, duration: 0.5, velocity: 73 }],
      },
      {
        name: 'Drums', role: 'drums', instrument: 'standard_drum_kit', channel: 9, program: 0, is_drum: true,
        notes: [
          { pitch: 36, start: 0, duration: 0.25, velocity: 105 },
          { pitch: 42, start: 2.5, duration: 0.25, velocity: 68 },
        ],
      },
    ],
  }
}

function mockDownloads() {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:midi-export')
  const revokeObjectURL = vi.fn()
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
  return { createObjectURL, revokeObjectURL, click }
}

function readBlob(blob: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('MIDI read failed'))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('工作台 MIDI 导出', () => {
  it('从顶部按钮下载含鼓的多轨 MIDI，并保留音符、速度及拍号', async () => {
    const downloads = mockDownloads()
    const score = exportScore()
    const original = structuredClone(score)
    await act(async () => {
      render(<Workstation initialScore={score} />)
    })

    fireEvent.click(screen.getByRole('button', { name: '导出 MIDI', exact: true }))

    expect(downloads.createObjectURL).toHaveBeenCalledOnce()
    expect(downloads.click).toHaveBeenCalledOnce()
    expect(downloads.click.mock.instances[0]).toHaveAttribute('download', 'MIDI-export-regression.mid')
    expect(downloads.click.mock.instances[0]).toHaveAttribute('href', 'blob:midi-export')
    const blob = downloads.createObjectURL.mock.calls[0][0]
    expect(blob).toBeInstanceOf(Blob)
    expect(blob.type).toBe('audio/midi')
    expect(blob.size).toBeGreaterThan(0)
    const imported = parseMidi(await readBlob(blob))

    expect(imported.tempo_bpm).toBe(score.tempo_bpm)
    expect(imported.time_signature).toBe(score.time_signature)
    expect(imported.tracks.map(({ name, channel, program, is_drum, notes }) => ({ name, channel, program, is_drum, notes })))
      .toEqual(score.tracks.map(({ name, channel, program, is_drum, notes }) => ({ name, channel, program, is_drum, notes })))
    expect(score).toEqual(original)
    await waitFor(() => expect(downloads.revokeObjectURL).toHaveBeenCalledWith('blob:midi-export'), { timeout: 2000 })
  }, 30000)

  it('零音轨时显示中文提示，不创建空 MIDI 下载', async () => {
    const downloads = mockDownloads()
    await act(async () => {
      render(<Workstation initialScore={{ ...exportScore(), tracks: [] }} />)
    })

    fireEvent.click(screen.getByRole('button', { name: '导出 MIDI', exact: true }))

    expect(screen.getByText('当前乐曲为空，请先添加或导入音轨和音符。', { exact: true })).toBeInTheDocument()
    expect(downloads.createObjectURL).not.toHaveBeenCalled()
    expect(downloads.click).not.toHaveBeenCalled()
  })

  it('全部音轨为空时提示添加音符或调整编曲，不创建空 MIDI 下载', async () => {
    const downloads = mockDownloads()
    const score = exportScore()
    await act(async () => {
      render(<Workstation initialScore={{ ...score, tracks: score.tracks.map(track => ({ ...track, notes: [] })) }} />)
    })

    fireEvent.click(screen.getByRole('button', { name: '导出 MIDI', exact: true }))

    expect(screen.getByText('当前乐曲没有可导出的音符，请先添加音符或调整编曲段落。', { exact: true })).toBeInTheDocument()
    expect(downloads.createObjectURL).not.toHaveBeenCalled()
    expect(downloads.click).not.toHaveBeenCalled()
  })
})
