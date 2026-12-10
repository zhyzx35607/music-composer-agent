import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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

function inspectMp3(path) {
  const result = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_name,codec_type,sample_rate,channels', '-of', 'json', path,
  ], { encoding: 'utf8' }))
  const stream = result.streams.find(value => value.codec_type === 'audio')
  assert.ok(stream, 'MP3 export must contain a decodable audio stream')
  return { duration: Number(result.format.duration), ...stream }
}

function inspectWavWithFfprobe(path) {
  const result = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration:stream=codec_name,codec_type,sample_rate,channels', '-of', 'json', path,
  ], { encoding: 'utf8' }))
  const stream = result.streams.find(value => value.codec_type === 'audio')
  assert.ok(stream, 'WAV export must contain a decodable audio stream')
  assert.equal(stream.codec_name, 'pcm_s16le')
  return { duration: Number(result.format.duration), ...stream }
}

async function exportAudio(page, format) {
  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '导出音频' })
  await dialog.getByLabel('文件格式').selectOption(format)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: `导出 ${format.toUpperCase()}`, exact: true }).click(),
  ])
  return download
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
    await page.getByRole('button', { name: '停止播放', exact: true }).click()
    await page.getByRole('button', { name: `取消独奏 ${name}`, exact: true }).click()
    await page.evaluate(() => { window.__audioPeak = 0 })
  }

  const fullMixDownload = await exportAudio(page, 'wav')
  const fullMixPath = await fullMixDownload.path()
  const fullMixBytes = await readFile(fullMixPath)
  const fullMix = inspectWav(fullMixBytes)
  const fullMixInfo = inspectWavWithFfprobe(fullMixPath)
  expect(fullMixInfo.duration).toBeCloseTo(fullMix.duration, 2)
  expect(fullMixInfo.sample_rate).toBe('22050')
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
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  await page.getByRole('button', { name: /雨后小径/ }).click()
  const title = page.getByLabel('Score title')
  await title.fill('雨后小径-低音静音')
  await title.press('Enter')

  const mutedBassDownload = await exportAudio(page, 'wav')
  const mutedBassPath = await mutedBassDownload.path()
  const mutedBass = inspectWav(await readFile(mutedBassPath))
  expect(inspectWavWithFfprobe(mutedBassPath).duration).toBeCloseTo(mutedBass.duration, 2)
  expect(mutedBass.duration).toBe(fullMix.duration)
  expect(mutedBass.peak).toBeGreaterThan(100)
  expect(createHash('sha256').update(await readFile(mutedBassPath)).digest('hex'))
    .not.toBe(createHash('sha256').update(fullMixBytes).digest('hex'))
  if (process.env.TRACK_MIX_MUTED_WAV_OUTPUT) await copyFile(mutedBassPath, process.env.TRACK_MIX_MUTED_WAV_OUTPUT)
})

test('空作品可导出 MP3，示例作品可选择单轨且 MIDI 数据仍可导出', async ({ page }) => {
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
  const source = JSON.parse(await readFile(examplePath, 'utf8'))
  const empty = structuredClone(source)
  empty.tracks = empty.tracks.map(track => ({ ...track, notes: [] }))
  await page.getByLabel('打开乐谱或版本记录').setInputFiles({
    name: 'empty-arrangement.music.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(empty)),
  })

  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '导出音频' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('时长：10.4 秒')
  await dialog.getByLabel('文件格式').selectOption('mp3')
  await expect(dialog).toContainText('格式：MP3')
  const [emptyDownload] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: '导出 MP3', exact: true }).click(),
  ])
  const emptyMp3 = inspectMp3(await emptyDownload.path())
  expect(emptyMp3.codec_name).toBe('mp3')
  expect(emptyMp3.duration).toBeGreaterThan(10.6)
  expect(emptyMp3.duration).toBeLessThan(11)

  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const trackDialog = page.getByRole('dialog', { name: '导出音频' })
  await trackDialog.getByLabel('文件格式').selectOption('mp3')
  await trackDialog.getByTestId('audio-export-track').selectOption('all')
  const [fullDownload] = await Promise.all([
    page.waitForEvent('download'),
    trackDialog.getByRole('button', { name: '导出 MP3', exact: true }).click(),
  ])
  const fullPath = await fullDownload.path()
  const fullMp3 = inspectMp3(fullPath)
  expect(fullMp3.codec_name).toBe('mp3')
  expect(fullMp3.duration).toBeGreaterThan(10.6)
  expect(fullMp3.duration).toBeLessThan(11)

  const selectedTrackName = '旋律一 · 雨滴'
  await page.getByRole('button', { name: `独奏 ${selectedTrackName}`, exact: true }).click()
  const sourcesBeforePlayback = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforePlayback)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  await page.getByRole('button', { name: `取消独奏 ${selectedTrackName}`, exact: true }).click()

  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const selectedDialog = page.getByRole('dialog', { name: '导出音频' })
  await selectedDialog.getByLabel('文件格式').selectOption('mp3')
  await selectedDialog.getByTestId('audio-export-track').selectOption('0')
  const [selectedDownload] = await Promise.all([
    page.waitForEvent('download'),
    selectedDialog.getByRole('button', { name: '导出 MP3', exact: true }).click(),
  ])
  const selectedPath = await selectedDownload.path()
  const selectedMp3 = inspectMp3(selectedPath)
  expect(selectedMp3.duration).toBeCloseTo(fullMp3.duration, 1)
  expect(createHash('sha256').update(await readFile(selectedPath)).digest('hex'))
    .not.toBe(createHash('sha256').update(await readFile(fullPath)).digest('hex'))

  const [midiDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const midi = await readFile(await midiDownload.path())
  expect(midi.toString('ascii', 0, 4)).toBe('MThd')
  const [scoreDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  const exportedScore = JSON.parse(await readFile(await scoreDownload.path(), 'utf8'))
  expect(exportedScore.tracks.map(track => track.notes)).toEqual(source.tracks.map(track => track.notes))
  expect(exportedScore.tempo_bpm).toBe(source.tempo_bpm)
  expect(exportedScore.title).toBe(source.title)
  expect(midi.toString('ascii').match(/MTrk/g)).toHaveLength(source.tracks.length)
})
