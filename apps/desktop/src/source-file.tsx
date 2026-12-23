import { useEffect, useRef, useState } from 'react'
import type { ThemedToken } from 'shiki'
import { tr } from '@aibo/words'
import { Status, useHost } from './shared'
import './source-file.css'

type Source = {
  path: string
  version: string
  same?: true
  text?: string
  changed?: [number, number][]
  large?: true
  binary?: true
}
const languages: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  css: 'css',
  scss: 'scss',
  html: 'html',
  vue: 'vue',
  svelte: 'svelte',
  md: 'markdown',
  mdx: 'mdx',
  py: 'python',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  sql: 'sql',
  xml: 'xml',
  svg: 'xml',
  dockerfile: 'docker',
  lua: 'lua',
  dart: 'dart'
}
async function paint(path: string, text: string) {
  const lang =
    languages[
      path
        .split(/[./\\]/)
        .pop()!
        .toLowerCase()
    ]
  if (!lang || text.length > 300_000) return
  const [{ createHighlighter }, { createJavaScriptRegexEngine }] = await Promise.all([
    import('shiki'),
    import('shiki/engine/javascript')
  ])
  const shiki = await createHighlighter({
    themes: ['dark-plus'],
    langs: [lang],
    engine: createJavaScriptRegexEngine({ forgiving: true })
  })
  try {
    return shiki.codeToTokensBase(text, { lang: lang as 'typescript', theme: 'dark-plus' })
  } finally {
    shiki.dispose()
  }
}

/** A file of the work folder, as it is on disk now. Lines changed since the last commit are marked. */
// A saved tab may only hold a web address, so a file in the work folder is kept
// under a host name that can never exist.
const folder = 'http://folder.invalid/'
export const fileAddress = (path: string) =>
  folder + path.split(/[/\\]/).map(encodeURIComponent).join('/')
export const filePath = (url?: string) =>
  url?.startsWith(folder) ? decodeURIComponent(url.slice(folder.length)) : undefined

/** The file as it is, and as an agent goes on changing it. */
function useFile(query: string, active: boolean) {
  const { client } = useHost()
  const [state, set] = useState<{ query: string; data?: Source; error?: unknown }>()
  const have = useRef<string>(undefined)
  const [again, retry] = useState(0)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read(whole?: boolean) {
      clearTimeout(timer)
      const known = !whole && have.current ? '&version=' + encodeURIComponent(have.current) : ''
      try {
        const data = await client.request<Source>(query + known, { signal: controller.signal })
        if (controller.signal.aborted) return
        have.current = data.version
        if (!data.same) set({ query, data })
      } catch (error) {
        if (controller.signal.aborted) return
        have.current = undefined
        set((now) => ({ query, error, data: now?.query === query ? now.data : undefined }))
      }
      timer = setTimeout(read, document.hidden ? 8000 : 1500)
    }
    // Refresh immediately when returning to the window, even between polls.
    const update = () => void read(true)
    update()
    window.addEventListener('focus', update)
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('focus', update)
    }
  }, [client, query, active, again])
  const now = state?.query === query ? state : undefined
  return { data: now?.data, error: now?.error, reload: () => retry((n) => n + 1) }
}

export function SourceFile({ path, url, active }: { path: string; url: string; active: boolean }) {
  const query = url + (url.includes('?') ? '&' : '?') + 'path=' + encodeURIComponent(path)
  const file = useFile(query, active)
  const [lines, show] = useState<ThemedToken[][]>()
  const text = file.data?.text
  useEffect(() => {
    let current = true
    if (text !== undefined)
      void paint(path, text).then(
        (next) => current && show(next),
        () => {}
      )
    return () => {
      current = false
    }
  }, [path, text])
  if (!file.data) return <Status {...file} />
  if (text === undefined)
    return (
      <div className="d-empty">
        {file.data.large ? tr('This file is too large') : tr("This file can't be shown as text")}
      </div>
    )
  const plain = text.replace(/\r?\n$/, '').split(/\r?\n/)
  const fresh = (n: number) => file.data!.changed?.some(([a, b]) => n >= a && n <= b)
  return (
    <section className="sf" aria-label={path}>
      <header>{path}</header>
      <pre tabIndex={0}>
        {plain.map((line, i) => (
          <code key={i} data-changed={fresh(i + 1) || undefined}>
            <i>{i + 1}</i>
            {lines?.[i]?.map((t) => t.content).join('') === line
              ? lines[i].map((t, n) => (
                  <span key={n} style={{ color: t.color }}>
                    {t.content}
                  </span>
                ))
              : line}
            {'\n'}
          </code>
        ))}
      </pre>
    </section>
  )
}
