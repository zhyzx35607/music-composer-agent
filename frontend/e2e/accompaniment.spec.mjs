import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const examplePath = resolve(import.meta.dirname, '../../examples/track_mix/after-rain.music.json')
const midiExamplePath = resolve(import.meta.dirname, '../../examples/range_transpose/after-rain.mid')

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
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const division = bytes.readUInt16BE(12)
  const trackCount = bytes.readUInt16BE(10)
  const tracks = []
  let offset = 8 + bytes.readUInt32BE(4)
  for (let index = 0; index < trackCount; index++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + bytes.readUInt32BE(offset + 4)
    const cursor = { offset: offset + 8 }
    const active = new Map()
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
      if (command !== 8 && command !== 9) continue
      const key = `${channel}:${pitch}`
      const queue = active.get(key) ?? []
      if (command === 9 && velocity > 0) queue.push({ tick, pitch, velocity, channel })
      else {
        const started = queue.shift()
        if (started) notes.push({ ...started, duration: tick - started.tick })
      }
      active.set(key, queue)
    }
    notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
    tracks.push({ name, notes })
    offset = end
  }
  return { division, tracks }
}

const midiNotes = track => track.notes.map(({ tick, pitch, velocity, duration, channel }) => ({ tick, pitch, velocity, duration, channel }))
const expectedNotes = (track, division) => track.notes.map(note => ({
  tick: Math.round(note.start * division), pitch: note.pitch, velocity: note.velocity,
  duration: Math.max(1, Math.round(note.duration * division)), channel: track.channel,
})).sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)

