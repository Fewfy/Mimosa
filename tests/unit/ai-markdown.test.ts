import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AiMarkdown } from '../../src/renderer/AiMarkdown'
import { AiPanel } from '../../src/renderer/AiPanel'

function renderMarkdown(content: string): string {
  return renderToStaticMarkup(createElement(AiMarkdown, { content }))
}

describe('AiMarkdown', () => {
  it('renders inline math in both $...$ and \\(...\\) syntax with KaTeX', () => {
    const html = renderMarkdown('Energy is $E = mc^2$ and angle is \\(\\alpha + \\beta\\).')
    expect(html.match(/class="katex"/g)).toHaveLength(2)
    expect(html).not.toContain('katex-display')
    expect(html).toContain('E = mc^2')
    expect(html).toContain('\\alpha + \\beta')
  })

  it('renders display math for multiline $$, standalone single-line $$, and \\[...\\]', () => {
    const content = [
      '$$\n\\sum_{i=1}^n i = \\frac{n(n+1)}{2}\n$$',
      '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$',
      '\\[\n\\begin{aligned}\na &= b + c \\\\[6pt]\nd &= e + f\n\\end{aligned}\n\\]'
    ].join('\n\n')
    const html = renderMarkdown(content)
    expect(html.match(/class="katex-display"/g)).toHaveLength(3)
    expect(html).not.toContain('katex-error')
  })

  it('renders CJK text inside \\text{...} without throwing or error spans', () => {
    const html = renderMarkdown('$$\\text{总成本} = c_1 + c_2$$')
    expect(html).toContain('class="katex-display"')
    expect(html).toContain('总成本')
    expect(html).not.toContain('katex-error')
  })

  it('renders currency alongside \\(...\\) without corrupting either', () => {
    const html = renderMarkdown('Price is $50, so \\(x = 2\\) holds.')
    expect(html).toContain('Price is $50, so ')
    expect(html.match(/class="katex"/g)).toHaveLength(1)
    expect(html).not.toContain('katex-display')
  })

  it('keeps math delimiters literal inside inline code, fenced code, 4-space fence lines, and indented code blocks', () => {
    const content = [
      'Inline `$a$` and `\\(b\\)`.',
      '```tex\n$$c$$\n\\[d\\]\n```',
      '```text\n    ```\n\\(still_code\\)\n```',
      '    \\(indented_inline\\)',
      '    \\[indented_display\\]'
    ].join('\n\n')
    const html = renderMarkdown(content)
    expect(html).not.toContain('class="katex"')
    expect(html).toContain('<code>$a$</code>')
    expect(html).toContain('<code>\\(b\\)</code>')
    expect(html).toContain('$$c$$')
    expect(html).toContain('\\[d\\]')
    expect(html).toContain('\\(still_code\\)')
    expect(html).toContain('\\(indented_inline\\)')
    expect(html).toContain('\\[indented_display\\]')
  })

  it('keeps 4-space indented $$ lines inside display math blocks instead of closing early', () => {
    const html = renderMarkdown('$$\na = 1\n    $$\n\\(b = 2\\)\n$$')
    expect(html.match(/class="katex-error"/g)).toHaveLength(1)
    expect(html).not.toContain('class="katex"')
    expect(html).toContain('\\(b = 2\\)')
    expect(html).not.toContain('$b = 2$')
  })

  it('renders multiline \\(...\\) with leading Markdown markers as a single inline formula', () => {
    const content = [
      'Sum \\(a\n+ b\\).',
      'Diff \\(a\n- b\\).',
      'Order \\(a +\n1. b\\).',
      'Cmp \\(a\n> b\\).',
      'Comment \\(a % note\n+ b\\).',
      '> Quoted \\(x\n> + y\\).',
      'Hash \\(a\n# b\\).'
    ].join('\n\n')
    const html = renderMarkdown(content)
    expect(html.match(/class="katex"/g)).toHaveLength(6)
    expect(html).not.toContain('class="katex-display"')
    expect(html).not.toContain('<ul>')
    expect(html).not.toContain('<ol>')
    expect(html).not.toContain('<h1>')
    expect(html.match(/<blockquote>/g)).toHaveLength(1)
    expect(html).toContain('<p>Hash <span class="katex-error"')
  })

  it('renders display math cleanly inside nested containers and indented paragraph continuations', () => {
    const content = [
      '- > \\[a = b\\]',
      '> - \\[c = d\\]',
      '- Item\n      \\[e = f\\]',
      'Hello\n    \\[g = h\\]'
    ].join('\n\n')
    const html = renderMarkdown(content)
    expect(html.match(/class="katex-display"/g)).toHaveLength(4)
    expect(html).not.toContain('<code>')
    expect(html).not.toContain('katex-error')
  })

  it('renders math alongside GFM tables, lists, and blockquotes', () => {
    const content = [
      '- Item with \\(x_1\\)',
      '- $$y = mx + b$$',
      '- Item \\[u = v + w\\]',
      '',
      '1. $$a = b$$',
      '',
      '> Quote with \\[z = 1\\]',
      '> $$q = 2$$',
      '',
      '| Name | Formula |',
      '| --- | --- |',
      '| Area | \\[\\pi r^2\\] |'
    ].join('\n')
    const html = renderMarkdown(content)
    expect(html).toContain('<table>')
    expect(html).toContain('<blockquote>')
    expect(html).toContain('<ul>')
    expect(html).toContain('<ol>')
    expect(html.match(/class="katex-display"/g)).toHaveLength(5)
    expect(html.match(/class="katex"/g)?.length).toBeGreaterThanOrEqual(7)
  })

  it('degrades malformed LaTeX cleanly without throwing', () => {
    const html = renderMarkdown('Broken formula: $\\frac{1}{2$ still readable.')
    expect(html).toContain('katex-error')
    expect(html).toContain('#a14537')
    expect(html).toContain('still readable.')
  })

  it('preserves security boundaries for raw HTML, unsafe links, images, and untrusted KaTeX macros', () => {
    const content = [
      '[Safe](https://example.com/doc)',
      '[Unsafe](javascript:alert(1)) [Local](file:///etc/passwd) [Http](http://example.com)',
      '<script>alert(1)</script><img src="x" onerror="alert(1)">',
      '![Img](https://example.com/a.png)',
      '$\\href{javascript:alert(1)}{click}$',
      '$\\url{https://example.com/katex}$',
      '$\\includegraphics{https://example.com/katex.png}$',
      '$\\htmlStyle{color:red}{styled}$'
    ].join('\n\n')
    const html = renderMarkdown(content)
    const anchors = html.match(/<a\b[^>]*>/g) ?? []
    expect(anchors).toHaveLength(1)
    expect(anchors[0]).toContain('href="https://example.com/doc"')
    expect(anchors[0]).toContain('target="_blank"')
    expect(anchors[0]).toContain('rel="noopener noreferrer"')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).not.toMatch(/href="javascript:/i)
    expect(html).not.toMatch(/href="file:/i)
    expect(html).not.toMatch(/href="http:/i)
    expect(html).not.toContain('style="color:red"')
  })
})

describe('AiPanel math rendering scope', () => {
  it('renders KaTeX only in assistant messages and leaves user messages and quotes plain', () => {
    const html = renderToStaticMarkup(createElement(AiPanel, {
      page: 1,
      passage: 'Quoted $E = mc^2$ and \\(a + b\\)',
      conversation: {
        updatedAt: 1,
        messages: [
          { role: 'user', content: 'Explain $x^2$ and \\(y^2\\)', at: 1 },
          { role: 'assistant', content: 'Here is \\(x^2 + y^2\\).', at: 2 }
        ]
      },
      question: '',
      width: 360,
      busy: false,
      error: '',
      onQuestionChange: () => undefined,
      onSend: () => undefined,
      onDeleteConversation: () => undefined,
      onClose: () => undefined,
      onResizeStart: () => undefined,
      onResizeKeyDown: () => undefined
    }))

    expect(html).toContain('<p class="ai-quote">Quoted $E = mc^2$ and \\(a + b\\)</p>')
    expect(html).toContain('<div class="ai-message user"><span class="ai-role">You</span><p>Explain $x^2$ and \\(y^2\\)</p></div>')
    expect(html.match(/class="katex"/g)).toHaveLength(1)
  })
})
