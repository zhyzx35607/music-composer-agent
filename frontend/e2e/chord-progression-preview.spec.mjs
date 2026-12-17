import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const examplePath = resolve(import.meta.dirname, '../../examples/track_mix/after-rain.music.json')
const projectStorageKey = 'composer-v2.project'

test.use({ launchOptions: { ignoreDefaultArgs: ['--mute-audio'] } })

async function prepareSuggestion(page) {
  await page.goto('/workstation', { waitUntil: 'domcontentloaded' })
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await expect(page.getByRole('button', { name: '旋律一 · 雨滴', exact: true })).toBeVisible()

  const sectionsPanel = page.getByRole('region', { name: '歌曲段落标记' })
  await sectionsPanel.getByLabel('段落名称').fill('其他乐段')
  await sectionsPanel.getByLabel('起始小节').fill('1')
  await sectionsPanel.getByLabel('结束小节').fill('1')
  await sectionsPanel.getByRole('button', { name: '添加段落', exact: true }).click()
  await sectionsPanel.getByLabel('段落名称').fill('试听乐段')
  await sectionsPanel.getByLabel('起始小节').fill('2')
  await sectionsPanel.getByLabel('结束小节').fill('4')
  await sectionsPanel.getByRole('button', { name: '添加段落', exact: true }).click()
  const selectOtherSection = sectionsPanel.getByRole('button', { name: '跳转到其他乐段', exact: true })
  const selectSection = sectionsPanel.getByRole('button', { name: '跳转到试听乐段', exact: true })
  await selectOtherSection.click()
  await expect(selectOtherSection).toHaveAttribute('aria-pressed', 'true')

  const panel = page.getByRole('region', { name: '和弦建议' })
  await expect(panel.getByLabel('建议起始小节')).toHaveValue('1')
  await expect(panel.getByLabel('建议结束小节')).toHaveValue('1')
  await selectSection.click()
  await expect(selectSection).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const original = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).score, projectStorageKey)

  await expect(panel).toBeVisible()
  await panel.getByLabel('建议旋律轨道').selectOption('0')
  await expect(panel.getByLabel('建议起始小节')).toHaveValue('2')
  await expect(panel.getByLabel('建议结束小节')).toHaveValue('4')
  await panel.getByRole('button', { name: '生成和弦建议' }).click()
  await expect(panel.getByLabel(/^和弦方案/)).toHaveCount(4)
  await panel.getByLabel('和弦方案 1').check()

  const previewPanel = page.getByRole('region', { name: '和弦进行试听' })
  await expect(previewPanel).toBeVisible()
  return { original, panel, previewPanel }
}

test('和弦试听与放弃不会改动原曲', async ({ page }) => {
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
      context.addEventListener('statechange', () => window.__chordAudio.contextStates.push(context.state))
      const bus = Reflect.apply(createCompressor, this, args)
      const connect = bus.connect.bind(bus)
      bus.connect = (destination, ...rest) => {
        if (destination === context.destination) {
          const result = connect(destination, ...rest)
          const analyser = context.createAnalyser()
          analyser.fftSize = 2048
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

  const { original, previewPanel } = await prepareSuggestion(page)
  const chordPreviewStop = previewPanel.getByTestId('chord-progression-preview-stop')
  const startsBeforePlayback = await page.evaluate(() => window.__chordAudio.starts)
  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__chordAudio.starts)).toBeGreaterThan(startsBeforePlayback)
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect(chordPreviewStop).toHaveCount(0)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  const startsBeforePreview = await page.evaluate(() => window.__chordAudio.starts)
  await previewPanel.getByTestId('chord-progression-preview-play').click()
  await expect(chordPreviewStop).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__chordAudio.starts)).toBeGreaterThan(startsBeforePreview)
  await expect.poll(() => page.evaluate(() => window.__chordAudio.peak)).toBeGreaterThan(0.00001)
  await expect.poll(() => page.evaluate(() => window.__chordAudio.contextStates)).toContain('running')
  await chordPreviewStop.click()

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const previewed = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).score, projectStorageKey)
  assert.deepEqual(previewed, original, 'auditioning a progression does not modify the saved score')

  await previewPanel.getByTestId('chord-progression-preview-discard').click()
  await expect(previewPanel.getByTestId('chord-progression-preview-discard')).toHaveCount(0)
  await expect(previewPanel.getByTestId('chord-progression-preview-play')).toBeDisabled()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const discarded = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).score, projectStorageKey)
  assert.deepEqual(discarded, original, 'discarding a progression does not modify the saved score')
})

test('应用和弦建议只在指定小节写入伴奏轨', async ({ page }) => {
  const { original, previewPanel } = await prepareSuggestion(page)
  await previewPanel.getByTestId('chord-progression-preview-apply').click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()

  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).score, projectStorageKey)
  const accompaniment = saved.tracks.find(track => track.name === '钢琴和弦伴奏')
  assert.ok(accompaniment?.notes.length)
  assert.deepEqual(saved.tracks.filter(track => track.name !== accompaniment.name), original.tracks)
  assert.deepEqual([...new Set(accompaniment.notes.map(note => note.start))], [4, 8, 12])
  assert.ok(accompaniment.notes.every(note => note.start >= 4 && note.start + note.duration <= 16))
})
