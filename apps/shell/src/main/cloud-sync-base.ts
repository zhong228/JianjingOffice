import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

/**
 * Content-addressed store of the last synced bytes for each file.
 *
 * Three-way merging needs the common ancestor (what both devices started from),
 * not just its hash. Keeping one blob per distinct synced version lets the
 * merger combine two independent edits without losing either one, while the
 * sha256 key naturally deduplicates unchanged files.
 */
export class SyncBaseStore {
  private readonly dir: string
  private readonly maxBytes: number

  constructor(dir: string, maxBytes = 200 * 1024 * 1024) {
    this.dir = dir
    this.maxBytes = maxBytes
  }

  private pathFor(hash: string): string {
    return join(this.dir, `${hash}.bin`)
  }

  get(hash: string | undefined): Buffer | null {
    if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null
    try {
      return readFileSync(this.pathFor(hash))
    } catch {
      return null
    }
  }

  put(data: Buffer): string {
    const hash = createHash('sha256').update(data).digest('hex')
    const target = this.pathFor(hash)
    if (existsSync(target)) return hash
    mkdirSync(this.dir, { recursive: true })
    const temp = join(this.dir, `${hash}.${process.pid}.tmp`)
    try {
      writeFileSync(temp, data)
      renameSync(temp, target)
    } catch {
      try {
        unlinkSync(temp)
      } catch {
        /* temp never created */
      }
    }
    this.prune(hash)
    return hash
  }

  /** Keep the referenced hashes, dropping the oldest blobs when over budget. */
  prune(keepHash?: string): void {
    let entries: { name: string; path: string; mtimeMs: number; size: number }[] | undefined
    try {
      entries = readdirSync(this.dir)
        .filter((name) => /^[0-9a-f]{64}\.bin$/.test(name))
        .map((name) => {
          const path = join(this.dir, name)
          try {
            const st = statSync(path)
            return { name, path, mtimeMs: st.mtimeMs, size: st.size }
          } catch {
            return null
          }
        })
        .filter((e): e is NonNullable<typeof e> => e !== null)
    } catch {
      return
    }
    if (!entries) return
    const keep = keepHash ? `${keepHash}.bin` : ''
    let total = entries.reduce((sum, e) => sum + e.size, 0)
    let count = entries.length
    if (total <= this.maxBytes && count <= 500) return
    const candidates = entries.filter((e) => e.name !== keep).sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const entry of candidates) {
      if (total <= this.maxBytes && count <= 500) break
      try {
        unlinkSync(entry.path)
        total -= entry.size
        count--
      } catch {
        /* best effort */
      }
    }
  }
}
