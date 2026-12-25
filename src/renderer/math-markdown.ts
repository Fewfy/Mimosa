type ContainerFrame =
  | { kind: 'bq' }
  | { kind: 'list'; contentCol: number; empty: boolean }

type LineCursor = {
  pos: number
  col: number
  pendingSpaces: number
}

type ParsedLine = {
  containers: ContainerFrame[]
  bqDepth: number
  continuationPrefix: string
  contentOffset: number
  remainingIndentCols: number
  isBlank: boolean
  openedNewContainer: boolean
  matchedAllContainers: boolean
}

type FenceState = {
  char: '`' | '~'
  length: number
  containers: ContainerFrame[]
}

type DollarBlockState = {
  length: number
  containers: ContainerFrame[]
}

type RunMissCache = {
  start: number
  end: number
  lastPosByLen: Map<number, number>
}

function peekIndentCols(line: string, cursor: LineCursor): { cols: number; endPos: number; endCol: number } {
  let cols = cursor.pendingSpaces
  let col = cursor.col + cursor.pendingSpaces
  let pos = cursor.pos
  while (pos < line.length) {
    const ch = line[pos]
    if (ch === ' ') {
      cols += 1
      col += 1
      pos += 1
    } else if (ch === '\t') {
      const tab = 4 - (col % 4)
      cols += tab
      col += tab
      pos += 1
    } else {
      break
    }
  }
  return { cols, endPos: pos, endCol: col }
}

function consumeCols(line: string, cursor: LineCursor, count: number): LineCursor {
  let { pos, col, pendingSpaces } = cursor
  let need = count
  if (pendingSpaces > 0) {
    const used = Math.min(pendingSpaces, need)
    pendingSpaces -= used
    col += used
    need -= used
  }
  while (need > 0 && pos < line.length) {
    const ch = line[pos]
    if (ch === ' ') {
      pos += 1
      col += 1
      need -= 1
    } else if (ch === '\t') {
      const tab = 4 - (col % 4)
      pos += 1
      if (tab <= need) {
        col += tab
        need -= tab
      } else {
        col += need
        pendingSpaces = tab - need
        need = 0
      }
    } else {
      break
    }
  }
  return { pos, col, pendingSpaces }
}

function isRestBlank(line: string, cursor: LineCursor): boolean {
  for (let pos = cursor.pos; pos < line.length; pos += 1) {
    const ch = line[pos]
    if (ch !== ' ' && ch !== '\t') return false
  }
  return true
}

function isThematicBreak(rest: string): boolean {
  return /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(rest)
}

function isAtxHeading(rest: string): boolean {
  return /^#{1,6}(?:[ \t]|$)/.test(rest)
}

function isSetextUnderline(rest: string): boolean {
  return /^(?:=+|-+)[ \t]*$/.test(rest)
}

function isTableDelimiterRow(rest: string): boolean {
  return rest.includes('|') && /^\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)*\|?[ \t]*$/.test(rest)
}

function tryMatchBlockquote(line: string, cursor: LineCursor): { cursor: LineCursor; token: string } | null {
  const indent = peekIndentCols(line, cursor)
  if (indent.cols > 3 || indent.endPos >= line.length || line[indent.endPos] !== '>') return null
  let next: LineCursor = { pos: indent.endPos + 1, col: indent.endCol + 1, pendingSpaces: 0 }
  let consumedSpace = false
  if (next.pos < line.length && (line[next.pos] === ' ' || line[next.pos] === '\t')) {
    next = consumeCols(line, next, 1)
    consumedSpace = true
  }
  return {
    cursor: next,
    token: ' '.repeat(indent.cols) + '>' + (consumedSpace ? ' ' : '')
  }
}

