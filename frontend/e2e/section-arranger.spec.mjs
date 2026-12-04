import assert from 'node:assert/strict'
import { expect, test } from '@playwright/test'

test('assembles, reorders, plays, saves, reloads, and exports a verse-chorus arrangement', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('section-arranger-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('section-arranger-smoke-initialized', 'true')
    }
    window.__sectionAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__sectionAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  await page.getByRole('button', { name: 'Arrange', exact: true }).click()
  await page.getByLabel('Section name').fill('Verse')
  await page.getByLabel('Start bar').fill('1')
  await page.getByLabel('Bar count').fill('2')
  await page.getByRole('button', { name: 'Create section', exact: true }).click()
  await page.getByLabel('Section name').fill('Chorus')
  await page.getByLabel('Start bar').fill('3')
  await page.getByLabel('Bar count').fill('2')
  await page.getByRole('button', { name: 'Create section', exact: true }).click()

  const instances = page.getByRole('list', { name: 'Arrangement section instances' })
  await expect(instances).toContainText('Verse')
  await expect(instances).toContainText('Chorus')
  await page.getByRole('button', { name: 'Add linked repeat of Verse', exact: true }).click()
  const originalOrder = await instances.innerText()
  const originalVerse = originalOrder.indexOf('Verse')
  const originalChorus = originalOrder.indexOf('Chorus')
  assert.ok(
    originalVerse < originalChorus && originalOrder.lastIndexOf('Verse') > originalChorus,
    originalOrder,
  )
  await page.getByRole('button', { name: 'Move Chorus earlier', exact: true }).click()
  const order = await instances.innerText()
  assert.ok(order.indexOf('Chorus') < order.indexOf('Verse'), order)
  assert.equal((order.match(/Verse/g) ?? []).length, 2, order)
  const timeline = page.getByRole('group', { name: 'Arrangement timeline' })
  const timelineParts = timeline.getByRole('button')
  await expect(timelineParts).toHaveCount(3)
  await expect(timelineParts.nth(0)).toHaveAccessibleName('Seek to section 1, Chorus')
  await expect(timelineParts.nth(0)).toHaveAttribute('aria-current', 'step')
  await timelineParts.nth(1).click()
  await expect(timelineParts.nth(1)).toHaveAttribute('aria-current', 'step')
  const transportPosition = page.getByRole('slider', { name: 'Playback position', exact: true })
  assert.ok(Number(await transportPosition.inputValue()) > 4, 'seeking to the second arrangement part should advance transport')
  await timelineParts.nth(0).click()

  const firstVerse = instances.getByRole('listitem', { name: 'Verse section instance 2' })
  const linkedVerse = instances.getByRole('listitem', { name: 'Verse section instance 3' })
  await linkedVerse.getByRole('button', { name: 'Edit section material: Verse' }).click()
  const linkedEditor = page.getByRole('region', { name: 'Edit section material: Verse' })
  const linkedPitch = linkedEditor.getByLabel('Section note Pitch (Lead note 1)')
  await linkedPitch.fill('74')
  await linkedVerse.getByRole('button', { name: 'Edit section material: Verse' }).click()
  await firstVerse.getByRole('button', { name: 'Edit section material: Verse' }).click()
  const firstLinkedPitch = page.getByRole('region', { name: 'Edit section material: Verse' })
    .getByLabel('Section note Pitch (Lead note 1)')
  await expect(firstLinkedPitch).toHaveValue('74')
  await firstLinkedPitch.fill('72')

  await firstVerse.getByRole('button', { name: 'Duplicate linked Verse instance 2' }).click()
  await expect(instances).toContainText('Verse')
  const linkedDuplicate = instances.getByRole('listitem', { name: 'Verse section instance 3' })
  await linkedDuplicate.getByRole('button', { name: 'Remove Verse instance 3' }).click()
  assert.equal(((await instances.innerText()).match(/Verse/g) ?? []).length, 2)

  await firstVerse.getByRole('button', { name: 'Add independent copy of Verse' }).click()
  const independentVerse = instances.getByRole('listitem', { name: 'Verse copy section instance 3' })
  await independentVerse.getByRole('button', { name: 'Edit section material: Verse copy' }).click()
  const independentEditor = page.getByRole('region', { name: 'Edit section material: Verse copy' })
  await independentEditor.getByLabel('Section note Pitch (Lead note 1)').fill('73')
  await expect(independentEditor.getByLabel('Section note Pitch (Lead note 1)')).toHaveValue('73')
  await firstVerse.getByRole('button', { name: 'Edit section material: Verse' }).click()
  const verseEditor = page.getByRole('region', { name: 'Edit section material: Verse' })
  await expect(verseEditor.getByLabel('Section note Pitch (Lead note 1)')).toHaveValue('72')
  await independentVerse.getByRole('button', { name: 'Remove Verse copy instance 3' }).click()

  await instances.getByRole('listitem', { name: 'Chorus section instance 1' })
    .getByRole('button', { name: 'Move Chorus later' }).click()
  const reordered = await instances.innerText()
  const verseStart = reordered.indexOf('Verse')
  const chorusMiddle = reordered.indexOf('Chorus')
  assert.ok(verseStart < chorusMiddle && reordered.lastIndexOf('Verse') > chorusMiddle, reordered)

  const arrangePanel = page.getByRole('region', { name: 'Arrange song sections' })
  await page.getByRole('button', { name: 'Play arrangement', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause playback' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__sectionAudioStarts)).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Pause playback' }).click()

  await page.getByRole('button', { name: 'Save project', exact: true }).click()
  await page.reload()
  await page.getByRole('button', { name: 'Reopen project', exact: true }).click()
  await page.getByRole('button', { name: 'Arrange', exact: true }).click()
  const restored = page.getByRole('list', { name: 'Arrangement section instances' })
  await expect(restored).toContainText('Chorus')
  await expect(restored).toContainText('Verse')
  const restoredOrder = await restored.innerText()
  assert.ok(
    restoredOrder.indexOf('Verse') < restoredOrder.indexOf('Chorus') &&
      restoredOrder.lastIndexOf('Verse') > restoredOrder.indexOf('Chorus'),
    restoredOrder,
  )
  assert.equal((restoredOrder.match(/Verse/g) ?? []).length, 2, restoredOrder)

  const restoredFirstVerse = restored.getByRole('listitem', { name: 'Verse section instance 1' })
  const restoredLinkedVerse = restored.getByRole('listitem', { name: 'Verse section instance 3' })
  await restoredLinkedVerse.getByRole('button', { name: 'Edit section material: Verse' }).click()
  const restoredLinkedEditor = page.getByRole('region', { name: 'Edit section material: Verse' })
  await restoredLinkedEditor.getByLabel('Section note Pitch (Lead note 1)').fill('74')
  await restoredLinkedVerse.getByRole('button', { name: 'Edit section material: Verse' }).click()
  await restoredFirstVerse.getByRole('button', { name: 'Edit section material: Verse' }).click()
  const restoredFirstPitch = page.getByRole('region', { name: 'Edit section material: Verse' })
    .getByLabel('Section note Pitch (Lead note 1)')
  await expect(restoredFirstPitch).toHaveValue('74')
  await restoredFirstPitch.fill('72')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('region', { name: 'Arrange song sections' })
      .getByRole('button', { name: 'Export arrangement MIDI', exact: true }).click(),
  ])
  if (process.env.SECTION_ARRANGER_MIDI_OUTPUT) {
    await download.saveAs(process.env.SECTION_ARRANGER_MIDI_OUTPUT)
  }
})
