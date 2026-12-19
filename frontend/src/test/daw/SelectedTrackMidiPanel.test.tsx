import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SelectedTrackMidiPanel, { type SelectedTrackMidiTrack } from '../../daw/SelectedTrackMidiPanel'
import { encodeMidi } from '../../daw/midi'
import { inspectMidiTracks } from '../../daw/selectedTrackMidi'
import { demoScore, type Track } from '../../daw/score'

const melody: Track = {
  name: '主旋律', role: 'melody', instrument: 'flute', channel: 0, program: 73, is_drum: false,
  notes: [72, 74].map((pitch, index) => ({ pitch, start: index, duration: 0.5, velocity: 80 })),
}
const accompaniment: Track = {
  name: '弦乐伴奏', role: 'harmony', instrument: 'string_ensemble_1', channel: 1, program: 48, is_drum: false,
  notes: [48, 52, 55].map(pitch => ({ pitch, start: 0, duration: 2, velocity: 70 })),
}
const drums: Track = {
  name: '鼓组', role: 'drums', instrument: 'standard_drum_kit', channel: 9, program: 0, is_drum: true,
  notes: [36, 42].map((pitch, index) => ({ pitch, start: index, duration: 0.125, velocity: 90 })),
}

function midiTracks(tracks = [melody, accompaniment, drums]) {
  const source = encodeMidi({ ...demoScore(), title: '速度与拍号', total_beats: 4, tracks })
  return inspectMidiTracks(source.buffer)
}

function renderPanel(tracks: SelectedTrackMidiTrack[] = midiTracks()) {
  const onSelectionChange = vi.fn()
  const onDownload = vi.fn()
  const onMeasureRangeChange = vi.fn()
  const onExcerptDownload = vi.fn()
  const onTempoRatioChange = vi.fn()
  const onPracticeDownload = vi.fn()
  function SelectionHarness() {
    const [selectedTrackIndexes, setSelectedTrackIndexes] = useState(
      () => tracks.filter(track => !track.isConductor).map(track => track.index),
    )
    const [measureRange, setMeasureRange] = useState({ start: 1, end: 1 })
    return <SelectedTrackMidiPanel fileName="夏夜合奏.mid" tracks={tracks} selectedTrackIndexes={selectedTrackIndexes}
      onSelectionChange={indexes => { onSelectionChange(indexes); setSelectedTrackIndexes(indexes) }}
      onDownload={onDownload} measureCount={8} startMeasure={measureRange.start} endMeasure={measureRange.end}
      onMeasureRangeChange={(start, end) => { onMeasureRangeChange(start, end); setMeasureRange({ start, end }) }}
      onExcerptDownload={onExcerptDownload} onTempoRatioChange={onTempoRatioChange} onPracticeDownload={onPracticeDownload} />
  }
  render(<SelectionHarness />)
  return { onSelectionChange, onDownload, onMeasureRangeChange, onExcerptDownload, onTempoRatioChange, onPracticeDownload }
}

