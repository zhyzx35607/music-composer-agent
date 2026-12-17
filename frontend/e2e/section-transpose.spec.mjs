import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const scorePath = resolve(import.meta.dirname, '../../examples/track_mix/after-rain.music.json')

async function openSectionTransposePanel(page, sourceScore) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('section-transpose-e2e-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('section-transpose-e2e-initialized', 'true')
    }
    window.__sectionTransposeAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__sectionTransposeAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles({
    name: 'section-transpose.music.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sourceScore)),
  })

  const panel = page.getByRole('region', { name: '歌曲段落标记' })
  await panel.getByLabel('段落名称').fill('候选段落')
  await panel.getByLabel('起始小节').fill('1')
  await panel.getByLabel('结束小节').fill('2')
  await panel.getByRole('button', { name: '添加段落', exact: true }).click()
  await panel.getByRole('button', { name: '跳转到候选段落', exact: true }).click()
  await expect(page.getByTestId('section-transpose-panel')).toBeVisible()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  return panel
}

function expectedSectionTranspose(score, startBeat, endBeat, semitones) {
  return {
    ...score,
    tracks: score.tracks.map(track => ({
      ...track,
      notes: track.notes.map(note => !track.is_drum && note.start >= startBeat && note.start < endBeat
        ? { ...note, pitch: note.pitch + semitones }
        : note),
    })),
  }
}

test('段落移调候选先试听、不修改作品，丢弃后仍可播放原作', async ({ page }) => {
  test.setTimeout(120_000)
  const sourceScore = JSON.parse(await readFile(scorePath, 'utf8'))
  const panel = await openSectionTransposePanel(page, sourceScore)
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)

  const startsBeforePreview = await page.evaluate(() => window.__sectionTransposeAudioStarts)
  await panel.getByRole('button', { name: '生成降低移调候选', exact: true }).click()
  const candidate = page.getByTestId('section-transpose-candidate')
  await expect(candidate).toBeVisible()
  await expect(candidate).toContainText('候选调整 -2 半音')
  await expect.poll(() => page.evaluate(() => window.__sectionTransposeAudioStarts)).toBeGreaterThan(startsBeforePreview)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), original,
    'exporting while a candidate is previewed must still export the unchanged editor score')

  await candidate.getByRole('button', { name: '丢弃移调候选', exact: true }).click()
  await expect(candidate).toHaveCount(0)
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score),
    original,
    'discarding the candidate must leave the original editor score intact',
  )
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  const startsBeforePlayback = await page.evaluate(() => window.__sectionTransposeAudioStarts)
  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__sectionTransposeAudioStarts)).toBeGreaterThan(startsBeforePlayback)
})

test('确认降低段落移调候选只保存独立版本', async ({ page }) => {
  test.setTimeout(120_000)
  const sourceScore = JSON.parse(await readFile(scorePath, 'utf8'))
  const panel = await openSectionTransposePanel(page, sourceScore)
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)

  await panel.getByRole('button', { name: '生成降低移调候选', exact: true }).click()
  const candidate = page.getByTestId('section-transpose-candidate')
  await expect(candidate).toBeVisible()
  await expect(candidate).toContainText('候选调整 -2 半音')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), original,
    'auditioning a lowered candidate must not modify the editor score')

  await candidate.getByRole('button', { name: '确认移调候选并保存为新版本', exact: true }).click()
  await expect(candidate).toHaveCount(0)
  const revisions = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]'))
  assert.equal(revisions.length, 1)
  assert.deepEqual(revisions[0].score, expectedSectionTranspose(original, 0, 8, -2),
    'the separate revision should contain only the requested lowered section transposition')
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score),
    original,
    'confirming a lowered candidate must not replace the source project',
  )
})

test('确认段落移调候选只保存独立版本，不覆盖源作品', async ({ page }) => {
  test.setTimeout(120_000)
  const sourceScore = JSON.parse(await readFile(scorePath, 'utf8'))
  const panel = await openSectionTransposePanel(page, sourceScore)
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)

  await panel.getByRole('button', { name: '生成升高移调候选', exact: true }).click()
  const candidate = page.getByTestId('section-transpose-candidate')
  await expect(candidate).toBeVisible()
  await candidate.getByRole('button', { name: '确认移调候选并保存为新版本', exact: true }).click()

  await expect(candidate).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]').length)).toBe(1)
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score),
    original,
    'confirmation must not replace the source project',
  )
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), original,
    'JSON export after confirmation must remain the source score')

  const revisions = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions')))
  assert.deepEqual(revisions[0].score, expectedSectionTranspose(original, 0, 8, 2),
    'the separate revision should contain only the requested section transposition')
})

test('拒绝超出 MIDI 音高范围的段落移调候选', async ({ page }) => {
  test.setTimeout(120_000)
  const sourceScore = JSON.parse(await readFile(scorePath, 'utf8'))
  sourceScore.tracks[0].notes[0].pitch = 127
  const panel = await openSectionTransposePanel(page, sourceScore)
  await panel.getByLabel('段落移调半音数').fill('1')

  await panel.getByRole('button', { name: '生成升高移调候选', exact: true }).click()
  await expect(page.getByTestId('section-transpose-candidate')).toHaveCount(0)
  await expect(page.getByRole('alert').filter({ hasText: '移调后音高超出 MIDI 音高范围' }))
    .toContainText('音高超出 MIDI 音高范围')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]').length), 0,
    'an invalid transposition must not create a revision')
})
