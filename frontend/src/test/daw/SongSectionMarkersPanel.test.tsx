import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import SongSectionMarkersPanel from '../../daw/SongSectionMarkersPanel'
import type { SectionMarker } from '../../daw/songSections'

const marker: SectionMarker = {
  id: 'verse',
  name: '主歌',
  startBeat: 4,
  endBeat: 8,
}

function callbacks() {
  return {
    onAdd: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    onSeek: vi.fn(),
    onSelect: vi.fn(),
    onTranspose: vi.fn(),
    onPreviewTranspose: vi.fn(),
    onRestore: vi.fn(),
    onTransposeAmountChange: vi.fn(),
    onExport: vi.fn(),
    onPreview: vi.fn(),
    onCancelPreview: vi.fn(),
    onExportMarker: vi.fn(),
  }
}

describe('歌曲段落标记移调面板', () => {
  it('将移调试听与应用分别交给预览和修改回调', () => {
    const actions = callbacks()
    render(<SongSectionMarkersPanel
      markers={[marker]}
      totalBeats={16}
      timeSignature="4/4"
      tempoBpm={120}
      playbackBeat={4}
      selectedMarkerId={marker.id}
      selectedMarkerSemitones={0}
      hasSelectedMarkerSnapshot={false}
      transposeAmount={2}
      {...actions}
    />)

    const transposePanel = within(screen.getByTestId('section-transpose-panel'))
    fireEvent.click(transposePanel.getByRole('button', { name: '试听升高预览' }))
    expect(actions.onPreviewTranspose).toHaveBeenCalledOnce()
    expect(actions.onPreviewTranspose).toHaveBeenCalledWith(marker, 2)
    expect(actions.onTranspose).not.toHaveBeenCalled()

    fireEvent.click(transposePanel.getByRole('button', { name: '应用升高移调' }))
    expect(actions.onTranspose).toHaveBeenCalledOnce()
    expect(actions.onTranspose).toHaveBeenCalledWith(marker.id, 2)
    expect(actions.onPreviewTranspose).toHaveBeenCalledOnce()

    fireEvent.click(transposePanel.getByRole('button', { name: '取消预览并返回原段' }))
    fireEvent.click(transposePanel.getByRole('button', { name: '试听所选段落原版' }))
    expect(actions.onCancelPreview).toHaveBeenCalledOnce()
    expect(actions.onCancelPreview).toHaveBeenCalledWith(marker)
    expect(actions.onPreview).toHaveBeenCalledOnce()
    expect(actions.onPreview).toHaveBeenCalledWith(marker)
  })
})