describe('原始 MIDI 声部选择面板', () => {
  it('显示真实轨道名称、GM 乐器、音符数及不占用多选数量的自动保留指挥轨', () => {
    renderPanel()

    expect(screen.getByTestId('selected-track-midi-source')).toHaveTextContent('原文件：夏夜合奏.mid')
    const melodyCheckbox = screen.getByRole('checkbox', { name: '保留原始轨道 2：主旋律' })
    expect(melodyCheckbox).toBeChecked()
    expect(melodyCheckbox.closest('label')).toHaveTextContent('乐器：长笛 · 2 个音符')
    expect(screen.getByRole('checkbox', { name: '保留原始轨道 3：弦乐伴奏' }).closest('label'))
      .toHaveTextContent('乐器：弦乐合奏 1 · 3 个音符')
    expect(screen.getByRole('checkbox', { name: '保留原始轨道 4：鼓组' }).closest('label'))
      .toHaveTextContent('乐器：架子鼓 · 2 个音符')
    expect(screen.getAllByRole('checkbox')).toHaveLength(3)
    expect(screen.getByTestId('selected-track-midi-summary')).toHaveTextContent('已选 3 / 3 个声部，共 7 个音符：主旋律、弦乐伴奏、鼓组')
    expect(screen.getByTestId('selected-track-midi-conductors')).toHaveTextContent('独立指挥/控制轨自动保留，不参与声部选择')
    expect(screen.getByTestId('selected-track-midi-conductors')).toHaveTextContent('原轨 1「速度与拍号」')
    expect(screen.getByTestId('selected-track-midi-conductors')).toHaveTextContent('原始速度、拍号及控制信息一并保留')
    expect(screen.getByText(/下载只筛选上传文件，不包含工作站中的移调、量化或其他编辑/)).toBeInTheDocument()
    expect(screen.getByTestId('midi-section-preview')).toHaveTextContent('第 1–1 小节（首尾均包含，共 1 小节）')
    expect(screen.getByTestId('midi-section-download')).toBeEnabled()
  })

  it('可设置闭区间、显示总小节数并触发片段下载回调', () => {
    const callbacks = renderPanel()

    fireEvent.change(screen.getByTestId('midi-section-start'), { target: { value: '2' } })
    fireEvent.change(screen.getByTestId('midi-section-end'), { target: { value: '4' } })

    expect(callbacks.onMeasureRangeChange).toHaveBeenLastCalledWith(2, 4)
    expect(screen.getByTestId('midi-section-preview')).toHaveTextContent('第 2–4 小节（首尾均包含，共 3 小节）')
    fireEvent.click(screen.getByTestId('midi-section-download'))
    expect(callbacks.onExcerptDownload).toHaveBeenCalledTimes(1)
  })

  it('空值、越界和逆序范围显示简中错误并禁用片段下载', () => {
    const callbacks = renderPanel()
    const startInput = screen.getByTestId('midi-section-start')
    const endInput = screen.getByTestId('midi-section-end')
    const download = screen.getByTestId('midi-section-download')

    fireEvent.change(startInput, { target: { value: '' } })
    expect(screen.getByRole('alert')).toHaveTextContent('请输入起始小节')
    expect(download).toBeDisabled()
    fireEvent.click(download)
    expect(callbacks.onExcerptDownload).not.toHaveBeenCalled()
    expect(callbacks.onMeasureRangeChange).not.toHaveBeenCalled()

    fireEvent.change(startInput, { target: { value: '1' } })
    fireEvent.change(endInput, { target: { value: '9' } })
    expect(screen.getByRole('alert')).toHaveTextContent('结束小节须在 1 至 8 之间')
    expect(download).toBeDisabled()

    fireEvent.change(startInput, { target: { value: '4' } })
    fireEvent.change(endInput, { target: { value: '3' } })
    expect(screen.getByRole('alert')).toHaveTextContent('结束小节不能早于起始小节')
    expect(download).toBeDisabled()
  })

  it('取消主旋律后仍保留伴奏和鼓，并只触发下载回调', () => {
    const callbacks = renderPanel()

    fireEvent.click(screen.getByRole('checkbox', { name: '保留原始轨道 2：主旋律' }))

    expect(callbacks.onSelectionChange).toHaveBeenLastCalledWith([2, 3])
    expect(screen.getByRole('checkbox', { name: '保留原始轨道 2：主旋律' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: '保留原始轨道 3：弦乐伴奏' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: '保留原始轨道 4：鼓组' })).toBeChecked()
    expect(screen.getByTestId('selected-track-midi-summary')).toHaveTextContent('已选 2 / 3 个声部，共 5 个音符：弦乐伴奏、鼓组')
    fireEvent.click(screen.getByRole('button', { name: '下载所选声部 MIDI' }))
    expect(callbacks.onDownload).toHaveBeenCalledTimes(1)
  })

  it('清空后提示至少选一轨且禁止下载，全选仅选择音乐轨道', () => {
    const callbacks = renderPanel()

    fireEvent.click(screen.getByRole('button', { name: '清空选择' }))

    expect(callbacks.onSelectionChange).toHaveBeenLastCalledWith([])
    expect(screen.getByTestId('selected-track-midi-empty')).toHaveTextContent('请至少勾选一个音乐轨道后下载')
    expect(screen.queryByTestId('selected-track-midi-summary')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下载所选声部 MIDI' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: '下载所选声部 MIDI' }))
    expect(callbacks.onDownload).not.toHaveBeenCalled()
    expect(screen.getByTestId('practice-tempo-download')).toBeEnabled()
    fireEvent.click(screen.getByTestId('practice-tempo-download'))
    expect(callbacks.onPracticeDownload).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('selected-track-midi-conductors')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '全选声部' }))

    expect(callbacks.onSelectionChange).toHaveBeenLastCalledWith([1, 2, 3])
    expect(screen.getByRole('button', { name: '下载所选声部 MIDI' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '全选声部' })).toBeDisabled()
    expect(screen.getAllByRole('checkbox').every(checkbox => (checkbox as HTMLInputElement).checked)).toBe(true)
  })

  it('指挥轨位于音乐轨之间时使用原始轨号，逆序重选仍按原轨顺序汇总', () => {
    const [conductor, firstMusicTrack, secondMusicTrack, thirdMusicTrack] = midiTracks()
    const callbacks = renderPanel([
      { ...firstMusicTrack, index: 0 },
      { ...conductor, index: 1 },
      secondMusicTrack,
      thirdMusicTrack,
    ])

    expect(screen.getAllByRole('checkbox')).toHaveLength(3)
    expect(screen.getByTestId('selected-track-midi-conductors')).toHaveTextContent('原轨 2「速度与拍号」')
    fireEvent.click(screen.getByRole('button', { name: '清空选择' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '保留原始轨道 4：鼓组' }))
    expect(callbacks.onSelectionChange).toHaveBeenLastCalledWith([3])
    fireEvent.click(screen.getByRole('checkbox', { name: '保留原始轨道 1：主旋律' }))

    expect(callbacks.onSelectionChange).toHaveBeenLastCalledWith([0, 3])
    expect(screen.getByRole('checkbox', { name: '保留原始轨道 3：弦乐伴奏' })).not.toBeChecked()
    expect(screen.getByTestId('selected-track-midi-summary')).toHaveTextContent('已选 2 / 3 个声部，共 4 个音符：主旋律、鼓组')
    fireEvent.click(screen.getByRole('button', { name: '下载所选声部 MIDI' }))
    expect(callbacks.onDownload).toHaveBeenCalledTimes(1)
  })

  it('没有独立指挥轨的单声部文件也可独立选择和下载', () => {
    const tracks = midiTracks([melody]).filter(track => !track.isConductor).map(track => ({ ...track, index: 0 }))
    const callbacks = renderPanel(tracks)

    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    expect(screen.queryByTestId('selected-track-midi-conductors')).not.toBeInTheDocument()
    expect(screen.getByTestId('selected-track-midi-summary')).toHaveTextContent('已选 1 / 1 个声部，共 2 个音符：主旋律')
    expect(screen.getByRole('button', { name: '下载所选声部 MIDI' })).toBeEnabled()
    fireEvent.click(screen.getByRole('checkbox', { name: '保留原始轨道 1：主旋律' }))
    expect(screen.getByRole('button', { name: '下载所选声部 MIDI' })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: '保留原始轨道 1：主旋律' }))
    expect(callbacks.onSelectionChange).toHaveBeenLastCalledWith([0])
    fireEvent.click(screen.getByRole('button', { name: '下载所选声部 MIDI' }))
    expect(callbacks.onDownload).toHaveBeenCalledTimes(1)
  })

  it('可输入有效速度百分比、选择快捷比例并拒绝范围外数值', () => {
    const callbacks = renderPanel()
    const input = screen.getByRole('spinbutton', { name: '练习速度百分比' })

    expect(input).toHaveValue(100)
    expect(screen.getByTestId('practice-tempo-relative-speed')).toHaveTextContent('相对原曲速度 100%')

    fireEvent.click(screen.getByRole('button', { name: '75%' }))
    expect(callbacks.onTempoRatioChange).toHaveBeenLastCalledWith(0.75)
    expect(screen.getByTestId('practice-tempo-relative-speed')).toHaveTextContent('相对原曲速度 75%')
    expect(screen.getByRole('button', { name: '75%' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.change(input, { target: { value: '125' } })
    expect(callbacks.onTempoRatioChange).toHaveBeenLastCalledWith(1.25)
    expect(screen.getByTestId('practice-tempo-relative-speed')).toHaveTextContent('相对原曲速度 125%')
    expect(screen.getByTestId('practice-tempo-download')).toBeEnabled()

    fireEvent.change(input, { target: { value: '301' } })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('请输入 25% 至 300% 的整数速度比例')
    expect(screen.getByTestId('practice-tempo-download')).toBeDisabled()
    expect(callbacks.onTempoRatioChange).toHaveBeenLastCalledWith(1.25)

    fireEvent.change(input, { target: { value: '25' } })
    expect(callbacks.onTempoRatioChange).toHaveBeenLastCalledWith(0.25)
    expect(screen.getByTestId('practice-tempo-download')).toBeEnabled()
  })
})
