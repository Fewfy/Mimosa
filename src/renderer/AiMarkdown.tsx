import { memo, useMemo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import rehypeKatex, { type Options as RehypeKatexOptions } from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { normalizeMathDelimiters } from './math-markdown'

const KATEX_OPTIONS: Readonly<RehypeKatexOptions> = {
  strict: 'ignore',
  trust: false,
  errorColor: '#a14537',
  maxSize: 500,
  maxExpand: 1000
}

const REMARK_PLUGINS = [remarkGfm, remarkMath]
const REHYPE_PLUGINS = [[rehypeKatex, KATEX_OPTIONS] as [typeof rehypeKatex, Readonly<RehypeKatexOptions>]]

const MARKDOWN_COMPONENTS: Components = {
  a: ({ href, children }) => href
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <>{children}</>,
  img: () => null
}

function allowHttpsUrl(url: string): string {
  return /^https:\/\//i.test(url) ? url : ''
}

type AiMarkdownProps = {
  content: string
}

export const AiMarkdown = memo(function AiMarkdown({ content }: AiMarkdownProps) {
  const normalized = useMemo(() => normalizeMathDelimiters(content), [content])

  return <div className="ai-markdown">
    <Markdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      skipHtml
      urlTransform={allowHttpsUrl}
      components={MARKDOWN_COMPONENTS}
    >{normalized}</Markdown>
  </div>
})
