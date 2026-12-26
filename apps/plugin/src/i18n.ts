type Locale = 'zh-CN' | 'en'
type Pair = readonly [chinese: string, english: string]
type Fields<S extends string> = S extends `${string}{${infer Name}}${infer Rest}` ? Name | Fields<Rest> : never
type MatchingFields<P extends Pair> = [Fields<P[0]>, Fields<P[1]>] extends [Fields<P[1]>, Fields<P[0]>] ? P : never
type Values = Record<string, string | number>
type Arguments<S extends string> = [Fields<S>] extends [never] ? [] : [Record<Fields<S>, string | number>]

// Standalone consumers use the original Chinese copy. SiYuan supplies its
// language on every plugin load, before commands, settings or tabs are created.
let language: Locale = 'zh-CN'

export function setLocale(value: unknown) {
  language = typeof value === 'string' && /^zh(?:[-_]|$)/i.test(value.trim()) ? 'zh-CN' : 'en'
}

export const locale = (): Locale => language
export const t = (zh: string, en: string) => language === 'zh-CN' ? zh : en

// Catalogs can be imported before onload. Select the text only when it is used.
export function messages<const T extends Record<string, Pair>>(catalog: T & { [K in keyof T]: MatchingFields<T[K]> }) {
  return function translate<K extends keyof T>(key: K, ...args: Arguments<T[K][0]>): string {
    const template = catalog[key][language === 'zh-CN' ? 0 : 1]
    const values: Values | undefined = args[0]
    if (!values) return template
    return template.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (match, field: string) =>
      Object.hasOwn(values, field) ? String(values[field]) : match)
  }
}
