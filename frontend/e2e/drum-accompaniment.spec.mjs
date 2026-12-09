import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/drum_accompaniment/original_melody.mid')
const leadName = '雨后小路·八小节旋律'

// 使用 Chromium 的真实音频输出完成试听烟测。
test.use({ launchOptions: { ignoreDefaultArgs: ['--mute-audio'] } })

async function preview(page, bpm) {
  const previousEvents = await page.evaluate(() => window.__drumAudio.map(audio => {
    audio.peak = 0
    return audio.events.length
  }))
  const playbackSeconds = await page.evaluate(() => {
    const startBar = Number(document.querySelector('[aria-label="鼓组起始小节"]').value)
    const endBar = Number(document.querySelector('[aria-label="鼓组结束小节"]').value)
    return (endBar - startBar + 1) * 4 * 60 / Number(document.querySelector('[aria-label="鼓组速度 BPM"]').value)
  })
  await page.getByRole('button', { name: '试听鼓型' }).click()
  await expect.poll(() => page.evaluate(previous => {
    for (let index = window.__drumAudio.length - 1; index >= 0; index--) {
      if (window.__drumAudio[index].events.length > (previous[index] ?? 0)) return index
    }
    return -1
  }, previousEvents)).toBeGreaterThanOrEqual(0)
  const audioIndex = await page.evaluate(previous => {
    for (let index = window.__drumAudio.length - 1; index >= 0; index--) {
      if (window.__drumAudio[index].events.length > (previous[index] ?? 0)) return index
    }
    return -1
  }, previousEvents)
  const eventStart = previousEvents[audioIndex] ?? 0
  await expect.poll(() => page.evaluate(index => window.__drumAudio[index]?.peak ?? 0, audioIndex)).toBeGreaterThan(0.005)
  await expect.poll(() => page.evaluate(index => window.__drumAudio[index]?.states.includes('running'), audioIndex)).toBe(true)
  await expect.poll(() => page.evaluate(previous => {
    const audio = window.__drumAudio[previous.audioIndex]
    const firstEvent = audio?.events[previous.eventStart]
    return firstEvent ? audio.context.currentTime - firstEvent.when : 0
  }, { audioIndex, eventStart }), { timeout: 10_000 }).toBeGreaterThan(playbackSeconds)
  await expect(page.getByRole('button', { name: '暂停播放' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '播放作品' })).toBeVisible()
  const result = await page.evaluate(({ audioIndex, eventStart }) => {
    const audio = window.__drumAudio[audioIndex]
    return { peak: audio.peak, events: audio.events.slice(eventStart), states: audio.states }
  }, { audioIndex, eventStart })
  assert.ok(result.states.includes('running'), 'the real AudioContext must run during playback')
  assert.ok(result.peak > 0.005, 'live playback must produce non-silent PCM')
  const melody = result.events.filter(event => event.frequency > 200)
  const drums = result.events.filter(event => event.kind === 'drum')
  assert.ok(melody.length && drums.length, 'melody and drums must both play')
  assert.ok(Math.abs(melody[0].when - drums[0].when) < 0.025, 'melody and drums must start together')
  assert.ok(result.events.every(event => event.when < result.events[0].when + playbackSeconds),
    'preview must stop scheduling sounds at the selected ending bar')
  const melodyOnsets = [...new Set(melody.map(event => event.when.toFixed(3)))].map(Number).sort((a, b) => a - b)
  const nextBeat = melodyOnsets.find(when => when > melodyOnsets[0] + 0.1)
  assert.ok(Math.abs(nextBeat - melodyOnsets[0] - 60 / bpm) < 0.035,
    `melody must follow ${bpm} BPM (onsets: ${melodyOnsets.slice(0, 4).join(', ')}; queued at: ${melody.slice(0, 12).map(event => event.queuedAt.toFixed(3)).join(', ')})`)
  assert.ok(drums.some(event => Math.abs(event.when - melody[0].when - 60 / bpm) < 0.035), 'drums must stay on the melody beat')
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  return result
}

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

