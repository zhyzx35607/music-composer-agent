import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/track_mix/after-rain.music.json')

function inspectWav(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  assert.equal(bytes.readUInt16LE(20), 1, '音频编码应为 PCM')
  assert.equal(bytes.readUInt16LE(22), 1, '逐轨文件应为单声道')
  assert.equal(bytes.readUInt32LE(24), 22_050, '采样率应为 22050 Hz')
  assert.equal(bytes.readUInt16LE(34), 16, '位深应为 16 bit')

  const dataSize = bytes.readUInt32LE(40)
  assert.equal(bytes.length, 44 + dataSize, 'WAV 数据区长度应与文件长度一致')
  assert.equal(dataSize % 2, 0, 'PCM 数据应由完整的 16 bit 样本组成')
  let peak = 0
  let squaredTotal = 0
  for (let offset = 44; offset < 44 + dataSize; offset += 2) {
    const sample = bytes.readInt16LE(offset)
    peak = Math.max(peak, Math.abs(sample))
    squaredTotal += sample * sample
  }
  return {
    frameCount: dataSize / 2,
    duration: dataSize / (22_050 * 2),
    peak,
    rms: Math.sqrt(squaredTotal / (dataSize / 2)),
  }
}

test('从三轨作品批量导出同格式、同长度且包含音频的 WAV', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await page.getByRole('button', { name: '导出音频', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '导出音频' })
  await dialog.getByLabel('文件格式').selectOption('wav')
  await dialog.getByTestId('audio-stems-export').click()

  const files = page.getByTestId('audio-stem-files')
  await expect(files).toContainText('已生成 3 条独立音轨')
  await expect(files.locator('[data-testid^="audio-stem-"][data-testid$="-download"]')).toHaveCount(3)
  const expectedNames = [
    '雨后小径-旋律一-雨滴.wav',
    '雨后小径-旋律二-远山回声.wav',
    '雨后小径-低音-脚步.wav',
  ]
  const trackNames = ['旋律一 · 雨滴', '旋律二 · 远山回声', '低音 · 脚步']
  const inspected = []

  for (const [index, expectedName] of expectedNames.entries()) {
    const link = page.getByTestId(`audio-stem-${index}-download`)
    await expect(link).toHaveAttribute('download', expectedName)
    await expect(files).toContainText(trackNames[index])
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      link.click(),
    ])
    expect(download.suggestedFilename()).toBe(expectedName)
    const audio = inspectWav(await readFile(await download.path()))
    expect(audio.duration).toBeGreaterThan(10.7)
    expect(audio.duration).toBeLessThan(10.9)
    expect(audio.peak).toBeGreaterThan(100)
    expect(audio.rms).toBeGreaterThan(1)
    inspected.push(audio)
  }

  for (const audio of inspected.slice(1)) {
    expect(audio.frameCount).toBe(inspected[0].frameCount)
    expect(audio.duration).toBeCloseTo(inspected[0].duration, 5)
  }

  console.info('STEM_EXPORT_RESULT', JSON.stringify({
    count: inspected.length,
    format: 'WAV PCM mono 22050 Hz 16-bit',
    files: expectedNames.map((filename, index) => ({ filename, trackName: trackNames[index], durationSeconds: inspected[index].duration })),
  }))
})
