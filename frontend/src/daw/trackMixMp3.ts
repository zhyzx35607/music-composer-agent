import mp3EncoderWorkerUrl from '@rocket.chat/mp3-encoder/dist/index.js?url'
import type { Score } from './score'
import { renderTrackMixPcm } from './trackMixWav'
import type { TrackMixSettings } from './trackMix'

const SAMPLE_RATE = 22_050
const BIT_RATE = 128
const CHUNK_SIZE = 8_192

/** Encode the workstation's built-in synthesis mix as a downloadable mono MP3. */
export function renderTrackMixMp3(score: Score, settings?: TrackMixSettings): Promise<Blob> {
  const samples = renderTrackMixPcm(score, settings)

  return new Promise((resolve, reject) => {
    const worker = new Worker(mp3EncoderWorkerUrl)
    worker.onmessage = (event: MessageEvent<{ command: string; buffer?: Int8Array[] }>) => {
      if (event.data.command === 'end' && event.data.buffer) {
        worker.terminate()
        resolve(new Blob(event.data.buffer.map(chunk => new Uint8Array(chunk)), { type: 'audio/mpeg' }))
      }
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message || 'MP3 编码失败'))
    }
    worker.postMessage({ command: 'init', config: { numChannels: 1, sampleRate: SAMPLE_RATE, bitRate: BIT_RATE } })
    for (let offset = 0; offset < samples.length; offset += CHUNK_SIZE) {
      const chunk = samples.slice(offset, Math.min(samples.length, offset + CHUNK_SIZE))
      worker.postMessage({ command: 'encode', buffer: chunk }, [chunk.buffer])
    }
    worker.postMessage({ command: 'finish' })
  })
}