test('按小节生成柱式与分解和弦，试听、保存重开并导出多轨 MIDI', async ({ page }) => {
  test.setTimeout(120_000)
  const browserErrors = []
  page.on('console', message => {
    if (message.type() === 'error') browserErrors.push(`console.error: ${message.text()}`)
  })
  page.on('pageerror', error => browserErrors.push(`pageerror: ${error.message}`))
  page.on('response', response => {
    if (response.status() >= 500) browserErrors.push(`HTTP ${response.status()}: ${response.url()}`)
  })
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('chord-accompaniment-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('chord-accompaniment-smoke-initialized', 'true')
    }
    window.__chordAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__chordAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  const melodyName = '旋律一 · 雨滴'
  await expect(page.getByRole('button', { name: `为旋律「${melodyName}」生成和弦伴奏` })).toBeVisible()
  await page.getByRole('button', { name: `为旋律「${melodyName}」生成和弦伴奏` }).click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const originalLead = original.tracks.find(track => track.name === melodyName)
  const originalMelodies = original.tracks.filter(track => track.role === 'melody')
  const originalBass = original.tracks.find(track => track.name === '低音 · 脚步')
  assert.ok(originalLead?.notes.length)
  assert.ok(originalBass?.notes.length)
  assert.equal(original.total_beats, 16, 'the repository example melody has four bars in 4/4')

  const panel = page.getByRole('region', { name: '和弦伴奏' })
  await expect(panel).toBeVisible()
  await panel.getByLabel('和弦伴奏调性').selectOption('D major')
  const progression = ['D', 'A', 'Bm', 'G']
  for (let index = 0; index < progression.length; index++) {
    await expect(panel.getByLabel(`第 ${index + 1} 小节和弦`)).toHaveValue(progression[index])
  }
  const loopToggle = page.getByTestId('bar-loop-toggle')
  await loopToggle.click()
  await expect(loopToggle).toHaveAttribute('aria-pressed', 'true')

  let scheduled = await page.evaluate(() => window.__chordAudioStarts)
  await panel.getByRole('button', { name: '生成并试听' }).click()
  await expect(page.getByRole('button', { name: '钢琴和弦伴奏', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__chordAudioStarts)).toBeGreaterThan(scheduled)
  await page.getByRole('button', { name: '暂停播放' }).click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  let project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  const block = project.score.tracks.find(track => track.name === '钢琴和弦伴奏')
  assert.equal(block.notes.length, 12)
  assert.deepEqual(block.notes.filter(note => note.start === 0).map(note => note.pitch), [62, 66, 69])
  assert.deepEqual(new Set(block.notes.map(note => note.start)), new Set([0, 4, 8, 12]))
  const [blockDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出伴奏 MIDI', exact: true }).click(),
  ])
  const blockExport = inspectMidi(await readFile(await blockDownload.path()))
  assert.deepEqual(blockExport.tracks.map(track => track.name), [original.title, '低音 · 脚步', '钢琴和弦伴奏'])
  for (const melody of originalMelodies) {
    assert.ok(!blockExport.tracks.some(track => track.name === melody.name), `${melody.name} is excluded from accompaniment MIDI`)
  }
  assert.deepEqual(midiNotes(blockExport.tracks.find(track => track.name === originalBass.name)), expectedNotes(originalBass, blockExport.division))
  assert.deepEqual(midiNotes(blockExport.tracks.find(track => track.name === '钢琴和弦伴奏')), expectedNotes(block, blockExport.division))
  if (process.env.CHORD_BLOCK_MIDI_OUTPUT) await blockDownload.saveAs(process.env.CHORD_BLOCK_MIDI_OUTPUT)

  await panel.getByLabel('分解和弦').check()
  progression[3] = 'Dm'
  await panel.getByLabel('第 4 小节和弦').fill(progression[3])
  scheduled = await page.evaluate(() => window.__chordAudioStarts)
  await panel.getByRole('button', { name: '生成并试听' }).click()
  await expect.poll(() => page.evaluate(() => window.__chordAudioStarts)).toBeGreaterThan(scheduled)
  await page.getByRole('button', { name: '暂停播放' }).click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  let broken = project.score.tracks.filter(track => track.name === '钢琴和弦伴奏')
  assert.equal(broken.length, 1, 'regeneration updates the one generated track')
  assert.equal(broken[0].notes.length, 32)
  assert.deepEqual(broken[0].notes.slice(0, 8).map(note => note.start), [0, .5, 1, 1.5, 2, 2.5, 3, 3.5])
  assert.deepEqual(broken[0].notes.slice(-8).map(note => note.pitch), [62, 65, 69, 65, 69, 65, 62, 65],
    'changing the fourth-bar chord regenerates the accompaniment notes')
  assert.deepEqual(project.chord_accompaniment, { key: 'D major', chords: progression, style: 'broken', octave: 4 })

  const melodyTrackButton = page.getByRole('button', { name: melodyName, exact: true })
  const accompanimentTrackButton = page.getByRole('button', { name: '钢琴和弦伴奏', exact: true })
  await melodyTrackButton.click()
  await expect(melodyTrackButton).toHaveAttribute('aria-pressed', 'true')
  await accompanimentTrackButton.click()
  await expect(accompanimentTrackButton).toHaveAttribute('aria-pressed', 'true')

  const roll = page.getByLabel('所选轨道钢琴卷帘')
  const editedNoteIndex = 16
  const notesBeforeEdit = structuredClone(broken[0].notes)
  const editedNote = notesBeforeEdit[editedNoteIndex]
  const clickPoint = await roll.evaluate((canvas, note) => {
    canvas.scrollIntoView({ behavior: 'instant', block: 'start', inline: 'nearest' })
    for (let element = canvas.parentElement; element; element = element.parentElement) {
      if (element.scrollWidth > element.clientWidth) element.scrollLeft = 0
    }
    const bounds = canvas.getBoundingClientRect()
    const notes = JSON.parse(localStorage.getItem('composer-v2.project')).score.tracks
      .find(track => track.name === '钢琴和弦伴奏').notes
    const maxPitch = Math.max(84, ...notes.map(item => item.pitch))
    const position = {
      x: 58 + (note.start + note.duration / 2) * 30,
      y: 30 + (maxPitch - note.pitch) * 18 + 9,
    }
    const x = bounds.left + position.x
    const y = bounds.top + position.y
    const hit = document.elementFromPoint(x, y)
    return {
      x,
      y,
      position,
      bounds: { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height },
      viewport: { width: innerWidth, height: innerHeight },
      hitCanvas: hit === canvas,
      hitElement: hit?.tagName ?? null,
      hitLabel: hit?.getAttribute('aria-label') ?? null,
    }
  }, editedNote)
  assert.equal(clickPoint.hitCanvas, true,
    `the generated note click lands on the visible piano-roll canvas: ${JSON.stringify(clickPoint)}`)
  await roll.click({ position: clickPoint.position })
  await expect(page.getByLabel('音符时值')).toBeVisible()
  await roll.press('ArrowRight')
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  broken = project.score.tracks.filter(track => track.name === '钢琴和弦伴奏')
  assert.equal(broken[0].notes.length, 32, 'editing a generated chord does not add or remove notes')
  assert.equal(broken[0].notes[editedNoteIndex].pitch, 71)
  assert.equal(broken[0].notes[editedNoteIndex].start, 8.25,
    'a generated chord note remains editable in the piano roll')
  assert.deepEqual(broken[0].notes, notesBeforeEdit.map((note, index) => index === editedNoteIndex
    ? { ...note, start: note.start + .25 }
    : note), 'editing one generated note leaves every other chord note intact')
  assert.deepEqual(project.score.tracks.find(track => track.name === melodyName).notes, originalLead.notes)
  const originalOtherTracks = original.tracks.filter(track => track.name !== melodyName)
  for (const track of originalOtherTracks) {
    assert.deepEqual(project.score.tracks.find(value => value.name === track.name).notes, track.notes)
  }

  await page.getByRole('button', { name: '静音 钢琴和弦伴奏' }).click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const savedChordNotes = structuredClone(broken[0].notes)
  await page.reload()
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await expect(panel.getByLabel('和弦伴奏调性')).toHaveValue('D major')
  await expect(panel.getByLabel('第 4 小节和弦')).toHaveValue('Dm')
  await expect(panel.getByLabel('分解和弦')).toBeChecked()
  await expect(page.getByRole('button', { name: '取消静音 钢琴和弦伴奏' })).toBeVisible()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const reopened = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  assert.deepEqual(reopened.score.tracks.find(track => track.name === '钢琴和弦伴奏').notes, savedChordNotes,
    'the edited chord and generated notes survive saving and reopening')

  await page.getByRole('button', { name: '取消静音 钢琴和弦伴奏' }).click()
  const fullMode = page.getByTestId('playback-mode-full')
  const accompanimentMode = page.getByTestId('playback-mode-accompaniment')
  await expect(fullMode).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  const playbackLoop = page.getByTestId('bar-loop-toggle')
  if (await playbackLoop.getAttribute('aria-pressed') !== 'true') await playbackLoop.click()
  await expect(playbackLoop).toHaveAttribute('aria-pressed', 'true')
  scheduled = await page.evaluate(() => window.__chordAudioStarts)
  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__chordAudioStarts)).toBeGreaterThan(scheduled)

  scheduled = await page.evaluate(() => window.__chordAudioStarts)
  await accompanimentMode.click()
  await expect(accompanimentMode).toHaveAttribute('aria-pressed', 'true')
  await expect(fullMode).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__chordAudioStarts)).toBeGreaterThan(scheduled)

  scheduled = await page.evaluate(() => window.__chordAudioStarts)
  await fullMode.click()
  await expect(fullMode).toHaveAttribute('aria-pressed', 'true')
  await expect(accompanimentMode).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__chordAudioStarts)).toBeGreaterThan(scheduled)
  await page.getByRole('button', { name: '暂停播放' }).click()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const exported = inspectMidi(await readFile(await download.path()))
  assert.equal(exported.division, 480)
  const chordTrack = exported.tracks.find(track => track.name === '钢琴和弦伴奏')
  const melodyTrack = exported.tracks.find(track => track.name === melodyName)
  assert.ok(chordTrack?.notes.length)
  assert.equal(chordTrack.notes.length, 32)
  assert.deepEqual(midiNotes(chordTrack), expectedNotes(reopened.score.tracks.find(track => track.name === '钢琴和弦伴奏'), exported.division))
  assert.deepEqual(midiNotes(melodyTrack), expectedNotes(originalLead, exported.division), 'the original melody remains intact')
  for (const track of originalOtherTracks) {
    assert.deepEqual(midiNotes(exported.tracks.find(value => value.name === track.name)), expectedNotes(track, exported.division),
      `the original ${track.name} track remains intact`)
  }

  const [accompanimentDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出伴奏 MIDI', exact: true }).click(),
  ])
  const accompanimentExport = inspectMidi(await readFile(await accompanimentDownload.path()))
  assert.equal(accompanimentExport.division, 480)
  assert.deepEqual(accompanimentExport.tracks.map(track => track.name), [original.title, '低音 · 脚步', '钢琴和弦伴奏'])
  for (const melody of originalMelodies) {
    assert.ok(!accompanimentExport.tracks.some(track => track.name === melody.name), `${melody.name} is excluded from accompaniment MIDI`)
  }
  assert.deepEqual(midiNotes(accompanimentExport.tracks.find(track => track.name === originalBass.name)), expectedNotes(originalBass, accompanimentExport.division))
  assert.deepEqual(midiNotes(accompanimentExport.tracks.find(track => track.name === '钢琴和弦伴奏')), expectedNotes(reopened.score.tracks.find(track => track.name === '钢琴和弦伴奏'), accompanimentExport.division))
  if (process.env.CHORD_BROKEN_MIDI_OUTPUT) await accompanimentDownload.saveAs(process.env.CHORD_BROKEN_MIDI_OUTPUT)
  if (process.env.CHORD_FULL_MIDI_OUTPUT) await download.saveAs(process.env.CHORD_FULL_MIDI_OUTPUT)
  assert.deepEqual(browserErrors, [], 'the real workstation has no console errors, page errors, or HTTP 5xx responses')
  if (process.env.CHORD_ACCOMPANIMENT_MIDI_OUTPUT) await accompanimentDownload.saveAs(process.env.CHORD_ACCOMPANIMENT_MIDI_OUTPUT)
})

