import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import LeadSheetPanel from '../../daw/LeadSheetPanel'
import { buildLeadSheet, leadSheetFilename, leadSheetMusicXml, leadSheetSvg } from '../../daw/leadSheet'
import { demoScore } from '../../daw/score'

describe('browser lead-sheet conversion and exports', () => {
  it('quantizes a selected melody and exports notation with metadata, harmony, and printable measures', () => {
    const score = demoScore()
    score.tracks[0].notes = [{ pitch: 67, start: 3.75, duration: 0.75, velocity: 80 }]
    const sheet = buildLeadSheet(score, 0, {
      key: 'F major',
      title: 'Lead & melody',
      composer: 'Ada Composer',
      quantize: 16,
      sections: { 2: 'Chorus' },
    })

    expect(sheet.key).toBe('F major')
    expect(sheet.fifths).toBe(-1)
    expect(sheet.measures[1].section).toBe('Chorus')
    expect(sheet.notes.every(note => Number.isInteger(note.start * 4))).toBe(true)

    const musicXml = leadSheetMusicXml(sheet)
    expect(musicXml).toContain('<work-title>Lead &amp; melody</work-title>')
    expect(musicXml).toContain('<creator type="composer">Ada Composer</creator>')
    expect(musicXml).toContain('<fifths>-1</fifths>')
    expect(musicXml).toContain('<harmony>')
    expect(musicXml).toContain('<rehearsal>Chorus</rehearsal>')
    expect(musicXml).toContain('<tie type="')

    const svg = leadSheetSvg(sheet, 2)
    expect(svg).toContain('id="measure-2"')
    expect(svg).toContain('Chorus')
    expect(svg).toContain('Ada Composer')
    expect(leadSheetFilename(sheet, 'musicxml')).toBe('Lead-melody-lead-sheet.musicxml')
    expect(leadSheetFilename(sheet, 'svg')).toBe('Lead-melody-lead-sheet.svg')
  })

  it('seeks and highlights the matching measure in the browser preview', () => {
    render(<LeadSheetPanel score={demoScore()} />)
    expect(screen.getByRole('button', { name: 'Play lead sheet' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop lead sheet' })).toBeInTheDocument()
    const position = screen.getByLabelText('Lead-sheet playback position')
    fireEvent.change(position, { target: { value: '3' } })
    expect(screen.getByText(/Measure 3 \//)).toBeInTheDocument()
    expect(document.querySelector('[data-measure="3"] rect')).toHaveAttribute('fill', '#ede9fa')

    fireEvent.change(screen.getByLabelText('Lead-sheet section labels'), {
      target: { value: '3: Verse' },
    })
    expect(document.querySelector('[data-measure="3"]')?.textContent).toContain('Verse')
  })
})
