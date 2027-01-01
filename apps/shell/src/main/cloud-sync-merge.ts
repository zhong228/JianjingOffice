import { createHash } from 'node:crypto'
import JSZip from 'jszip'

/**
 * Three-way content merge for files edited on both ends since the last sync.
 *
 * The common ancestor is the exact bytes recorded at the last successful sync
 * (see SyncBaseStore). For plain text we merge line by line, keeping both sides
 * with conflict markers when the same lines were edited. For OOXML packages we
 * merge at the ZIP-entry level and, when the same XML part changed on both
 * sides, at the paragraph/row level; anything that cannot be merged safely
 * returns a conflict copy so the user never loses an edit.
 */

export type MergeStatus = 'merged' | 'local' | 'remote' | 'conflict-copy'

export interface MergeResult {
  status: MergeStatus
  data: Buffer
  /** Whether the merged result contains inline conflict markers (text only) */
  hasConflicts: boolean
  /** Human-readable explanation for the sync status UI */
  note?: string
}

const TEXT_EXTENSIONS = new Set(['.md', '.html', '.htm', '.txt', '.csv'])
const OOXML_EXTENSIONS = new Set(['.docx', '.xlsx', '.pptx'])
/** Package housekeeping parts that always differ on save; never let them block a content merge. */
const METADATA_PARTS = new Set([
  '[Content_Types].xml',
  '_rels/.rels',
  'docProps/core.xml',
  'docProps/app.xml',
  'docProps/custom.xml',
])

export function isMergeable(name: string): boolean {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  return TEXT_EXTENSIONS.has(ext) || OOXML_EXTENSIONS.has(ext)
}

interface DiffOp {
  kind: 'equal' | 'delete' | 'insert'
  value: string
}

/**
 * LCS diff with a bounded DP window. Large XML parts fall back to a single
 * whole-file replacement rather than allocating an n*m table.
 */
function diffLines(base: string[], side: string[]): DiffOp[] {
  const n = base.length
  const m = side.length
  if (n * m > 4_000_000) {
    return [
      ...base.map((value) => ({ kind: 'delete' as const, value })),
      ...side.map((value) => ({ kind: 'insert' as const, value })),
    ]
  }
  const dp = new Uint32Array((n + 1) * (m + 1))
  const at = (i: number, j: number) => dp[i * (m + 1) + j]
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] =
        base[i] === side[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1))
    }
  }
  const ops: DiffOp[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (base[i] === side[j]) {
      ops.push({ kind: 'equal', value: base[i] })
      i++
      j++
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      ops.push({ kind: 'delete', value: base[i++] })
    } else {
      ops.push({ kind: 'insert', value: side[j++] })
    }
  }
  while (i < n) ops.push({ kind: 'delete', value: base[i++] })
  while (j < m) ops.push({ kind: 'insert', value: side[j++] })
  return ops
}

interface Segment {
  start: number
  end: number
  lines: string[]
  side: 'local' | 'remote'
}

function segmentsOf(ops: DiffOp[], side: 'local' | 'remote'): Segment[] {
  const segments: Segment[] = []
  let basePos = 0
  let i = 0
  while (i < ops.length) {
    if (ops[i].kind === 'equal') {
      basePos++
      i++
      continue
    }
    const start = basePos
    const lines: string[] = []
    while (i < ops.length && ops[i].kind !== 'equal') {
      if (ops[i].kind === 'insert') lines.push(ops[i].value)
      else basePos++
      i++
    }
    segments.push({ start, end: basePos, lines, side })
  }
  return segments
}

export interface ThreeWayMergeOutcome {
  text: string
  hasConflicts: boolean
}

