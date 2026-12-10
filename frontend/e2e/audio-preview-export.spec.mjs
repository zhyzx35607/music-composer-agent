import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/track_mix/after-rain.music.json')

function inspectWav(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  assert.equal(bytes.readUInt16LE(20), 1, 'WAV must use PCM encoding')
  const channels = bytes.readUInt16LE(22)
  const sampleRate = bytes.readUInt32LE(24)
  const bitsPerSample = bytes.readUInt16LE(34)
  const dataSize = bytes.readUInt32LE(40)
  assert.equal(bitsPerSample, 16)
  assert.equal(bytes.length, 44 + dataSize)

  let peak = 0
  let squaredTotal = 0
  for (let offset = 44; offset < 44 + dataSize; offset += 2) {
    const sample = bytes.readInt16LE(offset)
    peak = Math.max(peak, Math.abs(sample))
    squaredTotal += sample * sample
  }
  return {
    channels,
    sampleRate,
    duration: dataSize / (sampleRate * channels * bitsPerSample / 8),
    peak,
    rms: Math.sqrt(squaredTotal / (dataSize / 2)),
  }
}

async function downloadPreview(page) {
  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '导出音频' })
  await dialog.getByLabel('文件格式').selectOption('wav')
  await dialog.getByTestId('audio-export-confirm').click()
  await expect(page.getByTestId('audio-preview-player')).toBeVisible()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('audio-preview-download').click(),
  ])
  return readFile(await download.path())
}

test('原创作品可导出、试听完整或指定范围的伴奏 WAV', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)

  // Create a real, editable chord accompaniment from the work's existing melody.
  await page.getByRole('button', { name: '重新生成轨道', exact: true }).click()
  await expect(page.getByRole('button', { name: '独奏 钢琴和弦伴奏', exact: true })).toBeVisible()

  const fullBytes = await downloadPreview(page)
  const full = inspectWav(fullBytes)
  expect(full.channels).toBe(1)
  expect(full.sampleRate).toBe(22_050)
  expect(full.duration).toBeGreaterThan(10.7)
  expect(full.duration).toBeLessThan(10.9)
  expect(full.peak).toBeGreaterThan(100)
  expect(full.rms).toBeGreaterThan(1)

  const player = page.getByTestId('audio-preview-player')
  await expect(player).toBeVisible()
  await player.evaluate(audio => audio.play())
  await expect.poll(() => player.evaluate(audio => audio.currentTime)).toBeGreaterThan(0.15)
  await player.evaluate(audio => audio.pause())

  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '导出音频' })
  await dialog.getByTestId('audio-export-range').selectOption('range')
  await dialog.getByLabel('起始时间（秒）').fill('2')
  await dialog.getByLabel('结束时间（秒）').fill('6')
  await dialog.getByTestId('audio-export-confirm').click()
  await expect(page.getByTestId('audio-preview-player')).toBeVisible()
  const [rangeDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('audio-preview-download').click(),
  ])
  const range = inspectWav(await readFile(await rangeDownload.path()))
  expect(range.duration).toBeGreaterThan(4.25)
  expect(range.duration).toBeLessThan(4.4)
  expect(range.peak).toBeGreaterThan(100)

  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const omitDialog = page.getByRole('dialog', { name: '导出音频' })
  await omitDialog.getByTestId('audio-export-range').selectOption('range')
  await omitDialog.getByLabel('起始时间（秒）').fill('2')
  await omitDialog.getByLabel('结束时间（秒）').fill('6')
  await omitDialog.getByLabel('包含伴奏轨').uncheck()
  await omitDialog.getByTestId('audio-export-confirm').click()
  await expect(page.getByTestId('audio-preview-player')).toBeVisible()
  const [withoutAccompanimentDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('audio-preview-download').click(),
  ])
  const withoutAccompaniment = inspectWav(await readFile(await withoutAccompanimentDownload.path()))
  expect(withoutAccompaniment.duration).toBeCloseTo(range.duration, 3)
  expect(withoutAccompaniment.rms).toBeGreaterThan(1)
  expect(range.rms).toBeGreaterThan(withoutAccompaniment.rms)
})
