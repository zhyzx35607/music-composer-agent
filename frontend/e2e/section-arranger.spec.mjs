import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

test('创建、编辑、移动、试听、恢复并导出三段式编曲', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const runtimeErrors = { console: [], page: [], http5xx: [] }
  const evidence = {
    test: 'section arranger browser workflow',
    status: 'running',
    startedAt: new Date().toISOString(),
    pageUrl: null,
    arrangementOrders: [],
    sourcePitches: {},
    editedPitches: {},
    audioStarts: 0,
    runtimeErrors,
    artifacts: { screenshot: null, midi: null, evidence: null },
  }
  const artifactDir = process.env.SECTION_ARRANGER_ARTIFACT_DIR ??
    process.env.SECTION_ARRANGER_EVIDENCE_DIR ?? process.env.SMOKE_ARTIFACT_DIR ?? process.env.ARTIFACT_DIR
  const evidencePath = artifactDir
    ? join(artifactDir, 'section-arranger-evidence.json')
    : testInfo.outputPath('section-arranger-evidence.json')
  const screenshotPath = process.env.SECTION_ARRANGER_SCREENSHOT_OUTPUT ??
    process.env.SECTION_ARRANGER_SCREENSHOT ?? (artifactDir ? join(artifactDir, 'section-arranger.png') : null)

  page.on('console', message => {
    if (message.type() === 'error') runtimeErrors.console.push(message.text())
  })
  page.on('pageerror', error => runtimeErrors.page.push(error.message))
  page.on('response', response => {
    if (response.status() >= 500) runtimeErrors.http5xx.push(`${response.status()} ${response.url()}`)
  })
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('section-arranger-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('section-arranger-smoke-initialized', 'true')
    }
    window.__sectionAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__sectionAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })

  try {
    await page.goto('/#/workstation')
    await page.getByRole('button', { name: '编曲', exact: true }).click()

    const arrangerPanel = page.getByRole('region', { name: '编排歌曲段落', exact: true })
    const nameInput = arrangerPanel.getByLabel('段落名称', { exact: true })
    const startBarInput = arrangerPanel.getByLabel('起始小节', { exact: true })
    const barCountInput = arrangerPanel.getByLabel('小节数', { exact: true })
    const createSection = async (name, startBar) => {
      await nameInput.fill(name)
      await startBarInput.fill(String(startBar))
      await barCountInput.fill('2')
      await page.getByRole('button', { name: '创建段落', exact: true }).click()
    }

    await createSection('主歌', 1)
    await createSection('副歌', 3)
    await createSection('桥段', 5)

    const instances = page.getByRole('list', { name: '编曲段落实例', exact: true })
    const getOrder = async list => list.getByRole('listitem').evaluateAll(items =>
      items.map(item => item.getAttribute('aria-label')))
    const initialOrder = await getOrder(instances)
    assert.deepEqual(initialOrder, ['主歌段落实例 1', '副歌段落实例 2', '桥段段落实例 3'])
    evidence.arrangementOrders.push({ phase: 'created', order: initialOrder })

    const firstPitchInput = (item, name) => item.getByRole('region', { name: `编辑段落内容：${name}`, exact: true })
      .getByLabel('段落音符音高（Lead音符 1）', { exact: true })
    const readFirstPitch = async (instanceName, sectionName) => {
      const item = instances.getByRole('listitem', { name: instanceName, exact: true })
      await item.getByRole('button', { name: `编辑段落内容：${sectionName}`, exact: true }).click()
      const pitch = await firstPitchInput(item, sectionName).inputValue()
      await item.getByRole('button', { name: `编辑段落内容：${sectionName}`, exact: true }).click()
      return pitch
    }
    evidence.sourcePitches = {
      verse: await readFirstPitch('主歌段落实例 1', '主歌'),
      chorus: await readFirstPitch('副歌段落实例 2', '副歌'),
      bridge: await readFirstPitch('桥段段落实例 3', '桥段'),
    }
    assert.deepEqual(evidence.sourcePitches, { verse: '72', chorus: '77', bridge: '72' })

    await instances.getByRole('listitem', { name: '副歌段落实例 2', exact: true })
      .getByRole('button', { name: '在副歌段落后添加独立副本', exact: true }).click()
    const copiedOrder = await getOrder(instances)
    assert.deepEqual(copiedOrder, [
      '主歌段落实例 1', '副歌段落实例 2', '副歌 副本段落实例 3', '桥段段落实例 4',
    ])
    evidence.arrangementOrders.push({ phase: 'independent-copy-created', order: copiedOrder })

    await instances.getByRole('listitem', { name: '副歌 副本段落实例 3', exact: true })
      .getByRole('button', { name: '将副歌 副本下移', exact: true }).click()
    const movedOrder = await getOrder(instances)
    assert.deepEqual(movedOrder, [
      '主歌段落实例 1', '副歌段落实例 2', '桥段段落实例 3', '副歌 副本段落实例 4',
    ])
    evidence.arrangementOrders.push({ phase: 'independent-copy-moved', order: movedOrder })

    const sourceChorus = instances.getByRole('listitem', { name: '副歌段落实例 2', exact: true })
    await sourceChorus.getByRole('button', { name: '编辑段落内容：副歌', exact: true }).click()
    const sourcePitch = firstPitchInput(sourceChorus, '副歌')
    await expect(sourcePitch).toHaveValue('77')
    await sourcePitch.fill('81')

    const independentChorus = instances.getByRole('listitem', { name: '副歌 副本段落实例 4', exact: true })
    await independentChorus.getByRole('button', { name: '编辑段落内容：副歌 副本', exact: true }).click()
    const independentPitch = firstPitchInput(independentChorus, '副歌 副本')
    await expect(independentPitch).toHaveValue('77')
    await independentPitch.fill('84')

    await sourceChorus.getByRole('button', { name: '编辑段落内容：副歌', exact: true }).click()
    await expect(sourcePitch).toHaveValue('81')
    evidence.editedPitches = { sourceChorus: await sourcePitch.inputValue(), independentCopy: '84' }
    assert.deepEqual(evidence.editedPitches, { sourceChorus: '81', independentCopy: '84' })

    await page.getByRole('button', { name: '播放编曲', exact: true }).click()
    await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.__sectionAudioStarts)).toBeGreaterThan(0)
    evidence.audioStarts = await page.evaluate(() => window.__sectionAudioStarts)
    await page.getByRole('button', { name: '暂停播放', exact: true }).click()

    await page.getByRole('button', { name: '保存作品', exact: true }).click()
    await page.reload()
    await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
    await page.getByRole('button', { name: '编曲', exact: true }).click()

    const restored = page.getByRole('list', { name: '编曲段落实例', exact: true })
    const restoredOrder = await getOrder(restored)
    assert.deepEqual(restoredOrder, movedOrder)
    evidence.arrangementOrders.push({ phase: 'reopened', order: restoredOrder })

    const restoredSource = restored.getByRole('listitem', { name: '副歌段落实例 2', exact: true })
    await restoredSource.getByRole('button', { name: '编辑段落内容：副歌', exact: true }).click()
    await expect(firstPitchInput(restoredSource, '副歌')).toHaveValue('81')
    const restoredCopy = restored.getByRole('listitem', { name: '副歌 副本段落实例 4', exact: true })
    await restoredCopy.getByRole('button', { name: '编辑段落内容：副歌 副本', exact: true }).click()
    await expect(firstPitchInput(restoredCopy, '副歌 副本')).toHaveValue('84')
    evidence.editedPitches = {
      sourceChorus: '81',
      independentCopy: await firstPitchInput(restoredCopy, '副歌 副本').inputValue(),
    }

    await arrangerPanel.scrollIntoViewIfNeeded()
    if (screenshotPath) {
      const output = resolve(screenshotPath)
      await mkdir(dirname(output), { recursive: true })
      await page.screenshot({ path: output, fullPage: true })
      evidence.artifacts.screenshot = output
    }

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      arrangerPanel.getByRole('button', { name: '导出编曲 MIDI', exact: true }).click(),
    ])
    const midiOutput = process.env.SECTION_ARRANGER_MIDI_OUTPUT ??
      (artifactDir ? join(artifactDir, 'section-arranger.mid') : null)
    if (midiOutput) {
      const output = resolve(midiOutput)
      await mkdir(dirname(output), { recursive: true })
      await download.saveAs(output)
      evidence.artifacts.midi = output
    } else {
      evidence.artifacts.midi = await download.path()
    }
    evidence.artifacts.midiSuggestedFilename = download.suggestedFilename()

    assert.deepEqual(runtimeErrors.console, [], 'no browser console errors')
    assert.deepEqual(runtimeErrors.page, [], 'no uncaught page errors')
    assert.deepEqual(runtimeErrors.http5xx, [], 'no HTTP 5xx responses')
    evidence.status = 'passed'
  } catch (error) {
    evidence.status = 'failed'
    evidence.failure = error instanceof Error ? error.message : String(error)
    throw error
  } finally {
    evidence.finishedAt = new Date().toISOString()
    try {
      evidence.pageUrl = page.url()
    } catch {}
    evidence.artifacts.evidence = resolve(evidencePath)
    await mkdir(dirname(evidencePath), { recursive: true })
    await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`)
  }
})