test('导入仓库示例 MIDI，生成并试听和弦伴奏后导出可读 MIDI', async ({ page }) => {
  test.setTimeout(120_000)
  const browserErrors = []
  page.on('console', message => {
    if (message.type() === 'error') browserErrors.push(`console.error: ${message.text()}`)
  })
  page.on('pageerror', error => browserErrors.push(`pageerror: ${error.message}`))
  page.on('response', response => {
    if (response.status() >= 500) browserErrors.push(`HTTP ${response.status()}: ${response.url()}`)
  })

  const source = inspectMidi(await readFile(midiExamplePath))
  const melodyName = '雨天散步 - 旋律'
  const sourceMelody = source.tracks.find(track => track.name === melodyName)
  assert.ok(sourceMelody?.notes.length)

  await page.addInitScript(() => {
    localStorage.clear()
    window.__chordAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__chordAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })
  await page.goto('/#/workstation')
  await page.getByLabel('选择要导入的 MIDI 文件').setInputFiles(midiExamplePath)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: new RegExp(melodyName) }).check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(page.getByRole('button', { name: melodyName, exact: true })).toBeVisible()
  await page.getByRole('button', { name: `为旋律「${melodyName}」生成和弦伴奏` }).click()

  const panel = page.getByRole('region', { name: '和弦伴奏' })
  await expect(panel).toBeVisible()
  await panel.getByLabel('和弦伴奏调性').selectOption('C major')
  const progression = ['C', 'Am', 'F', 'G']
  for (let index = 0; index < progression.length; index++) {
    const chord = panel.getByLabel(`第 ${index + 1} 小节和弦`)
    await chord.fill(progression[index])
    await expect(chord).toHaveValue(progression[index])
  }

  const scheduled = await page.evaluate(() => window.__chordAudioStarts)
  await panel.getByRole('button', { name: '生成并试听' }).click()
  await expect(page.getByRole('button', { name: '钢琴和弦伴奏', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__chordAudioStarts)).toBeGreaterThan(scheduled)
  await page.getByRole('button', { name: '暂停播放' }).click()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const exported = inspectMidi(await readFile(await download.path()))
  const exportedMelody = exported.tracks.find(track => track.name === melodyName)
  const accompaniment = exported.tracks.find(track => track.name === '钢琴和弦伴奏')
  assert.equal(exported.division, source.division)
  assert.deepEqual(midiNotes(exportedMelody), midiNotes(sourceMelody), 'the imported melody remains intact')
  assert.ok(accompaniment?.notes.length)
  assert.ok(accompaniment.notes.every(note => note.duration > 0), 'each exported accompaniment note has a readable duration')
  const accompanimentEnd = Math.max(...accompaniment.notes.map(note => note.tick + note.duration))
  assert.ok(accompanimentEnd > exported.division * 12, 'the exported accompaniment spans the four-bar melody')
  assert.deepEqual(browserErrors, [], 'the real workstation has no console errors, page errors, or HTTP 5xx responses')
  if (process.env.CHORD_ACCOMPANIMENT_MIDI_OUTPUT) await download.saveAs(process.env.CHORD_ACCOMPANIMENT_MIDI_OUTPUT)
})

test('没有伴奏时显示独立 MIDI 导出提示', async ({ page }) => {
  test.setTimeout(120_000)
  const score = JSON.parse(await readFile(examplePath, 'utf8'))
  score.tracks = score.tracks.filter(track => track.role === 'melody').slice(0, 1)

  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles({
    name: 'melody-only.music.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(score)),
  })
  await page.getByRole('button', { name: '导出伴奏 MIDI', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('作品中没有可导出的伴奏音轨。')
})
