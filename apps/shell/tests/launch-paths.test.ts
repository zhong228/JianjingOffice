import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

import { collectLaunchPaths } from '../src/main/launch-paths'

describe('collectLaunchPaths', () => {
  it('collects supported argv files in order and removes duplicates', () => {
    expect(
      collectLaunchPaths(
        ['JianjingOffice.exe', 'first.docx', 'notes.rtf', 'second.xlsx', 'first.docx'],
        undefined,
        () => true,
      ),
    ).toEqual(['first.docx', 'notes.rtf', 'second.xlsx'])
  })

  it('accepts a .tsv from argv or the second-instance payload', () => {
    expect(
      collectLaunchPaths(['JianjingOffice.app', '/data/variants.tsv'], undefined, () => true),
    ).toEqual(['/data/variants.tsv'])
  })

  it('accepts the legacy Word .doc/.dot documents in either case', () => {
    expect(
      collectLaunchPaths(
        ['JianjingOffice.app', '/tmp/legacy.doc', '/tmp/TEMPLATE.DOT'],
        undefined,
        () => true,
      ),
    ).toEqual(['/tmp/legacy.doc', '/tmp/TEMPLATE.DOT'])
    expect(
      collectLaunchPaths(['JianjingOffice.exe'], { launchPaths: ['/tmp/letter.Doc'] }, () => true),
    ).toEqual(['/tmp/letter.Doc'])
  })

  /**
   * A `.txt` or `.json` is now a document the text app opens, so dropping one
   * from argv (or from a second-instance payload, or from a Finder open-file)
   * left the shell at Home with no explanation — the file had been accepted as
   * a path and then thrown away before it ever reached the open route.
   */
  it('accepts the text app extensions from argv', () => {
    expect(collectLaunchPaths(['JianjingOffice.app', '/notes.txt'], undefined, () => true)).toEqual(
      ['/notes.txt'],
    )
    expect(collectLaunchPaths(['JianjingOffice.app', '/data.json'], undefined, () => true)).toEqual(
      ['/data.json'],
    )
    expect(collectLaunchPaths(['JianjingOffice.app', '/NOTES.TXT'], undefined, () => true)).toEqual(
      ['/NOTES.TXT'],
    )
    expect(
      collectLaunchPaths(['JianjingOffice.app', '/data.json.md'], undefined, () => true),
    ).toEqual(['/data.json.md'])
  })

  it('accepts the text app extensions from the second-instance payload', () => {
    expect(
      collectLaunchPaths(['JianjingOffice.exe'], { launchPaths: ['/notes.txt'] }, () => true),
    ).toEqual(['/notes.txt'])
  })

  it('accepts Visio drawings and passes a legacy .vsd on to be explained', () => {
    expect(
      collectLaunchPaths(
        ['JianjingOffice.app', '/tmp/flow.vsdx', '/tmp/MACROS.VSDM'],
        undefined,
        () => true,
      ),
    ).toEqual(['/tmp/flow.vsdx', '/tmp/MACROS.VSDM'])
    expect(
      collectLaunchPaths(['JianjingOffice.app', '/tmp/old.vsd'], undefined, () => true),
    ).toEqual(['/tmp/old.vsd'])
  })

  it('reads the file:// URLs a Linux desktop entry passes for %U', () => {
    const report = resolve('/tmp/my report #1.docx')
    const legacy = resolve('/tmp/old.rtf')
    const exists = (path: string) => path === report || path === legacy
    expect(
      collectLaunchPaths(['jianjingoffice', pathToFileURL(report).href], undefined, exists),
    ).toEqual([report])
    expect(
      collectLaunchPaths(['jianjingoffice', pathToFileURL(legacy).href], undefined, exists),
    ).toEqual([legacy])
  })

  it('skips a malformed file:// URL without losing the other files', () => {
    expect(
      collectLaunchPaths(
        ['jianjingoffice', 'file:///tmp/%zz.docx', 'file:///tmp/a%2Fb.docx', 'first.docx'],
        undefined,
        (path) => path === 'first.docx',
      ),
    ).toEqual(['first.docx'])
  })

  it('still drops a path nothing opens', () => {
    // a file that exists but is not a document the shell can route
    expect(collectLaunchPaths(['JianjingOffice.app', '/photo.png'], undefined, () => true)).toEqual(
      [],
    )
    expect(
      collectLaunchPaths(['JianjingOffice.app', '/notes.txt'], undefined, () => false),
    ).toEqual([])
  })

  it('collects argv and second-instance payload files without duplicates', () => {
    expect(
      collectLaunchPaths(
        ['JianjingOffice.exe', 'first.docx', 'second.pptx'],
        {
          launchPaths: ['first.docx', 'third.pdf', 42, ''],
          launchPath: 'legacy.md',
        },
        () => true,
      ),
    ).toEqual(['first.docx', 'second.pptx', 'third.pdf', 'legacy.md'])
  })

  it('accepts a legacy launchPath payload', () => {
    expect(
      collectLaunchPaths(['JianjingOffice.exe'], { launchPath: 'legacy.docx' }, () => true),
    ).toEqual(['legacy.docx'])
  })

  it('falls back to the first existing unsupported argv file', () => {
    expect(
      collectLaunchPaths(
        ['JianjingOffice.exe', 'missing.doc', 'legacy.rtf'],
        undefined,
        (path) => path === 'legacy.rtf',
      ),
    ).toEqual(['legacy.rtf'])
    // .doc is no longer unsupported: an existing one is collected through the
    // docs route instead of the fallback
    expect(
      collectLaunchPaths(
        ['JianjingOffice.exe', 'legacy.doc', 'unsupported.pages'],
        undefined,
        (path) => path === 'legacy.doc' || path === 'unsupported.pages',
      ),
    ).toEqual(['legacy.doc'])
    // .ppt converts through the slides route since the legacy importer landed
    expect(
      collectLaunchPaths(
        ['JianjingOffice.exe', 'legacy.ppt', 'unsupported.pages'],
        undefined,
        (path) => path === 'legacy.ppt' || path === 'unsupported.pages',
      ),
    ).toEqual(['legacy.ppt'])
  })
})
