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

async function downloadPreview(page, { format = 'wav', range = 'all', filename, start, end } = {}) {
  const dialog = page.getByRole('dialog', { name: '导出音频' })
  const player = page.getByTestId('audio-preview-player')
  const previousPreview = await player.isVisible() ? await player.getAttribute('src') : null
  if (!(await dialog.isVisible())) await page.getByRole('button', { name: '导出音频', exact: true }).click()
  await dialog.getByLabel('文件格式').selectOption(format)
  await dialog.getByTestId('audio-export-range').selectOption(range)
  if (filename !== undefined) await dialog.getByLabel('音频文件名').fill(filename)
  if (start !== undefined) await dialog.getByLabel('起始时间（秒）').fill(String(start))
  if (end !== undefined) await dialog.getByLabel('结束时间（秒）').fill(String(end))
  await dialog.getByTestId('audio-export-confirm').click()
  await expect(player).toBeVisible()
  if (previousPreview) await expect(player).not.toHaveAttribute('src', previousPreview)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('audio-preview-download').click(),
  ])
  return {
    bytes: await readFile(await download.path()),
    filename: download.suggestedFilename(),
  }
}

async function replayDownloadedAudio(page, bytes, format, minimumDuration) {
  const player = page.getByTestId('audio-preview-player')
  const encodedAudio = bytes.toString('base64')
  await player.evaluate((audio, { encoded, mimeType }) => {
    const binary = atob(encoded)
    const data = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) data[index] = binary.charCodeAt(index)
    audio.src = URL.createObjectURL(new Blob([data], { type: mimeType }))
    audio.load()
  }, { encoded: encodedAudio, mimeType: format === 'mp3' ? 'audio/mpeg' : 'audio/wav' })
  await expect.poll(() => player.evaluate(audio => audio.duration)).toBeGreaterThan(minimumDuration)
  await player.evaluate(audio => audio.play())
  await expect.poll(() => player.evaluate(audio => audio.currentTime)).toBeGreaterThan(0.15)
  await player.evaluate(audio => audio.pause())
}

function inspectMp3(bytes) {
  assert.ok(bytes.length > 1_000, 'MP3 export should contain encoded audio frames')
  const firstFrame = bytes.findIndex((byte, index) =>
    byte === 0xff && index + 1 < bytes.length && (bytes[index + 1] & 0xe0) === 0xe0)
  assert.notEqual(firstFrame, -1, 'MP3 export should contain an MPEG audio frame')
}

test('原创作品可导出、试听整曲与循环区间 WAV/MP3', async ({ page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    window.__scheduledAudioSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(start, this, args)
    }
  })
  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)

  const sourcesBeforeAudition = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforeAudition)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  // Create a real, editable chord accompaniment from the work's existing melody.
  await page.getByRole('button', { name: '重新生成轨道', exact: true }).click()
  await expect(page.getByRole('button', { name: '独奏 钢琴和弦伴奏', exact: true })).toBeVisible()

  const fullExport = await downloadPreview(page, { filename: '雨后完整分享.wav' })
  expect(fullExport.filename).toBe('雨后完整分享.wav')
  const full = inspectWav(fullExport.bytes)
  expect(full.channels).toBe(1)
  expect(full.sampleRate).toBe(22_050)
  expect(full.duration).toBeGreaterThan(10.7)
  expect(full.duration).toBeLessThan(10.9)
  expect(full.peak).toBeGreaterThan(100)
  expect(full.rms).toBeGreaterThan(1)
  await replayDownloadedAudio(page, fullExport.bytes, 'wav', 10.7)

  const player = page.getByTestId('audio-preview-player')
  await expect(player).toBeVisible()
  await player.evaluate(audio => audio.play())
  await expect.poll(() => player.evaluate(audio => audio.currentTime)).toBeGreaterThan(0.15)
  await player.evaluate(audio => audio.pause())

  // Export the selected second and third bars in both formats, using user-entered names.
  await page.getByLabel('循环起始小节').fill('2')
  await page.getByLabel('循环结束小节').fill('3')
  const loopWavExport = await downloadPreview(page, { format: 'wav', range: 'loop', filename: '雨后循环.wav' })
  expect(loopWavExport.filename).toBe('雨后循环.wav')
  const loopWav = inspectWav(loopWavExport.bytes)
  expect(loopWav.duration).toBeGreaterThan(5.5)
  expect(loopWav.duration).toBeLessThan(5.7)
  expect(loopWav.peak).toBeGreaterThan(100)

  const loopMp3Export = await downloadPreview(page, { format: 'mp3', range: 'loop', filename: '雨后循环试听.mp3' })
  expect(loopMp3Export.filename).toBe('雨后循环试听.mp3')
  inspectMp3(loopMp3Export.bytes)
  await replayDownloadedAudio(page, loopMp3Export.bytes, 'mp3', 5.5)
  await expect.poll(() => player.evaluate(audio => audio.duration)).toBeGreaterThan(5.5)
  await expect.poll(() => player.evaluate(audio => audio.duration)).toBeLessThan(5.9)
  await player.evaluate(audio => audio.play())
  await expect.poll(() => player.evaluate(audio => audio.currentTime)).toBeGreaterThan(0.15)
  await player.evaluate(audio => audio.pause())

  const rangeExport = await downloadPreview(page, {
    range: 'range', filename: '雨后指定片段.wav', start: 2, end: 6,
  })
  expect(rangeExport.filename).toBe('雨后指定片段.wav')
  const range = inspectWav(rangeExport.bytes)
  expect(range.duration).toBeGreaterThan(4.25)
  expect(range.duration).toBeLessThan(4.4)
  expect(range.peak).toBeGreaterThan(100)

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
