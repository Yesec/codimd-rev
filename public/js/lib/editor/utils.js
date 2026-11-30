/* global CodeMirror, editor */
const wrapSymbols = ['*', '_', '~', '^', '+', '=']
export function wrapTextWith (editor, cm, symbol) {
  if (!cm.getSelection()) {
    return CodeMirror.Pass
  } else {
    const ranges = cm.listSelections()
    for (let i = 0; i < ranges.length; i++) {
      const range = ranges[i]
      if (!range.empty()) {
        const from = range.from()
        const to = range.to()

        if (symbol !== 'Backspace') {
          const selection = cm.getRange(from, to)
          const anchorIndex = editor.indexFromPos(ranges[i].anchor)
          const headIndex = editor.indexFromPos(ranges[i].head)
          cm.replaceRange(symbol + selection + symbol, from, to, '+input')
          if (anchorIndex > headIndex) {
            ranges[i].anchor.ch += symbol.length
            ranges[i].head.ch += symbol.length
          } else {
            ranges[i].head.ch += symbol.length
            ranges[i].anchor.ch += symbol.length
          }
          cm.setSelections(ranges)
        } else {
          const preEndPos = {
            line: to.line,
            ch: to.ch + symbol.length
          }
          const preText = cm.getRange(to, preEndPos)
          const preIndex = wrapSymbols.indexOf(preText)
          const postEndPos = {
            line: from.line,
            ch: from.ch - symbol.length
          }
          const postText = cm.getRange(postEndPos, from)
          const postIndex = wrapSymbols.indexOf(postText)
          // check if surround symbol are list in array and matched
          if (preIndex > -1 && postIndex > -1 && preIndex === postIndex) {
            cm.replaceRange('', to, preEndPos, '+delete')
            cm.replaceRange('', postEndPos, from, '+delete')
          }
        }
      }
    }
  }
}

export function insertText (cm, text, cursorEnd = 0) {
  const cursor = cm.getCursor()
  cm.replaceSelection(text, cursor, cursor)
  cm.focus()
  cm.setCursor({ line: cursor.line, ch: cursor.ch + cursorEnd })
}

export function insertLink (cm, isImage) {
  const cursor = cm.getCursor()
  const ranges = cm.listSelections()
  const linkEnd = '](https://)'
  const symbol = (isImage) ? '![' : '['

  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i]
    if (!range.empty()) {
      const from = range.from()
      const to = range.to()
      const anchorIndex = editor.indexFromPos(ranges[i].anchor)
      const headIndex = editor.indexFromPos(ranges[i].head)
      let selection = cm.getRange(from, to)
      selection = symbol + selection + linkEnd
      cm.replaceRange(selection, from, to)
      if (anchorIndex > headIndex) {
        ranges[i].anchor.ch += symbol.length
        ranges[i].head.ch += symbol.length
      } else {
        ranges[i].head.ch += symbol.length
        ranges[i].anchor.ch += symbol.length
      }
      cm.setSelections(ranges)
    } else {
      cm.replaceRange(symbol + linkEnd, cursor, cursor)
      cm.setCursor({ line: cursor.line, ch: cursor.ch + symbol.length + linkEnd.length })
    }
  }
  cm.focus()
}

export function insertHeader (cm) {
  const cursor = cm.getCursor()
  const startOfLine = { line: cursor.line, ch: 0 }
  const startOfLineText = cm.getRange(startOfLine, { line: cursor.line, ch: 1 })
  // See if it is already a header
  if (startOfLineText === '#') {
    cm.replaceRange('#', startOfLine, startOfLine)
  } else {
    cm.replaceRange('# ', startOfLine, startOfLine)
  }
  cm.focus()
}

/**
 * Set every selected line to the given ATX heading level.
 *
 * `level` is 1-6 for `#` .. `######` and 0 to turn a heading back into plain
 * text. When all selected lines already use the requested level the shortcut
 * acts as a toggle and removes the markers instead.
 *
 * @param {CodeMirror} cm
 * @param {number} level
 * @returns {boolean} true so CodeMirror stops further handling of the key
 */
export function setHeadingLevel (cm, level) {
  const target = Math.max(0, Math.min(6, level))
  const ranges = cm.listSelections()
  const lines = new Set()

  for (let i = 0; i < ranges.length; i++) {
    const from = ranges[i].from()
    const to = ranges[i].to()
    const lastLine = (to.ch === 0 && to.line > from.line) ? to.line - 1 : to.line
    for (let line = from.line; line <= lastLine; line++) { lines.add(line) }
  }
  if (lines.size === 0) { return true }

  const lineNumbers = Array.from(lines).sort((a, b) => a - b)
  const headingMatch = /^(\s{0,3})(#{1,6})\s+/
  const levelOf = (text) => {
    const match = text.match(headingMatch)
    return match ? match[2].length : 0
  }
  const nextLevel = lineNumbers.every(line => levelOf(cm.getLine(line)) === target) ? 0 : target

  cm.operation(function () {
    for (let i = 0; i < lineNumbers.length; i++) {
      const line = lineNumbers[i]
      const text = cm.getLine(line)
      // indented code blocks and tab-indented lines are left alone
      if (/^(\t| {4})/.test(text)) { continue }
      const indent = text.match(/^\s*/)[0]
      const body = text.slice(indent.length).replace(/^#{1,6}\s+/, '')
      const prefix = nextLevel === 0 ? '' : '#'.repeat(nextLevel) + ' '
      const nextText = indent + prefix + body
      if (nextText !== text) {
        cm.replaceRange(nextText, { line: line, ch: 0 }, { line: line, ch: text.length })
      }
    }
  })
  cm.focus()
  return true
}

export function insertOnStartOfLines (cm, symbol) {
  const cursor = cm.getCursor()
  const ranges = cm.listSelections()

  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i]
    if (!range.empty()) {
      const from = range.from()
      const to = range.to()
      let selection = cm.getRange({ line: from.line, ch: 0 }, to)
      selection = selection.replace(/\n/g, '\n' + symbol)
      selection = symbol + selection
      cm.replaceRange(selection, from, to)
    } else {
      cm.replaceRange(symbol, { line: cursor.line, ch: 0 }, { line: cursor.line, ch: 0 })
    }
  }
  cm.setCursor({ line: cursor.line, ch: cursor.ch + symbol.length })
  cm.focus()
}
