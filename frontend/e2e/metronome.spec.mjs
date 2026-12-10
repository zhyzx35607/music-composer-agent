import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const examplePath = resolve(import.meta.dirname, '../../examples/original-melody.mid')

async function importMidi(page) {
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '导入 MIDI', exact: true }).click()
  await (await chooserPromise).setFiles(examplePath)
}

async function exportMidi(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  return readFile(await download.path())
}

test('示例旋律播放时切换跟拍节拍器、速度和强拍设置，并保留 MIDI 音符', async ({ page }) => {
  test.setTimeout(120_000)
  const source = await readFile(examplePath)
  const sourceTracks = source.readUInt16BE(10)
  const pageErrors = []

  await page.addInitScript(() => {
    localStorage.clear()
    const scheduledValues = new WeakMap()
    const setValueAtTime = AudioParam.prototype.setValueAtTime
    AudioParam.prototype.setValueAtTime = function (value, when) {
      scheduledValues.set(this, value)
      return Reflect.apply(setValueAtTime, this, [value, when])
    }
    window.__metronomeClicks = []
    window.__melodyStarts = []
    window.__oscillatorStarts = []
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when = 0) {
      const frequency = scheduledValues.get(this.frequency)
      window.__oscillatorStarts.push({ frequency, currentFrequency: this.frequency.value, when })
      if ([1100, 1450, 1760].includes(frequency)) window.__metronomeClicks.push({ frequency, when })
      else window.__melodyStarts.push({ frequency: this.frequency.value, when })
      return Reflect.apply(start, this, [when])
    }
  })
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') pageErrors.push(message.text()) })
  await page.goto('/#/workstation')
  await importMidi(page)
  await page.getByRole('button', { name: '在工作站中编辑选中轨道', exact: true }).click()
  await expect(page.getByRole('button', { name: /Original Melody/ }).first()).toBeVisible()

  const tempo = page.getByRole('spinbutton', { name: '作品速度 BPM', exact: true })
  await tempo.fill('40')
  await expect(tempo).toHaveValue('40')
  await page.getByRole('button', { name: '保存作品' }).click()
  const notesBeforeMetronome = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score.tracks.map(track => track.notes))
  const midiBeforeMetronome = await exportMidi(page)

  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()

  const checkbox = page.getByRole('checkbox', { name: '节拍器', exact: true })
  const initialClickCount = await page.evaluate(() => window.__metronomeClicks.length)
  await page.evaluate(() => { window.__melodyStarts = [] })
  await checkbox.check()
  try {
    await expect.poll(() => page.evaluate(() => window.__metronomeClicks.length), { timeout: 10_000 }).toBeGreaterThan(initialClickCount + 3)
  } catch (error) {
    const audioDebug = await page.evaluate(() => ({
      clicks: window.__metronomeClicks,
      melodyStarts: window.__melodyStarts,
      oscillatorStarts: window.__oscillatorStarts.slice(-30),
      checkboxChecked: document.querySelector('input[aria-label="节拍器"]')?.checked,
      tempo: document.querySelector('input[aria-label="作品速度 BPM"]')?.value,
    }))
    throw new Error(`${error.message}\nAudio debug: ${JSON.stringify({ ...audioDebug, pageErrors })}`)
  }
  const firstTempoClicks = await page.evaluate(start => window.__metronomeClicks.slice(start, start + 4), initialClickCount)
  expect(firstTempoClicks.filter(click => click.frequency === 1760)).toHaveLength(1)
  expect(firstTempoClicks.filter(click => click.frequency === 1100)).toHaveLength(3)
  const firstTempoTimes = firstTempoClicks.map(click => click.when)
  expect(firstTempoTimes[1] - firstTempoTimes[0]).toBeCloseTo(1.5, 1)
  const synchronized = await page.evaluate(() => window.__metronomeClicks.some(click =>
    window.__melodyStarts.some(note => Math.abs(note.when - click.when) < 0.01)))
  expect(synchronized).toBe(true)

  await checkbox.uncheck()
  await page.waitForTimeout(150)
  const disabledClickCount = await page.evaluate(() => window.__metronomeClicks.length)
  await page.waitForTimeout(150)
  await expect.poll(() => page.evaluate(() => window.__metronomeClicks.length)).toBe(disabledClickCount)
  await checkbox.check()
  await expect.poll(() => page.evaluate(() => window.__metronomeClicks.length)).toBeGreaterThan(disabledClickCount)

  await page.getByLabel('每小节拍数').selectOption('1')
  await page.getByLabel('强拍声音').selectOption('woodblock')
  await expect.poll(() => page.evaluate(() => window.__metronomeClicks.some(click => click.frequency === 1450))).toBe(true)

  const midiAfterMetronomeSettings = await exportMidi(page)
  expect(midiAfterMetronomeSettings).toEqual(midiBeforeMetronome)

  await page.getByRole('button', { name: '暂停播放', exact: true }).click()
  await expect(page.getByRole('button', { name: '播放作品', exact: true })).toBeVisible()
  const pausedClickCount = await page.evaluate(() => window.__metronomeClicks.length)
  await page.waitForTimeout(150)
  await expect.poll(() => page.evaluate(() => window.__metronomeClicks.length)).toBe(pausedClickCount)

  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__metronomeClicks.length)).toBeGreaterThan(pausedClickCount)

  await page.getByLabel('拍号').selectOption('3/4')
  await expect(page.getByLabel('每小节拍数')).toHaveValue('3')

  const fasterTempoStart = await page.evaluate(() => window.__metronomeClicks.length)
  await tempo.fill('45')
  await expect(tempo).toHaveValue('45')
  await expect.poll(() => page.evaluate(start => window.__metronomeClicks.length >= start + 3, fasterTempoStart)).toBe(true)
  const fasterClickIntervals = await page.evaluate(start => {
    const clicks = window.__metronomeClicks.slice(start).map(click => click.when).sort((a, b) => a - b)
    return clicks.slice(1).map((when, index) => when - clicks[index])
  }, fasterTempoStart)
  expect(fasterClickIntervals.some(interval => Math.abs(interval - 60 / 45) < 0.05)).toBe(true)

  await page.getByRole('button', { name: '保存作品' }).click()
  const notesAfterMetronome = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score.tracks.map(track => track.notes))
  expect(notesAfterMetronome).toEqual(notesBeforeMetronome)

  const exported = await exportMidi(page)
  assert.equal(exported.toString('ascii', 0, 4), 'MThd')
  assert.equal(exported.readUInt16BE(10), sourceTracks)
})
