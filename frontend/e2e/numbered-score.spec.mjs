import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'

const examplePath = resolve(import.meta.dirname, '../../examples/numbered_score/窗沿的晴光.music.json')

async function readEditorProject(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  return JSON.parse(await readFile(await download.path(), 'utf8'))
}

test('在真实作品编辑器中核对逐小节简谱并打印原创旋律', async ({ page, browser }, testInfo) => {
  test.setTimeout(180_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await expect(page.getByRole('button', { name: '晨光回应', exact: true })).toBeVisible()
  const [originalDownloadBefore] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  const originalBeforePath = testInfo.outputPath('导入后的原作品.music.json')
  await originalDownloadBefore.saveAs(originalBeforePath)
  const originalBefore = JSON.parse(await readFile(originalBeforePath, 'utf8'))

  const editorTrack = page.getByRole('button', { name: '晨光回应', exact: true })
  await editorTrack.click()
  await expect(editorTrack).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('numbered-score-toggle').click()
  const preview = page.getByTestId('numbered-score-preview')
  const track = page.getByTestId('numbered-score-track')
  await expect(track).toHaveValue('1')
  await page.getByTestId('numbered-score-tonic').selectOption('G')
  await page.getByTestId('numbered-score-page-size').selectOption('Letter')
  await expect(preview).toContainText('共 2 小节')
  await expect(preview.locator('svg')).toContainText('晨光回应　·　简谱第 1 页')
  await expect(preview.locator('svg')).toContainText('1 = G 大调　4/4')
  await expect(preview.locator('svg')).toHaveAttribute('width', '816')
  await expect(preview.locator('text[data-pitch]')).toHaveText(['1', '2', '4'])
  await track.selectOption('0')
  await page.getByTestId('numbered-score-tonic').selectOption('D')
  const title = '窗沿的晴光（简谱打印）'
  await page.getByTestId('numbered-score-title').fill(title)
  await page.getByTestId('numbered-score-generate').click()

  await expect(preview).toContainText(title)
  const measureData = await preview.locator('svg').evaluate(svg => {
    const read = element => ({
      kind: element.dataset.kind,
      start: Number(element.dataset.start),
      duration: Number(element.dataset.duration),
      pitch: element.dataset.pitch === undefined ? null : Number(element.dataset.pitch),
      octave: Number(element.dataset.octave ?? 4),
      dotted: element.dataset.dotted === 'true',
      tieStart: element.dataset.tieStart === 'true',
      tieStop: element.dataset.tieStop === 'true',
      text: element.textContent,
      y: Number(element.getAttribute('y')),
    })
    const groups = new Map()
    for (const event of svg.querySelectorAll('text[data-kind]')) {
      const item = read(event)
      const entries = groups.get(item.y) ?? []
      entries.push(item)
      groups.set(item.y, entries)
    }
    return {
      measures: [...groups.values()].map(events => events.sort((a, b) => a.start - b.start)),
      octaveDots: svg.querySelectorAll('circle.octave-dot').length,
      augmentationDots: svg.querySelectorAll('circle.augmentation-dot').length,
      ties: svg.querySelectorAll('path').length,
      barLines: svg.querySelectorAll('line').length,
    }
  })
  assert.equal(measureData.measures.length, 2)
  assert.deepEqual(measureData.measures.map(events => events.reduce((sum, event) => sum + event.duration, 0)), [4, 4])
  assert.deepEqual(measureData.measures.map(events => events.map(event => [event.kind, event.start, event.duration, event.pitch])), [
    [['note', 0, 0.5, 73], ['note', 0.5, 0.5, 48], ['rest', 1, 1, null], ['note', 2, 2, 64]],
    [['note', 0, 2, 64], ['note', 2, 1.5, 66], ['note', 3.5, 0.5, 63]],
  ])
  assert.deepEqual(measureData.measures.map(events => events.map(event => event.text)), [
    ['7', '♭7', '0', '2'], ['2', '3', '♯1'],
  ])
  assert.equal(measureData.measures[0][1].octave, 2)
  assert.equal(measureData.measures[0][3].tieStart, true)
  assert.equal(measureData.measures[1][0].tieStop, true)
  assert.equal(measureData.measures[1][1].dotted, true)
  assert.equal(measureData.octaveDots, 2)
  assert.equal(measureData.augmentationDots, 1)
  assert.ok(measureData.ties >= 2)
  assert.ok(measureData.barLines >= 4)

  for (const format of ['html', 'svg']) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId(`numbered-score-${format}`).click(),
    ])
    expect(download.suggestedFilename()).toBe('窗沿的晴光-简谱打印-简谱.' + format)
    const output = testInfo.outputPath(`原创简谱.${format}`)
    await download.saveAs(output)
    const source = await readFile(output, 'utf8')
    const metadata = await page.evaluate(({ source, format }) => {
      const document = new DOMParser().parseFromString(source, format === 'svg' ? 'image/svg+xml' : 'text/html')
      const root = document.documentElement
      return {
        hasError: Boolean(document.querySelector('parsererror')),
        title: document.querySelector('title')?.textContent,
        pageRule: document.querySelector('style')?.textContent.includes('@page{size:Letter portrait'),
        pageCount: document.querySelectorAll(format === 'svg' ? 'g[aria-label]' : 'section.page').length,
        svgCount: document.querySelectorAll('svg').length,
        track: root.textContent.includes('窗沿的晴光　·　简谱第 1 页'),
        tonic: root.textContent.includes('1 = D 大调　4/4'),
        pageWidth: document.querySelector('svg')?.getAttribute('width'),
        viewBox: document.querySelector('svg')?.getAttribute('viewBox'),
        pitches: Array.from(root.querySelectorAll('text[data-pitch]'), node => Number(node.getAttribute('data-pitch'))),
        notes: Array.from(root.querySelectorAll('text[data-pitch]'), node => node.textContent),
        externalReferences: Array.from(document.querySelectorAll('[src], [href], [data]'))
          .flatMap(node => ['src', 'href', 'data'].map(attribute => node.getAttribute(attribute)))
          .filter(value => value && !value.startsWith('#') && !value.startsWith('data:')),
        externalStyles: Array.from(document.querySelectorAll('style'))
          .some(style => /@import|url\(\s*['"]?(?:https?:|\/\/)/i.test(style.textContent)),
      }
    }, { source, format })
    expect(metadata.hasError).toBe(false)
    expect(metadata.title).toBe(title)
    expect(metadata.pageCount).toBe(1)
    expect(metadata.svgCount).toBe(1)
    expect(metadata.track).toBe(true)
    expect(metadata.tonic).toBe(true)
    expect(metadata.pageWidth).toBe(format === 'html' ? '816' : '216mm')
    expect(metadata.viewBox).toMatch(/^0 0 816 \d+$/)
    expect(metadata.pitches).toEqual([73, 48, 64, 64, 66, 63])
    expect(metadata.notes).toEqual(['7', '♭7', '2', '2', '3', '♯1'])
    expect(metadata.externalReferences).toEqual([])
    expect(metadata.externalStyles).toBe(false)
    if (format === 'html') expect(metadata.pageRule).toBe(true)

    const offlineContext = await browser.newContext({ offline: true })
    try {
      const offlinePage = await offlineContext.newPage()
      const externalRequests = []
      offlinePage.on('request', request => {
        if (/^https?:/.test(request.url())) externalRequests.push(request.url())
      })
      await offlinePage.goto(pathToFileURL(output).href)
      await expect(offlinePage.locator('svg')).toBeVisible()
      await expect(offlinePage.locator('svg')).toContainText(title)
      await expect(offlinePage.locator('text[data-pitch]')).toHaveCount(6)
      expect(externalRequests).toEqual([])
      if (format === 'html') {
        await offlinePage.emulateMedia({ media: 'print' })
        await expect(offlinePage.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
        await offlinePage.screenshot({ path: testInfo.outputPath('离线打印预览.png'), fullPage: true })
        const pdf = await offlinePage.pdf({ path: testInfo.outputPath('原创简谱.pdf'), preferCSSPageSize: true })
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
        const pdfSource = pdf.toString('latin1')
        expect(pdfSource).toMatch(/\/MediaBox \[0 0 612 792\]/)
        expect(pdfSource.match(/\/Type \/Page\b/g)).toHaveLength(1)
      }
    } finally {
      await offlineContext.close()
    }
  }

  // 观察 Chromium 的原生打印事件，同时执行真实的 print()。
  await page.evaluate(() => {
    const originalOpen = window.open.bind(window)
    window.open = (...args) => {
      const popup = originalOpen(...args)
      if (popup) {
        const originalPrint = popup.print.bind(popup)
        popup.print = () => {
          popup.addEventListener('beforeprint', () => { popup.document.documentElement.dataset.printed = 'true' }, { once: true })
          originalPrint()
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
  await expect(popup.locator('svg text[data-pitch]')).toHaveText(['7', '♭7', '2', '2', '3', '♯1'])
  expect(await popup.locator('style').textContent()).toContain('@page{size:Letter portrait')
  await popup.close()

  const [originalDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  const originalOutput = testInfo.outputPath('原作品.music.json')
  await originalDownload.saveAs(originalOutput)
  const originalAfter = JSON.parse(await readFile(originalOutput, 'utf8'))
  assert.deepEqual(originalAfter, originalBefore)

  // 用编辑器实际导出的 MIDI 验证作品详情入口的载入路径。
  const [midiDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const midiOutput = testInfo.outputPath('原作品.mid')
  await midiDownload.saveAs(midiOutput)
  const params = new URLSearchParams({
    midi: `data:audio/midi;base64,${(await readFile(midiOutput)).toString('base64')}`,
    numbered: '1', title: '窗沿的晴光（作品详情）', key: 'D major',
  })
  await page.goto(`/workstation?${params}`)
  await expect(page.getByTestId('numbered-score-toggle')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByTestId('numbered-score-tonic')).toHaveValue('D')
  await expect(preview).toContainText('窗沿的晴光（作品详情）')
  await expect(preview.locator('text[data-pitch]')).toHaveText(['7', '♭7', '2', '2', '3', '♯1'])
  expect(errors).toEqual([])
})

for (const { name, change, message } of [
  {
    name: '重叠音符',
    change: note => { note.start = 7.25 },
    message: '第2小节第4.25拍：与前一个音符重叠。',
  },
  {
    name: '不支持的时值',
    change: note => { note.duration = 0.125 },
    message: '第2小节第4.5拍：该音符时值无法用常见音符或附点时值表示。',
  },
  {
    name: '非节拍线起点',
    change: note => { note.start = 7.4 },
    message: '第2小节第4.4拍：音符起始位置不在 1/32 小节的节拍线上。',
  },
]) {
  test(`在真实编辑器中定位${name}并阻止导出`, async ({ page }) => {
    test.setTimeout(60_000)
    const score = JSON.parse(await readFile(examplePath, 'utf8'))
    change(score.tracks[0].notes.at(-1))
    await page.goto('/#/workstation')
    await page.getByLabel('打开乐谱或版本记录').setInputFiles({
      name: `${name}.music.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(score)),
    })
    await expect(page.getByRole('button', { name: '晨光回应', exact: true })).toBeVisible()
    const originalBefore = await readEditorProject(page)
    await page.getByTestId('numbered-score-toggle').click()
    await page.getByTestId('numbered-score-track').selectOption('0')
    const preview = page.getByTestId('numbered-score-preview')
    await expect(preview.getByRole('alert')).toContainText(message)
    await expect(preview.locator('svg')).toHaveCount(0)
    for (const action of ['html', 'svg', 'print']) {
      await expect(page.getByTestId(`numbered-score-${action}`)).toBeDisabled()
    }
    assert.deepEqual(await readEditorProject(page), originalBefore)
    await page.getByTestId('numbered-score-track').selectOption('1')
    await expect(preview.getByRole('alert')).toHaveCount(0)
    await expect(preview.locator('svg')).toBeVisible()
    for (const action of ['html', 'svg', 'print']) {
      await expect(page.getByTestId(`numbered-score-${action}`)).toBeEnabled()
    }
  })
}