function inspectWav(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  const sampleRate = bytes.readUInt32LE(24)
  const channels = bytes.readUInt16LE(22)
  const dataSize = bytes.readUInt32LE(40)
  let peak = 0
  for (let offset = 44; offset < 44 + dataSize; offset += 2) {
    peak = Math.max(peak, Math.abs(bytes.readInt16LE(offset)))
  }
  return { duration: dataSize / (sampleRate * channels * 2), peak }
}

test('试听、保存、静音、重开并导出指定小节的鼓伴奏', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('drum-accompaniment-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('drum-accompaniment-smoke-initialized', 'true')
    }
    window.__drumAudio = []
    const compressor = AudioContext.prototype.createDynamicsCompressor
    AudioContext.prototype.createDynamicsCompressor = function (...args) {
      const bus = Reflect.apply(compressor, this, args)
      const analyser = this.createAnalyser()
      const sink = this.createGain()
      sink.gain.value = 0
      bus.connect(analyser).connect(sink).connect(this.destination)
      const audio = { context: this, peak: 0, events: [], states: [this.state] }
      this.addEventListener('statechange', () => audio.states.push(this.state))
      window.__drumAudio.push(audio)
      const samples = new Float32Array(analyser.fftSize)
      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(samples)
        for (const sample of samples) audio.peak = Math.max(audio.peak, Math.abs(sample))
        if (this.state === 'closed') clearInterval(timer)
      }, 20)
      return bus
    }
    const scheduledValues = new WeakMap()
    const setValue = AudioParam.prototype.setValueAtTime
    AudioParam.prototype.setValueAtTime = function (value, ...args) {
      scheduledValues.set(this, value)
      return Reflect.apply(setValue, this, [value, ...args])
    }
    for (const Source of [OscillatorNode, AudioBufferSourceNode]) {
      const start = Source.prototype.start
      Source.prototype.start = function (...args) {
        const audio = window.__drumAudio.find(item => item.context === this.context)
        const isDrum = this instanceof AudioBufferSourceNode
        const samples = isDrum ? this.buffer?.getChannelData(0) : null
        const sampleCount = samples ? Math.min(samples.length, Math.floor(this.context.sampleRate * 0.12)) : 0
        let zeroCrossings = 0
        for (let index = 1; index < sampleCount; index++) {
          if ((samples[index - 1] <= 0 && samples[index] > 0) ||
              (samples[index - 1] >= 0 && samples[index] < 0)) zeroCrossings++
        }
        audio?.events.push({ when: args[0], queuedAt: this.context.currentTime,
          frequency: scheduledValues.get(this.frequency) ?? this.frequency?.value ?? 0,
          kind: isDrum ? 'drum' : 'oscillator', zeroCrossings })
        return Reflect.apply(start, this, args)
      }
    }
  })
  await page.goto('/#/workstation')
  await page.getByLabel('上传旋律 MIDI').setInputFiles(examplePath)
  await expect(page.getByRole('button', { name: leadName, exact: true })).toBeVisible()
  await page.getByRole('button', { name: '保存作品' }).click()
  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  assert.equal(original.total_beats, 32, 'use the original eight-bar melody')
  const manualDrums = { name: '用户手工鼓轨', role: 'drums', instrument: 'standard_drum_kit',
    channel: 9, program: 0, is_drum: true, notes: [{ pitch: 54, start: 0, duration: 0.1, velocity: 70 }] }
  await page.getByLabel('打开乐谱或版本记录').setInputFiles({ name: '八小节作品.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...original, tracks: [...original.tracks, manualDrums] })) })
  await expect(page.getByRole('button', { name: manualDrums.name, exact: true })).toBeVisible()
  const [baselineDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const baseline = inspectMidi(await readFile(await baselineDownload.path()))
  const panel = page.getByRole('region', { name: '鼓组伴奏' })
  await expect(panel).toBeVisible()
  await page.getByLabel('鼓组类型').selectOption('pop')
  await page.getByLabel('作品速度 BPM').fill('110')
  await expect(page.getByLabel('鼓组速度 BPM')).toHaveValue('110')
  await page.getByLabel('鼓组起始小节').fill('2')
  await page.getByLabel('鼓组结束小节').fill('3')
  const popPlayback = await preview(page, 110)
  await page.getByRole('button', { name: '加入作品', exact: true }).click()
  await page.getByRole('button', { name: '保存作品' }).click()
  let project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  const leadNotes = project.score.tracks.find(track => track.name === leadName).notes
  const pop = project.score.tracks.find(track => track.name === '鼓组伴奏')
  assert.ok(pop?.is_drum)
  assert.deepEqual(new Set(pop.notes.map(note => note.pitch)), new Set([36, 38, 42, 46]))
  assert.ok(pop.notes.every(note => note.start >= 4 && note.start < 12), 'pop hits should stay in bars 2–3')
  assert.ok(pop.notes.some(note => note.start >= 4 && note.start < 8), 'pop should sound in bar 2')
  assert.ok(pop.notes.some(note => note.start >= 8 && note.start < 12), 'pop should sound in bar 3')

  await page.getByLabel('鼓组类型').selectOption('rock')
  const rockPlayback = await preview(page, 110)
  const kickBeats = playback => playback.events
    .filter(event => event.kind === 'drum' && event.zeroCrossings < 50)
    .map(event => Number(((event.when - playback.events[0].when) * 110 / 60).toFixed(2)))
  assert.notDeepEqual(kickBeats(rockPlayback), kickBeats(popPlayback), 'rock and pop must play different kick rhythms')
  await page.getByRole('button', { name: '重新生成鼓轨', exact: true }).click()
  await page.getByLabel('作品速度 BPM').fill('90')
  await expect(page.getByLabel('鼓组速度 BPM')).toHaveValue('90')
  const slowerPlayback = await preview(page, 90)
  await page.getByRole('button', { name: '保存作品' }).click()
  const [drumsEnabledDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 WAV', exact: true }).click(),
  ])
  const drumsEnabledWav = await readFile(await drumsEnabledDownload.path())
  const drumsEnabledAudio = inspectWav(drumsEnabledWav)
  assert.ok(drumsEnabledAudio.duration > 10, 'WAV should contain the complete melody and drum track')
  assert.ok(drumsEnabledAudio.peak > 100, 'WAV should contain audible synthesized samples')

  await page.getByRole('button', { name: '单独静音鼓轨' }).click()
  await page.getByRole('button', { name: '保存作品' }).click()
  project = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  assert.equal(project.score.drum_accompaniment.pattern, 'rock')
  assert.equal(project.score.drum_accompaniment.bpm, 90)
  assert.equal(project.score.drum_accompaniment.startBar, 2)
  assert.equal(project.score.drum_accompaniment.endBar, 3)
  assert.equal(project.score.drum_accompaniment.muted, true)
  const savedLeadNotes = project.score.tracks.find(track => track.name === leadName).notes
  assert.deepEqual(savedLeadNotes, leadNotes, 'adding drums must leave the melody notes unchanged')
  assert.deepEqual(project.score.tracks.find(track => track.name === manualDrums.name), manualDrums,
    'regeneration must preserve the user drum track')
  assert.equal(project.score.tracks.length, original.tracks.length + 2, 'regeneration must replace only the generated drum track')
  const rock = project.score.tracks.find(track => track.name === '鼓组伴奏')
  assert.equal(rock.notes.filter(note => note.pitch === 36).length, 6, 'rock should play three kicks in each selected bar')
  assert.ok(rock.notes.every(note => note.start >= 4 && note.start < 12), 'rock hits should stay in bars 2–3')
  assert.ok(rock.notes.some(note => note.start >= 4 && note.start < 8), 'rock should sound in bar 2')
  assert.ok(rock.notes.some(note => note.start >= 8 && note.start < 12), 'rock should sound in bar 3')

  await page.reload()
  await page.getByRole('button', { name: '重新打开作品' }).click()
  await expect(page.getByLabel('鼓组类型')).toHaveValue('rock')
  await expect(page.getByLabel('鼓组速度 BPM')).toHaveValue('90')
  await expect(page.getByRole('button', { name: '取消鼓轨静音' })).toBeVisible()
  const [midiDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const exported = inspectMidi(await readFile(await midiDownload.path()))
  const exportedLead = exported.tracks.find(track => track.name === leadName)
  const exportedDrums = exported.tracks.find(track => track.name === '鼓组伴奏')
  assert.ok(exportedDrums?.notes.length)
  assert.ok(exportedDrums.notes.every(note => note.channel === 9 && note.tick >= 4 * exported.division && note.tick < 12 * exported.division))
  assert.equal(exported.bpm, 90)
  assert.deepEqual(exportedLead.notes, baseline.tracks.find(track => track.name === leadName).notes,
    'MIDI export must preserve all original melody note events')

  const [mutedWavDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 WAV', exact: true }).click(),
  ])
  const mutedWav = await readFile(await mutedWavDownload.path())
  assert.ok(inspectWav(mutedWav).peak > 100, 'muting drums should leave the melody audible')
  assert.notEqual(createHash('sha256').update(mutedWav).digest('hex'),
    createHash('sha256').update(drumsEnabledWav).digest('hex'), 'WAV export must honor the drum track mute control')

  await page.getByRole('button', { name: '取消鼓轨静音' }).click()
  const drumVolume = page.getByLabel('鼓组伴奏 音量')
  await drumVolume.scrollIntoViewIfNeeded()
  await drumVolume.press('Home')
  for (let step = 0; step < 35; step++) await drumVolume.press('ArrowRight')
  await expect(drumVolume).toHaveValue('0.35')
  await page.getByRole('button', { name: '保存作品' }).click()
  await page.reload()
  await page.getByRole('button', { name: '重新打开作品' }).click()
  await expect(page.getByLabel('鼓组伴奏 音量')).toHaveValue('0.35')
  await expect(page.getByRole('button', { name: '单独静音鼓轨' })).toBeVisible()
  const [quietDrumsDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 WAV', exact: true }).click(),
  ])
  const quietDrumsWav = await readFile(await quietDrumsDownload.path())
  assert.notEqual(createHash('sha256').update(quietDrumsWav).digest('hex'),
    createHash('sha256').update(drumsEnabledWav).digest('hex'), 'WAV export must honor the drum track volume fader')
  assert.notEqual(createHash('sha256').update(quietDrumsWav).digest('hex'),
    createHash('sha256').update(mutedWav).digest('hex'), 'a lowered drum fader must differ from a muted drum track')
  await Promise.all([
    midiDownload.saveAs(testInfo.outputPath('摇滚鼓伴奏.mid')),
    drumsEnabledDownload.saveAs(testInfo.outputPath('摇滚鼓伴奏.wav')),
    mutedWavDownload.saveAs(testInfo.outputPath('鼓轨静音.wav')),
    quietDrumsDownload.saveAs(testInfo.outputPath('鼓轨音量35.wav')),
  ])
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('鼓伴奏编辑器.png') })
  console.log(`真实试听通过：流行/摇滚/变速摇滚 PCM 峰值 ${[popPlayback, rockPlayback, slowerPlayback].map(result => result.peak.toFixed(4)).join('/')}；110→90 BPM 同步；WAV ${drumsEnabledAudio.duration.toFixed(2)} 秒，峰值 ${drumsEnabledAudio.peak}；MIDI 第 10 通道，${exportedDrums.notes.length} 个鼓点。`)
  if (process.env.DRUM_ACCOMPANIMENT_MIDI_OUTPUT) await midiDownload.saveAs(process.env.DRUM_ACCOMPANIMENT_MIDI_OUTPUT)
})
