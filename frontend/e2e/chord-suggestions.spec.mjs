import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const examplePath = resolve(import.meta.dirname, '../../examples/track_mix/after-rain.music.json')

test.use({ launchOptions: { ignoreDefaultArgs: ['--mute-audio'] } })

test('为示例旋律生成、试听并保存指定小节的和弦', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    window.__chordAudio = { peak: 0, starts: 0, contextStates: [] }
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__chordAudio.starts++
      return Reflect.apply(start, this, args)
    }
    const createCompressor = AudioContext.prototype.createDynamicsCompressor
    AudioContext.prototype.createDynamicsCompressor = function (...args) {
      const context = this
      window.__chordAudio.context = context
      context.addEventListener('statechange', () => window.__chordAudio.contextStates.push(context.state))
      const bus = Reflect.apply(createCompressor, this, args)
      const connect = bus.connect.bind(bus)
      bus.connect = (destination, ...rest) => {
        if (destination === context.destination) {
          const result = connect(destination, ...rest)
          const analyser = context.createAnalyser()
          analyser.fftSize = 2048
          window.__chordAudio.analyser = analyser
          const sink = context.createGain()
          sink.gain.value = 0
          connect(analyser)
          analyser.connect(sink).connect(destination)
          const samples = new Float32Array(analyser.fftSize)
          const timer = setInterval(() => {
            analyser.getFloatTimeDomainData(samples)
            for (const sample of samples) window.__chordAudio.peak = Math.max(window.__chordAudio.peak, Math.abs(sample))
            if (context.state === 'closed') clearInterval(timer)
          }, 20)
          return result
        }
        return connect(destination, ...rest)
      }
      return bus
    }
  })

  await page.goto('/workstation', { waitUntil: 'domcontentloaded' })
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await expect(page.getByRole('button', { name: '旋律一 · 雨滴', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const panel = page.getByRole('region', { name: '和弦建议' })
  await expect(panel).toBeVisible()
  await panel.getByLabel('建议旋律轨道').selectOption('0')
  await panel.getByLabel('建议起始小节').fill('2')
  await panel.getByLabel('建议结束小节').fill('4')
  await panel.getByRole('button', { name: '生成和弦建议' }).click()
  await expect(panel.getByLabel(/^和弦方案/)).toHaveCount(4)
  await panel.getByLabel('和弦方案 2').check()

  const startsBeforePreview = await page.evaluate(() => window.__chordAudio.starts)
  await panel.getByRole('button', { name: '试听建议' }).click()
  await expect.poll(() => page.evaluate(() => window.__chordAudio.starts)).toBeGreaterThan(startsBeforePreview)
  await expect.poll(() => page.evaluate(() => window.__chordAudio.peak)).toBeGreaterThan(0.00001)
  await expect.poll(() => page.evaluate(() => window.__chordAudio.contextStates)).toContain('running')
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const previewed = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  assert.deepEqual(previewed.tracks, original.tracks, '试听不得改动旋律或写入伴奏轨')

  await panel.getByRole('button', { name: '应用为伴奏轨' }).click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const accompaniment = saved.tracks.find(track => track.name === '钢琴和弦伴奏')
  assert.ok(accompaniment?.notes.length)
  assert.deepEqual(saved.tracks.filter(track => track.name !== accompaniment.name), original.tracks)
  assert.deepEqual([...new Set(accompaniment.notes.map(note => note.start))], [4, 8, 12])
  assert.ok(accompaniment.notes.every(note => note.start >= 4 && note.start + note.duration <= 16))

  await page.reload()
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '钢琴和弦伴奏', exact: true })).toBeVisible()
})
