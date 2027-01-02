/**
 * Release-notes plumbing for the update card. The updater receives notes as
 * markdown (electron-builder's `releaseNotes` field in latest.yml, or the
 * RELEASE-NOTES asset attached to the GitHub release) and the frameless card
 * shows them as plain text, so markdown syntax is flattened here instead of
 * teaching the renderer a markdown parser.
 */

/** Cap so a very long release body cannot bloat the state pushed over IPC. */
const MAX_NOTES_LENGTH = 3200

/** Flattens release-note markdown into the plain text the card renders. */
export function formatReleaseNotes(raw: string | null | undefined): string | null {
  if (!raw) return null
  let text = raw.replace(/\r\n?/g, '\n')
  text = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '')
  // drop fence markers, keep the code lines themselves
  text = text.replace(/^\s*```.*$/gm, '')
  // images/links -> their label so the text stays readable
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  // inline emphasis and inline code
  text = text.replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/`([^`]+)`/g, '$1')
  // headings lose their hashes, bullets become dots
  text = text.replace(/^\s*#{1,6}\s+/gm, '')
  text = text.replace(/^\s*[-*+]\s+/gm, '• ')
  // horizontal rules are noise in a text block
  text = text.replace(/^\s*([-*_]\s*){3,}$/gm, '')
  text = text
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!text) return null
  if (text.length > MAX_NOTES_LENGTH) {
    text = `${text.slice(0, MAX_NOTES_LENGTH).replace(/\s+\S*$/, '')}…`
  }
  return text
}

/**
 * Reads the `releaseNotes` field out of electron-builder's latest.yml. It is
 * written either as a block scalar (`|` / `|-` / `>` / `>-`) or as a quoted /
 * plain scalar on the same line. Returns null when the feed carries none.
 */
export function releaseNotesFromYml(yml: string): string | null {
  const lines = yml.replace(/\r\n?/g, '\n').split('\n')
  const index = lines.findIndex((line) => /^releaseNotes:\s*/.test(line))
  if (index === -1) return null
  const header = lines[index].replace(/^releaseNotes:\s*/, '').trim()
  if (/^[|>][+-]?$/.test(header)) {
    const block: string[] = []
    for (let i = index + 1; i < lines.length; i++) {
      const line = lines[i]
      if (line.trim() === '') {
        block.push('')
        continue
      }
      if (!/^[ \t]/.test(line)) break
      block.push(line)
    }
    const indents = block
      .filter((line) => line.trim())
      .map((line) => /^[ \t]*/.exec(line)![0].length)
    const indent = indents.length ? Math.min(...indents) : 0
    const text = block
      .map((line) => line.slice(indent))
      .join('\n')
      .trim()
    return text || null
  }
  if (header.startsWith('"') && header.endsWith('"') && header.length >= 2) {
    try {
      return (JSON.parse(header) as string) || null
    } catch {
      return header.slice(1, -1).replace(/\\n/g, '\n') || null
    }
  }
  if (header.startsWith("'") && header.endsWith("'") && header.length >= 2) {
    return header.slice(1, -1).replace(/''/g, "'") || null
  }
  return header || null
}
