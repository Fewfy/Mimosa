import { describe, expect, it } from 'vitest'
import { normalizeMathDelimiters } from '../../src/renderer/math-markdown'

describe('normalizeMathDelimiters', () => {
  describe('inline and display LaTeX delimiters', () => {
    it('converts \\(...\\) inline math to $...$', () => {
      expect(normalizeMathDelimiters('The value is \\(x + 1\\) here.')).toBe('The value is $x + 1$ here.')
    })

    it('converts multiple inline formulas on the same line', () => {
      expect(normalizeMathDelimiters('Given \\(a > 0\\) and \\(b < 1\\), we get \\(a - b\\).')).toBe(
        'Given $a > 0$ and $b < 1$, we get $a - b$.'
      )
    })

    it('converts single-line \\[...\\] to multiline $$ display math', () => {
      expect(normalizeMathDelimiters('\\[E = mc^2\\]')).toBe('$$\nE = mc^2\n$$')
    })

    it('converts multiline \\[...\\] preserving internal lines and \\\\[6pt] row breaks', () => {
      const input = [
        '\\[',
        '\\begin{aligned}',
        'a &= b + c \\\\[6pt]',
        'd &= e + f',
        '\\end{aligned}',
        '\\]'
      ].join('\n')
      expect(normalizeMathDelimiters(input)).toBe([
        '$$',
        '\\begin{aligned}',
        'a &= b + c \\\\[6pt]',
        'd &= e + f',
        '\\end{aligned}',
        '$$'
      ].join('\n'))
    })

    it('splits inline text around \\[...\\] so display math sits on its own block', () => {
      expect(normalizeMathDelimiters('Before \\[x^2\\] after.')).toBe('Before\n$$\nx^2\n$$\nafter.')
    })

    it('expands standalone single-line $$...$$ into multiline display math', () => {
      expect(normalizeMathDelimiters('$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$')).toBe(
        '$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$'
      )
    })

    it('keeps multiple inline $$...$$ spans on the same line untouched', () => {
      const input = '$$x^2$$ and $$y^2$$'
      expect(normalizeMathDelimiters(input)).toBe(input)
    })

    it('keeps existing multiline $$...$$ blocks untouched even if they contain \\(...\\) or \\[...\\]', () => {
      const input = '$$\n\\text{\\(literal\\) \\[literal\\]}\n$$'
      expect(normalizeMathDelimiters(input)).toBe(input)
    })

    it('normalizes CRLF line endings', () => {
      expect(normalizeMathDelimiters('Line 1\r\n\\[x = 1\\]\r\nLine 2')).toBe('Line 1\n$$\nx = 1\n$$\nLine 2')
    })

    it('collapses multiline \\(...\\) so continuation markers and LaTeX comments cannot split blocks', () => {
      expect(normalizeMathDelimiters('\\(a\n+ b\\)')).toBe('$a + b$')
      expect(normalizeMathDelimiters('\\(a\n- b\\)')).toBe('$a - b$')
      expect(normalizeMathDelimiters('\\(a\n* b\\)')).toBe('$a * b$')
      expect(normalizeMathDelimiters('\\(a\n1. b\\)')).toBe('$a 1. b$')
      expect(normalizeMathDelimiters('\\(a\n# b\\)')).toBe('$a # b$')
      expect(normalizeMathDelimiters('Compare \\(a\n> b\\).')).toBe('Compare $a > b$.')
      expect(normalizeMathDelimiters('> Quote \\(a\n> + b\\)')).toBe('> Quote $a + b$')
      expect(normalizeMathDelimiters('> Quote \\(a\n> > b\\)')).toBe('> Quote $a > b$')
      expect(normalizeMathDelimiters('- > Item \\(a\n  > + b\\)')).toBe('- > Item $a + b$')
      expect(normalizeMathDelimiters('\\(a % trailing comment\n+ 50\\%\\)')).toBe('$a + 50\\%$')
      expect(normalizeMathDelimiters('Text \\(a\n  - b\\) \\[c = d\\]')).toBe('Text $a - b$\n$$\nc = d\n$$')
    })
  })

  describe('code protection', () => {
    it('leaves fenced backtick code blocks untouched', () => {
      const input = '```tex\n\\(x + 1\\)\n\\[y = 2\\]\n$$z = 3$$\n```'
      expect(normalizeMathDelimiters(input)).toBe(input)
    })

    it('leaves fenced tilde code blocks untouched', () => {
      const input = '~~~latex\n\\(a\\)\n\\[b\\]\n~~~'
      expect(normalizeMathDelimiters(input)).toBe(input)
    })

    it('respects longer fence lengths when inner lines contain shorter fences', () => {
      const input = '````md\n```\n\\(inside\\)\n```\n````\nOutside \\(x\\).'
      expect(normalizeMathDelimiters(input)).toBe('````md\n```\n\\(inside\\)\n```\n````\nOutside $x$.')
    })

    it('does not close fenced code blocks on 4-space or tab indented fence lines', () => {
      const topLevel = '```text\n    ```\n\\(x\\)\n```'
      expect(normalizeMathDelimiters(topLevel)).toBe(topLevel)

      const tabbed = '~~~text\n\t~~~\n\\(x\\)\n~~~'
      expect(normalizeMathDelimiters(tabbed)).toBe(tabbed)

      const blockquoted = '> ```text\n>     ```\n> \\(x\\)\n> ```'
      expect(normalizeMathDelimiters(blockquoted)).toBe(blockquoted)

      const listIndentedStayOpen = '- ```\n  a\n      ```\n  \\(x\\)\n  ```'
      expect(normalizeMathDelimiters(listIndentedStayOpen)).toBe(listIndentedStayOpen)

      const listThreeSpaceClose = '- ```\n  a\n     ```\n  \\(x\\)'
      expect(normalizeMathDelimiters(listThreeSpaceClose)).toBe('- ```\n  a\n     ```\n  $x$')

      const listExitClose = '- ```\n  a\n- \\(x\\)'
      expect(normalizeMathDelimiters(listExitClose)).toBe('- ```\n  a\n- $x$')
    })

    it('does not close $$ display blocks on 4-space indented $$ lines', () => {
      const topLevel = '$$\na = 1\n    $$\n\\(x\\)\n$$'
      expect(normalizeMathDelimiters(topLevel)).toBe(topLevel)

      const blockquoted = '> $$\n> a = 1\n>     $$\n> \\(x\\)\n> $$'
      expect(normalizeMathDelimiters(blockquoted)).toBe(blockquoted)
    })

    it('does not treat a backtick line with backticks in the info string as a code fence', () => {
      expect(normalizeMathDelimiters('```not a fence``` and \\(x\\)')).toBe('```not a fence``` and $x$')
    })

    it('leaves inline single- and multi-backtick code spans untouched', () => {
      const input = 'Use `\\(x\\)` and ``\\[y\\]`` and `$$z$$`, then \\(w\\).'
      expect(normalizeMathDelimiters(input)).toBe('Use `\\(x\\)` and ``\\[y\\]`` and `$$z$$`, then $w$.')
    })

    it('leaves 4-space and tab indented code blocks untouched across block contexts', () => {
      const codeCases = [
        '    $$x^2$$',
        '    \\(x + 1\\)',
        '    \\[x = 1\\]',
        '\t\\(x + 1\\)',
        'Text\n\n    \\(x + 1\\)',
        '>     \\(x + 1\\)',
        '>\t\t\\(x + 1\\)',
        '-     \\(x + 1\\)',
        '- Item\n\n      \\(x + 1\\)',
        '# Heading\n    \\(x + 1\\)',
        '---\n    \\(x + 1\\)',
        'Heading\n===\n    \\(x + 1\\)',
        '| A | B |\n| --- | --- |\n| 1 | 2 |\n    \\(x + 1\\)'
      ]
      for (const input of codeCases) {
        expect(normalizeMathDelimiters(input)).toBe(input)
      }
      expect(normalizeMathDelimiters('Before \\[x = 1\\]\n    \\(y = 2\\)')).toBe(
        'Before\n$$\nx = 1\n$$\n    \\(y = 2\\)'
      )
    })

    it('normalizes indented paragraph continuations that are not indented code blocks', () => {
      expect(normalizeMathDelimiters('Hello\n    \\(x + 1\\)')).toBe('Hello\n    $x + 1$')
      expect(normalizeMathDelimiters('Hello\n    \\[x + 1\\]')).toBe('Hello\n$$\nx + 1\n$$')
      expect(normalizeMathDelimiters('> Hello\n>     \\(x + 1\\)')).toBe('> Hello\n>     $x + 1$')
      expect(normalizeMathDelimiters('>\t\\(x + 1\\)')).toBe('>\t$x + 1$')
      expect(normalizeMathDelimiters('- Item\n\n    \\(x + 1\\)')).toBe('- Item\n\n    $x + 1$')
      expect(normalizeMathDelimiters('10. First\n\n    \\(x + 1\\)')).toBe('10. First\n\n    $x + 1$')
      expect(normalizeMathDelimiters('- Item\n      \\[a = b\\]')).toBe('- Item\n  $$\n  a = b\n  $$')
    })
  })

  describe('escapes, currency, and nested dollar signs', () => {
    it('preserves escaped \\\\( and \\\\[ delimiters as literal text', () => {
      expect(normalizeMathDelimiters('Literal \\\\(x\\\\) and \\\\[y\\\\]')).toBe('Literal \\\\(x\\\\) and \\\\[y\\\\]')
    })

    it('preserves \\\\) and \\\\] inside math formulas', () => {
      expect(normalizeMathDelimiters('\\(a \\\\) + b\\)')).toBe('$a \\\\) + b$')
      expect(normalizeMathDelimiters('\\[a \\\\] + b\\]')).toBe('$$\na \\\\] + b\n$$')
    })

    it('uses $$ when \\(...\\) follows an unclosed currency dollar sign in the same paragraph', () => {
      expect(normalizeMathDelimiters('Price is $50, so \\(x = 2\\) holds.')).toBe(
        'Price is $50, so $$x = 2$$ holds.'
      )
    })

    it('resets unclosed currency dollar state across blank lines', () => {
      const input = 'Price is $50.\n\nNext paragraph \\(x = 2\\).'
      expect(normalizeMathDelimiters(input)).toBe('Price is $50.\n\nNext paragraph $x = 2$.')
    })

    it('uses higher dollar fences and spacing when \\(...\\) contains literal dollar signs', () => {
      expect(normalizeMathDelimiters('Cost is \\(\\text{\\$5}\\).')).toBe('Cost is $$\\text{\\$5}$$.')
      expect(normalizeMathDelimiters('Ends with \\(x\\$\\).')).toBe('Ends with $$ x\\$ $$.')
    })

    it('bumps standalone multi-dollar inline math to $$$ so it stays inline and idempotent', () => {
      const once = normalizeMathDelimiters('\\(\\text{\\$5}\\)')
      expect(once).toBe('$$$\\text{\\$5}$$$')
      expect(normalizeMathDelimiters(once)).toBe(once)
    })

    it('collapses newlines when emitting multi-dollar inline math', () => {
      const input = 'Price is $50, so \\(x\n+ y\\) holds.'
      expect(normalizeMathDelimiters(input)).toBe('Price is $50, so $$x + y$$ holds.')
    })

    it('uses longer $$ fence for display math containing $$', () => {
      expect(normalizeMathDelimiters('\\[\\text{$$}\\]')).toBe('$$$\n\\text{$$}\n$$$')
    })
  })

  describe('Markdown containers', () => {
    it('preserves blockquote prefixes for \\[...\\] and standalone $$...$$', () => {
      expect(normalizeMathDelimiters('> Note: \\[a = b\\]')).toBe('> Note:\n> $$\n> a = b\n> $$')
      expect(normalizeMathDelimiters('> $$a = b$$')).toBe('> $$\n> a = b\n> $$')
      expect(normalizeMathDelimiters('> \\[\n> a = 1\n> \\]')).toBe('> $$\n> a = 1\n> $$')
    })

    it('preserves list indentation for \\[...\\] and standalone $$...$$', () => {
      expect(normalizeMathDelimiters('- Item \\[a = b\\]')).toBe('- Item\n  $$\n  a = b\n  $$')
      expect(normalizeMathDelimiters('1. $$a = b$$')).toBe('1. $$\n   a = b\n   $$')
    })

    it('preserves nested blockquote and list container prefixes for display math', () => {
      expect(normalizeMathDelimiters('- > \\[a = b\\]')).toBe('- > $$\n  > a = b\n  > $$')
      expect(normalizeMathDelimiters('- > \\[\n  > a = 1\n  > \\]')).toBe('- > $$\n  > a = 1\n  > $$')
      expect(normalizeMathDelimiters('> - \\[a = b\\]')).toBe('> - $$\n>   a = b\n>   $$')
      expect(normalizeMathDelimiters('> > \\[a = b\\]')).toBe('> > $$\n> > a = b\n> > $$')
    })

    it('keeps single-line \\[...\\] inside GFM table rows inline so the table stays intact', () => {
      const input = '| Metric | Formula |\n| --- | --- |\n| Area | \\[\\pi r^2\\] |'
      expect(normalizeMathDelimiters(input)).toBe('| Metric | Formula |\n| --- | --- |\n| Area | $\\pi r^2$ |')
    })
  })

  describe('malformed, empty, idempotent, and adversarial inputs', () => {
    it('leaves empty or whitespace-only delimiters unchanged', () => {
      expect(normalizeMathDelimiters('\\(\\) and \\(   \\) and \\[\\] and \\[  \\]')).toBe(
        '\\(\\) and \\(   \\) and \\[\\] and \\[  \\]'
      )
    })

    it('leaves unclosed delimiters unchanged', () => {
      expect(normalizeMathDelimiters('Unclosed \\(x + 1 and \\[y + 2')).toBe('Unclosed \\(x + 1 and \\[y + 2')
    })

    it('stops scanning unclosed \\(...\\) at blank lines and code fences', () => {
      const input = 'Unclosed \\(a\n\nSecond paragraph \\(b\\)'
      expect(normalizeMathDelimiters(input)).toBe('Unclosed \\(a\n\nSecond paragraph $b$')
    })

    it('is idempotent across varied mixed Markdown inputs', () => {
      const samples = [
        'Inline \\(x^2\\) and $y^2$ and $$z^2$$.',
        '$$E = mc^2$$',
        'Before \\[a + b\\] after.',
        '> Quote \\[a = 1\\]',
        '- List $$a = 1$$',
        '- > \\[a = b\\]',
        '> - \\[a = b\\]',
        'Hello\n    \\[a = b\\]',
        '\\(a\n+ b\\)',
        '```text\n    ```\n\\(x\\)\n```',
        '    \\(x + 1\\)',
        'Price $50 and \\(x = 2\\).',
        '\\(\\text{\\$5}\\)',
        '```tex\n\\(code\\)\n```',
        '| Col | Val |\n| --- | --- |\n| A | \\[x\\] |'
      ]
      for (const sample of samples) {
        const once = normalizeMathDelimiters(sample)
        expect(normalizeMathDelimiters(once)).toBe(once)
      }
    })

    it('handles thousands of unclosed delimiters and distinct unmatched runs in linear time', () => {
      const distinctTicks = Array.from({ length: 400 }, (_, n) => '`'.repeat(n + 1)).join(' x ')
      const distinctDollars = Array.from({ length: 400 }, (_, n) => '$'.repeat(n + 1)).join(' y ')
      const input = '\\('.repeat(4000) + ' ' + '\\['.repeat(4000) + '\n\n' + distinctTicks + '\n\n' + distinctDollars
      const start = performance.now()
      const output = normalizeMathDelimiters(input)
      const elapsed = performance.now() - start
      expect(output).toBe(input)
      expect(elapsed).toBeLessThan(500)
    })
  })
})
