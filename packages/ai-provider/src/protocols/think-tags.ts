/**
 * Some OpenAI-compatible models (Zhipu's GLM-Z1 family, self-hosted R1 vLLM /
 * llama.cpp builds) put their reasoning inside the ordinary `content` stream
 * wrapped in a literal thinking tag instead of a `reasoning_content` field.
 * Left alone that text lands in the answer as a wall of raw reasoning — often
 * in English regardless of the UI language — so it is split back out here and
 * routed to the reasoning channel the UI already treats as "thinking".
 *
 * The tags may arrive split across any number of deltas, so this is a small
 * state machine that holds back just enough of the tail to recognise a tag
 * boundary; the opening tag only counts at the very start of the reply.
 */

export interface ThinkSplit {
  /** answer prose, tags and reasoning removed */
  text: string
  /** the reasoning the model wrapped in thinking tags */
  reasoning: string
}

const OPEN_TAGS = ['<think', '<thinking']
const OPEN_RE = /^<(?:think|thinking)\s*>/i
const CLOSE_TAGS = ['</think>', '</thinking>']
const MAX_TAG_LEN = Math.max(...CLOSE_TAGS.map((t) => t.length))

/** every opening delimiter spelling a partial tag could still grow into */
const OPEN_CANDIDATES = OPEN_TAGS.flatMap((tag) => [`${tag}>`, `${tag} >`])

type Mode = 'sniff' | 'text' | 'think'

/** Finds the longest suffix of `s` that is a proper prefix of one of `tags`. */
function holdbackLength(s: string, tags: readonly string[]): number {
  const lower = s.toLowerCase()
  for (let n = Math.min(lower.length, MAX_TAG_LEN - 1); n > 0; n--) {
    const suffix = lower.slice(lower.length - n)
    if (tags.some((tag) => tag.startsWith(suffix))) return n
  }
  return 0
}

export class ThinkTagFilter {
  private mode: Mode = 'sniff'
  private buf = ''
  /** after a thinking block, drop the blank lines that separate it from the answer */
  private trimLead = false

  /** Feeds one content delta; returns the part that is answer text and the part that is reasoning. */
  push(chunk: string): ThinkSplit {
    this.buf += chunk
    return this.drain(false)
  }

  /** Call once at end of stream so held-back characters are not lost. */
  flush(): ThinkSplit {
    return this.drain(true)
  }

  private drain(final: boolean): ThinkSplit {
    let text = ''
    let reasoning = ''

    for (;;) {
      if (this.mode === 'sniff') {
        // leading whitespace is kept out of the sniff so "\n\n<think>" still matches
        const trimmed = this.buf.replace(/^\s+/, '')
        if (trimmed === '') {
          if (final) {
            text += this.buf
            this.buf = ''
          }
          break
        }
        const lower = trimmed.toLowerCase()
        if (OPEN_TAGS.some((tag) => lower.startsWith(tag))) {
          const match = OPEN_RE.exec(trimmed)
          if (match) {
            this.mode = 'think'
            this.buf = trimmed.slice(match[0].length)
            continue
          }
          // " think" without its ">" yet: a partial tag, unless the stream ended
          if (!final && OPEN_CANDIDATES.some((c) => c.startsWith(lower))) break
        } else if (!final && OPEN_CANDIDATES.some((c) => c.startsWith(lower))) {
          // "<", "<t", "<think " ... could still become an opening tag
          break
        }
        // some other markup ({...}, HTML, plain prose): the whole reply is answer text
        this.mode = 'text'
        continue
      }

      if (this.mode === 'think') {
        // Find the earliest closing tag; it may itself be split across deltas.
        const lower = this.buf.toLowerCase()
        let closeAt = -1
        let closeTag = ''
        for (const tag of CLOSE_TAGS) {
          const at = lower.indexOf(tag)
          if (at >= 0 && (closeAt < 0 || at < closeAt)) {
            closeAt = at
            closeTag = tag
          }
        }
        if (closeAt >= 0) {
          reasoning += this.buf.slice(0, closeAt)
          this.buf = this.buf.slice(closeAt + closeTag.length)
          this.mode = 'text'
          this.trimLead = true
          continue
        }
        if (final) {
          reasoning += this.buf
          this.buf = ''
          break
        }
        const hold = holdbackLength(this.buf, CLOSE_TAGS)
        const flush = this.buf.length - hold
        if (flush > 0) {
          reasoning += this.buf.slice(0, flush)
          this.buf = this.buf.slice(flush)
        }
        break
      }

      // mode === 'text'
      if (this.trimLead) {
        const stripped = this.buf.replace(/^\s+/, '')
        if (stripped === '') {
          this.buf = ''
          if (final) break
          // only blank lines so far: wait for the answer's first character
          break
        }
        this.buf = stripped
        this.trimLead = false
      }
      if (this.buf) {
        text += this.buf
        this.buf = ''
      }
      break
    }

    return { text, reasoning }
  }
}

/** One-shot split for a complete (non-streamed) reply body. */
export function splitThinkTags(content: string): ThinkSplit {
  const filter = new ThinkTagFilter()
  const first = filter.push(content)
  const tail = filter.flush()
  const reasoning = (first.reasoning + tail.reasoning).trim()
  return { text: first.text + tail.text, reasoning }
}
