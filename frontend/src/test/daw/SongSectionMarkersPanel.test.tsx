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
    onConfirmTransposeCandidate: vi.fn(),
    onDiscardTransposeCandidate: vi.fn(),
    onTransposeAmountChange: vi.fn(),
    onExport: vi.fn(),
    onPreview: vi.fn(),
    onLoopPreview: vi.fn(),
    onCancelPreview: vi.fn(),
    onExportMarker: vi.fn(),
  }
}

describe('歌曲段落标记移调面板', () => {
	it('将段落循环试听交给对应回调', () => {
    const actions = callbacks()
    render(<SongSectionMarkersPanel
      markers={[marker]}
      totalBeats={16}
      timeSignature="4/4"
      tempoBpm={120}
      playbackBeat={4}
      selectedMarkerId={null}
      selectedMarkerSemitones={0}
      hasSelectedMarkerSnapshot={false}
      transposeCandidate={null}
      transposeCandidateIsStale={false}
      transposeCandidateSaving={false}
      transposeAmount={2}
      {...actions}
    />)

    fireEvent.click(screen.getByRole('button', { name: '循环试听主歌' }))
    expect(actions.onLoopPreview).toHaveBeenCalledOnce()
    expect(actions.onLoopPreview).toHaveBeenCalledWith(marker)
  })

	it('保留段落试听并将候选生成、确认和丢弃交给对应回调', () => {
    const actions = callbacks()
    const view = render(<SongSectionMarkersPanel
      markers={[marker]}
      totalBeats={16}
      timeSignature="4/4"
      tempoBpm={120}
      playbackBeat={4}
      selectedMarkerId={marker.id}
      selectedMarkerSemitones={0}
      hasSelectedMarkerSnapshot={false}
      transposeCandidate={null}
      transposeCandidateIsStale={false}
      transposeCandidateSaving={false}
      transposeAmount={2}
      {...actions}
    />)

    const transposePanel = within(screen.getByTestId('section-transpose-panel'))
    fireEvent.click(transposePanel.getByRole('button', { name: '试听升高预览' }))
    expect(actions.onPreviewTranspose).toHaveBeenCalledOnce()
    expect(actions.onPreviewTranspose).toHaveBeenCalledWith(marker, 2)
    expect(actions.onTranspose).not.toHaveBeenCalled()

    fireEvent.click(transposePanel.getByRole('button', { name: '生成升高移调候选' }))
    expect(actions.onTranspose).toHaveBeenCalledOnce()
    expect(actions.onTranspose).toHaveBeenCalledWith(marker.id, 2)
    expect(actions.onPreviewTranspose).toHaveBeenCalledOnce()

    view.rerender(<SongSectionMarkersPanel
      markers={[marker]}
      totalBeats={16}
      timeSignature="4/4"
      tempoBpm={120}
      playbackBeat={4}
      selectedMarkerId={marker.id}
      selectedMarkerSemitones={0}
      hasSelectedMarkerSnapshot={false}
      transposeCandidate={{ markerId: marker.id, markerName: marker.name, semitones: 2 }}
      transposeCandidateIsStale={false}
      transposeCandidateSaving={false}
      transposeAmount={2}
      {...actions}
    />)
    const candidatePanel = within(screen.getByTestId('section-transpose-candidate'))
    fireEvent.click(candidatePanel.getByRole('button', { name: '确认移调候选并保存为新版本' }))
    expect(actions.onConfirmTransposeCandidate).toHaveBeenCalledOnce()
    fireEvent.click(candidatePanel.getByRole('button', { name: '丢弃移调候选' }))
    expect(actions.onDiscardTransposeCandidate).toHaveBeenCalledOnce()

    const updatedTransposePanel = within(screen.getByTestId('section-transpose-panel'))
    fireEvent.click(updatedTransposePanel.getByRole('button', { name: '取消预览并返回原段' }))
    fireEvent.click(updatedTransposePanel.getByRole('button', { name: '试听所选段落原版' }))
    expect(actions.onCancelPreview).toHaveBeenCalledOnce()
    expect(actions.onCancelPreview).toHaveBeenCalledWith(marker)
    expect(actions.onPreview).toHaveBeenCalledOnce()
    expect(actions.onPreview).toHaveBeenCalledWith(marker)
  })
})
