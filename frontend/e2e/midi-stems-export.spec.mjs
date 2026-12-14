import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/track_mix/after-rain.music.json')

function readVariableLength(bytes, cursor, end) {
  let value = 0
  for (let count = 0; count < 4; count += 1) {
    assert.ok(cursor.offset < end, 'MIDI 变长数值不能超出轨道范围')
    const byte = bytes[cursor.offset++]
    value = (value << 7) | (byte & 0x7f)
    if ((byte & 0x80) === 0) return value
  }
  assert.fail('MIDI 变长数值不能超过四个字节')
}

function inspectMidiStem(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  assert.equal(bytes.readUInt32BE(4), 6, 'MIDI 文件头应为标准六字节头')
  assert.equal(bytes.readUInt16BE(8), 0, '独立声部应为 format-0 MIDI')
  assert.equal(bytes.readUInt16BE(10), 1, '每个独立声部应只含一个轨道')
  const division = bytes.readUInt16BE(12)
  assert.ok(division > 0, 'MIDI division 应为正值')
  assert.equal(bytes.toString('ascii', 14, 18), 'MTrk')
  const trackLength = bytes.readUInt32BE(18)
  const trackStart = 22
  const trackEnd = trackStart + trackLength
  assert.equal(bytes.length, trackEnd, 'MIDI 轨道数据区长度应与文件长度一致')

  const cursor = { offset: trackStart }
  const notes = []
  const activeNotes = new Map()
  let tick = 0
  let runningStatus = 0
  let trackName = ''

  while (cursor.offset < trackEnd) {
    tick += readVariableLength(bytes, cursor, trackEnd)
    assert.ok(cursor.offset < trackEnd, 'MIDI 事件状态字节应位于轨道范围内')
    let status = bytes[cursor.offset]
    if (status & 0x80) {
      cursor.offset += 1
      runningStatus = status < 0xf0 ? status : 0
    } else {
      assert.ok(runningStatus, 'MIDI 运行状态应先有状态字节')
      status = runningStatus
    }

    if (status === 0xff) {
      assert.ok(cursor.offset < trackEnd, 'MIDI 元事件应包含类型字节')
      const type = bytes[cursor.offset++]
      const size = readVariableLength(bytes, cursor, trackEnd)
      assert.ok(cursor.offset + size <= trackEnd, 'MIDI 元事件不能超出轨道范围')
      if (type === 0x03) trackName = new TextDecoder().decode(bytes.subarray(cursor.offset, cursor.offset + size))
      cursor.offset += size
      continue
    }

    if (status === 0xf0 || status === 0xf7) {
      const size = readVariableLength(bytes, cursor, trackEnd)
      assert.ok(cursor.offset + size <= trackEnd, 'MIDI 系统事件不能超出轨道范围')
      cursor.offset += size
      runningStatus = 0
      continue
    }

    const command = status >> 4
    const channel = status & 0x0f
    const oneByte = command === 0xc || command === 0xd
    assert.ok(cursor.offset + (oneByte ? 1 : 2) <= trackEnd, 'MIDI 通道事件不能超出轨道范围')
    const pitch = bytes[cursor.offset++]
    const velocity = oneByte ? 0 : bytes[cursor.offset++]
    const key = `${channel}:${pitch}`
    if (command === 0x9 && velocity > 0) {
      const queue = activeNotes.get(key) ?? []
      queue.push({ tick, pitch, velocity, channel })
      activeNotes.set(key, queue)
    } else if (command === 0x8 || (command === 0x9 && velocity === 0)) {
      const queue = activeNotes.get(key) ?? []
      const note = queue.shift()
      assert.ok(note, `MIDI note-off ${key} 应有对应 note-on`)
      notes.push({ ...note, durationTicks: tick - note.tick })
    }
  }

  assert.equal(trackName.length > 0, true, 'MIDI 轨道应包含名称')
  assert.equal([...activeNotes.values()].flat().length, 0, 'MIDI 每个 note-on 都应有对应 note-off')
  notes.sort((left, right) => left.tick - right.tick || left.pitch - right.pitch)
  return { division, trackName, notes }
}

test('三轨作品可导出独立 MIDI 声部、下载清单并在重新载入后回导', async ({ page }) => {
  test.setTimeout(180_000)
  const example = JSON.parse(await readFile(examplePath, 'utf8'))
  const expectedNames = [
    '雨后小径-旋律一-雨滴.mid',
    '雨后小径-旋律二-远山回声.mid',
    '雨后小径-低音-脚步.mid',
  ]
  const downloadedStems = []

  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await expect(page.getByRole('button', { name: /雨后小径/ }).first()).toBeVisible()
  await page.getByTestId('open-midi-stems-export').click()

  const dialog = page.getByRole('dialog', { name: '导出独立 MIDI 声部' })
  await dialog.getByTestId('midi-stems-export-generate').click()
  const files = page.getByTestId('midi-stem-files')
  await expect(files).toContainText('已生成 3 个独立 MIDI 声部')
  await expect(files.locator('a[data-testid^="midi-stem-"][data-testid$="-download"]')).toHaveCount(3)

  const [manifestDownload] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('midi-stem-manifest-download').click(),
  ])
  expect(manifestDownload.suggestedFilename()).toBe('雨后小径-MIDI声部清单.json')
  const manifest = JSON.parse(await readFile(await manifestDownload.path(), 'utf8'))
  expect(manifest).toEqual({
    title: example.title,
    files: expectedNames.map((file, index) => ({
      track: index + 1,
      trackName: example.tracks[index].name,
      file,
    })),
  })

  for (const [index, expectedName] of expectedNames.entries()) {
    const track = example.tracks[index]
    const link = page.getByTestId(`midi-stem-${index}-download`)
    await expect(link).toHaveAttribute('download', expectedName)
    await expect(files).toContainText(track.name)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      link.click(),
    ])
    expect(download.suggestedFilename()).toBe(expectedName)
    const filePath = await download.path()
    const midi = inspectMidiStem(await readFile(filePath))
    expect(midi.division).toBe(example.ticks_per_beat)
    expect(midi.trackName).toBe(track.name)
    expect(midi.notes).toEqual(track.notes.map(note => ({
      tick: Math.round(note.start * midi.division),
      pitch: note.pitch,
      velocity: note.velocity,
      channel: track.channel,
      durationTicks: Math.round(note.duration * midi.division),
    })))
    downloadedStems.push({ filePath, track })
  }

  for (const { filePath, track } of downloadedStems) {
    await page.reload()
    const [fileChooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
    ])
    await fileChooser.setFiles(filePath)

    const importDialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
    await expect(importDialog.getByRole('radio')).toHaveCount(1)
    await expect(importDialog.getByRole('radio', { name: new RegExp(track.name) })).toBeChecked()
    await importDialog.getByRole('button', { name: '在工作站中编辑选中轨道', exact: true }).click()
    await expect(importDialog).toBeHidden()
    await page.getByRole('button', { name: '保存作品', exact: true }).click()
    await expect(page.getByText('作品已保存到此浏览器', { exact: true })).toBeVisible()

    await page.reload()
    await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
    await expect(page.getByRole('combobox', { name: '旋律轨道', exact: true })).toContainText(track.name)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project') ?? 'null'))
    expect(saved?.score?.tracks).toHaveLength(1)
    expect(saved.score.tracks[0].name).toBe(track.name)
    expect(saved.score.tracks[0].notes.map(({ pitch, start, duration, velocity }) => ({ pitch, start, duration, velocity })))
      .toEqual(track.notes.map(({ pitch, start, duration, velocity }) => ({ pitch, start, duration, velocity })))
  }
})
