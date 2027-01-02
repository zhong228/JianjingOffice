import { describe, expect, it } from 'vitest'
import { formatReleaseNotes, releaseNotesFromYml } from '../src/main/release-notes'

describe('formatReleaseNotes', () => {
  it('flattens markdown into plain text the card can show', () => {
    const text = formatReleaseNotes(
      '# 新版本\n\n> 说明\n\n- **修复**同步问题\n- 下载 [更快](https://example.com)\n\n```\ncode\n```',
    )
    expect(text).toContain('新版本')
    expect(text).toContain('• 修复同步问题')
    expect(text).toContain('下载 更快')
    expect(text).not.toContain('**')
    expect(text).not.toContain('https://example.com')
    expect(text).not.toContain('```')
  })

  it('returns null for empty or markup-only input', () => {
    expect(formatReleaseNotes('')).toBeNull()
    expect(formatReleaseNotes(undefined)).toBeNull()
    expect(formatReleaseNotes('<br/>  ')).toBeNull()
  })

  it('caps very long changelogs', () => {
    const text = formatReleaseNotes('a'.repeat(5000))!
    expect(text.length).toBeLessThanOrEqual(3201)
    expect(text.endsWith('…')).toBe(true)
  })
})

describe('releaseNotesFromYml', () => {
  it('reads a block scalar', () => {
    const yml = [
      'version: 1.2.3',
      'releaseNotes: |-',
      '  ## 更新',
      '  修复同步',
      'path: foo.exe',
    ].join('\n')
    expect(releaseNotesFromYml(yml)).toBe('## 更新\n修复同步')
  })

  it('reads a single-line quoted scalar and ignores feeds without notes', () => {
    expect(releaseNotesFromYml('releaseNotes: "line1\\nline2"')).toBe('line1\nline2')
    expect(releaseNotesFromYml('version: 1.2.3\npath: foo.exe')).toBeNull()
  })
})
