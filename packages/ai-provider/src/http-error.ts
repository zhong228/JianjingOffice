/**
 * Detail text for a non-OK HTTP response body. Real API errors (JSON/plain
 * text) are surfaced as-is, truncated. HTML bodies — an edge/WAF block page or
 * a login page served instead of an API response (e.g. JianjingOffice's SPA shell on
 * a 403) — are replaced with a short readable note, since dumping raw markup
 * into the chat UI is useless to the user.
 */
export function httpBodyDetail(body: string): string {
  const head = body.trimStart().slice(0, 30).toLowerCase()
  const isHtml = ['<!doctype', '<html', '<head', '<body'].some((tag) => head.startsWith(tag))
  if (isHtml) {
    return `the service returned a web page${describeBlockPage(body)} instead of an API response (likely a temporary network or gateway block) — check your connection and retry`
  }
  return body.slice(0, 500)
}

/**
 * A plain-language note appended after the raw detail for the statuses users
 * actually hit (402 balance, 401 key, 429 rate…). Appended — never replaces —
 * so the `HTTP <status>:` prefix and the raw body stay parseable by the
 * heuristic consumers (output-cap, overload, network-error detection).
 */
export function httpStatusNote(status: number): string | null {
  switch (status) {
    case 401:
      return 'API Key 无效或未填写正确'
    case 402:
      return '服务端判定额度不足：余额不足、免费额度用完，或该模型需要单独付费开通；请核对余额与模型是否收费，或改用免费模型'
    case 403:
      return '无权访问该模型或端点（可能是 Key 权限、地区限制或被网关拦截）'
    case 404:
      return '模型名或 API 地址不对（服务端找不到）'
    case 429:
      return '请求太频繁或额度用尽，请稍后再试'
    case 500:
    case 502:
    case 503:
      return '服务端暂时故障，请稍后再试'
    default:
      return null
  }
}

/** the error line: `HTTP <status>: <raw detail>` plus the zh note when one applies */
export function friendlyHttpError(status: number, detail: string): string {
  const note = httpStatusNote(status)
  return note ? `HTTP ${status}: ${detail} —— ${note}` : `HTTP ${status}: ${detail}`
}

/** page title plus Cloudflare's error code / Ray ID when present: enough to tell who blocked the call */
function describeBlockPage(body: string): string {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)?.[1]?.replace(/\s+/g, ' ').trim()
  const code = /error code:?\s*(?:<[^>]+>\s*)*(\d{3,5})/i.exec(body)?.[1]
  const ray = /ray id:?\s*(?:<[^>]+>\s*)*([a-f0-9]{16})/i.exec(body)?.[1]
  const parts = [
    title && `"${title.slice(0, 60)}"`,
    code && `error code ${code}`,
    ray && `ray ${ray}`,
  ].filter(Boolean)
  return parts.length ? ` (${parts.join(', ')})` : ''
}
