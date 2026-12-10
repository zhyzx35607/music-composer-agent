import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const examplePath = resolve(import.meta.dirname, '../../examples/original-melody.mid')

test('示例旋律播放时可开启跟拍节拍器并切换强拍设置', async ({ page }) => {
  test.setTimeout(120_000)

  await page.addInitScript(() => {
    localStorage.clear()
    const scheduledFrequencies = new WeakMap()
    const setValueAtTime = AudioParam.prototype.setValueAtTime
    AudioParam.prototype.setValueAtTime = function (value, when) {
      if ([1100, 1450, 1760].includes(value)) scheduledFrequencies.set(this, value)
      return Reflect.apply(setValueAtTime, this, [value, when])
    }
    window.__metronomeClicks = []
    window.__melodyStarts = []
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when = 0) {
      const frequency = scheduledFrequencies.get(this.frequency)
      if (frequency) window.__metronomeClicks.push({ frequency, when })
      else window.__melodyStarts.push({ frequency: this.frequency.value, when })
      return Reflect.apply(start, this, [when])
    }
  })

  await page.goto('/#/workstation')
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '导入 MIDI', exact: true }).click()
  await (await chooserPromise).setFiles(examplePath)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: /Original Melody/ }).check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道', exact: true }).click()
  await expect(page.getByRole('button', { name: /Original Melody/ }).first()).toBeVisible()

  const tempo = page.getByRole('spinbutton', { name: '作品速度 BPM', exact: true })
  await tempo.fill('40')
  const metronome = page.getByRole('checkbox', { name: '节拍器', exact: true })
  await metronome.scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__melodyStarts.length), { timeout: 5_000 }).toBeGreaterThan(0)

  const clicksBeforeEnable = await page.evaluate(() => window.__metronomeClicks.length)
  await metronome.check()
  await expect.poll(() => page.evaluate(() => window.__metronomeClicks.length), { timeout: 5_000 })
    .toBeGreaterThan(clicksBeforeEnable)

  await page.getByLabel('每小节拍数').selectOption('1')
  await page.getByLabel('强拍声音').selectOption('woodblock')
  await expect(page.getByLabel('每小节拍数')).toHaveValue('1')
  await expect(page.getByLabel('强拍声音')).toHaveValue('woodblock')
  await expect.poll(() => page.evaluate(() => window.__metronomeClicks.some(click => click.frequency === 1450)), { timeout: 5_000 })
    .toBe(true)
})
