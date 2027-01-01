import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import {
  isMergeable,
  isPlausibleXml,
  mergeDocument,
  mergeThreeWay,
} from '../src/main/cloud-sync-merge'

async function ooxmlDocx(paragraphs: readonly string[], coreModified = 'old'): Promise<Buffer> {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  )
  zip.file(
    'docProps/core.xml',
    `<cp:coreProperties><dcterms:modified>${coreModified}</dcterms:modified></cp:coreProperties>`,
  )
  zip.file(
    'word/document.xml',
    `<?xml version="1.0"?><w:document><w:body>${paragraphs
      .map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`)
      .join('')}</w:body></w:document>`,
  )
  return zip.generateAsync({ type: 'nodebuffer' })
}

describe('mergeThreeWay', () => {
  it('combines independent edits on different lines', () => {
    const base = ['alpha', 'beta', 'gamma']
    const local = ['alpha', 'beta local', 'gamma']
    const remote = ['alpha', 'beta', 'gamma remote']
    const result = mergeThreeWay(base, local, remote)
    expect(result.hasConflicts).toBe(false)
    expect(result.text).toBe('alpha\nbeta local\ngamma remote')
  })

  it('keeps both sides with conflict markers when the same line was edited', () => {
    const base = ['alpha', 'beta']
    const result = mergeThreeWay(base, ['alpha', 'local beta'], ['alpha', 'remote beta'])
    expect(result.hasConflicts).toBe(true)
    expect(result.text).toContain('local beta')
    expect(result.text).toContain('remote beta')
    expect(result.text).toContain('=======')
  })

  it('joins XML chunks without inserting newlines', () => {
    const result = mergeThreeWay(
      ['<a/>', '<b/>'],
      ['<a/>', '<a2/>', '<b/>'],
      ['<a/>', '<b/>'],
      false,
      '',
    )
    expect(result.hasConflicts).toBe(false)
    expect(result.text).toBe('<a/><a2/><b/>')
  })
})

describe('isPlausibleXml', () => {
  it('rejects conflict markers and unbalanced tags', () => {
    expect(isPlausibleXml('<root><a/></root>')).toBe(true)
    expect(isPlausibleXml('<root><a>')).toBe(false)
    expect(isPlausibleXml('<root><a/></root>\n=======')).toBe(false)
  })
})

describe('mergeDocument', () => {
  it('unions non-overlapping text edits without conflicts', async () => {
    const base = Buffer.from('line 1\nline 2\nline 3\n', 'utf8')
    const local = Buffer.from('line 1 LOCAL\nline 2\nline 3\n', 'utf8')
    const remote = Buffer.from('line 1\nline 2\nline 3 REMOTE\n', 'utf8')
    const result = await mergeDocument(base, local, remote, 'notes.md')
    expect(result.status).toBe('merged')
    expect(result.hasConflicts).toBe(false)
    expect(result.data.toString('utf8')).toBe('line 1 LOCAL\nline 2\nline 3 REMOTE\n')
  })

  it('preserves both sides with inline markers on overlapping text edits', async () => {
    const base = Buffer.from('one\ntwo\n', 'utf8')
    const local = Buffer.from('one\nlocal two\n', 'utf8')
    const remote = Buffer.from('one\nremote two\n', 'utf8')
    const result = await mergeDocument(base, local, remote, 'notes.md')
    expect(result.status).toBe('merged')
    expect(result.hasConflicts).toBe(true)
    expect(result.data.toString('utf8')).toContain('local two')
    expect(result.data.toString('utf8')).toContain('remote two')
    expect(result.note).toBeTruthy()
  })

  it('takes the other side when one side is unchanged from the ancestor', async () => {
    const base = Buffer.from('same', 'utf8')
    const local = Buffer.from('edited', 'utf8')
    const result = await mergeDocument(base, local, base, 'notes.txt')
    expect(result.status).toBe('local')
    expect(result.data.toString('utf8')).toBe('edited')
  })

  it('merges different paragraphs inside a docx and ignores metadata noise', async () => {
    const base = await ooxmlDocx(['Intro', 'Body'])
    const local = await ooxmlDocx(['Intro LOCAL', 'Body'], 'local-time')
    const remote = await ooxmlDocx(['Intro', 'Body REMOTE'], 'remote-time')
    const result = await mergeDocument(base, local, remote, 'report.docx')
    expect(result.status).toBe('merged')
    expect(result.hasConflicts).toBe(false)
    const xml = (await JSZip.loadAsync(result.data)).file('word/document.xml')!
    const text = await xml.async('string')
    expect(text).toContain('Intro LOCAL')
    expect(text).toContain('Body REMOTE')
    expect(isPlausibleXml(text)).toBe(true)
  })

  it('keeps a conflict copy when the same OOXML paragraph changed on both ends', async () => {
    const base = await ooxmlDocx(['Intro'])
    const local = await ooxmlDocx(['Intro LOCAL'])
    const remote = await ooxmlDocx(['Intro REMOTE'])
    const result = await mergeDocument(base, local, remote, 'report.docx')
    expect(result.status).toBe('conflict-copy')
    expect(result.data.equals(local)).toBe(true)
  })

  it('does not pretend to merge binary formats', async () => {
    expect(isMergeable('a.pdf')).toBe(false)
    const result = await mergeDocument(
      Buffer.from('base'),
      Buffer.from('local'),
      Buffer.from('remote'),
      'scan.pdf',
    )
    expect(result.status).toBe('conflict-copy')
    expect(result.data.toString()).toBe('local')
  })
})
