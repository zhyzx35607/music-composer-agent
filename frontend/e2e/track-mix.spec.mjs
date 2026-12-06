import assert from 'node:assert/strict'
import { copyFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/track_mix/after-rain.music.json')

function inspectWav(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  const sampleRate = bytes.readUInt32LE(24)
  const channels = bytes.readUInt16LE(22)
  const dataSize = bytes.readUInt32LE(40)
  const samples = bytes.readInt16LE(44)
  let peak = 0
  for (let offset = 44; offset < 44 + dataSize; offset += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(offset)))
  return { duration: dataSize / (sampleRate * channels * 2), peak, samples: dataSize / 2 }
}

test('试听独奏轨道、保存混音设置并导出可播放 WAV', async ({ page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('track-mix-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('track-mix-smoke-initialized', 'true')
    }
    window.__scheduledAudioSources = 0
    window.__audioPeak = 0
    window.__audioContextId = 0
    window.__trackGainEvents = []
    const createGain = AudioContext.prototype.createGain
    AudioContext.prototype.createGain = function (...args) {
      const contextId = this.__trackMixContextId
      const index = this.__trackMixGainIndex++
      const node = Reflect.apply(createGain, this, args)
      const setTarget = node.gain.setTargetAtTime.bind(node.gain)
      node.gain.setTargetAtTime = (value, ...rest) => {
        window.__trackGainEvents.push({ contextId, index, value })
        return setTarget(value, ...rest)
      }
      return node
    }
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(start, this, args)
    }
    const createCompressor = AudioContext.prototype.createDynamicsCompressor
    AudioContext.prototype.createDynamicsCompressor = function (...args) {
      const context = this
      context.__trackMixContextId = ++window.__audioContextId
      context.__trackMixGainIndex = 0
      const compressor = Reflect.apply(createCompressor, this, args)
      const connect = compressor.connect.bind(compressor)
      compressor.connect = (destination, ...rest) => {
        if (destination === context.destination) {
          const meter = context.createScriptProcessor(1024, 1, 1)
          meter.onaudioprocess = event => {
            const samples = event.inputBuffer.getChannelData(0)
            for (let index = 0; index < samples.length; index++) window.__audioPeak = Math.max(window.__audioPeak, Math.abs(samples[index]))
          }
          connect(meter)
          meter.connect(destination)
          return meter
        }
        return connect(destination, ...rest)
      }
      return compressor
    }
  })
  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await expect(page.getByRole('heading', { name: '逐轨混音' })).toBeVisible()

  const names = ['旋律一 · 雨滴', '旋律二 · 远山回声', '低音 · 脚步']
  for (const name of names) {
    await page.getByRole('button', { name: `独奏 ${name}`, exact: true }).click()
    const before = await page.evaluate(() => window.__scheduledAudioSources)
    await page.getByRole('button', { name: '播放作品' }).click()
    await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(before)
    await expect.poll(() => page.evaluate(() => window.__audioPeak)).toBeGreaterThan(0.00001)
    const levels = await page.evaluate(() => window.__trackGainEvents.filter(event => event.contextId === window.__audioContextId).map(event => event.value))
    expect(levels).toEqual(names.map((_, index) => index === names.indexOf(name) ? 1 : 0))
    await page.getByRole('button', { name: '停止播放' }).click()
    await page.getByRole('button', { name: `取消独奏 ${name}`, exact: true }).click()
    await page.evaluate(() => { window.__audioPeak = 0 })
  }

  const [fullMixDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 WAV', exact: true }).click(),
  ])
  const fullMixPath = await fullMixDownload.path()
  const fullMixBytes = await readFile(fullMixPath)
  const fullMix = inspectWav(fullMixBytes)
  expect(fullMix.duration).toBeGreaterThan(10.7)
  expect(fullMix.duration).toBeLessThan(11)
  expect(fullMix.peak).toBeGreaterThan(100)
  if (process.env.TRACK_MIX_WAV_OUTPUT) await copyFile(fullMixPath, process.env.TRACK_MIX_WAV_OUTPUT)

  const fader = page.getByLabel('旋律一 · 雨滴 音量')
  await fader.evaluate(element => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(element, '0.55')
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect(fader).toHaveValue('0.55')
  await page.locator('button[aria-label="静音 低音 · 脚步"]').click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project') ?? 'null'))
  expect(saved.track_mix[0]).toMatchObject({ volume: 0.55, muted: false })
  expect(saved.track_mix[2].muted).toBe(true)
  expect(saved.score.tracks[0].notes).toEqual(JSON.parse(await readFile(examplePath, 'utf8')).tracks[0].notes)
  expect(saved.score.tempo_bpm).toBe(92)

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await expect(page.getByLabel('旋律一 · 雨滴 音量')).toHaveValue('0.55')
  await expect(page.getByRole('button', { name: '取消静音 低音 · 脚步' })).toHaveAttribute('aria-pressed', 'true')
  await page.evaluate(() => { window.__audioPeak = 0 })
  await page.getByRole('button', { name: '播放作品' }).click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__audioPeak)).toBeGreaterThan(0.00001)
  const mutedBassLevels = await page.evaluate(() => window.__trackGainEvents.filter(event => event.contextId === window.__audioContextId).map(event => event.value))
  expect(mutedBassLevels).toEqual([0.55, 1, 0])
  await page.getByRole('button', { name: '停止播放' }).click()
  await page.getByRole('button', { name: /雨后小径/ }).click()
  const title = page.getByLabel('Score title')
  await title.fill('雨后小径-低音静音')
  await title.press('Enter')

  const [mutedBassDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 WAV', exact: true }).click(),
  ])
  const mutedBassPath = await mutedBassDownload.path()
  const mutedBass = inspectWav(await readFile(mutedBassPath))
  expect(mutedBass.duration).toBe(fullMix.duration)
  expect(mutedBass.peak).toBeGreaterThan(100)
  expect(createHash('sha256').update(await readFile(mutedBassPath)).digest('hex'))
    .not.toBe(createHash('sha256').update(fullMixBytes).digest('hex'))
  if (process.env.TRACK_MIX_MUTED_WAV_OUTPUT) await copyFile(mutedBassPath, process.env.TRACK_MIX_MUTED_WAV_OUTPUT)
})