function tryMatchListMarker(
  line: string,
  cursor: LineCursor,
  interruptingParagraph: boolean
): { cursor: LineCursor; contentCol: number; empty: boolean } | null {
  const indent = peekIndentCols(line, cursor)
  if (indent.cols > 3 || indent.endPos >= line.length) return null
  const rest = line.slice(indent.endPos)
  if (isThematicBreak(rest)) return null

  let markerLen = 0
  let isOrdered = false
  let orderNumber = 0
  const first = rest[0]
  if (first === '-' || first === '+' || first === '*') {
    markerLen = 1
  } else {
    const ordered = /^(\d{1,9})[.)]/.exec(rest)
    if (!ordered) return null
    markerLen = ordered[0].length
    isOrdered = true
    orderNumber = Number(ordered[1])
  }

  const markerEndPos = indent.endPos + markerLen
  const markerEndCol = indent.endCol + markerLen
  if (markerEndPos < line.length && line[markerEndPos] !== ' ' && line[markerEndPos] !== '\t') {
    return null
  }

  const afterMarker: LineCursor = { pos: markerEndPos, col: markerEndCol, pendingSpaces: 0 }
  const ws = peekIndentCols(line, afterMarker)
  const empty = ws.endPos === line.length
  if (interruptingParagraph && (empty || (isOrdered && orderNumber !== 1))) {
    return null
  }

  if (empty) {
    return {
      cursor: { pos: line.length, col: ws.endCol, pendingSpaces: 0 },
      contentCol: indent.cols + markerLen + 1,
      empty: true
    }
  }

  // CommonMark: 5+ columns of space after a list marker leave 1 column of marker padding and 4+ columns of indented code.
  if (ws.cols >= 5) {
    return {
      cursor: consumeCols(line, afterMarker, 1),
      contentCol: indent.cols + markerLen + 1,
      empty: false
    }
  }

  return {
    cursor: { pos: ws.endPos, col: ws.endCol, pendingSpaces: 0 },
    contentCol: indent.cols + markerLen + ws.cols,
    empty: false
  }
}

function parseLine(line: string, activeContainers: ContainerFrame[], inParagraph: boolean): ParsedLine {
  let cursor: LineCursor = { pos: 0, col: 0, pendingSpaces: 0 }
  const containers: ContainerFrame[] = []
  const continuationParts: string[] = []
  let bqDepth = 0
  let matchedCount = 0

  for (const frame of activeContainers) {
    if (frame.kind === 'bq') {
      const match = tryMatchBlockquote(line, cursor)
      if (!match) break
      cursor = match.cursor
      containers.push({ kind: 'bq' })
      continuationParts.push(match.token)
      bqDepth += 1
      matchedCount += 1
    } else if (isRestBlank(line, cursor)) {
      if (frame.empty) break
      containers.push({ kind: 'list', contentCol: frame.contentCol, empty: false })
      continuationParts.push(' '.repeat(frame.contentCol))
      matchedCount += 1
    } else {
      const indent = peekIndentCols(line, cursor)
      if (indent.cols < frame.contentCol) break
      cursor = consumeCols(line, cursor, frame.contentCol)
      containers.push({ kind: 'list', contentCol: frame.contentCol, empty: false })
      continuationParts.push(' '.repeat(frame.contentCol))
      matchedCount += 1
    }
  }

  const matchedAllContainers = matchedCount === activeContainers.length
  let openedNewContainer = false

  while (!isRestBlank(line, cursor)) {
    const bqMatch = tryMatchBlockquote(line, cursor)
    if (bqMatch) {
      cursor = bqMatch.cursor
      containers.push({ kind: 'bq' })
      continuationParts.push(bqMatch.token)
      bqDepth += 1
      openedNewContainer = true
      continue
    }
    const listMatch = tryMatchListMarker(line, cursor, inParagraph && !openedNewContainer)
    if (listMatch) {
      cursor = listMatch.cursor
      containers.push({ kind: 'list', contentCol: listMatch.contentCol, empty: listMatch.empty })
      continuationParts.push(' '.repeat(listMatch.contentCol))
      openedNewContainer = true
      continue
    }
    break
  }

  const isBlank = isRestBlank(line, cursor)
  const remIndent = peekIndentCols(line, cursor)
  const extraIndent = !isBlank && remIndent.cols > 0 && remIndent.cols < 4 ? ' '.repeat(remIndent.cols) : ''

  return {
    containers,
    bqDepth,
    continuationPrefix: continuationParts.join('') + extraIndent,
    contentOffset: remIndent.endPos,
    remainingIndentCols: remIndent.cols,
    isBlank,
    openedNewContainer,
    matchedAllContainers
  }
}

function matchBlockContainers(
  line: string,
  containers: ContainerFrame[]
): { cursor: LineCursor; isBlank: boolean } | null {
  let cursor: LineCursor = { pos: 0, col: 0, pendingSpaces: 0 }
  for (const frame of containers) {
    if (frame.kind === 'bq') {
      const match = tryMatchBlockquote(line, cursor)
      if (!match) return null
      cursor = match.cursor
    } else {
      if (isRestBlank(line, cursor)) continue
      const indent = peekIndentCols(line, cursor)
      if (indent.cols < frame.contentCol) return null
      cursor = consumeCols(line, cursor, frame.contentCol)
    }
  }
  return { cursor, isBlank: isRestBlank(line, cursor) }
}

