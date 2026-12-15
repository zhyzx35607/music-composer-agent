import { describe, expect, it } from 'vitest'
import {
  addSectionMarker,
  formatSectionMarkers,
  parseSectionMarkers,
  removeSectionMarker,
  updateSectionMarker,
  validateSectionMarker,
  type SectionMarker,
} from '../../daw/songSections'
import { demoScore, parseScore } from '../../daw/score'

const marker = (overrides: Partial<SectionMarker> = {}): SectionMarker => ({
  id: 'verse-1', name: 'Verse', startBeat: 0, endBeat: 8, ...overrides,
})

describe('歌曲段落标记', () => {
  it('校验半开拍点区间并规范化名称和编号', () => {
    expect(validateSectionMarker({
      id: ' verse-1 ', name: '  Verse\nPart  ', startBeat: 0, endBeat: 8,
    }, 8)).toEqual(marker({ id: 'verse-1', name: 'Verse Part' }))
    expect(validateSectionMarker(marker({ startBeat: 4, endBeat: 8 }), 8).endBeat).toBe(8)
  })

  it('拒绝空名称、无效顺序、非有限值及超出作品范围的区间', () => {
    expect(() => validateSectionMarker(marker({ name: '  ' }), 8)).toThrow('段落名称不能为空')
    expect(() => validateSectionMarker(marker({ startBeat: -1 }), 8)).toThrow('段落起止拍数无效')
    expect(() => validateSectionMarker(marker({ startBeat: 8, endBeat: 8 }), 8)).toThrow('段落起止拍数无效')
    expect(() => validateSectionMarker(marker({ endBeat: Number.POSITIVE_INFINITY }), 8)).toThrow('段落起止拍数无效')
    expect(() => validateSectionMarker(marker({ endBeat: 9 }), 8)).toThrow('段落起止拍数无效')
  })

  it('给旧项目提供空标记列表，并拒绝重复编号', () => {
    expect(parseSectionMarkers(undefined, 32)).toEqual([])
    expect(() => parseSectionMarkers([marker(), marker({ name: 'Chorus' })], 32)).toThrow('段落标记编号重复')
  })

  it('添加、编辑和删除标记时返回新列表并保持源列表不变', () => {
    const original = [marker()]
    const added = addSectionMarker(original, '  Chorus  ', 8, 16, 32)

    expect(added).toHaveLength(2)
    expect(added[1]).toMatchObject({ name: 'Chorus', startBeat: 8, endBeat: 16 })
    expect(added[1].id).toMatch(/^section-/)
    expect(original).toEqual([marker()])

    const edited = updateSectionMarker(added, added[1].id, {
      name: '  Bridge  ', startBeat: 16, endBeat: 20,
    }, 32)
    expect(edited[1]).toEqual({ ...added[1], name: 'Bridge', startBeat: 16, endBeat: 20 })
    expect(added[1]).toMatchObject({ name: 'Chorus', startBeat: 8, endBeat: 16 })
    expect(removeSectionMarker(edited, 'verse-1')).toEqual([edited[1]])
    expect(edited).toHaveLength(2)
  })

  it('拒绝无效的区间编辑', () => {
    expect(() => updateSectionMarker([marker()], 'verse-1', { endBeat: 0 }, 8))
      .toThrow('段落起止拍数无效')
    expect(() => addSectionMarker([], 'Chorus', 0, 9, 8)).toThrow('段落起止拍数无效')
  })

  it('按起始位置排序输出拍数和小节.拍位置', () => {
    const markers = [
      marker({ id: 'chorus', name: 'Chorus', startBeat: 8, endBeat: 16 }),
      marker({ id: 'intro', name: 'Intro', startBeat: 0, endBeat: 8 }),
    ]

    expect(formatSectionMarkers(markers, 4)).toBe([
      '歌曲段落清单',
      '段落名称\t起始拍数\t结束拍数\t起始位置（小节.拍）\t结束位置（小节.拍）',
      'Intro\t0\t8\t1.1\t3.1',
      'Chorus\t8\t16\t3.1\t5.1',
    ].join('\n'))
    expect(markers.map(value => value.id)).toEqual(['chorus', 'intro'])
    expect(() => formatSectionMarkers(markers, 0)).toThrow('每小节拍数无效')
  })

  it('兼容缺少标记字段的旧作品，并在作品序列化往返中保留标记', () => {
    const { section_markers: omittedMarkers, ...legacyScore } = demoScore()
    expect(omittedMarkers).toEqual([])
    expect(parseScore(legacyScore).section_markers).toEqual([])

    const score = demoScore()
    score.section_markers = [marker({ startBeat: 4, endBeat: 12 })]
    expect(parseScore(JSON.parse(JSON.stringify(score)))).toEqual(score)
  })
})
