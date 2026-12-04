import assert from 'node:assert/strict'
import { expect, test } from '@playwright/test'

test('generates and plays piano and bass parts, edits, saves, reopens, and exports them', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('accompaniment-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('accompaniment-smoke-initialized', 'true')
    }
    window.__accompanimentAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__accompanimentAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  const save = page.getByRole('button', { name: 'Save project', exact: true })
  await save.click()
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const leadNotes = original.tracks.find(track => track.name === 'Lead').notes
  const kitNotes = original.tracks.find(track => track.name === 'Kit').notes

  const panel = page.getByRole('region', { name: 'Add chord accompaniment' })
  await expect(panel).toBeVisible()
  await panel.getByLabel('Chord progression').fill('Bb Gm Eb F7')
  await panel.getByLabel('Bars per chord').selectOption('2')
  await panel.getByLabel('Accompaniment style').selectOption('block')
  await panel.getByRole('button', { name: 'Generate & play' }).click()
  await expect(page.getByRole('button', { name: 'Block Chords', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Pause playback' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__accompanimentAudioStarts)).toBeGreaterThan(0)

  const roll = page.getByLabel('Selected track piano roll')
  await roll.click({ position: { x: 61, y: 30 + (84 - 58) * 18 + 9 } })
  await roll.press('ArrowRight')
  await save.click()
  let project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  const block = project.score.tracks.find(track => track.name === 'Block Chords')
  assert.ok(block)
  assert.equal(block.notes.length > 0, true)
  assert.equal(block.notes[0].start, 0.25, 'the generated piano note should be editable in the piano roll')
  assert.equal(project.score.total_beats, 32, 'two bars per chord should fill eight 4/4 bars')

  await panel.getByLabel('Accompaniment style').selectOption('bass')
  const scheduledBefore = await page.evaluate(() => window.__accompanimentAudioStarts)
  await panel.getByRole('button', { name: 'Generate & play' }).click()
  await expect(page.getByRole('button', { name: 'Accompaniment Bass', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Pause playback' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__accompanimentAudioStarts)).toBeGreaterThan(scheduledBefore)
  await page.getByRole('button', { name: 'Pause playback' }).click()
  await save.click()
  project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))

  const names = project.score.tracks.map(track => track.name)
  for (const name of ['Lead', 'Keys', 'Bass', 'Kit', 'Block Chords', 'Accompaniment Bass']) assert.ok(names.includes(name), name)
  assert.deepEqual(project.score.tracks.find(track => track.name === 'Lead').notes, leadNotes)
  assert.deepEqual(project.score.tracks.find(track => track.name === 'Kit').notes, kitNotes)
  const bass = project.score.tracks.find(track => track.name === 'Accompaniment Bass')
  assert.ok(bass.notes.length > 0)
  assert.ok(bass.notes.every(note => note.pitch >= 0 && note.pitch <= 127))

  await page.reload()
  await page.getByRole('button', { name: 'Reopen project', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Accompaniment Bass', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'MIDI', exact: true }).click(),
  ])
  if (process.env.ACCOMPANIMENT_MIDI_OUTPUT) await download.saveAs(process.env.ACCOMPANIMENT_MIDI_OUTPUT)
})