function matchPartialContainers(
  line: string,
  containers: ContainerFrame[]
): { matchedAll: boolean; rest: string } {
  let cursor: LineCursor = { pos: 0, col: 0, pendingSpaces: 0 }
  for (const frame of containers) {
    if (frame.kind === 'bq') {
      const match = tryMatchBlockquote(line, cursor)
      if (!match) {
        return { matchedAll: false, rest: ' '.repeat(cursor.pendingSpaces) + line.slice(cursor.pos) }
      }
      cursor = match.cursor
    } else {
      if (isRestBlank(line, cursor)) continue
      const indent = peekIndentCols(line, cursor)
      if (indent.cols < frame.contentCol) {
        return { matchedAll: false, rest: ' '.repeat(cursor.pendingSpaces) + line.slice(cursor.pos) }
      }
      cursor = consumeCols(line, cursor, frame.contentCol)
    }
  }
  return { matchedAll: true, rest: ' '.repeat(cursor.pendingSpaces) + line.slice(cursor.pos) }
}

function matchCodeFenceOpen(rest: string, containers: ContainerFrame[]): FenceState | null {
  const backtick = /^(`{3,})[^`]*$/.exec(rest)
  if (backtick) return { char: '`', length: backtick[1].length, containers }
  const tilde = /^(~{3,}).*$/.exec(rest)
  if (tilde) return { char: '~', length: tilde[1].length, containers }
  return null
}

function isClosingFenceMarker(line: string, cursor: LineCursor, char: '`' | '~' | '$', minLength: number): boolean {
  const indent = peekIndentCols(line, cursor)
  if (indent.cols > 3) return false
  let pos = indent.endPos
  let count = 0
  while (pos < line.length && line[pos] === char) {
    count += 1
    pos += 1
  }
  if (count < minLength) return false
  return /^[ \t]*$/.test(line.slice(pos))
}

function matchStandaloneDoubleDollar(rest: string): string | null {
  if (!rest.startsWith('$$') || rest.startsWith('$$$')) return null
  const trimmed = rest.replace(/[ \t]+$/, '')
  if (trimmed.length <= 4 || !trimmed.endsWith('$$') || trimmed.endsWith('$$$')) return null
  const inner = trimmed.slice(2, -2)
  if (!inner.trim() || inner.includes('$$')) return null
  return inner.trim()
}

function isSpanBoundaryLine(line: string, containers: ContainerFrame[], stopAtBlankLine: boolean): boolean {
  const parsed = parseLine(line, containers, true)
  if (stopAtBlankLine && parsed.isBlank) return true
  if (parsed.remainingIndentCols <= 3 && matchCodeFenceOpen(line.slice(parsed.contentOffset), parsed.containers) !== null) {
    return true
  }
  return false
}

function isTableRow(line: string, prefix: ParsedLine, inTable: boolean): boolean {
  const trimmed = line.slice(prefix.contentOffset).trim()
  if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) return true
  return inTable && trimmed.includes('|')
}

function maxDollarRun(value: string): number {
  let max = 0
  let current = 0
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === '$') {
      current += 1
      if (current > max) max = current
    } else {
      current = 0
    }
  }
  return max
}

function trimTrailingHorizontalSpaces(chunks: string[]): void {
  while (chunks.length > 0) {
    const last = chunks[chunks.length - 1]
    const trimmed = last.replace(/[ \t]+$/, '')
    if (trimmed.length === last.length) return
    if (trimmed.length > 0) {
      chunks[chunks.length - 1] = trimmed
      return
    }
    chunks.pop()
  }
}

function stripLatexLineComment(line: string): string {
  for (let pos = 0; pos < line.length; pos += 1) {
    if (line[pos] === '\\') {
      pos += 1
      continue
    }
    if (line[pos] === '%') {
      return line.slice(0, pos)
    }
  }
  return line
}

function collapseInlineMathBody(body: string, containers: ContainerFrame[]): string {
  if (!body.includes('\n')) return body
  const rawLines = body.split('\n')
  const parts: string[] = []
  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const segment = idx === 0 ? rawLines[idx] : matchPartialContainers(rawLines[idx], containers).rest
    const cleaned = stripLatexLineComment(segment).trim()
    if (cleaned) parts.push(cleaned)
  }
  return parts.join(' ')
}