/** Classic diff3 over arbitrary string chunks; returns null-free merged text. */
export function mergeThreeWay(
  base: string[],
  local: string[],
  remote: string[],
  markers = true,
  joiner = '\n',
): ThreeWayMergeOutcome {
  const segments = [
    ...segmentsOf(diffLines(base, local), 'local'),
    ...segmentsOf(diffLines(base, remote), 'remote'),
  ].sort((a, b) => a.start - b.start || a.end - b.end)
  const out: string[] = []
  let cursor = 0
  let hasConflicts = false
  for (let idx = 0; idx < segments.length;) {
    const cluster = [segments[idx]]
    let maxEnd = segments[idx].end
    let j = idx + 1
    // Only strictly overlapping edits form a conflict cluster; adjacent edits
    // to different lines/paragraphs must stay independent and both be kept.
    while (j < segments.length && segments[j].start < maxEnd) {
      cluster.push(segments[j])
      maxEnd = Math.max(maxEnd, segments[j].end)
      j++
    }
    const start = Math.min(...cluster.map((s) => s.start))
    out.push(...base.slice(cursor, start))
    const localLines = cluster.filter((s) => s.side === 'local').flatMap((s) => s.lines)
    const remoteLines = cluster.filter((s) => s.side === 'remote').flatMap((s) => s.lines)
    if (localLines.length && remoteLines.length) {
      if (localLines.join('\n') === remoteLines.join('\n')) {
        out.push(...localLines)
      } else if (markers) {
        out.push('<<<<<<< 本机修改', ...localLines, '=======', ...remoteLines, '>>>>>>> 云端修改')
        hasConflicts = true
      } else {
        // XML cannot contain conflict markers: signal the caller to keep both
        // files instead of emitting a broken OOXML package.
        return { text: '', hasConflicts: true }
      }
    } else if (localLines.length) {
      out.push(...localLines)
    } else {
      out.push(...remoteLines)
    }
    cursor = maxEnd
    idx = j
  }
  out.push(...base.slice(cursor))
  return { text: out.join(joiner), hasConflicts }
}

