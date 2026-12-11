import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/quantize_preview/轻微偏拍旋律.music.json')

function readVariable(bytes, cursor) {
  let value = 0
  let byte
  do {
    byte = bytes[cursor.value++]
    value = (value << 7) | (byte & 0x7f)
  } while (byte & 0x80)
  return value
}

function readMidiNotes(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const trackCount = bytes.readUInt16BE(10)
  const division = bytes.readUInt16BE(12)
  const tracks = []
  let offset = 14

  for (let index = 0; index < trackCount; index++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + bytes.readUInt32BE(offset + 4)
    const cursor = { value: offset + 8 }
    let tick = 0
    let runningStatus = 0
    let name = ''
    const events = []
    const pending = new Map()
    const notes = []

    while (cursor.value < end) {
      tick += readVariable(bytes, cursor)
      let status = bytes[cursor.value]
      if (status & 0x80) {
        cursor.value++
        if (status < 0xf0) runningStatus = status
      } else {
        status = runningStatus
      }

      if (status === 0xff) {
        const type = bytes[cursor.value++]
        const length = readVariable(bytes, cursor)
        const data = bytes.subarray(cursor.value, cursor.value + length)
        if (type === 3) name = new TextDecoder().decode(data)
        cursor.value += length
        continue
      }

      const command = status >> 4
      const channel = status & 0x0f
      const pitch = bytes[cursor.value++]
      const velocity = command === 0xc || command === 0xd ? 0 : bytes[cursor.value++]
      if (command === 0x8 || (command === 0x9 && velocity === 0)) events.push({ tick, channel, pitch, velocity: 0 })
      else if (command === 0x9) events.push({ tick, channel, pitch, velocity })
    }

    for (const event of events) {
      const key = `${event.channel}:${event.pitch}`
      if (event.velocity) {
        const queue = pending.get(key) ?? []
        queue.push(event)
        pending.set(key, queue)
      } else {
        const start = pending.get(key)?.shift()
        if (start) notes.push({
          pitch: event.pitch,
          start: start.tick / division,
          duration: (event.tick - start.tick) / division,
          velocity: start.velocity,
        })
      }
    }
    tracks.push({ name, notes: notes.sort((a, b) => a.start - b.start) })
    offset = end
  }

  return tracks.filter(track => track.notes.length)
}

async function exportMidi(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  return readMidiNotes(await readFile(await download.path()))
}

function expectNotes(actual, source, grid) {
  expect(actual).toHaveLength(source.length)
  source.forEach((note, index) => {
    expect(actual[index].pitch).toBe(note.pitch)
    expect(actual[index].velocity).toBe(note.velocity)
    expect(Math.abs(actual[index].duration - note.duration)).toBeLessThanOrEqual(1 / 480)
    const start = grid ? Math.floor(note.start / grid + 0.5) * grid : note.start
    expect(Math.abs(actual[index].start - start)).toBeLessThanOrEqual(1 / 480)
  })
}

test('工作站试听、取消并保存对齐结果后只修改所选音轨', async ({ page }) => {
  test.setTimeout(120_000)
  const example = JSON.parse(await readFile(examplePath, 'utf8'))
  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await expect(page.getByTestId('quantize-open')).toBeEnabled()

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  await page.getByTestId('quantize-open').click()
  const grid = page.getByTestId('quantize-grid')
  await expect(grid).toHaveValue('0.5')
  await expect(grid.locator('option')).toHaveText(['八分音符', '十六分音符'])
  await expect(page.getByTestId('quantize-moved-count')).toContainText('15 个音符')
  await page.getByTestId('quantize-preview-original').click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  await page.getByTestId('quantize-preview-aligned').click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  await grid.selectOption('0.25')
  await expect(grid).toHaveValue('0.25')
  await expect(page.getByTestId('quantize-moved-count')).toContainText('15 个音符')
  await page.getByTestId('quantize-cancel').click()
  const cancelled = await exportMidi(page)
  expect(cancelled.map(track => track.name)).toEqual(example.tracks.map(track => track.name))
  example.tracks.forEach((track, index) => expectNotes(cancelled[index].notes, track.notes))

  await page.getByTestId('quantize-open').click()
  await page.getByTestId('quantize-grid').selectOption('0.25')
  await page.getByTestId('quantize-apply').click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  const saved = await exportMidi(page)
  expect(saved.map(track => track.name)).toEqual(example.tracks.map(track => track.name))
  expectNotes(saved[0].notes, example.tracks[0].notes, 0.25)
  expectNotes(saved[1].notes, example.tracks[1].notes)
})
