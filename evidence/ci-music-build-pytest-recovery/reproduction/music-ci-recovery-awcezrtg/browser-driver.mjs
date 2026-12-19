
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { chromium, expect } = require('@playwright/test')
const executablePath = existsSync(chromium.executablePath()) ? chromium.executablePath() : config.chromium
assert.ok(executablePath && existsSync(executablePath), 'No installed Playwright Chromium or system Chromium was found; install no browser as part of this smoke test')
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = await context.newPage()
page.setDefaultTimeout(20000)
const evidence = {
  console_errors: [], page_errors: [], server_errors: [],
  import_completed: false, tempo_ratios: [], downloads: [], screenshots: [],
  deselected_music_track_before_practice_export: false,
}

function clean(value) {
  return String(value)
    .replaceAll(config.frontend, '<frontend>')
    .replaceAll(config.fixture, '<fixture>')
    .replaceAll(config.artifacts, '<artifacts>')
    .replaceAll(config.url, '<workstation>')
}

page.on('console', message => {
  if (message.type() === 'error') evidence.console_errors.push(clean(message.text()))
})
page.on('pageerror', error => evidence.page_errors.push(clean(error.message)))
page.on('response', response => {
  if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: clean(response.url()) })
})

async function downloadPractice(dialog, percent, artifactName) {
  const ratioInput = dialog.getByTestId('practice-tempo-ratio')
  await ratioInput.fill(String(percent))
  await expect(ratioInput).toHaveValue(String(percent))
  const pending = page.waitForEvent('download')
  await dialog.getByTestId('practice-tempo-download').click()
  const file = await pending
  assert.ok(file.suggestedFilename().toLowerCase().endsWith('.mid'), 'Export did not suggest a MIDI filename')
  const destination = join(config.artifacts, artifactName)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.tempo_ratios.push(percent)
  evidence.downloads.push({ percent, filename: file.suggestedFilename(), artifact: artifactName })
  await page.screenshot({ path: join(config.artifacts, `practice-${percent}-percent.png`), fullPage: true })
  evidence.screenshots.push(`practice-${percent}-percent.png`)
}

try {
  await page.addInitScript(() => localStorage.clear())
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(config.fixture)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('selected-track-midi-panel')).toBeVisible()
  await expect(dialog.getByTestId('practice-tempo-ratio')).toBeVisible()
  evidence.import_completed = true
  await page.screenshot({ path: join(config.artifacts, 'imported-midi.png'), fullPage: true })
  evidence.screenshots.push('imported-midi.png')

  await downloadPractice(dialog, 50, 'practice-50-percent.mid')
  await downloadPractice(dialog, 100, 'practice-100-percent.mid')

  const bassSelection = dialog.getByTestId('selected-track-midi-track-2')
  await expect(bassSelection).toBeChecked()
  await bassSelection.uncheck()
  await expect(bassSelection).not.toBeChecked()
  evidence.deselected_music_track_before_practice_export = true
  await downloadPractice(dialog, 125, 'practice-125-percent-with-bass-filtered.mid')

  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  evidence.result = 'passed'
} catch (error) {
  evidence.result = 'failed'
  evidence.error = clean(error.stack ?? String(error))
  await page.screenshot({ path: join(config.artifacts, 'failure.png'), fullPage: true }).catch(() => {})
  await writeFile(join(config.artifacts, 'failure.html'), await page.content()).catch(() => {})
  throw error
} finally {
  try {
    await writeFile(join(config.artifacts, 'browser-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  } finally {
    try {
      await context.tracing.stop({ path: join(config.artifacts, 'trace.zip') })
    } finally {
      await browser.close()
    }
  }
}
