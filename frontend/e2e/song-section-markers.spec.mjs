import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test('adds, edits, saves, restores, and exports a song section marker', async ({ page }) => {
  test.setTimeout(120_000)

  await page.addInitScript(() => {
    if (!sessionStorage.getItem('song-section-markers-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('song-section-markers-smoke-initialized', 'true')
    }
  })

  await page.goto('/#/workstation')
  const panel = page.getByRole('region', { name: '歌曲段落标记' })
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('heading', { name: '歌曲段落标记', exact: true })).toBeVisible()
  await panel.getByLabel('段落名称').fill('副歌')
  await panel.getByLabel('起始小节').fill('3')
  await panel.getByLabel('结束小节').fill('4')
  await panel.getByRole('button', { name: '添加段落', exact: true }).click()

  const marker = panel.getByTestId('section-marker')
  await expect(marker).toContainText('副歌')
  await expect(marker).toContainText('第 3–4 小节')
  const jumpButton = marker.getByRole('button', { name: '跳转到副歌', exact: true })
  await expect(jumpButton).not.toHaveAttribute('aria-current', 'location')
  await jumpButton.click()
  await expect(jumpButton).toHaveAttribute('aria-current', 'location')

  await marker.getByRole('button', { name: '重命名副歌', exact: true }).click()
  await marker.getByLabel('编辑段落名称：副歌').fill('最终副歌')
  await marker.getByLabel('编辑起始小节：副歌').fill('5')
  await marker.getByLabel('编辑结束小节：副歌').fill('6')
  await marker.getByRole('button', { name: '保存副歌修改', exact: true }).click()
  await expect(marker).toContainText('最终副歌')
  await expect(marker).toContainText('第 5–6 小节')

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  await expect(page.getByText('作品已保存到此浏览器', { exact: true })).toBeVisible()
  await marker.getByRole('button', { name: '删除最终副歌', exact: true }).click()
  await expect(panel.getByText('还没有段落标记', { exact: true })).toBeVisible()

  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  const restoredMarker = panel.getByTestId('section-marker')
  await expect(restoredMarker).toContainText('最终副歌')
  await expect(restoredMarker).toContainText('第 5–6 小节')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: '导出段落清单', exact: true }).click(),
  ])
  const exportedSections = await readFile(await download.path(), 'utf8')
  assert.match(exportedSections, /最终副歌/)
  assert.ok(exportedSections.includes('最终副歌\t16\t24\t5.1\t7.1'),
    'the export should contain the exact start/end beat offsets and one-based measure.beat positions')

  const [jsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  const exportedScore = JSON.parse(await readFile(await jsonDownload.path(), 'utf8'))
  assert.deepEqual(exportedScore.section_markers.map(({ name, startBeat, endBeat }) => ({ name, startBeat, endBeat })), [
    { name: '最终副歌', startBeat: 16, endBeat: 24 },
  ], 'the score JSON export should include section markers')
})
