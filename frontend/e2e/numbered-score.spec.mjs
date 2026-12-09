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
  const [originalWorkDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON' }).click(),
  ])
  const originalWorkPath = testInfo.outputPath('original-work.music.json')
  await originalWorkDownload.saveAs(originalWorkPath)
  const originalWork = JSON.parse(await readFile(originalWorkPath, 'utf8'))
  const track = page.getByRole('button', { name: '晨光回应', exact: true })
  await track.click()
  await expect(track).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('numbered-score-toggle').click()
  await page.getByTestId('numbered-score-track').selectOption('1')
  await page.getByTestId('numbered-score-tonic').selectOption('G')
  await page.getByTestId('numbered-score-page-size').selectOption('Letter')
  const title = '晨光回应（打印测试）'
  await page.getByTestId('numbered-score-title').fill(title)
  await page.getByTestId('numbered-score-generate').click()

  const preview = page.getByTestId('numbered-score-preview').getByRole('img', { name: '简谱预览' })
  await expect(preview).toBeVisible()
  await expect(preview).toContainText(title)
  await expect(preview).toContainText('1 = G 大调　4/4')
  await expect(preview).toContainText('晨光回应　·　简谱第 1 页')
  await expect(preview).toHaveAttribute('width', '816')
  await expect(preview.locator('text[font-size="22"]')).toHaveText(['1', '2', '4'])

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
        tonic: doc.documentElement.textContent.includes('1 = G 大调　4/4'),
        notes: Array.from(doc.querySelectorAll('text[font-size="22"]'), node => node.textContent),
        pageWidth: doc.querySelector('svg')?.getAttribute('width'),
        viewBox: doc.querySelector('svg')?.getAttribute('viewBox'),
        pageRule: doc.querySelector('style')?.textContent.match(/@page\{size:([^;]+)/)?.[1],
        externalReferences: Array.from(doc.querySelectorAll('[src], [href], [data]'))
          .map(node => node.getAttribute('src') ?? node.getAttribute('href') ?? node.getAttribute('data'))
          .filter(value => value && !value.startsWith('#') && !value.startsWith('data:')),
        externalStyles: Array.from(doc.querySelectorAll('style'))
          .some(style => /@import|url\(\s*['"]?(?:https?:|\/\/)/i.test(style.textContent)),
      }
    }, { source, format })
    expect(document).toEqual({
      parseError: false,
      title,
      svgCount: 1,
      track: true,
      tonic: true,
      notes: ['1', '2', '4'],
      pageWidth: format === 'html' ? '816' : '216mm',
      viewBox: expect.stringMatching(/^0 0 816 \d+$/),
      pageRule: format === 'html' ? 'Letter portrait' : undefined,
      externalReferences: [],
      externalStyles: false,
    })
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
  await expect(popup.locator('svg')).toHaveAttribute('width', '816')
  await expect(popup.locator('svg text[font-size="22"]')).toHaveText(['1', '2', '4'])
  expect(await popup.locator('style').textContent()).toContain('@page{size:Letter portrait')
  await popup.close()

  const [finalWorkDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON' }).click(),
  ])
  const finalWorkPath = testInfo.outputPath('final-work.music.json')
  await finalWorkDownload.saveAs(finalWorkPath)
  expect(JSON.parse(await readFile(finalWorkPath, 'utf8'))).toEqual(originalWork)
  expect(errors).toEqual([])
})
