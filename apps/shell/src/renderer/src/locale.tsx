import { createContext, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { createI18n, htmlDir, htmlLang, type Lang, type Params } from '@jianjingoffice/i18n'
import { strings } from './strings'

const translate = createI18n(strings)

export type StringKey = keyof typeof strings.zh
export type TFunc = (key: StringKey, params?: Params) => string

interface LocaleValue {
  lang: Lang
  setLang: (lang: Lang) => void
}

const LocaleContext = createContext<LocaleValue>({ lang: 'zh', setLang: () => {} })

export function LocaleProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial)
  const value = useMemo<LocaleValue>(
    () => ({
      lang,
      setLang: (next) => {
        // the main process rejects when app-settings.json is unwritable; a language
        // committed here first would survive only until the next launch
        window.aiOffice.setLanguage(next).then(
          () => {
            setLangState(next)
            document.documentElement.lang = htmlLang(next)
            document.documentElement.dir = htmlDir(next)
          },
          (err: unknown) => console.warn('language not saved', err),
        )
      },
    }),
    [lang],
  )
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

export interface I18n {
  lang: Lang
  setLang: (lang: Lang) => void
  t: TFunc
  /** BCP-47 locale for date/number formatting */
  dateLocale: string
}

/** appended to the ask panel's system prompt: replies follow the user's message language, falling back to the UI language */
const AI_LANG_DIRECTIVES: Record<Lang, string> = {
  zh: '\n\n用与用户消息相同的语言回复；无法判断用户消息的语言时，用简体中文回复。',
  en: "\n\nReply in the same language as the user's message; if it cannot be determined, reply in English.",
  ja: '\n\nユーザーのメッセージと同じ言語で返信してください。言語を判別できない場合は日本語で返信してください。',
  ko: '\n\n사용자 메시지와 같은 언어로 답변하세요. 언어를 판단할 수 없으면 한국어로 답변하세요.',
  fr: "\n\nRéponds dans la même langue que le message de l'utilisateur ; si elle ne peut pas être déterminée, réponds en français.",
  de: '\n\nAntworte in derselben Sprache wie die Nachricht des Benutzers; lässt sie sich nicht bestimmen, antworte auf Deutsch.',
  es: '\n\nResponde en el mismo idioma que el mensaje del usuario; si no se puede determinar, responde en español.',
  th: '\n\nตอบเป็นภาษาเดียวกับข้อความของผู้ใช้ หากไม่สามารถระบุได้ ให้ตอบเป็นภาษาไทย',
  id: '\n\nBalas dalam bahasa yang sama dengan pesan pengguna; jika tidak dapat ditentukan, balas dalam bahasa Indonesia.',
  ru: '\n\nОтвечай на том же языке, что и сообщение пользователя; если его невозможно определить, отвечай на русском.',
  ar: '\n\nأجب بنفس لغة رسالة المستخدم؛ وإذا تعذر تحديدها، فأجب باللغة العربية.',
  pt: '\n\nResponda no mesmo idioma da mensagem do usuário; se não for possível determiná-lo, responda em português.',
  it: "\n\nRispondi nella stessa lingua del messaggio dell'utente; se non può essere determinata, rispondi in italiano.",
  pl: '\n\nOdpowiadaj w tym samym języku, co wiadomość użytkownika; jeśli nie da się go ustalić, odpowiadaj po polsku.',
  cs: '\n\nOdpovídej ve stejném jazyce jako zpráva uživatele; pokud ho nelze určit, odpovídej česky.',
  nl: '\n\nAntwoord in dezelfde taal als het bericht van de gebruiker; als die niet te bepalen is, antwoord dan in het Nederlands.',
  ms: '\n\nBalas dalam bahasa yang sama dengan mesej pengguna; jika tidak dapat ditentukan, balas dalam bahasa Melayu.',
  he: '\n\nהשב באותה שפה של הודעת המשתמש; אם לא ניתן לקבוע אותה, השב בעברית.',
  hi: '\n\nउपयोगकर्ता के संदेश की भाषा में ही उत्तर दें; यदि भाषा निर्धारित न हो सके, तो हिंदी में उत्तर दें।',
  'zh-TW': '\n\n用與使用者訊息相同的語言回覆；無法判斷使用者訊息的語言時，用繁體中文回覆。',
  vi: '\n\nTrả lời bằng ngôn ngữ của tin nhắn người dùng; nếu không xác định được, hãy trả lời bằng tiếng Việt.',
  tr: '\n\nKullanıcının iletisiyle aynı dilde yanıt ver; dil belirlenemiyorsa Türkçe yanıt ver.',
  hu: '\n\nVálaszolj ugyanazon a nyelven, amelyen a felhasználó üzenete szól; ha ez nem állapítható meg, válaszolj magyarul.',
}

