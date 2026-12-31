import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentToolCall } from '@jianjingoffice/agent-core'
import { ThinkTagFilter, splitThinkTags } from '../src/protocols/think-tags'
import { streamForProvider } from '../src/stream'
import { okResponse, sseStream } from './test-utils'

const feed = (chunks: string[]) => {
  const filter = new ThinkTagFilter()
  let text = ''
  let reasoning = ''
  for (const chunk of chunks) {
    const part = filter.push(chunk)
    text += part.text
    reasoning += part.reasoning
  }
  const tail = filter.flush()
  return { text: text + tail.text, reasoning: reasoning + tail.reasoning }
}

describe('ThinkTagFilter: inline think blocks from content deltas', () => {
  it('splits a whole thinking block off the front when delivered in one piece', () => {
    expect(feed(['<think>I should check the sheet first.</think>', '\n\n这是表格。'])).toEqual({
      text: '这是表格。',
      reasoning: 'I should check the sheet first.',
    })
  })

  it('recognises a tag boundary that arrives split across many deltas', () => {
    expect(feed(['<th', 'ink>think ', 'in', ' pieces</th', 'ink>\n\n答', '案'])).toEqual({
      text: '答案',
      reasoning: 'think in pieces',
    })
  })

  it('holds back a lone "<" until it knows whether it is a tag', () => {
    expect(feed(['<', 'div>x</div>'])).toEqual({ text: '<div>x</div>', reasoning: '' })
  })

  it('passes replies with no thinking block through untouched', () => {
    expect(feed(['你好', '，世界'])).toEqual({ text: '你好，世界', reasoning: '' })
  })

  it('only treats a tag at the very start as a thinking block', () => {
    const out = feed(['普通文字里出现 ', '<think>示例'])
    expect(out).toEqual({ text: '普通文字里出现 <think>示例', reasoning: '' })
  })

  it('handles the <thinking> variant and a missing closing tag at stream end', () => {
    expect(feed(['<thinking>hal', 'fway'])).toEqual({ text: '', reasoning: 'halfway' })
  })

  it('splits a complete non-streamed body', () => {
    expect(splitThinkTags('\n<think>思考内容</think>\n\n最终回答')).toEqual({
      text: '最终回答',
      reasoning: '思考内容',
    })
  })
})

describe('openai-compatible stream: inline think routed to reasoning', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('emits reasoning through onReasoningDelta and leaves only the answer on onDelta', async () => {
    const deltas: string[] = []
    const reasoning: string[] = []
    const toolCalls: AgentToolCall[] = []
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          okResponse(
            sseStream([
              'data: {"choices":[{"delta":{"content":"<thi"}}]}',
              'data: {"choices":[{"delta":{"content":"nk>用户想知道表格是什么。"}}]}',
              'data: {"choices":[{"delta":{"content":"这个表是人员档案。</think>"}}]}',
              'data: {"choices":[{"delta":{"content":"这是人员档案表。"},"finish_reason":"stop"}]}',
              'data: [DONE]',
            ]),
          ),
        ),
    )
    await streamForProvider(
      'openai',
      { apiKey: 'k', model: 'glm-z1-flash' },
      'sys',
      [{ role: 'user', text: '这个表是什么' }],
      [],
      100,
      {
        signal: new AbortController().signal,
        onDelta: (text) => deltas.push(text),
        onReasoningDelta: (text) => reasoning.push(text),
        onToolCall: (call) => toolCalls.push(call),
      },
    )
    expect(deltas.join('')).toBe('这是人员档案表。')
    expect(reasoning.join('')).toBe('用户想知道表格是什么。这个表是人员档案。')
    expect(toolCalls).toEqual([])
  })
})
