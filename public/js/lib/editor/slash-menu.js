/*
 * Slash command menu for the markdown editor.
 *
 * Typing "/" at the start of a line (or after whitespace) opens a small list of
 * headings, tables, code/math/mermaid blocks, tasks and local note templates.
 * Arrow keys move, Enter inserts, Escape closes.
 */

/* global fetch */
import { serverurl } from '../config'

const isZh = function () {
  return (document.documentElement.lang || '').toLowerCase().indexOf('zh') === 0
}

const COMMANDS = [
  { keys: 'h1 heading 标题', zh: '一级标题', en: 'Heading 1', snippet: '# ' },
  { keys: 'h2 heading 标题', zh: '二级标题', en: 'Heading 2', snippet: '## ' },
  { keys: 'h3 heading 标题', zh: '三级标题', en: 'Heading 3', snippet: '### ' },
  { keys: 'quote 引用', zh: '引用', en: 'Quote', snippet: '> ' },
  { keys: 'list bullet 列表', zh: '无序列表', en: 'Bullet list', snippet: '- ' },
  { keys: 'task todo 任务 待办', zh: '任务列表', en: 'Task list', snippet: '- [ ] ' },
  {
    keys: 'table 表格',
    zh: '表格',
    en: 'Table',
    snippet: '| 列 1 | 列 2 |\n| --- | --- |\n|  |  |\n'
  },
  {
    keys: 'code 代码',
    zh: '代码块',
    en: 'Code block',
    snippet: '```js\n\n```\n'
  },
  {
    keys: 'math formula 公式',
    zh: '公式块',
    en: 'Math block',
    snippet: '$$\n\n$$\n'
  },
  {
    keys: 'mermaid diagram 图表 流程图',
    zh: 'Mermaid 图',
    en: 'Mermaid diagram',
    snippet: '```mermaid\ngraph TD\n  A[开始] --> B[结束]\n```\n'
  },
  { keys: 'divider hr 分割线', zh: '分割线', en: 'Divider', snippet: '\n---\n' },
  { keys: 'date today 日期', zh: '插入日期', en: 'Insert date', date: true },
  {
    keys: 'template meeting 模板 会议',
    zh: '会议记录模板',
    en: 'Meeting notes template',
    template: 'meeting'
  },
  {
    keys: 'template weekly 模板 周报',
    zh: '周报模板',
    en: 'Weekly report template',
    template: 'weekly'
  },
  {
    keys: 'template api 模板 接口',
    zh: 'API 文档模板',
    en: 'API documentation template',
    template: 'api'
  }
]

function label (command) {
  return isZh() ? command.zh : command.en
}

function fetchSnippet (command) {
  if (command.date) {
    var now = new Date()
    var pad = function (value) { return value < 10 ? '0' + value : String(value) }
    return Promise.resolve(now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()))
  }
  if (command.template) {
    return fetch(serverurl + '/templates/' + command.template + '.md', { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) { throw new Error('template request failed') }
        return response.text()
      })
  }
  return Promise.resolve(command.snippet)
}

export default function initSlashMenu (cm) {
  var menu = null
  var activeIndex = 0
  var matches = []
  var startPos = null
  var keymap = null

  function close () {
    if (menu && menu.parentNode) { menu.parentNode.removeChild(menu) }
    if (keymap) { cm.removeKeyMap(keymap) }
    menu = null
    keymap = null
    matches = []
    startPos = null
  }

  function query () {
    if (!startPos) { return '' }
    return cm.getRange(startPos, cm.getCursor())
  }

  function render () {
    if (!menu) { return }
    var list = menu.querySelector('.ui-slash-menu-list')
    list.innerHTML = ''
    matches.forEach(function (command, index) {
      var item = document.createElement('button')
      item.type = 'button'
      item.className = 'ui-slash-menu-item' + (index === activeIndex ? ' is-active' : '')
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', index === activeIndex ? 'true' : 'false')
      item.textContent = label(command)
      item.addEventListener('mousedown', function (event) {
        event.preventDefault()
        choose(index)
      })
      list.appendChild(item)
    })
    if (matches[activeIndex]) { list.children[activeIndex].scrollIntoView({ block: 'nearest' }) }
  }

  function filter () {
    var text = query()
    if (text.charAt(0) !== '/' || /\s/.test(text)) {
      close()
      return
    }
    var needle = text.slice(1).toLowerCase()
    matches = COMMANDS.filter(function (command) {
      if (!needle) { return true }
      return (command.keys + ' ' + command.zh + ' ' + command.en).toLowerCase().indexOf(needle) !== -1
    })
    if (!matches.length) {
      close()
      return
    }
    activeIndex = Math.min(activeIndex, matches.length - 1)
    render()
  }

  function choose (index) {
    var command = matches[index]
    if (!command) { return }
    var from = startPos
    var to = cm.getCursor()
    close()
    fetchSnippet(command).then(function (snippet) {
      cm.replaceRange(snippet, from, to)
      cm.setCursor(cm.posFromIndex(cm.indexFromPos(from) + snippet.length))
      cm.focus()
    }).catch(function () {
      cm.focus()
    })
  }

  function position () {
    if (!menu || !startPos) { return }
    var coords = cm.cursorCoords(startPos, 'window')
    var menuHeight = menu.offsetHeight || 240
    var top = coords.bottom + 6
    if (top + menuHeight > window.innerHeight - 8) {
      top = Math.max(8, coords.top - menuHeight - 6)
    }
    var left = coords.left
    if (left + 240 > window.innerWidth - 8) { left = window.innerWidth - 248 }
    menu.style.left = left + 'px'
    menu.style.top = top + 'px'
  }

  function open () {
    activeIndex = 0
    menu = document.createElement('div')
    menu.className = 'ui-slash-menu'
    menu.setAttribute('role', 'listbox')
    menu.innerHTML = '<div class="ui-slash-menu-header">' + (isZh() ? '插入内容' : 'Insert') +
      '<kbd>↑↓</kbd><kbd>Enter</kbd></div><div class="ui-slash-menu-list" role="presentation"></div>'
    document.body.appendChild(menu)
    keymap = {
      Up: function () { activeIndex = (activeIndex + matches.length - 1) % matches.length; render(); return true },
      Down: function () { activeIndex = (activeIndex + 1) % matches.length; render(); return true },
      Enter: function () { choose(activeIndex); return true },
      Tab: function () { choose(activeIndex); return true },
      Esc: function () { close(); return true }
    }
    cm.addKeyMap(keymap)
    filter()
    if (menu) { position() }
  }

  cm.on('inputRead', function (instance, change) {
    if (change.origin !== '+input') { return }
    if (!menu) {
      if (change.text.join('') !== '/') { return }
      var cursor = cm.getCursor()
      var line = cm.getLine(cursor.line)
      var before = line.charAt(cursor.ch - 2)
      if (cursor.ch > 1 && before && !/\s/.test(before)) { return }
      startPos = { line: cursor.line, ch: cursor.ch - 1 }
      open()
      return
    }
    filter()
    position()
  })

  cm.on('blur', function () { window.setTimeout(close, 0) })
  cm.on('changes', function () {
    if (menu) { filter() }
  })
}