/** Split plain text into lines while preserving the exact trailing newline. */
function textLines(text: string): string[] {
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Split XML into meaningful chunks (paragraphs / rows) for a readable merge. */
function xmlChunks(xml: string, name: string): string[] {
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  const pattern =
    ext === '.docx'
      ? /(<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>|<w:p(?:\s[^>]*)\/>)/g
      : ext === '.xlsx'
        ? /(<row(?:\s[^>]*)?>[\s\S]*?<\/row>|<row(?:\s[^>]*)\/>)/g
        : ext === '.pptx'
          ? /(<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>|<a:p(?:\s[^>]*)\/>)/g
          : /(?:>[ \t]*<)/g
  if (pattern.global && pattern.source !== '(?:>[ \\t]*<)') {
    // Captured paragraphs/rows stay as standalone chunks; concatenation still
    // reproduces the original XML exactly, and an edit to one paragraph does
    // not disturb its neighbours during the three-way diff.
    return xml.split(pattern).filter((c) => c.length > 0)
  }
  return textLines(xml)
}

/** Cheap structural check: reject merged XML with unbalanced tags or markers. */
export function isPlausibleXml(xml: string): boolean {
  if (/<<<<<<<|=======|>>>>>>>/.test(xml)) return false
  const stack: string[] = []
  const tag =
    /<\/?([A-Za-z_][\w:.-]*)(?:\s[^>]*?)?(\/?)>|<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g
  let match: RegExpExecArray | null
  while ((match = tag.exec(xml))) {
    const full = match[0]
    if (full.startsWith('<!--') || full.startsWith('<![CDATA') || full.startsWith('<?')) continue
    const name = match[1]
    const selfClosing = match[2] === '/'
    if (full.startsWith('</')) {
      if (stack.pop() !== name) return false
    } else if (!selfClosing) {
      stack.push(name)
    }
  }
  return stack.length === 0
}

function digest(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

interface ZipSnapshot {
  zip: JSZip
  entries: Map<string, Buffer>
  hashes: Map<string, string>
}

async function loadZip(data: Buffer): Promise<ZipSnapshot> {
  const zip = await JSZip.loadAsync(data)
  const entries = new Map<string, Buffer>()
  const hashes = new Map<string, string>()
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue
    const bytes = await entry.async('nodebuffer')
    entries.set(name, bytes)
    hashes.set(name, digest(bytes))
  }
  return { zip, entries, hashes }
}

function zipChangedEntries(
  base: ZipSnapshot,
  side: ZipSnapshot,
): { changed: Set<string>; deleted: Set<string> } {
  const changed = new Set<string>()
  const deleted = new Set<string>()
  for (const name of new Set([...base.entries.keys(), ...side.entries.keys()])) {
    if (side.entries.has(name)) {
      if (base.hashes.get(name) !== side.hashes.get(name)) changed.add(name)
    } else if (base.entries.has(name)) {
      deleted.add(name)
    }
  }
  return { changed, deleted }
}

/**
 * Merge two independently edited versions of one file, given their common
 * ancestor. Never throws for content reasons: falls back to `conflict-copy`
 * with the local bytes so sync can preserve both versions side by side.
 */
export async function mergeDocument(
  base: Buffer,
  local: Buffer,
  remote: Buffer,
  name: string,
): Promise<MergeResult> {
  if (base.equals(local)) return { status: 'remote', data: remote, hasConflicts: false }
  if (base.equals(remote)) return { status: 'local', data: local, hasConflicts: false }
  if (local.equals(remote)) return { status: 'local', data: local, hasConflicts: false }

  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  if (TEXT_EXTENSIONS.has(ext)) {
    const outcome = mergeThreeWay(
      textLines(base.toString('utf8')),
      textLines(local.toString('utf8')),
      textLines(remote.toString('utf8')),
    )
    const trailing = local.toString('utf8').endsWith('\n') ? '\n' : ''
    return {
      status: 'merged',
      data: Buffer.from(outcome.text + trailing, 'utf8'),
      hasConflicts: outcome.hasConflicts,
      ...(outcome.hasConflicts ? { note: '两端修改了同一段文字，已用冲突标记保留双方内容' } : {}),
    }
  }

  if (!OOXML_EXTENSIONS.has(ext)) {
    return {
      status: 'conflict-copy',
      data: local,
      hasConflicts: true,
      note: '此格式无法自动融合，已保留云端版本副本',
    }
  }

  try {
    const [baseZip, localZip, remoteZip] = await Promise.all([
      loadZip(base),
      loadZip(local),
      loadZip(remote),
    ])
    const localDiff = zipChangedEntries(baseZip, localZip)
    const remoteDiff = zipChangedEntries(baseZip, remoteZip)
    const overlapping = [...localDiff.changed].filter((n) => remoteDiff.changed.has(n))
    const merged = new JSZip()
    const applyEntry = (entryName: string, data: Buffer) => {
      merged.file(entryName, data)
    }

    for (const entryName of new Set([
      ...baseZip.entries.keys(),
      ...localZip.entries.keys(),
      ...remoteZip.entries.keys(),
    ])) {
      const deletedOnLocal = localDiff.deleted.has(entryName) && !remoteDiff.changed.has(entryName)
      const deletedOnRemote = remoteDiff.deleted.has(entryName) && !localDiff.changed.has(entryName)
      if (deletedOnLocal || deletedOnRemote) continue
      if (overlapping.includes(entryName)) {
        // The chunk pattern follows the package type (docx/xlsx/pptx), not the
        // inner part's .xml extension.
        const chunksBase = xmlChunks(baseZip.entries.get(entryName)!.toString('utf8'), name)
        const chunksLocal = xmlChunks(localZip.entries.get(entryName)!.toString('utf8'), name)
        const chunksRemote = xmlChunks(remoteZip.entries.get(entryName)!.toString('utf8'), name)
        const outcome = mergeThreeWay(chunksBase, chunksLocal, chunksRemote, false, '')
        const xml = outcome.text
        if (outcome.hasConflicts || !isPlausibleXml(xml)) {
          if (METADATA_PARTS.has(entryName)) {
            const localXml = localZip.entries.get(entryName)!.toString('utf8')
            if (isPlausibleXml(localXml)) {
              applyEntry(entryName, Buffer.from(localXml, 'utf8'))
              continue
            }
          }
          return {
            status: 'conflict-copy',
            data: local,
            hasConflicts: true,
            note: '两端修改了同一处内容，无法安全融合，已保留云端版本副本',
          }
        }
        applyEntry(entryName, Buffer.from(xml, 'utf8'))
        continue
      }
      if (localDiff.changed.has(entryName)) {
        applyEntry(entryName, localZip.entries.get(entryName)!)
      } else if (remoteDiff.changed.has(entryName)) {
        applyEntry(entryName, remoteZip.entries.get(entryName)!)
      } else if (baseZip.entries.has(entryName)) {
        applyEntry(entryName, baseZip.entries.get(entryName)!)
      }
    }
    // Preserve directory entries that JSZip expects for empty folders
    for (const [entryName, entry] of Object.entries(remoteZip.zip.files)) {
      if (entry.dir && !merged.files[entryName]) merged.folder(entryName)
    }
    const bytes = await merged.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    return {
      status: 'merged',
      data: bytes,
      hasConflicts: false,
      note: '两端修改已自动融合',
    }
  } catch {
    return {
      status: 'conflict-copy',
      data: local,
      hasConflicts: true,
      note: '两端修改无法自动融合，已保留云端版本副本',
    }
  }
}
