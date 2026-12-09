import { describe, expect, it } from 'vitest'
import { buildNumberedScore, numberedScoreHtml, PRINT_PAGE_SIZES, renderNumberedScoreSvg, renderNumberedScoreSvgDocument } from '../../daw/numberedScore'
import { demoScore } from '../../daw/score'

describe('简谱转换与打印', () => {
  it('准确定位节拍线外、时值不支持和重叠的音符', () => {
    const score = demoScore()
    score.tracks[0].notes = [
      { pitch: 60, start: 7, duration: 0.5, velocity: 80 },
      { pitch: 62, start: 7.4, duration: 0.125, velocity: 80 },
    ]
    const original = structuredClone(score)

    expect(buildNumberedScore(score, 0, 'C')).toEqual({
      measures: [],
      errors: [
        '第2小节第4.4拍：音符起始位置不在 1/32 小节的节拍线上。',
        '第2小节第4.4拍：该音符时值无法用常见音符或附点时值表示。',
        '第2小节第4.4拍：与前一个音符重叠。',
      ],
    })
    expect(score).toEqual(original)
  })

  it('保留靠近小节线的原始错误位置', () => {
    const score = demoScore()
    score.tracks[0].notes = [{ pitch: 60, start: 7.99, duration: 0.5, velocity: 80 }]

    expect(buildNumberedScore(score, 0, 'C')).toEqual({
      measures: [],
      errors: ['第2小节第4.99拍：音符起始位置不在 1/32 小节的节拍线上。'],
    })
  })

  it('逐小节保留音高与四拍时值，输出附点、休止、八度点和延音且不修改作品', () => {
    const score = demoScore()
    score.total_beats = 8.01
    score.tracks[0].notes = [
      { pitch: 73, start: 0, duration: 0.5, velocity: 80 },
      { pitch: 48, start: 0.5, duration: 0.5, velocity: 80 },
      { pitch: 64, start: 2, duration: 4, velocity: 80 },
      { pitch: 66, start: 6, duration: 1.5, velocity: 80 },
      { pitch: 63, start: 7.5, duration: 0.5, velocity: 80 },
    ]
    const original = JSON.stringify(score)
    const result = buildNumberedScore(score, 0, 'D')
    expect(result.errors).toEqual([])
    expect(result.measures.map(measure => measure.events.reduce((sum, event) => sum + event.duration, 0))).toEqual([32, 32, 32])
    expect(result.measures.map(measure => measure.events.filter(event => event.kind === 'note').map(event => [event.pitch, event.degree, event.accidental, event.octave]))).toEqual([
      [[73, 7, 0, 4], [48, 7, -1, 2], [64, 2, 0, 4]],
      [[64, 2, 0, 4], [66, 3, 0, 4], [63, 1, 1, 4]],
      [],
    ])
    expect(result.measures[0].events.at(-1)?.tieStart).toBe(true)
    expect(result.measures[1].events[0].tieStop).toBe(true)
    const pages = renderNumberedScoreSvg(result, { title: '晴光 <练习>', tonic: 'D 大调', trackName: '旋律', pageSize: 'A4' })
    const document = new DOMParser().parseFromString(pages[0], 'image/svg+xml')
    expect(document.querySelector('parsererror')).toBeNull()
    expect(document.querySelectorAll('.octave-dot')).toHaveLength(2)
    expect(document.querySelectorAll('.augmentation-dot')).toHaveLength(1)
    expect(document.querySelectorAll('.note-tie')).toHaveLength(2)
    expect(document.querySelectorAll('.rest-beat')).toHaveLength(3)
    expect(document.documentElement.textContent).toContain('晴光 <练习>')
    expect(JSON.stringify(score)).toBe(original)
  })

  it.each(Object.keys(PRINT_PAGE_SIZES) as Array<keyof typeof PRINT_PAGE_SIZES>)('%s 能容纳分页及极端八度，HTML 和 SVG 均保留每页', (pageSize) => {
    const score = demoScore()
    score.total_beats = 64
    score.tracks[0].notes = [
      { pitch: 0, start: 0, duration: 0.25, velocity: 80 },
      { pitch: 127, start: 0.25, duration: 63.75, velocity: 80 },
    ]
    const result = buildNumberedScore(score, 0, 'C')
    expect(result.errors).toEqual([])
    const dimensions = PRINT_PAGE_SIZES[pageSize]
    const pages = renderNumberedScoreSvg(result, { title: '分页练习', tonic: 'C 大调', trackName: '旋律', pageSize })
    expect(pages.length).toBeGreaterThan(1)
    const printableHeight = dimensions.width * (dimensions.heightMm - 24) / (dimensions.widthMm - 24)
    for (const page of pages) {
      const document = new DOMParser().parseFromString(page, 'image/svg+xml')
      expect(document.documentElement.getAttribute('width')).toBe(String(dimensions.width))
      expect(Number(document.documentElement.getAttribute('height'))).toBeLessThanOrEqual(printableHeight)
    }
    const html = new DOMParser().parseFromString(numberedScoreHtml(pages, '分页练习', pageSize), 'text/html')
    expect(html.querySelectorAll('.page')).toHaveLength(pages.length)
    expect(html.querySelector('style')?.textContent).toContain(`size:${pageSize} portrait`)
    const svg = new DOMParser().parseFromString(renderNumberedScoreSvgDocument(pages, pageSize), 'image/svg+xml')
    expect(svg.querySelector('parsererror')).toBeNull()
    expect(svg.querySelectorAll('g[aria-label]')).toHaveLength(pages.length)
    expect(svg.querySelectorAll('text[data-kind]')).toHaveLength(result.measures.flatMap(measure => measure.events).length)
  })
})