function findClosingRun(
  text: string,
  start: number,
  targetChar: '`' | '$',
  targetLength: number,
  containers: ContainerFrame[],
  cache: RunMissCache | null
): { found: number; stopPos: number; cache: RunMissCache | null } {
  if (cache && cache.start <= start && start <= cache.end) {
    const last = cache.lastPosByLen.get(targetLength)
    if (last === undefined || last < start) {
      return { found: -1, stopPos: cache.end, cache }
    }
  }

  const buildCache = !cache || start < cache.start || start > cache.end
  const seen = buildCache ? new Map<number, number>() : null
  let pos = start

  while (pos < text.length) {
    if (text[pos] === '\n') {
      const nextEnd = text.indexOf('\n', pos + 1)
      const nextLine = text.slice(pos + 1, nextEnd === -1 ? text.length : nextEnd)
      if (isSpanBoundaryLine(nextLine, containers, true)) {
        return {
          found: -1,
          stopPos: pos,
          cache: buildCache ? { start, end: pos, lastPosByLen: seen! } : cache
        }
      }
      pos += 1
      continue
    }
    if (text[pos] === targetChar) {
      let run = 0
      while (pos + run < text.length && text[pos + run] === targetChar) run += 1
      if (run === targetLength) return { found: pos, stopPos: pos, cache }
      if (seen) seen.set(run, pos)
      pos += run
      continue
    }
    pos += 1
  }

  return {
    found: -1,
    stopPos: text.length,
    cache: buildCache ? { start, end: text.length, lastPosByLen: seen! } : cache
  }
}

function findClosingLatexDelimiter(
  text: string,
  start: number,
  closingChar: ')' | ']',
  stopAtBlankLine: boolean,
  containers: ContainerFrame[]
): { found: number; stopPos: number } {
  let pos = start
  while (pos < text.length) {
    if (text[pos] === '\n') {
      const nextEnd = text.indexOf('\n', pos + 1)
      const nextLine = text.slice(pos + 1, nextEnd === -1 ? text.length : nextEnd)
      if (isSpanBoundaryLine(nextLine, containers, stopAtBlankLine)) {
        return { found: -1, stopPos: pos }
      }
      pos += 1
      continue
    }
    if (text[pos] === '\\' && pos + 1 < text.length) {
      if (text[pos + 1] === closingChar) return { found: pos, stopPos: pos }
      if (text[pos + 1] !== '\n') {
        pos += 2
        continue
      }
    }
    pos += 1
  }
  return { found: -1, stopPos: text.length }
}

function formatInlineMath(
  body: string,
  hasOpenSingleDollar: boolean,
  isStandaloneOnLine: boolean,
  containers: ContainerFrame[]
): string | null {
  // Collapse multiline \(...\) so leading +, -, *, 1., >, or # on continuation lines cannot split the Markdown block.
  const collapsed = collapseInlineMathBody(body, containers)
  if (!collapsed.trim()) return null

  const dollarRun = maxDollarRun(collapsed)
  if (dollarRun === 0 && !hasOpenSingleDollar) {
    return `$${collapsed}$`
  }

  let fenceLen = Math.max(2, dollarRun + 1)
  if (isStandaloneOnLine && fenceLen === 2) fenceLen = 3
  const fence = '$'.repeat(fenceLen)
  const padded = collapsed.startsWith('$') || collapsed.endsWith('$') ? ` ${collapsed} ` : collapsed
  return `${fence}${padded}${fence}`
}

function formatDisplayBody(body: string, prefix: ParsedLine): string {
  const hadLeadingNewline = /^[ \t]*\n/.test(body)
  let normalized = body.replace(/^[ \t]*\n/, '')

  const lastNewline = normalized.lastIndexOf('\n')
  if (lastNewline !== -1) {
    const trailing = normalized.slice(lastNewline + 1)
    if (/^[ \t]*$/.test(matchPartialContainers(trailing, prefix.containers).rest)) {
      normalized = normalized.slice(0, lastNewline)
    }
  }

  const lines = normalized.split('\n')
  return lines.map((rawLine, index) => {
    if (index === 0 && !hadLeadingNewline) {
      return prefix.continuationPrefix + rawLine.replace(/^[ \t]+/, '')
    }
    if (prefix.containers.length > 0) {
      const matched = matchPartialContainers(rawLine, prefix.containers)
      if (!matched.matchedAll) {
        return prefix.continuationPrefix + matched.rest
      }
    }
    return rawLine
  }).join('\n')
}

