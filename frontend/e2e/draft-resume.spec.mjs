import { expect, test } from '@playwright/test'

test('命名草稿可恢复、删除且不影响作品控制', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear())
  await page.goto('/#/workstation')

  const emptyState = page.getByText('暂无草稿。保存草稿后，可在这里重新打开或删除。', { exact: true })
  await expect(emptyState).toBeVisible()

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const reopenProject = page.getByRole('button', { name: '重新打开作品', exact: true })
  await expect(reopenProject).toBeEnabled()

  const draftTitle = `自动化草稿-${Date.now()}`
  await page.getByRole('textbox', { name: '草稿名称', exact: true }).fill(draftTitle)
  await page.getByRole('button', { name: '另存为草稿', exact: true }).click()
  await expect(page.getByText(draftTitle, { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '重新打开', exact: true }).click()
  await expect(reopenProject).toBeEnabled()
  await expect(page.getByRole('button', { name: '保存作品', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: '导出 MIDI', exact: true })).toBeEnabled()

  await page.getByRole('button', { name: `删除草稿 ${draftTitle}`, exact: true }).click()
  await expect(page.getByText(draftTitle, { exact: true })).toHaveCount(0)
  await expect(emptyState).toBeVisible()
})
