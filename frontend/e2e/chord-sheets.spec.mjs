import assert from 'node:assert/strict'
import { expect, test } from '@playwright/test'

test('edits, saves, reloads, and exports a printable lyric and chord sheet', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('chord-sheet-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('chord-sheet-smoke-initialized', 'true')
    }
  })
  await page.goto('/#/workstation')

  await page.getByRole('button', { name: 'Save project', exact: true }).click()
  const projectBeforeImport = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  await page.getByTestId('open-chord-sheets').click()
  await page.getByRole('button', { name: /Import composition chords/ }).click()
  await expect(page.getByLabel('Lyrics 1.1')).toHaveValue('')
  assert.equal(
    await page.evaluate(() => localStorage.getItem('composer-v2.project')),
    projectBeforeImport,
    'importing chord symbols must not change the saved composition or arrangement',
  )

  // Start the edited sheet from a clean draft after proving composition import is non-destructive.
  await page.evaluate(() => localStorage.removeItem('composer-v2.chord-sheet:afterglow'))
  await page.reload()
  await page.getByRole('button', { name: 'Reopen project', exact: true }).click()
  await page.getByTestId('open-chord-sheets').click()

  await page.getByLabel('Sheet title').fill('After the Rain')
  await page.getByRole('textbox', { name: 'Sheet key' }).fill('G')
  await page.getByLabel('Sheet tempo').fill('92')
  await page.getByLabel('Section label 1').fill('Verse')
  await page.getByLabel('Lyrics 1.1').fill('The road turns gold at dawn')
  await page.getByLabel('Chord symbol').fill('G')
  await page.getByLabel('Chord position').fill('0')
  await page.getByRole('button', { name: 'Place chord', exact: true }).click()
  await page.getByLabel('Chord symbol').fill('D')
  await page.getByLabel('Chord position').fill('15')
  await page.getByRole('button', { name: 'Place chord', exact: true }).click()

  const preview = page.getByTestId('chord-sheet-preview')
  await expect(preview.getByTestId('preview-lyrics-line')).toContainText('The road turns gold at dawn')
  await expect(preview.getByTestId('preview-chord')).toHaveCount(2)
  await page.getByRole('button', { name: 'Save project', exact: true }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Reopen project', exact: true }).click()
  await page.getByTestId('open-chord-sheets').click()
  await expect(page.getByLabel('Sheet title')).toHaveValue('After the Rain')
  await expect(page.getByLabel('Lyrics 1.1')).toHaveValue('The road turns gold at dawn')
  await expect(page.getByLabel('Position of G')).toHaveValue('0')
  await expect(page.getByLabel('Position of D')).toHaveValue('15')
  await expect(page.getByTestId('chord-sheet-preview').getByTestId('preview-chord')).toHaveCount(2)

  const [chordProDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download ChordPro', exact: true }).click(),
  ])
  if (process.env.CHORD_SHEET_CHORDPRO_OUTPUT) {
    await chordProDownload.saveAs(process.env.CHORD_SHEET_CHORDPRO_OUTPUT)
  }
  const [pdfDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download PDF', exact: true }).click(),
  ])
  if (process.env.CHORD_SHEET_PDF_OUTPUT) {
    await pdfDownload.saveAs(process.env.CHORD_SHEET_PDF_OUTPUT)
  }

  await page.getByLabel('Import ChordPro').setInputFiles(process.env.CHORD_SHEET_CHORDPRO_OUTPUT)
  await expect(page.getByLabel('Sheet title')).toHaveValue('After the Rain')
  await expect(page.getByLabel('Lyrics 1.1')).toHaveValue('The road turns gold at dawn')
  await expect(page.getByTestId('chord-sheet-preview').getByTestId('preview-chord')).toHaveCount(2)
})
