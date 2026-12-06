import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/piano_roll/short-melody.mid')

function variableLength(bytes, cursor) {
  let value = 0
  let byte
  do {
    byte = bytes[cursor.offset++]
    value = (value << 7) | (byte & 0x7f)
  } while (byte & 0x80)
  return value
}

function inspectMidi(bytes) {
  const read16 = offset => bytes.readUInt16BE(offset)
  const read32 = offset => bytes.readUInt32BE(offset)
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const division = read16(12)
  const tracks = []
  let bpm
  let offset = 8 + read32(4)
  for (let index = 0; index < read16(10); index++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + read32(offset + 4)
    const cursor = { offset: offset + 8 }
    const notes = []
    let tick = 0
    let running = 0
    let name = ''
    while (cursor.offset < end) {
      tick += variableLength(bytes, cursor)
      let status = bytes[cursor.offset]
      if (status & 0x80) {
        cursor.offset++
        running = status < 0xf0 ? status : 0
      } else status = running
      if (status === 0xff) {
        const type = bytes[cursor.offset++]
        const length = variableLength(bytes, cursor)
        const payload = bytes.subarray(cursor.offset, cursor.offset + length)
        cursor.offset += length
        if (type === 3) name = payload.toString('utf8')
        if (type === 0x51 && tick === 0) bpm = Math.round(60_000_000 / payload.readUIntBE(0, 3))
        if (type === 0x2f) break
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        cursor.offset += variableLength(bytes, cursor)
        continue
      }
      const command = status >> 4
      const channel = status & 15
      const pitch = bytes[cursor.offset++]
      const velocity = command === 0xc || command === 0xd ? 0 : bytes[cursor.offset++]
      if (command === 0x9 && velocity > 0) notes.push({ tick, pitch, velocity, channel })
    }
    tracks.push({ name, notes })
    offset = end
  }
  return { bpm, division, tracks }
}

test('previews, saves, mutes, reopens, and exports a bar-ranged drum accompaniment', async ({ page }) => {
  test.setTimeout(60_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('drum-accompaniment-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('drum-accompaniment-smoke-initialized', 'true')
    }
    window.__drumSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__drumSources++
      return Reflect.apply(start, this, args)
    }
  })
  await page.goto('/#/workstation')
  await page.getByLabel('Upload melody MIDI').setInputFiles(examplePath)
  await expect(page.getByRole('button', { name: 'Morning Sketch - Melody', exact: true })).toBeVisible()
  const [baselineDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const baseline = inspectMidi(await readFile(await baselineDownload.path()))
  const panel = page.getByRole('region', { name: '鼓组伴奏' })
  await expect(panel).toBeVisible()
  await page.getByLabel('鼓组类型').selectOption('pop')
  await page.getByLabel('鼓组速度 BPM').fill('110')
  await page.getByLabel('鼓组起始小节').fill('2')
  await page.getByLabel('鼓组结束小节').fill('3')
  let scheduled = await page.evaluate(() => window.__drumSources)
  await page.getByRole('button', { name: '试听鼓型' }).click()
  await expect.poll(() => page.evaluate(() => window.__drumSources)).toBeGreaterThan(scheduled)
  await page.getByRole('button', { name: '保存鼓轨' }).click()
  await page.getByRole('button', { name: '保存作品' }).click()
  let project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  const leadNotes = project.score.tracks.find(track => track.name === 'Morning Sketch - Melody').notes
  const pop = project.score.tracks.find(track => track.name === '鼓组伴奏')
  assert.ok(pop?.is_drum)
  assert.deepEqual(new Set(pop.notes.map(note => note.pitch)), new Set([36, 38, 42]))
  assert.ok(pop.notes.every(note => note.start >= 4 && note.start < 12), 'pop hits should stay in bars 2–3')
  assert.ok(pop.notes.some(note => note.start >= 4 && note.start < 8), 'pop should sound in bar 2')
  assert.ok(pop.notes.some(note => note.start >= 8 && note.start < 12), 'pop should sound in bar 3')

  await page.getByLabel('鼓组类型').selectOption('rock')
  scheduled = await page.evaluate(() => window.__drumSources)
  await page.getByRole('button', { name: '试听鼓型' }).click()
  await expect.poll(() => page.evaluate(() => window.__drumSources)).toBeGreaterThan(scheduled)
  await page.getByRole('button', { name: '保存鼓轨' }).click()
  await page.getByRole('button', { name: '保存作品' }).click()
  await page.getByRole('button', { name: '单独静音鼓轨' }).click()
  await page.getByRole('button', { name: '保存作品' }).click()
  project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  assert.equal(project.score.drum_accompaniment.pattern, 'rock')
  assert.equal(project.score.drum_accompaniment.bpm, 110)
  assert.equal(project.score.drum_accompaniment.startBar, 2)
  assert.equal(project.score.drum_accompaniment.endBar, 3)
  assert.equal(project.score.drum_accompaniment.muted, true)
  const savedLeadNotes = project.score.tracks.find(track => track.name === 'Morning Sketch - Melody').notes
  assert.deepEqual(savedLeadNotes, leadNotes, 'adding drums must leave the melody notes unchanged')
  const rock = project.score.tracks.find(track => track.name === '鼓组伴奏')
  assert.ok(rock.notes.some(note => note.pitch === 49), 'rock should add a crash on its first bar')
  assert.ok(rock.notes.every(note => note.start >= 4 && note.start < 12), 'rock hits should stay in bars 2–3')
  assert.ok(rock.notes.some(note => note.start >= 4 && note.start < 8), 'rock should sound in bar 2')
  assert.ok(rock.notes.some(note => note.start >= 8 && note.start < 12), 'rock should sound in bar 3')

  await page.reload()
  await page.getByRole('button', { name: '重新打开作品' }).click()
  await expect(page.getByLabel('鼓组类型')).toHaveValue('rock')
  await expect(page.getByLabel('鼓组速度 BPM')).toHaveValue('110')
  await expect(page.getByRole('button', { name: '取消鼓轨静音' })).toBeVisible()
  const [midiDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const exported = inspectMidi(await readFile(await midiDownload.path()))
  const exportedLead = exported.tracks.find(track => track.name === 'Morning Sketch - Melody')
  const exportedDrums = exported.tracks.find(track => track.name === '鼓组伴奏')
  assert.ok(exportedDrums?.notes.length)
  assert.ok(exportedDrums.notes.every(note => note.channel === 9 && note.tick >= 4 * exported.division && note.tick < 12 * exported.division))
  assert.equal(exported.bpm, 110)
  assert.deepEqual(exportedLead.notes, baseline.tracks.find(track => track.name === 'Morning Sketch - Melody').notes,
    'MIDI export must preserve all original melody note events')
  if (process.env.DRUM_ACCOMPANIMENT_MIDI_OUTPUT) await midiDownload.saveAs(process.env.DRUM_ACCOMPANIMENT_MIDI_OUTPUT)
})
