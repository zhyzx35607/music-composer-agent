import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

test('selects a melody, previews numbered notation, downloads HTML/SVG, and prints', async ({ page }, testInfo) => {
  // Allow for a cold Vite load plus the complete download and native-print workflow.
  test.setTimeout(120_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(
    fileURLToPath(new URL('../../examples/numbered_score/窗沿的晴光.music.json', import.meta.url)),
  )
  const track = page.getByRole('button', { name: '晨光回应', exact: true })
  await track.click()
  await expect(track).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('numbered-score-toggle').click()
  await page.getByTestId('numbered-score-track').selectOption('1')
  const title = '晨光回应（打印测试）'
  await page.getByTestId('numbered-score-title').fill(title)
  await page.getByTestId('numbered-score-generate').click()

  const preview = page.getByTestId('numbered-score-preview').getByRole('img', { name: '简谱预览' })
  await expect(preview).toBeVisible()
  await expect(preview).toContainText(title)
  await expect(preview).toContainText('晨光回应　·　简谱第 1 页')
  await expect(preview.locator('text[font-size="22"]')).toHaveText(['5', '6', '1'])

  for (const format of ['html', 'svg']) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId(`numbered-score-${format}`).click(),
    ])
    expect(download.suggestedFilename()).toBe(`晨光回应-打印测试-简谱.${format}`)
    const output = testInfo.outputPath(`numbered-score.${format}`)
    await download.saveAs(output)
    const source = await readFile(output, 'utf8')
    const document = await page.evaluate(({ source, format }) => {
      const doc = new DOMParser().parseFromString(source, format === 'svg' ? 'image/svg+xml' : 'text/html')
      return {
        parseError: Boolean(doc.querySelector('parsererror')),
        title: doc.querySelector('title')?.textContent,
        svgCount: doc.querySelectorAll('svg').length,
        track: doc.documentElement.textContent.includes('晨光回应　·　简谱第 1 页'),
        notes: Array.from(doc.querySelectorAll('text[font-size="22"]'), node => node.textContent),
      }
    }, { source, format })
    expect(document).toEqual({ parseError: false, title, svgCount: 1, track: true, notes: ['5', '6', '1'] })
  }

  // Observe Chromium's native print event after document.open(), without stubbing print().
  await page.evaluate(() => {
    const open = window.open.bind(window)
    window.open = (...args) => {
      const popup = open(...args)
      if (popup) {
        const print = popup.print.bind(popup)
        popup.print = () => {
          popup.addEventListener('beforeprint', () => {
            popup.document.documentElement.dataset.printed = 'true'
          }, { once: true })
          print()
        }
      }
      return popup
    }
  })
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByTestId('numbered-score-print').click(),
  ])
  await expect(popup).toHaveTitle(title)
  await expect(popup.locator('html')).toHaveAttribute('data-printed', 'true')
  await expect(popup.locator('svg text[font-size="22"]')).toHaveText(['5', '6', '1'])
  expect(await popup.locator('style').textContent()).toContain('@page{size:A4 portrait')
  await popup.close()
  expect(errors).toEqual([])
})