/** the reasoning trace is model output too: ask for it in the same language as the answer */
const AI_THINK_DIRECTIVES: Record<Lang, string> = {
  zh: '\n请用与回复相同的语言进行内部思考（思考过程）。',
  en: '\nDo your internal reasoning (thinking) in the same language as your reply.',
  ja: '\n内部の思考（推論）も返信と同じ言語で行ってください。',
  ko: '\n내부 추론(사고 과정)도 답변과 같은 언어로 작성하세요.',
  fr: '\nEffectue aussi ton raisonnement interne (réflexion) dans la même langue que ta réponse.',
  de: '\nDenke auch intern (Gedankengang) in derselben Sprache wie deine Antwort.',
  es: '\nRazona también internamente (proceso de pensamiento) en el mismo idioma que tu respuesta.',
  th: '\nให้คิดภายใน (กระบวนการคิด) ด้วยภาษาเดียวกับคำตอบของคุณ',
  id: '\nLakukan penalaran internal (proses berpikir) dalam bahasa yang sama dengan jawaban Anda.',
  ru: '\nВнутренние рассуждения (ход мыслей) также веди на том же языке, что и ответ.',
  ar: '\nفكّر داخليًا (عملية التفكير) باللغة نفسها التي تكتب بها الرد.',
  pt: '\nRaciocine internamente (processo de pensamento) no mesmo idioma da sua resposta.',
  it: '\nRagiona internamente (processo di pensiero) nella stessa lingua della tua risposta.',
  pl: '\nProwadź wewnętrzne rozumowanie (proces myślenia) w tym samym języku co odpowiedź.',
  cs: '\nVnitřní uvažování (myšlenkový proces) veď ve stejném jazyce jako odpověď.',
  nl: '\nDenk intern (denkproces) in dezelfde taal als je antwoord.',
  ms: '\nLakukan penaakulan dalaman (proses berfikir) dalam bahasa yang sama dengan jawapan anda.',
  he: '\nחשוב בפנים (תהליך החשיבה) באותה שפה של התשובה.',
  hi: '\nआंतरिक तर्क (सोचने की प्रक्रिया) भी उसी भाषा में करें जिसमें उत्तर दें।',
  'zh-TW': '\n請用與回覆相同的語言進行內部思考（思考過程）。',
  vi: '\nHãy suy luận nội bộ (quá trình suy nghĩ) bằng cùng ngôn ngữ với câu trả lời.',
  tr: '\nİçsel akıl yürütmeyi (düşünme sürecini) de yanıtınızla aynı dilde yapın.',
  hu: '\nA belső gondolkodást (érvelést) is ugyanazon a nyelven végezd, mint a választ.',
}

export function aiLangDirective(lang: Lang): string {
  return AI_LANG_DIRECTIVES[lang] + AI_THINK_DIRECTIVES[lang]
}

/** BCP-47 locale per UI language, for date/number formatting */
const DATE_LOCALES: Record<Lang, string> = {
  zh: 'zh-CN',
  en: 'en-US',
  ja: 'ja-JP',
  ko: 'ko-KR',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
  th: 'th-TH',
  id: 'id-ID',
  ru: 'ru-RU',
  ar: 'ar-SA',
  pt: 'pt-BR',
  it: 'it-IT',
  pl: 'pl-PL',
  cs: 'cs-CZ',
  nl: 'nl-NL',
  ms: 'ms-MY',
  he: 'he-IL',
  hi: 'hi-IN',
  'zh-TW': 'zh-TW',
  vi: 'vi-VN',
  tr: 'tr-TR',
  hu: 'hu-HU',
}

export function useI18n(): I18n {
  const { lang, setLang } = useContext(LocaleContext)
  return {
    lang,
    setLang,
    t: (key, params) => translate(lang, key, params),
    dateLocale: DATE_LOCALES[lang],
  }
}