export function normalizeMathDelimiters(markdown: string): string {
  const text = markdown.includes('\r') ? markdown.replace(/\r\n?/g, '\n') : markdown
  const chunks: string[] = []
  let i = 0
  let inFence: FenceState | null = null
  let inDollarBlock: DollarBlockState | null = null
  let activeContainers: ContainerFrame[] = []
  let inParagraph = false
  let inTable = false
  let openSingleDollar = false
  let backtickCache: RunMissCache | null = null
  let dollarCache: RunMissCache | null = null
  let noCloseParenBefore = -1
  let noCloseBracketBefore = -1

  while (i < text.length) {
    let currentLineStart = i
    let lineEnd = text.indexOf('\n', i)
    if (lineEnd === -1) lineEnd = text.length
    const line = text.slice(i, lineEnd)

    if (inFence) {
      const matched = matchBlockContainers(line, inFence.containers)
      if (!matched) {
        activeContainers = inFence.containers
        inFence = null
        inParagraph = false
        inTable = false
        openSingleDollar = false
        backtickCache = null
        dollarCache = null
      } else {
        chunks.push(line)
        if (lineEnd < text.length) chunks.push('\n')
        if (!matched.isBlank && isClosingFenceMarker(line, matched.cursor, inFence.char, inFence.length)) {
          activeContainers = inFence.containers
          inFence = null
          inParagraph = false
          inTable = false
          openSingleDollar = false
          backtickCache = null
          dollarCache = null
        }
        i = lineEnd < text.length ? lineEnd + 1 : text.length
        continue
      }
    }

    if (inDollarBlock) {
      const matched = matchBlockContainers(line, inDollarBlock.containers)
      if (!matched) {
        activeContainers = inDollarBlock.containers
        inDollarBlock = null
        inParagraph = false
        inTable = false
        openSingleDollar = false
        backtickCache = null
        dollarCache = null
      } else {
        chunks.push(line)
        if (lineEnd < text.length) chunks.push('\n')
        if (!matched.isBlank && isClosingFenceMarker(line, matched.cursor, '$', inDollarBlock.length)) {
          activeContainers = inDollarBlock.containers
          inDollarBlock = null
          inParagraph = false
          inTable = false
          openSingleDollar = false
          backtickCache = null
          dollarCache = null
        }
        i = lineEnd < text.length ? lineEnd + 1 : text.length
        continue
      }
    }

    const prefix = parseLine(line, activeContainers, inParagraph)

    if (prefix.isBlank) {
      activeContainers = prefix.containers
      inParagraph = false
      inTable = false
      openSingleDollar = false
      backtickCache = null
      dollarCache = null
      chunks.push(line)
      if (lineEnd < text.length) chunks.push('\n')
      i = lineEnd < text.length ? lineEnd + 1 : text.length
      continue
    }

    const effectiveInParagraph = inParagraph && !prefix.openedNewContainer
    if (prefix.openedNewContainer || !prefix.matchedAllContainers) {
      inTable = false
      backtickCache = null
      dollarCache = null
      if (prefix.openedNewContainer) openSingleDollar = false
    }

    if (!effectiveInParagraph && prefix.remainingIndentCols >= 4) {
      activeContainers = prefix.containers
      inParagraph = false
      inTable = false
      openSingleDollar = false
      backtickCache = null
      dollarCache = null
      chunks.push(line)
      if (lineEnd < text.length) chunks.push('\n')
      i = lineEnd < text.length ? lineEnd + 1 : text.length
      continue
    }

    const canOpenBlock = prefix.remainingIndentCols <= 3
    const rest = line.slice(prefix.contentOffset)

    if (canOpenBlock) {
      const fenceOpen = matchCodeFenceOpen(rest, prefix.containers)
      if (fenceOpen) {
        activeContainers = prefix.containers
        inFence = fenceOpen
        inParagraph = false
        inTable = false
        openSingleDollar = false
        backtickCache = null
        dollarCache = null
        chunks.push(line)
        if (lineEnd < text.length) chunks.push('\n')
        i = lineEnd < text.length ? lineEnd + 1 : text.length
        continue
      }

      const standaloneMath = matchStandaloneDoubleDollar(rest)
      if (standaloneMath !== null) {
        activeContainers = prefix.containers
        inParagraph = false
        inTable = false
        openSingleDollar = false
        backtickCache = null
        dollarCache = null
        const fence = '$'.repeat(Math.max(2, maxDollarRun(standaloneMath) + 1))
        chunks.push(
          `${line.slice(0, prefix.contentOffset)}${fence}\n${prefix.continuationPrefix}${standaloneMath}\n${prefix.continuationPrefix}${fence}`
        )
        if (lineEnd < text.length) chunks.push('\n')
        i = lineEnd < text.length ? lineEnd + 1 : text.length
        continue
      }

      const dollarOpen = /^(\${2,})[ \t]*$/.exec(rest)
      if (dollarOpen) {
        activeContainers = prefix.containers
        inDollarBlock = { length: dollarOpen[1].length, containers: prefix.containers }
        inParagraph = false
        inTable = false
        openSingleDollar = false
        backtickCache = null
        dollarCache = null
        chunks.push(line)
        if (lineEnd < text.length) chunks.push('\n')
        i = lineEnd < text.length ? lineEnd + 1 : text.length
        continue
      }

      if (isThematicBreak(rest) || (effectiveInParagraph && prefix.matchedAllContainers && isSetextUnderline(rest))) {
        activeContainers = prefix.containers
        inParagraph = false
        inTable = false
        openSingleDollar = false
        backtickCache = null
        dollarCache = null
        chunks.push(line)
        if (lineEnd < text.length) chunks.push('\n')
        i = lineEnd < text.length ? lineEnd + 1 : text.length
        continue
      }

      if (effectiveInParagraph && isTableDelimiterRow(rest)) {
        activeContainers = prefix.containers
        inParagraph = false
        inTable = true
        openSingleDollar = false
        backtickCache = null
        dollarCache = null
        chunks.push(line)
        if (lineEnd < text.length) chunks.push('\n')
        i = lineEnd < text.length ? lineEnd + 1 : text.length
        continue
      }
    }

    const isHeadingLine = canOpenBlock && isAtxHeading(rest)
    const isCurrentTableLine = inTable && isTableRow(line, prefix, true)
    const linePrefixChunkIndex = chunks.length
    if (prefix.contentOffset > 0) {
      chunks.push(line.slice(0, prefix.contentOffset))
      i += prefix.contentOffset
    }
    let emittedTextOnLine = false
    let emittedDisplayBlock = false

    const syncLineContext = () => {
      if (i > lineEnd) {
        currentLineStart = text.lastIndexOf('\n', i - 1) + 1
        lineEnd = text.indexOf('\n', i)
        if (lineEnd === -1) lineEnd = text.length
      }
    }

    while (i < lineEnd) {
      const ch = text[i]

      if (ch === '`') {
        let run = 0
        while (i + run < text.length && text[i + run] === '`') run += 1
        const match = findClosingRun(text, i + run, '`', run, prefix.containers, backtickCache)
        backtickCache = match.cache
        if (match.found !== -1) {
          chunks.push(text.slice(i, match.found + run))
          i = match.found + run
          emittedTextOnLine = true
          syncLineContext()
        } else {
          chunks.push(text.slice(i, i + run))
          i += run
          emittedTextOnLine = true
        }
        continue
      }

      if (ch === '$') {
        let run = 0
        while (i + run < text.length && text[i + run] === '$') run += 1
        const match = findClosingRun(text, i + run, '$', run, prefix.containers, dollarCache)
        dollarCache = match.cache
        if (match.found !== -1) {
          chunks.push(text.slice(i, match.found + run))
          i = match.found + run
          emittedTextOnLine = true
          syncLineContext()
        } else {
          if (run === 1) openSingleDollar = true
          chunks.push(text.slice(i, i + run))
          i += run
          emittedTextOnLine = true
        }
        continue
      }

      if (ch === '\\') {
        if (i + 1 >= lineEnd) {
          chunks.push('\\')
          i += 1
          emittedTextOnLine = true
          continue
        }

        const next = text[i + 1]
        if (next === '(') {
          const match = i < noCloseParenBefore
            ? { found: -1, stopPos: noCloseParenBefore }
            : findClosingLatexDelimiter(text, i + 2, ')', true, prefix.containers)
          if (match.found !== -1) {
            const body = text.slice(i + 2, match.found)
            if (body.trim()) {
              const closeLineEnd = text.indexOf('\n', match.found + 2)
              const trailing = text.slice(match.found + 2, closeLineEnd === -1 ? text.length : closeLineEnd)
              const isStandalone = !emittedTextOnLine && /^[ \t]*$/.test(trailing)
              const formatted = formatInlineMath(body, openSingleDollar, isStandalone, prefix.containers)
              chunks.push(formatted ?? text.slice(i, match.found + 2))
            } else {
              chunks.push(text.slice(i, match.found + 2))
            }
            i = match.found + 2
            emittedTextOnLine = true
            syncLineContext()
          } else {
            noCloseParenBefore = Math.max(noCloseParenBefore, match.stopPos)
            chunks.push('\\(')
            i += 2
            emittedTextOnLine = true
          }
          continue
        }

        if (next === '[') {
          const match = i < noCloseBracketBefore
            ? { found: -1, stopPos: noCloseBracketBefore }
            : findClosingLatexDelimiter(text, i + 2, ']', false, prefix.containers)
          if (match.found !== -1) {
            const body = text.slice(i + 2, match.found)
            if (body.trim()) {
              if (!body.includes('\n') && isTableRow(text.slice(currentLineStart, lineEnd), prefix, inTable)) {
                const formatted = formatInlineMath(body, openSingleDollar, false, prefix.containers)
                chunks.push(formatted ?? text.slice(i, match.found + 2))
                i = match.found + 2
                emittedTextOnLine = true
              } else {
                if (emittedTextOnLine) {
                  trimTrailingHorizontalSpaces(chunks)
                  chunks.push('\n' + prefix.continuationPrefix)
                } else if (prefix.remainingIndentCols >= 4 && prefix.contentOffset > 0) {
                  chunks[linePrefixChunkIndex] = prefix.continuationPrefix
                }
                const fence = '$'.repeat(Math.max(2, maxDollarRun(body) + 1))
                const formatted = formatDisplayBody(body, prefix)
                chunks.push(`${fence}\n${formatted}\n${prefix.continuationPrefix}${fence}`)
                openSingleDollar = false
                emittedDisplayBlock = true

                const afterPos = match.found + 2
                let closeLineEnd = text.indexOf('\n', afterPos)
                if (closeLineEnd === -1) closeLineEnd = text.length
                let nextNonSpace = afterPos
                while (nextNonSpace < closeLineEnd && (text[nextNonSpace] === ' ' || text[nextNonSpace] === '\t')) {
                  nextNonSpace += 1
                }
                if (nextNonSpace < closeLineEnd) {
                  chunks.push('\n' + prefix.continuationPrefix)
                  i = nextNonSpace
                  emittedTextOnLine = false
                  syncLineContext()
                } else {
                  i = closeLineEnd
                  emittedTextOnLine = false
                  syncLineContext()
                }
              }
            } else {
              chunks.push(text.slice(i, match.found + 2))
              i = match.found + 2
              emittedTextOnLine = true
              syncLineContext()
            }
          } else {
            noCloseBracketBefore = Math.max(noCloseBracketBefore, match.stopPos)
            chunks.push('\\[')
            i += 2
            emittedTextOnLine = true
          }
          continue
        }

        chunks.push(text.slice(i, i + 2))
        i += 2
        emittedTextOnLine = true
        continue
      }

      const plainStart = i
      while (i < lineEnd && text[i] !== '`' && text[i] !== '$' && text[i] !== '\\') {
        if (text[i] !== ' ' && text[i] !== '\t') emittedTextOnLine = true
        i += 1
      }
      chunks.push(text.slice(plainStart, i))
    }

    if (isHeadingLine) {
      activeContainers = prefix.containers
      inParagraph = false
      inTable = false
      openSingleDollar = false
      backtickCache = null
      dollarCache = null
    } else if (isCurrentTableLine) {
      activeContainers = prefix.containers
      inParagraph = false
      inTable = true
    } else if (emittedDisplayBlock && !emittedTextOnLine) {
      activeContainers = prefix.containers
      inParagraph = false
      inTable = false
      backtickCache = null
      dollarCache = null
    } else {
      if (prefix.matchedAllContainers || prefix.openedNewContainer || !effectiveInParagraph) {
        activeContainers = prefix.containers
      }
      inParagraph = true
      inTable = false
    }

    if (i < text.length && text[i] === '\n') {
      chunks.push('\n')
      i += 1
    }
  }

  return chunks.join('')
}
