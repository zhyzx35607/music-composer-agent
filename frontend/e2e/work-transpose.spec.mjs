import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/track_mix/after-rain.music.json')

function readVariableLength(bytes, cursor) {
  let value = 0
  let byte
  do {
    byte = bytes[cursor.offset++]
    value = (value << 7) | (byte & 0x7f)
  } while (byte & 0x80)
  return value
}

function inspectMidi(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const trackCount = bytes.readUInt16BE(10)
  let offset = 8 + bytes.readUInt32BE(4)
  const tracks = []

  for (let index = 0; index < trackCount; index++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + bytes.readUInt32BE(offset + 4)
    const cursor = { offset: offset + 8 }
    let runningStatus = 0
    let name = ''
    const pitches = []

    while (cursor.offset < end) {
      readVariableLength(bytes, cursor)
      let status = bytes[cursor.offset]
      if (status & 0x80) {
        cursor.offset++
        runningStatus = status < 0xf0 ? status : 0
      } else status = runningStatus

      if (status === 0xff) {
        const type = bytes[cursor.offset++]
        const length = readVariableLength(bytes, cursor)
        const payload = bytes.subarray(cursor.offset, cursor.offset + length)
        cursor.offset += length
        if (type === 3) name = payload.toString('utf8')
        if (type === 0x2f) break
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        cursor.offset += readVariableLength(bytes, cursor)
        continue
      }

      const command = status >> 4
      const pitch = bytes[cursor.offset++]
      const velocity = command === 0xc || command === 0xd ? 0 : bytes[cursor.offset++]
      if (command === 9 && velocity > 0) pitches.push(pitch)
    }

    tracks.push({ name, pitches: pitches.sort((left, right) => left - right) })
    offset = end
  }

  return tracks
}

function scorePitches(score, trackName) {
  const track = score.tracks.find(value => value.name === trackName)
  assert.ok(track?.notes.length, `${trackName} must contain notes`)
  return track.notes.map(note => note.pitch).sort((left, right) => left - right)
}

async function auditionTranspose(page) {
  const scheduledBefore = await page.evaluate(() => window.__transposeAudioStarts)
  await page.getByRole('button', { name: '试听转调结果', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__transposeAudioStarts)).toBeGreaterThan(scheduledBefore)
}

test('整部作品升半音与目标调转调可试听、撤销、保存、重开并导出 MIDI', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('work-transpose-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('work-transpose-smoke-initialized', 'true')
    }
    window.__transposeAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__transposeAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  await page.getByRole('button', { name: '重新生成轨道', exact: true }).click()
  await expect(page.getByRole('button', { name: '独奏 钢琴和弦伴奏', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const melodyName = '旋律一 · 雨滴'
  const chordName = '钢琴和弦伴奏'
  assert.ok(scorePitches(original, melodyName).length)
  assert.ok(scorePitches(original, chordName).length)

  const panel = page.getByTestId('work-transpose-panel')
  await expect(panel).toBeVisible()
  await panel.getByLabel('转调范围').selectOption('all')
  await panel.getByLabel('转调方式').selectOption({ label: '按半音调整' })
  const keySummary = panel.getByTestId('transpose-key-summary')

  await panel.getByLabel('转调半音数').fill('0')
  await panel.getByRole('button', { name: '升高一个半音', exact: true }).click()
  await expect(panel.getByLabel('转调半音数')).toHaveValue('1')
  await expect(keySummary).toContainText('原调：C 大调')
  await expect(keySummary).toContainText('目标调：降 D 大调')
  await auditionTranspose(page)
  await panel.getByRole('button', { name: '撤销预览', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const unchanged = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  expect(unchanged).toEqual(original)

  await auditionTranspose(page)
  await panel.getByRole('button', { name: '确认并应用转调', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const raised = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  expect(raised.key).toBe('Db major')
  for (const track of original.tracks) {
    const expected = scorePitches(original, track.name).map(pitch => pitch + 1).sort((left, right) => left - right)
    expect(scorePitches(raised, track.name)).toEqual(expected)
  }

  await panel.getByLabel('转调方式').selectOption({ label: '转到目标调' })
  await panel.getByLabel('目标调').selectOption({ label: 'D 大调' })
  await expect(keySummary).toContainText('原调：降 D 大调')
  await expect(keySummary).toContainText('目标调：D 大调')
  await auditionTranspose(page)
  await panel.getByRole('button', { name: '确认并应用转调', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  expect(saved.score.key).toBe('D major')
  expect(saved.score.chord_progression).toEqual(original.chord_progression.map(chord => {
    const roots = { C: 'D', A: 'B', F: 'G', G: 'A' }
    return chord.replace(/^([A-G])/, root => roots[root])
  }))
  for (const track of original.tracks) {
    const expected = scorePitches(original, track.name).map(pitch => pitch + 2).sort((left, right) => left - right)
    expect(scorePitches(saved.score, track.name)).toEqual(expected)
  }

  await page.reload()
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  const reopened = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  expect(reopened.score.key).toBe('D major')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const exportedTracks = inspectMidi(await readFile(await download.path()))
  for (const track of reopened.score.tracks) {
    const exported = exportedTracks.find(value => value.name === track.name)
    assert.ok(exported, `${track.name} must be included in the MIDI export`)
    expect(exported.pitches).toEqual(scorePitches(reopened.score, track.name))
  }
})
