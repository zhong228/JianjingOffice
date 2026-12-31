/**
 * Chinese display names for the AI provider dropdowns. Bare English brand
 * labels ("Ling", "Spark", "Doubao"…) read as interchangeable gibberish to
 * many Chinese users — they cannot tell which vendor each entry belongs to,
 * so the zh locales show the vendor's own Chinese brand name alongside it.
 * Non-zh locales keep the shipped English labels untouched.
 */
const PROVIDER_ZH_LABELS: Record<string, string> = {
  // chat providers (AI_PROVIDERS)
  codex: 'Codex CLI（OpenAI 命令行）',
  anthropic: 'Claude',
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek 深度求索',
  openai: 'OpenAI',
  kimi: 'Kimi · 月之暗面',
  glm: '智谱 GLM（国内免费）',
  qwen: '通义千问 Qwen',
  doubao: '豆包 · 火山方舟',
  mimo: '小米 MiMo',
  hunyuan: '腾讯混元 Hunyuan',
  ling: '蚂蚁 Ling',
  spark: '讯飞星火 Spark',
  longcat: '美团 LongCat',
  minimax: 'MiniMax',
  xai: 'xAI Grok',
  mistral: 'Mistral',
  openrouter: 'OpenRouter · 聚合网关',
  requesty: 'Requesty · 聚合网关',
  opper: 'Opper',
  cheaperinference: 'Cheaper Inference',
  atlascloud: 'Atlas Cloud',
  runcrate: 'RunCrate',
  cloudgpu: 'CloudGPU',
  siliconflow: '硅基流动 SiliconFlow',
  ppio: 'PPIO 派欧云',
  'opencode-zen': 'OpenCode Zen',
  'opencode-go': 'OpenCode Go',
  commandcode: 'Command Code',
  custom: '自定义服务',
  // image providers (AI_MEDIA_PROVIDERS)
  jianjingoffice: '简境Office',
  stability: 'Stability AI',
  bfl: 'FLUX · Black Forest Labs',
  microsoft: '微软 MAI-Image',
  // web-search providers (AI_SEARCH_PROVIDERS)
  serper: 'Serper · 谷歌搜索',
  serply: 'Serply · 谷歌搜索',
  searchapi: 'SearchApi · 聚合搜索',
  tavily: 'Tavily · 联网搜索',
  parallel: 'Parallel · 联网搜索',
  exa: 'Exa · 联网搜索',
  firecrawl: 'Firecrawl · 网页抓取',
  keenable: 'Keenable · 免密搜索',
}

/** zh locales see the Chinese brand name; every other locale keeps the shipped label */
export function providerLabel(lang: string, id: string, label: string): string {
  if (!lang.startsWith('zh')) return label
  return PROVIDER_ZH_LABELS[id] ?? label
}

/** Chinese labels for the thinking-effort ladder shown next to the model pick */
const THINKING_ZH_LABELS: Record<string, string> = {
  minimal: '极简',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最大',
}

export function thinkingLabel(lang: string, level: string): string {
  if (!lang.startsWith('zh')) return level
  return THINKING_ZH_LABELS[level] ?? level
}
