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

function renderPanel(tracks: SelectedTrackMidiTrack[] = midiTracks(), initialTransposeSemitones = 0) {
  const onSelectionChange = vi.fn()
  const onDownload = vi.fn()
  const onMeasureRangeChange = vi.fn()
  const onExcerptDownload = vi.fn()
  const onTempoRatioChange = vi.fn()
  const onPracticeDownload = vi.fn()
  const onTransposeSemitonesChange = vi.fn()
  const onRestoreOriginalPitch = vi.fn()
  function SelectionHarness() {
    const [selectedTrackIndexes, setSelectedTrackIndexes] = useState(
      () => tracks.filter(track => !track.isConductor).map(track => track.index),
    )
    const [measureRange, setMeasureRange] = useState({ start: 1, end: 1 })
    const [transposeSemitones, setTransposeSemitones] = useState(initialTransposeSemitones)
    return <SelectedTrackMidiPanel fileName="夏夜合奏.mid" tracks={tracks} selectedTrackIndexes={selectedTrackIndexes}
      onSelectionChange={indexes => { onSelectionChange(indexes); setSelectedTrackIndexes(indexes) }}
      onDownload={onDownload} measureCount={8} startMeasure={measureRange.start} endMeasure={measureRange.end}
      onMeasureRangeChange={(start, end) => { onMeasureRangeChange(start, end); setMeasureRange({ start, end }) }}
      onExcerptDownload={onExcerptDownload} onTempoRatioChange={onTempoRatioChange} onPracticeDownload={onPracticeDownload}
      transposeSemitones={transposeSemitones}
      onTransposeSemitonesChange={value => { onTransposeSemitonesChange(value); setTransposeSemitones(value) }}
      onRestoreOriginalPitch={onRestoreOriginalPitch} />
  }
  render(<SelectionHarness />)
  return { onSelectionChange, onDownload, onMeasureRangeChange, onExcerptDownload, onTempoRatioChange,
    onPracticeDownload, onTransposeSemitonesChange, onRestoreOriginalPitch }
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
    expect(screen.getByText(/此处移调只作用于导出的所选声部；工作站中的量化和其他编辑不会带入下载/)).toBeInTheDocument()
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

  it('显示所选有音高轨的前后音域，常用半音按钮更新移调且跳过鼓轨', () => {
    const callbacks = renderPanel()

    expect(screen.getByTestId('selected-track-midi-pitch-range-1')).toHaveTextContent('主旋律C5D5C5D5')
    expect(screen.getByTestId('selected-track-midi-pitch-range-2')).toHaveTextContent('弦乐伴奏C3G3C3G3')
    expect(screen.queryByTestId('selected-track-midi-pitch-range-3')).not.toBeInTheDocument()
    expect(screen.getByTestId('selected-track-midi-drum-notice')).toHaveTextContent('鼓轨默认不参与移调：鼓组')

    fireEvent.click(screen.getByRole('button', { name: '+5 半音' }))

    expect(callbacks.onTransposeSemitonesChange).toHaveBeenLastCalledWith(5)
    expect(screen.getByTestId('selected-track-midi-pitch-range-1')).toHaveTextContent('主旋律C5D5F5G5')
    expect(screen.getByTestId('selected-track-midi-pitch-range-2')).toHaveTextContent('弦乐伴奏C3G3F3C4')
    expect(screen.getByRole('button', { name: '+5 半音' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('混合通道轨只按非鼓音符显示并预览移调音域', () => {
    renderPanel([{
      index: 6,
      name: '混合通道轨',
      instrument: '混合音色',
      noteCount: 4,
      isConductor: false,
      isDrum: true,
      channels: [0, 9],
      pitches: [36, 60, 64, 67],
      pitchedPitches: [60, 64, 67],
      minPitch: 36,
      maxPitch: 67,
    }], 5)

    expect(screen.getByTestId('selected-track-midi-pitch-range-6')).toHaveTextContent('混合通道轨C4G4F4C5')
    expect(screen.getByTestId('selected-track-midi-pitch-range-6')).not.toHaveTextContent('C2')
    expect(screen.getByTestId('selected-track-midi-drum-notice')).toHaveTextContent('混合通道轨')
    expect(screen.getByTestId('selected-track-midi-download')).toBeEnabled()
    expect(screen.getByTestId('midi-section-download')).toBeEnabled()
  })

  it('使用通道 10 标记鼓轨并安全显示缺失或越界的音高数据', () => {
    const callbacks = renderPanel([
      { index: 4, name: '未标记底鼓', instrument: '未知乐器', noteCount: 1, isConductor: false,
        isDrum: false, channels: [9], minPitch: -1, maxPitch: 130 },
      { index: 5, name: '音高未分析', instrument: '未知乐器', noteCount: 0, isConductor: false,
        isDrum: false, channels: [0] },
    ])

    expect(screen.getByTestId('selected-track-midi-drum-notice')).toHaveTextContent('未标记底鼓')
    expect(screen.queryByTestId('selected-track-midi-pitch-range-4')).not.toBeInTheDocument()
    expect(screen.getByTestId('selected-track-midi-pitch-range-5')).toHaveTextContent('音高未分析————')
    expect(callbacks.onTransposeSemitonesChange).not.toHaveBeenCalled()
  })

  it('非法手动输入不会改变移调量，且超出 MIDI 音域时禁止下载', () => {
    const highTrack: SelectedTrackMidiTrack = {
      index: 0, name: '高音轨', instrument: '未知乐器', noteCount: 1, isConductor: false, minPitch: 126, maxPitch: 127,
    }
    const callbacks = renderPanel([highTrack])
    const transposeInput = screen.getByRole('spinbutton', { name: '移调半音数' })

    fireEvent.change(transposeInput, { target: { value: '1.5' } })
    expect(transposeInput).toHaveAttribute('aria-invalid', 'true')
    expect(callbacks.onTransposeSemitonesChange).not.toHaveBeenCalled()
    expect(screen.getByTestId('selected-track-midi-download')).toBeDisabled()
    expect(screen.getByTestId('midi-section-download')).toBeDisabled()

    fireEvent.change(transposeInput, { target: { value: '2' } })
    expect(callbacks.onTransposeSemitonesChange).toHaveBeenLastCalledWith(2)
    expect(screen.getByTestId('selected-track-midi-transpose-error')).toHaveTextContent('高音轨')
    expect(screen.getByTestId('selected-track-midi-download')).toBeDisabled()
    expect(screen.getByTestId('midi-section-download')).toBeDisabled()
    fireEvent.click(screen.getByTestId('selected-track-midi-download'))
    fireEvent.click(screen.getByTestId('midi-section-download'))
    expect(callbacks.onDownload).not.toHaveBeenCalled()
    expect(callbacks.onExcerptDownload).not.toHaveBeenCalled()
  })

  it('恢复原调将半音数归零并触发恢复回调', () => {
    const callbacks = renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '+2 半音' }))
    expect(screen.getByRole('spinbutton', { name: '移调半音数' })).toHaveValue(2)

    fireEvent.click(screen.getByTestId('selected-track-midi-restore-original'))

    expect(callbacks.onTransposeSemitonesChange).toHaveBeenLastCalledWith(0)
    expect(callbacks.onRestoreOriginalPitch).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('spinbutton', { name: '移调半音数' })).toHaveValue(0)
  })

  it('同步外部受控的移调值到输入框和音域预览', () => {
    const tracks = midiTracks()
    const onTransposeSemitonesChange = vi.fn()
    function ControlledPanel() {
      const [transposeSemitones, setTransposeSemitones] = useState(0)
      return <>
        <button type="button" onClick={() => setTransposeSemitones(-5)}>外部设置移调</button>
        <SelectedTrackMidiPanel fileName="夏夜合奏.mid" tracks={tracks}
          selectedTrackIndexes={tracks.filter(track => !track.isConductor).map(track => track.index)}
          onSelectionChange={() => {}} onDownload={() => {}} measureCount={8} startMeasure={1} endMeasure={1}
          onMeasureRangeChange={() => {}} onExcerptDownload={() => {}}
          transposeSemitones={transposeSemitones} onTransposeSemitonesChange={onTransposeSemitonesChange} />
      </>
    }
    render(<ControlledPanel />)

    fireEvent.click(screen.getByRole('button', { name: '外部设置移调' }))

    expect(screen.getByRole('spinbutton', { name: '移调半音数' })).toHaveValue(-5)
    expect(screen.getByTestId('selected-track-midi-pitch-range-1')).toHaveTextContent('主旋律C5D5G4A4')
    expect(onTransposeSemitonesChange).not.toHaveBeenCalled()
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
