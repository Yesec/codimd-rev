/* eslint-env browser, jquery */
/* global moment */

/*
 * 文档评论 + 正文批注 + @提及
 *
 * 评论列表复用已有的常驻目录面板（#ui-toc-panel）：面板 header 里的两个 Tab
 * 在「目录」和「评论」之间切换同一个面板主体，因此不会多出一个并列面板，
 * 也不需要考虑两个面板的堆叠和宽度分配。
 *
 * 批注锚点是渲染后正文（#doc）里的字符偏移。resolveRange() 和
 * anchorFromSelection() 都按文档顺序遍历文本节点，两个方向用同一套计数，
 * 所以偏移能对齐。包高亮时按文本节点分段处理，不使用
 * Range#surroundContents()（选区跨元素时它会直接抛异常）。
 *
 * 选中文字后浮出的是一个输入卡片（.ui-comment-float），不再切到右侧面板的
 * 底部输入区，提交时右侧面板保持当前视图不跳动。面板底部的输入区仍然保留，
 * 用于不选中任何文字时直接发一条文档级评论，两条路径走同一个 POST。
 *
 * CodeMirror 里划词也弹同一个卡片。编辑器给的是源码偏移，和预览区的偏移基准
 * 不同，所以先在 #doc 的纯文本里找到选中的那段文本，用它的位置作为 anchor；
 * 找不到（选区跨节点、含 markdown 符号）就只带 quote，不高亮。
 *
 * 所有用户输入都用 text() 写入；@提及先把文本转义再拼 span。
 */

const POLL_INTERVAL = 15000
const CONTEXT_PADDING = 40
const CONTEXT_LIMIT = 500
const QUOTE_LIMIT = 500

const MARK_CLASS = 'ui-comment-mark'
const FLAG_CLASS = 'ui-comment-anchor-flag'
const FLAG_HOST_CLASS = 'ui-comment-anchor-host'
const FLOAT_CLASS = 'ui-comment-float'

// 悬浮输入卡片：宽 320px，贴选区下方 8px；下方空间不足 200px 时翻到上方
const FLOAT_QUOTE_LIMIT = 60
const FLOAT_WIDTH = 320
const FLOAT_GAP = 8
const FLOAT_FLIP_SPACE = 200

const MENTION_PATTERN = /@([A-Za-z0-9_.\u4e00-\u9fff-]+)/g

function noop () {}

function escapeHtml (value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// @提及只做样式：文本先转义，再包 span，不会引入可执行内容
function renderMentions (text) {
  return escapeHtml(text).replace(MENTION_PATTERN, function (match, name) {
    return '<span class="ui-comment-mention">@' + name + '</span>'
  })
}

function normalizeSpace (value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
}

function truncate (value, limit) {
  const text = normalizeSpace(value)
  if (text.length <= limit) return text
  return text.slice(0, limit - 1) + '…'
}

function colorForName (name) {
  const text = String(name == null ? '' : name)
  let hue = 0
  for (let i = 0; i < text.length; i++) {
    hue = (hue * 31 + text.charCodeAt(i)) % 360
  }
  return 'hsl(' + hue + ', 46%, 45%)'
}

function formatRelativeTime (value) {
  if (!value) return ''
  if (typeof moment !== 'function') return ''
  const time = moment(value)
  if (!time.isValid()) return ''
  return time.fromNow()
}

// 接口前缀：优先用调用方给的 serverurl，否则从 noteurl 去掉 /:noteId
function resolveApiRoot (options) {
  const explicit = typeof options.serverurl === 'string'
    ? options.serverurl
    : (typeof options.serverUrl === 'string' ? options.serverUrl : '')
  if (explicit) return explicit.replace(/\/+$/, '')

  const noteurl = typeof options.noteurl === 'string' ? options.noteurl : ''
  const noteId = options.noteId == null ? '' : String(options.noteId)
  const trimmed = noteurl.replace(/\/+$/, '')
  if (!trimmed) return ''

  const suffix = '/' + noteId
  if (noteId && trimmed.length > suffix.length && trimmed.slice(-suffix.length) === suffix) {
    return trimmed.slice(0, trimmed.length - suffix.length)
  }
  return trimmed
}

function requestJSON (url, options) {
  const settings = options || {}
  const init = {
    method: settings.method || 'GET',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json'
    }
  }
  if (settings.body !== undefined) init.body = JSON.stringify(settings.body)
  return window.fetch(url, init).then(function (response) {
    if (!response.ok) {
      // keep the server's own explanation: it knows why the request failed
      // (too long, no permission, note gone) and the panel can show it
      return response.text().then(function (text) {
        const error = new Error('HTTP ' + response.status)
        error.status = response.status
        error.serverMessage = serverMessageFrom(text)
        throw error
      }, function () {
        const error = new Error('HTTP ' + response.status)
        error.status = response.status
        throw error
      })
    }
    return response.json().catch(function () { return {} })
  })
}

function serverMessageFrom (text) {
  if (typeof text !== 'string' || !text) return ''
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed.message === 'string') return parsed.message.trim()
  } catch (error) {
    // an HTML error page carries nothing we can show the user
  }
  return ''
}

// what makes it down to the status line: the server's reason may be English
// and useful only when we have nothing better, so it is the last resort
function readableServerMessage (message) {
  if (!message) return ''
  if (/not allowed to comment/i.test(message)) return '你没有这篇笔记的评论权限'
  if (/sign in/i.test(message)) return '需要先登录才能评论'
  if (/not found/i.test(message)) return '笔记不存在或已被删除'
  if (/too long|longer than/i.test(message)) return '内容太长了'
  return ''
}

// ---------------------------------------------------------------------------
// 正文文本节点 <-> 字符偏移
// ---------------------------------------------------------------------------

function createTextWalker (root) {
  return document.createTreeWalker(root, window.NodeFilter.SHOW_TEXT, null, false)
}

function flattenText (root) {
  const walker = createTextWalker(root)
  let text = ''
  let node = walker.nextNode()
  while (node) {
    text += node.nodeValue || ''
    node = walker.nextNode()
  }
  return text
}

// 某个 DOM 边界点相对 root 起点的字符偏移
function charOffset (root, container, offset) {
  const range = document.createRange()
  range.selectNodeContents(root)
  try {
    range.setEnd(container, offset)
  } catch (error) {
    return -1
  }
  return range.toString().length
}

// [from, to) 按文本节点切成若干段，每段都落在同一个节点里
function collectSegments (root, from, to) {
  const walker = createTextWalker(root)
  const segments = []
  let position = 0
  let node = walker.nextNode()
  while (node) {
    const value = node.nodeValue || ''
    const length = value.length
    const nodeStart = position
    position += length
    if (position > from && nodeStart < to) {
      const start = Math.max(0, from - nodeStart)
      const end = Math.min(length, to - nodeStart)
      if (end > start) segments.push({ node: node, start: start, end: end })
    }
    if (position >= to) break
    node = walker.nextNode()
  }
  return segments
}

// 把正文字符偏移映射回文本节点。命中时返回 { from, to, segments }，
// segments 里每项都只覆盖一个文本节点，调用方据此逐段包高亮，
// 不依赖 Range#surroundContents()（选区跨元素时它会抛异常）。
function resolveRange (rootEl, from, to) {
  if (!(to > from)) return null
  const segments = collectSegments(rootEl, from, to)
  if (!segments.length) return null
  const covered = segments.reduce(function (sum, segment) {
    return sum + (segment.end - segment.start)
  }, 0)
  // 起止点落在同一段之外（正文长度不够）时按失败处理
  if (covered !== to - from) return null
  return { from: from, to: to, segments: segments }
}

function wrapSegment (segment, commentId) {
  const node = segment.node
  const parent = node.parentNode
  if (!parent) return null
  const value = node.nodeValue || ''
  const mark = document.createElement('span')
  mark.className = MARK_CLASS
  mark.setAttribute('data-comment-id', String(commentId))
  mark.textContent = value.slice(segment.start, segment.end)

  const fragment = document.createDocumentFragment()
  if (segment.start > 0) {
    fragment.appendChild(document.createTextNode(value.slice(0, segment.start)))
  }
  fragment.appendChild(mark)
  if (segment.end < value.length) {
    fragment.appendChild(document.createTextNode(value.slice(segment.end)))
  }
  parent.replaceChild(fragment, node)
  return mark
}

// ---------------------------------------------------------------------------

export default function initComments (options) {
  const config = options || {}
  const noteId = config.noteId == null ? '' : String(config.noteId)
  const docRoot = document.getElementById('doc')
  const panelEl = document.getElementById('ui-toc-panel')
  const listEl = document.getElementById('ui-comment-list')
  const commentPanelEl = document.getElementById('ui-comment-panel')
  const viewAreaEl = document.querySelector('.ui-view-area')

  const PLACEHOLDER_DEFAULT = '写下你的评论，Ctrl+Enter 发送'

  const inert = { refresh: noop, addComment: noop, destroy: noop }
  if (!noteId || !docRoot || !panelEl || !listEl || !commentPanelEl) return inert

  const apiRoot = resolveApiRoot(config)
  const endpoint = (apiRoot || '') + '/notes/' + encodeURIComponent(noteId) + '/comments'

  const $doc = $(docRoot)
  const $panel = $(panelEl)
  const $list = $(listEl)
  const $commentPanel = $(commentPanelEl)
  const $empty = $panel.find('.ui-comment-empty')
  const $summary = $panel.find('.ui-comment-count')
  const $filter = $panel.find('.ui-comment-only-unresolved')
  const $composer = $panel.find('.ui-comment-composer')
  const $input = $panel.find('.ui-comment-input')
  const $send = $panel.find('.ui-comment-send')
  const $status = $panel.find('.ui-comment-status')
  const $quotePreview = $panel.find('.ui-comment-quote-preview')
  const $quotePreviewText = $panel.find('.ui-comment-quote-preview-text')

  // 提示文案随状态变化，用来判断状态栏里那句是不是它自己写进去的。
  // 必须声明在 syncComposerState 第一次被调用之前：let 有暂时性死区，
  // 放到下面会在初始化时就抛 "Cannot access before initialization"。
  let lastBlockedHint = ''

  // 为什么发不了：config.blockedHint 返回一句话，没有就退回通用文案。
  // 页面刚渲染时 socket 还没送到登录态，这条提示比一个灰着的按钮有用。
  function blockedHint () {
    if (typeof config.blockedHint === 'function') {
      try {
        const hint = config.blockedHint()
        if (typeof hint === 'string' && hint) return hint
      } catch (error) {
        // 取不到就退回通用文案
      }
    }
    return '你没有这篇笔记的评论权限'
  }

  // canComment 允许传布尔值或函数。传函数时每次使用都会重新求值，
  // 因为 index.js 里的权限状态要等 socket 的 permission 事件到达才确定。
  function canCommentNow () {
    if (typeof config.canComment === 'function') {
      try {
        return config.canComment() !== false
      } catch (error) {
        return true
      }
    }
    return config.canComment !== false
  }

  panelEl.classList.add('has-comment-tabs')
  syncComposerState()

  // 权限可能晚于初始化到达（socket 的 permission 事件），每次刷新时重算一次
  function syncComposerState () {
    const allowed = canCommentNow()
    $send.prop('disabled', !allowed)
    $input.prop('readonly', !allowed)
    $composer.toggleClass('is-disabled', !allowed)
    if (allowed) {
      $input.attr('placeholder', PLACEHOLDER_DEFAULT).removeAttr('title')
      if ($status.text() === lastBlockedHint) setStatus('')
    } else {
      const hint = blockedHint()
      lastBlockedHint = hint
      $input.attr('placeholder', hint).attr('title', hint)
    }
  }

  let comments = []
  let activeTab = 'toc'
  let pendingAnchor = null
  let markElements = new Map()
  let pollTimer = null
  let destroyed = false
  let mutating = false
  let flatCache = null
  let lastPanelWidth = 240
  let layoutQueued = false
  // 悬浮输入卡片的状态；卡片挂在 body 上，与面板列表互不影响
  let floatEl = null
  let floatInput = null
  let floatSend = null
  let floatStatus = null
  let floatQuote = null
  let floatDraft = null
  let floatRectFn = null
  let floatQueued = false
  let editorScrollerEl = null
  let pointerDownInEditor = false
  let docObserver = null
  let viewAreaObserver = null

  // -------------------------------------------------------------------------
  // 基础工具
  // -------------------------------------------------------------------------

  function setStatus (message) {
    $status.text(message || '')
  }

  function getFlatText () {
    if (flatCache === null) flatCache = flattenText(docRoot)
    return flatCache
  }

  // 单条接口统一返回 { comment: {...} }，列表接口返回 { comments: [...] }
  function unwrapComment (raw) {
    if (raw && typeof raw === 'object' && raw.comment && typeof raw.comment === 'object') return raw.comment
    return raw
  }

  function normalizeComment (raw) {
    const item = raw && typeof raw === 'object' ? raw : {}
    return {
      id: item.id,
      userId: item.userId,
      name: typeof item.name === 'string' ? item.name : '',
      photo: typeof item.photo === 'string' ? item.photo : '',
      quote: typeof item.quote === 'string' ? item.quote : '',
      anchor: item.anchor && typeof item.anchor === 'object' ? item.anchor : null,
      content: typeof item.content === 'string' ? item.content : '',
      resolved: !!item.resolved,
      createdAt: item.createdAt,
      canEdit: !!item.canEdit,
      canDelete: !!item.canDelete,
      mentions: Array.isArray(item.mentions) ? item.mentions : [],
      located: !item.anchor
    }
  }

  function indexOfComment (id) {
    for (let i = 0; i < comments.length; i++) {
      if (String(comments[i].id) === String(id)) return i
    }
    return -1
  }

  function upsertComment (raw) {
    const next = normalizeComment(raw)
    if (next.id === undefined || next.id === null) return
    const index = indexOfComment(next.id)
    if (index === -1) comments.unshift(next)
    else comments[index] = next
  }

  function removeComment (id) {
    const index = indexOfComment(id)
    if (index !== -1) comments.splice(index, 1)
  }

  // -------------------------------------------------------------------------
  // 把 anchor 映射回预览 DOM
  // -------------------------------------------------------------------------

  function locateRange (comment) {
    const flat = getFlatText()
    const quote = typeof comment.quote === 'string' ? comment.quote.trim() : ''
    const anchor = comment.anchor
    const rawContext = anchor && anchor.context
    const context = rawContext && typeof rawContext === 'object' ? rawContext : null
    const contextText = typeof rawContext === 'string' ? rawContext.trim() : ''

    const from = anchor ? Number(anchor.from) : NaN
    const to = anchor ? Number(anchor.to) : NaN
    if (Number.isFinite(from) && Number.isFinite(to) && to > from && to <= flat.length) {
      const slice = flat.slice(Math.round(from), Math.round(to))
      if (!quote || normalizeSpace(slice) === normalizeSpace(quote)) {
        return { from: Math.round(from), to: Math.round(to) }
      }
    }

    // 正文被改过：先用 quote（或字符串形式的 context）重新找一次
    const needle = quote || contextText
    if (needle) {
      const index = flat.indexOf(needle)
      if (index !== -1) return { from: index, to: index + needle.length }
    }

    if (!context) return null

    const before = typeof context.before === 'string'
      ? context.before
      : (typeof context.prefix === 'string' ? context.prefix : '')
    const after = typeof context.after === 'string'
      ? context.after
      : (typeof context.suffix === 'string' ? context.suffix : '')

    if (before) {
      const index = flat.indexOf(before)
      if (index !== -1) {
        const start = index + before.length
        const end = needle ? start + needle.length : start
        if (end > start) return { from: start, to: end }
      }
    }
    if (after) {
      const index = flat.indexOf(after)
      if (index !== -1) {
        const end = index
        const start = needle ? end - needle.length : end
        if (start >= 0 && end > start) return { from: start, to: end }
      }
    }
    return null
  }

  // -------------------------------------------------------------------------
  // 高亮与右侧边标记
  // -------------------------------------------------------------------------

  function clearMarks () {
    $doc.find('.' + MARK_CLASS).each(function () {
      const parent = this.parentNode
      if (!parent) return
      while (this.firstChild) parent.insertBefore(this.firstChild, this)
      parent.removeChild(this)
      if (parent.normalize) parent.normalize()
    })
    $doc.find('.' + FLAG_CLASS).remove()
    $doc.find('.' + FLAG_HOST_CLASS).removeClass(FLAG_HOST_CLASS)
  }

  // 预览尺寸变化后重新量一次标记位置（标记本身是绝对定位，靠 top 对齐行）
  function refreshFlags () {
    if (destroyed || !markElements.size) return
    placeFlags()
  }

  const FLAG_HOST_TAGS = ['P', 'LI', 'BLOCKQUOTE', 'TD', 'TH', 'DD', 'DT', 'PRE', 'DIV']
  const HEADING_PATTERN = /^H[1-6]$/

  function findFlagHost (element) {
    let node = element.parentNode
    while (node && node.nodeType === 1) {
      if (node === docRoot) break
      if (FLAG_HOST_TAGS.indexOf(node.tagName) !== -1) return node
      if (HEADING_PATTERN.test(node.tagName)) return node
      node = node.parentNode
    }
    return element.parentElement || docRoot
  }

  function placeFlags () {
    $doc.find('.' + FLAG_CLASS).remove()
    $doc.find('.' + FLAG_HOST_CLASS).removeClass(FLAG_HOST_CLASS)
    const perHost = new Map()
    markElements.forEach(function (marks, id) {
      const mark = marks[0]
      if (!mark || !mark.parentNode) return
      const host = findFlagHost(mark)
      if (!host) return
      host.classList.add(FLAG_HOST_CLASS)
      const flag = document.createElement('span')
      flag.className = FLAG_CLASS
      flag.setAttribute('data-comment-id', String(id))
      flag.title = '查看评论'
      host.appendChild(flag)
      // 借 host 的 rect 定位，比 offsetTop 稳（中间层级可能有定位元素）
      const hostRect = host.getBoundingClientRect()
      const markRect = mark.getBoundingClientRect()
      const seen = perHost.get(host) || 0
      perHost.set(host, seen + 1)
      flag.style.top = Math.max(0, Math.round(markRect.top - hostRect.top + host.scrollTop)) + 'px'
      flag.style.right = (-8 - Math.min(seen, 2) * 4) + 'px'
    })
  }

  function applyMarks () {
    if (mutating || destroyed) return
    mutating = true
    if (docObserver) docObserver.takeRecords()
    clearMarks()
    markElements = new Map()
    flatCache = null

    comments.forEach(function (comment) {
      // 没有 anchor 的普通评论不需要定位，永远算「已定位」
      if (!comment.anchor) {
        comment.located = true
        return
      }
      comment.located = false
      const range = locateRange(comment)
      if (!range) return
      const resolved = resolveRange(docRoot, range.from, range.to)
      if (!resolved) return
      const marks = []
      for (let i = 0; i < resolved.segments.length; i++) {
        const mark = wrapSegment(resolved.segments[i], comment.id)
        if (mark) marks.push(mark)
      }
      if (!marks.length) return
      comment.located = true
      markElements.set(String(comment.id), marks)
    })

    placeFlags()
    mutating = false
    if (docObserver) docObserver.takeRecords()
  }

  // -------------------------------------------------------------------------
  // 渲染评论列表
  // -------------------------------------------------------------------------

  function buildActionButton (label, className, title) {
    return $('<button type="button">')
      .addClass('ui-comment-action ' + className)
      .attr('title', title || label)
      .text(label)
  }

  function buildCommentItem (comment) {
    const item = $('<article class="ui-comment-item" role="listitem">')
      .attr('data-comment-id', String(comment.id))
      .toggleClass('is-resolved', !!comment.resolved)
      .toggleClass('is-unresolved', !comment.resolved)
      .toggleClass('is-unlocated', !comment.located)

    const head = $('<div class="ui-comment-item-head">')
    const avatar = $('<span class="ui-comment-avatar" aria-hidden="true">')
    if (comment.photo) {
      avatar.append($('<img alt="">').attr('src', comment.photo))
    } else {
      avatar.addClass('is-initial')
      avatar.text(String(comment.name || '?').trim().charAt(0).toUpperCase() || '?')
      avatar[0].style.backgroundColor = colorForName(comment.name)
    }
    head.append(avatar)

    const meta = $('<div class="ui-comment-meta">')
    meta.append($('<span class="ui-comment-name">').text(comment.name || '匿名'))
    const created = formatRelativeTime(comment.createdAt)
    if (created) {
      meta.append($('<time class="ui-comment-time">').attr('datetime', comment.createdAt).text(created))
    }
    if (!comment.located) {
      meta.append($('<span class="ui-comment-locate-badge">').text('定位失效'))
    }
    head.append(meta)
    item.append(head)

    const actions = $('<div class="ui-comment-actions">')
    if (comment.canEdit) {
      actions.append(buildActionButton(
        comment.resolved ? '未解决' : '已解决',
        'ui-comment-resolve' + (comment.resolved ? ' is-on' : ''),
        comment.resolved ? '标记为未解决' : '标记为已解决'
      ))
      actions.append(buildActionButton('编辑', 'ui-comment-edit', '编辑评论'))
    }
    if (comment.canDelete) {
      actions.append(buildActionButton('删除', 'ui-comment-delete', '删除评论'))
    }
    if (actions.children().length) item.append(actions)

    if (comment.quote) {
      item.append($('<blockquote class="ui-comment-quote">')
        .attr('title', normalizeSpace(comment.quote))
        .text(truncate(comment.quote, 140)))
    }

    item.append($('<div class="ui-comment-content">').html(renderMentions(comment.content)))
    return item
  }

  function renderList () {
    const onlyUnresolved = $filter.prop('checked')
    const visible = comments.filter(function (comment) {
      return !onlyUnresolved || !comment.resolved
    })
    const unresolved = comments.filter(function (comment) { return !comment.resolved }).length

    $summary.text(comments.length + ' 条评论 / ' + unresolved + ' 条未解决')
    $list.children('.ui-comment-item').remove()
    visible.forEach(function (comment) {
      $list.append(buildCommentItem(comment))
    })

    if (!visible.length) {
      $empty
        .text(comments.length
          ? '没有未解决的评论。'
          : '还没有评论。选中一段文字即可添加批注。')
        .prop('hidden', false)
    } else {
      $empty.prop('hidden', true)
    }
  }

  // -------------------------------------------------------------------------
  // 面板几何
  // index.js 的 updateTocLayout() 只在目录有内容时摆位；评论 Tab 在没有标题的
  // 笔记里也必须可用，所以这里按同一套规则自己再摆一次，只在评论 Tab 激活时生效。
  // -------------------------------------------------------------------------

  function measurePanelWidth () {
    const stored = parseInt(panelEl.style.width, 10)
    if (stored >= 200) lastPanelWidth = stored
    return lastPanelWidth
  }

  // 只在值变化时写 style：ResizeObserver 回调里反复写同样的值会触发
  // “ResizeObserver loop completed with undelivered notifications” 警告
  function setStyleIfChanged (el, prop, value) {
    if (el.style[prop] !== value) el.style[prop] = value
  }

  function setVarIfChanged (el, name, value) {
    if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value)
  }

  function layoutPanel () {
    const isComments = activeTab === 'comments'
    if (viewAreaEl) {
      viewAreaEl.classList.toggle('has-comment-panel', isComments)
    }
    if (destroyed || !viewAreaEl) return
    if (!isComments) {
      // 回到目录 Tab：缩进交还给 index.js，只在目录面板确实没开时清掉变量
      if (!viewAreaEl.classList.contains('has-toc-panel')) {
        viewAreaEl.style.removeProperty('--ui-toc-current-width')
      }
      return
    }
    // 纯编辑模式下预览列是隐藏的，浮在这里的面板也要跟着收起来
    const rect = viewAreaEl.getBoundingClientRect()
    const viewHidden = rect.width === 0 || rect.height === 0
    panelEl.classList.toggle('is-comment-suppressed', viewHidden)
    if (viewHidden) {
      stopPolling()
      return
    }
    if (activeTab === 'comments') startPolling()
    const collapsed = panelEl.classList.contains('is-collapsed')
    const width = collapsed ? 44 : measurePanelWidth()
    const top = Math.max(12, Math.round(rect.top) + 12)
    setStyleIfChanged(panelEl, 'top', top + 'px')
    setStyleIfChanged(panelEl, 'left', (Math.round(rect.left) + 12) + 'px')
    setStyleIfChanged(panelEl, 'width', width + 'px')
    setStyleIfChanged(panelEl, 'height', Math.max(160, window.innerHeight - top - 24) + 'px')
    // index.js 用 --ui-toc-current-width 给预览列留位；评论模式下两个变量取同值，
    // 面板可见和不可见时都不会出现双份缩进
    setVarIfChanged(viewAreaEl, '--ui-toc-current-width', width + 'px')
    setVarIfChanged(viewAreaEl, '--ui-comment-panel-width', width + 'px')
  }

  function queueLayout () {
    if (layoutQueued || destroyed) return
    layoutQueued = true
    window.requestAnimationFrame(function () {
      layoutQueued = false
      layoutPanel()
    })
  }

  // -------------------------------------------------------------------------
  // Tab、轮询、输入框
  // -------------------------------------------------------------------------

  function ensureExpanded () {
    if (!panelEl.classList.contains('is-collapsed')) return
    const toggle = panelEl.querySelector('.ui-toc-panel-toggle')
    if (toggle) toggle.click()
  }

  function setTab (tab) {
    if (destroyed) return
    const next = tab === 'comments' ? 'comments' : 'toc'
    const changed = next !== activeTab
    activeTab = next
    const isComments = activeTab === 'comments'
    $panel.toggleClass('is-comment-mode', isComments)
    $panel.find('.ui-comment-tab').each(function () {
      const active = $(this).attr('data-ui-panel-tab') === activeTab
      $(this).toggleClass('is-active', active).attr('aria-selected', active ? 'true' : 'false')
    })
    $commentPanel.prop('hidden', !isComments)
    if (isComments) ensureExpanded()
    queueLayout()
    if (isComments) {
      startPolling()
      if (changed) refresh()
    } else {
      stopPolling()
    }
  }

  function startPolling () {
    if (destroyed || pollTimer) return
    pollTimer = window.setInterval(function () {
      if (document.hidden || activeTab !== 'comments') return
      refresh()
    }, POLL_INTERVAL)
  }

  function stopPolling () {
    if (!pollTimer) return
    window.clearInterval(pollTimer)
    pollTimer = null
  }

  function renderQuotePreview () {
    const quote = (pendingAnchor && pendingAnchor.quote) || ''
    if (quote) {
      $quotePreviewText.text(truncate(quote, 120))
      $quotePreview.prop('hidden', false)
    } else {
      $quotePreviewText.text('')
      $quotePreview.prop('hidden', true)
    }
  }

  function resetComposer () {
    $input.val('')
    pendingAnchor = null
    renderQuotePreview()
    setStatus('')
  }

  function submitComment () {
    if (destroyed) return
    // clicking a disabled-looking composer used to do nothing at all, which
    // reads as a broken button; say why the comment can not be sent
    if (!canCommentNow()) {
      setStatus(blockedHint())
      return
    }
    const content = String($input.val() || '').trim()
    if (!content) {
      setStatus('请输入评论内容')
      $input.trigger('focus')
      return
    }
    const body = buildBody(pendingAnchor, content)
    $send.prop('disabled', true)
    setStatus('发送中…')
    requestJSON(endpoint, { method: 'POST', body: body })
      .then(function (data) {
        const single = unwrapComment(data)
        if (single && single.id !== undefined) upsertComment(single)
        resetComposer()
        applyMarks()
        renderList()
      })
      .catch(function (error) {
        setStatus(messageForError(error, '发送失败，请重试'))
      })
      .then(function () {
        $send.prop('disabled', false)
      })
  }

  /*
   * "发送失败，请重试" told the user nothing: a 401 for a guest, a 403 for a
   * note they may not comment on and a real network error all looked the
   * same, and retrying only helped in the last case. Say what happened.
   */
  function messageForError (error, fallback) {
    const status = error && error.status
    const fromServer = readableServerMessage(error && error.serverMessage)
    if (fromServer) return fromServer
    if (status === 401) return '需要先登录才能评论'
    if (status === 403) return '你没有这篇笔记的评论权限'
    if (status === 404) return '笔记不存在或已被删除'
    if (status === 413) return '评论内容太长了'
    if (status === 429) return '操作太频繁，请稍后再试'
    if (status >= 500) return '服务器出错了，请稍后重试'
    if (status) return fallback + '（' + status + '）'
    return '网络异常，请检查连接后重试'
  }

  function refresh () {
    if (destroyed) return Promise.resolve()
    return requestJSON(endpoint)
      .then(function (data) {
        // 正在行内编辑时不要把输入框冲掉，等下个轮询周期再同步
        if ($list.children('.ui-comment-edit-box').length) return
        const raw = data && Array.isArray(data.comments) ? data.comments : []
        comments = raw.map(normalizeComment)
        flatCache = null
        syncComposerState()
        applyMarks()
        renderList()
      })
      .catch(function () {
        setStatus('评论加载失败')
      })
  }

  // -------------------------------------------------------------------------
  // 选区 -> 新批注
  // -------------------------------------------------------------------------

  function rectFromRange (range) {
    if (!range) return null
    let rect
    try {
      rect = range.getBoundingClientRect()
    } catch (error) {
      return null
    }
    if (!rect || (!rect.width && !rect.height)) return null
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height
    }
  }

  function closeFloat () {
    if (floatEl) $(floatEl).remove()
    floatEl = null
    floatInput = null
    floatSend = null
    floatStatus = null
    floatQuote = null
    floatDraft = null
    floatRectFn = null
  }

  function floatHasText () {
    return !!String(floatInput ? floatInput.val() : '').trim()
  }

  function setFloatStatus (message) {
    if (floatStatus) floatStatus.text(message || '')
  }

  // 卡片按页面坐标定位：window 滚动时它自然跟着正文走，只有内层滚动容器
  // （预览列、编辑器的 .CodeMirror-scroll）会让选区在视口里挪位，需要重算。
  function positionFloat () {
    if (!floatEl || !floatRectFn || destroyed) return
    const rect = floatRectFn()
    if (!rect) return
    const margin = 8
    const height = floatEl.offsetHeight || 0
    const flipUp = (window.innerHeight - rect.bottom) < FLOAT_FLIP_SPACE
    let top = flipUp ? rect.top - FLOAT_GAP - height : rect.bottom + FLOAT_GAP
    if (top < margin) top = margin
    let left = rect.left + rect.width / 2 - FLOAT_WIDTH / 2
    const maxLeft = window.innerWidth - FLOAT_WIDTH - margin
    if (maxLeft <= margin) left = margin
    else left = Math.min(Math.max(left, margin), maxLeft)
    $(floatEl).css({
      top: (top + window.pageYOffset) + 'px',
      left: (left + window.pageXOffset) + 'px'
    })
  }

  function queueFloatPosition () {
    if (floatQueued || destroyed) return
    floatQueued = true
    window.requestAnimationFrame(function () {
      floatQueued = false
      positionFloat()
    })
  }

  function openFloat (draft) {
    if (destroyed || !canCommentNow() || !draft || typeof draft.getRect !== 'function') return
    if (!draft.getRect()) return
    // 已经有内容时不替换草稿，避免把用户正在输入的文字冲掉
    if (floatEl && floatHasText()) return
    closeFloat()
    floatDraft = draft
    floatRectFn = draft.getRect

    const card = $('<div>').addClass(FLOAT_CLASS).attr({
      role: 'dialog',
      'aria-label': '添加评论'
    })
    floatQuote = $('<div class="ui-comment-float-quote">')
      .text(truncate(draft.label || draft.quote, FLOAT_QUOTE_LIMIT))
    const close = $('<button type="button" class="ui-comment-float-close">')
      .attr({ title: '关闭', 'aria-label': '关闭' })
      .text('×')
    floatInput = $('<textarea class="ui-comment-float-input" rows="2">')
      .attr('placeholder', '写下你的评论，Ctrl+Enter 提交')
    floatStatus = $('<span class="ui-comment-float-status">').attr({
      role: 'status',
      'aria-live': 'polite'
    })
    floatSend = $('<button type="button" class="ui-comment-float-send">').text('评论')
    const foot = $('<div class="ui-comment-float-foot">').append(floatStatus).append(floatSend)

    card.append(floatQuote).append(close).append(floatInput).append(foot)
    card.appendTo(document.body)
    floatEl = card[0]

    // 先在屏幕外量一次高度，再定位，避免卡片从左上角闪一下
    card.css({ top: '-9999px', left: '-9999px' })
    positionFloat()

    close.on('click', closeFloat)
    floatSend.on('click', submitFloat)
    floatInput.on('keydown', function (event) {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        submitFloat()
      }
    })
    floatInput.trigger('focus')
  }

  function buildBody (draft, content) {
    const body = { content: content }
    if (!draft) return body
    if (draft.quote) body.quote = String(draft.quote).slice(0, QUOTE_LIMIT)
    const from = Number(draft.from)
    const to = Number(draft.to)
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
      body.anchor = { from: from, to: to }
      // context 只在确实拿到前后文时才带上，避免给后端塞 null
      if (draft.context && typeof draft.context === 'object') {
        body.anchor.context = draft.context
      }
    }
    return body
  }

  function submitFloat () {
    if (destroyed) return
    if (!canCommentNow()) {
      setFloatStatus(blockedHint())
      return
    }
    const content = String(floatInput ? floatInput.val() : '').trim()
    if (!content) {
      setFloatStatus('请输入评论内容')
      if (floatInput) floatInput.trigger('focus')
      return
    }
    const body = buildBody(floatDraft, content)
    if (floatSend) floatSend.prop('disabled', true)
    setFloatStatus('发送中…')
    requestJSON(endpoint, { method: 'POST', body: body })
      .then(function (data) {
        const single = unwrapComment(data)
        if (single && single.id !== undefined) upsertComment(single)
        // 只刷新列表和正文标记，不切 Tab、不展开面板，当前视图不跳动
        closeFloat()
        applyMarks()
        renderList()
      })
      .catch(function (error) {
        setFloatStatus(messageForError(error, '发送失败，请重试'))
        if (floatSend) floatSend.prop('disabled', false)
      })
  }

  function selectionInsideDoc (range) {
    const container = range.commonAncestorContainer
    return container === docRoot || docRoot.contains(container)
  }

  // -------------------------------------------------------------------------
  // 编辑器选区 -> 预览区偏移
  // -------------------------------------------------------------------------

  function getEditor (target) {
    // 先用事件目标反查所属实例：双栏模式下 Codemirror 不止一个，
    // 从 .CodeMirror 包装元素上取 .CodeMirror 属性拿到的才是同一个。
    if (target) {
      const closest = $(target).closest('.CodeMirror')[0]
      if (closest && closest.CodeMirror) return closest.CodeMirror
    }
    const wrapper = document.querySelector('.CodeMirror')
    if (wrapper && wrapper.CodeMirror) return wrapper.CodeMirror
    const fallback = window.editor
    if (fallback && typeof fallback.getSelection === 'function') return fallback
    return null
  }

  function isSpaceChar (ch) {
    return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\v'
  }

  // 折叠空白后的文本 + 回指原始偏移的映射表。markdown 源码里选区常带换行，
  // 预览区纯文本里对应的是块之间的空档，直接 indexOf 找不到，用这套折算。
  function normalizeWithMap (text) {
    let out = ''
    const map = []
    let spaceAt = -1
    for (let i = 0; i < text.length; i++) {
      const ch = text.charAt(i)
      if (isSpaceChar(ch)) {
        if (spaceAt === -1) spaceAt = i
        continue
      }
      if (spaceAt !== -1) {
        out += ' '
        map.push(spaceAt)
        spaceAt = -1
      }
      out += ch
      map.push(i)
    }
    return { text: out, map: map }
  }

  function collectCandidates (haystack, needle) {
    const found = []
    if (!needle) return found
    let index = haystack.indexOf(needle)
    while (index !== -1 && found.length < 64) {
      found.push(index)
      index = haystack.indexOf(needle, index + 1)
    }
    return found
  }

  function pickCandidate (candidates, target) {
    if (!candidates.length) return -1
    let best = candidates[0]
    let bestDistance = Math.abs(best - target)
    for (let i = 1; i < candidates.length; i++) {
      const distance = Math.abs(candidates[i] - target)
      if (distance < bestDistance) {
        best = candidates[i]
        bestDistance = distance
      }
    }
    return best
  }

  // 在预览纯文本里找编辑器选中的那段源码；多处命中取最接近原文比例位置的
  // 那一处。找不到返回 null，调用方退化成「只存 quote，不高亮」。
  function previewRangeForText (needle, ratio) {
    const flat = getFlatText()
    const text = String(needle || '')
    if (!text || !flat) return null
    const target = Math.min(1, Math.max(0, ratio)) * flat.length

    const direct = collectCandidates(flat, text)
    if (direct.length) {
      const start = pickCandidate(direct, target)
      return { from: start, to: start + text.length }
    }

    const compressed = normalizeWithMap(flat)
    const wanted = normalizeSpace(text)
    const greedy = collectCandidates(compressed.text, wanted)
    if (!greedy.length) return null
    const start = pickCandidate(greedy, target)
    if (start < 0) return null
    const from = compressed.map[start]
    const last = compressed.map[start + wanted.length - 1]
    if (from === undefined || last === undefined || last < from) return null
    return { from: from, to: last + 1 }
  }

  function editorRect (editor, fromPos, toPos) {
    try {
      const start = editor.charCoords(fromPos, 'window')
      const end = editor.charCoords(toPos, 'window')
      const left = Math.min(start.left, end.left)
      const right = Math.max(start.left, end.left)
      const top = Math.min(start.top, end.top)
      const bottom = Math.max(start.bottom, end.bottom)
      return {
        left: left,
        right: right,
        top: top,
        bottom: bottom,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top)
      }
    } catch (error) {
      return null
    }
  }

  function editorDraft (editor) {
    if (!editor || typeof editor.getSelection !== 'function') return null
    const source = String(editor.getSelection() || '')
    const quote = source.trim()
    if (!quote) return null
    const fromPos = editor.getCursor('from')
    const toPos = editor.getCursor('to')
    let ratio = 0
    try {
      const total = Math.max(1, String(editor.getValue() || '').length)
      ratio = editor.indexFromPos(fromPos) / total
    } catch (error) {
      ratio = 0
    }
    const draft = {
      // label 是卡片上显示的原文；quote 会随锚点一起被改写，用于提交
      label: quote.slice(0, QUOTE_LIMIT),
      quote: quote.slice(0, QUOTE_LIMIT),
      context: null,
      getRect: function () { return editorRect(editor, fromPos, toPos) }
    }
    const found = previewRangeForText(quote, ratio)
    if (found) {
      const flat = getFlatText()
      draft.from = found.from
      draft.to = found.to
      // quote 换成预览区里对应的那段文字：偏移和 quote 必须描述同一段内容，
      // 否则列表重渲染时 locateRange() 会认为锚点已经失配而丢掉高亮。
      const previewText = flat.slice(found.from, found.to).trim()
      if (previewText) draft.quote = previewText.slice(0, QUOTE_LIMIT)
      draft.context = {
        before: flat.slice(Math.max(0, found.from - CONTEXT_PADDING), found.from).slice(-CONTEXT_LIMIT),
        after: flat.slice(found.to, found.to + CONTEXT_PADDING).slice(0, CONTEXT_LIMIT)
      }
    }
    return draft
  }

  function bindEditorScroll (editor) {
    if (!editor || typeof editor.getScrollerElement !== 'function') return
    const scroller = editor.getScrollerElement()
    if (!scroller || scroller === editorScrollerEl) return
    unbindEditorScroll()
    editorScrollerEl = scroller
    $(scroller).on('scroll.uicomments', queueFloatPosition)
  }

  function unbindEditorScroll () {
    if (!editorScrollerEl) return
    $(editorScrollerEl).off('.uicomments')
    editorScrollerEl = null
  }

  function handleEditorMouseUp (event, startedInEditor) {
    const editor = getEditor(event.target)
    if (!editor || typeof editor.getWrapperElement !== 'function') return false
    const wrapper = editor.getWrapperElement()
    const insideWrapper = !!wrapper && (wrapper === event.target || $.contains(wrapper, event.target))
    // 在编辑器里松开，或者按下点在编辑器里、拖到外面才松开，都算编辑器选区
    if (!insideWrapper && !startedInEditor) return false
    bindEditorScroll(editor)
    const draft = editorDraft(editor)
    if (!draft) {
      if (!floatHasText()) closeFloat()
      return true
    }
    openFloat(draft)
    return true
  }

  function previewDraft (range) {
    const from = charOffset(docRoot, range.startContainer, range.startOffset)
    const to = charOffset(docRoot, range.endContainer, range.endOffset)
    if (from < 0 || to <= from) return null
    const quote = String(range.toString() || '').trim()
    if (!quote) return null
    const flat = getFlatText()
    return {
      from: from,
      to: to,
      quote: quote.slice(0, QUOTE_LIMIT),
      context: {
        before: flat.slice(Math.max(0, from - CONTEXT_PADDING), from).slice(-CONTEXT_LIMIT),
        after: flat.slice(to, to + CONTEXT_PADDING).slice(0, CONTEXT_LIMIT)
      },
      // 用偏移现算矩形而不是缓存 Range：applyMarks() 会重切正文文本节点，
      // 旧的 Range 边界点会失效，位置就再也算不出来了。
      getRect: function () { return rectForOffsets(from, to) }
    }
  }

  function rectForOffsets (from, to) {
    const resolved = resolveRange(docRoot, from, to)
    if (!resolved) return null
    const first = resolved.segments[0]
    const last = resolved.segments[resolved.segments.length - 1]
    const range = document.createRange()
    try {
      range.setStart(first.node, first.start)
      range.setEnd(last.node, last.end)
    } catch (error) {
      return null
    }
    return rectFromRange(range)
  }

  function handleMouseUp (event) {
    if (destroyed) return
    const startedInEditor = pointerDownInEditor
    pointerDownInEditor = false
    if ($(event.target).closest('.' + FLOAT_CLASS).length) return
    if (!canCommentNow()) {
      closeFloat()
      return
    }
    if (handleEditorMouseUp(event, startedInEditor)) return
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      if (!floatHasText()) closeFloat()
      return
    }
    const range = selection.getRangeAt(0)
    if (!selectionInsideDoc(range)) {
      if (!floatHasText()) closeFloat()
      return
    }
    const draft = previewDraft(range.cloneRange())
    if (!draft) {
      if (!floatHasText()) closeFloat()
      return
    }
    openFloat(draft)
  }

  function addComment (anchor) {
    if (!canCommentNow() || destroyed) return
    const draft = anchor && typeof anchor === 'object' ? anchor : null
    pendingAnchor = draft
      ? {
        from: Number(draft.from),
        to: Number(draft.to),
        quote: typeof draft.quote === 'string' ? draft.quote : '',
        context: draft.context && typeof draft.context === 'object' ? draft.context : null
      }
      : null
    closeFloat()
    setTab('comments')
    renderQuotePreview()
    $input.trigger('focus')
  }

  // -------------------------------------------------------------------------
  // 列表 <-> 正文 互相跳转
  // -------------------------------------------------------------------------

  function flashMarks (marks) {
    marks.forEach(function (mark) { mark.classList.remove('is-flash') })
    void marks[0].offsetWidth
    marks.forEach(function (mark) { mark.classList.add('is-flash') })
    window.setTimeout(function () {
      marks.forEach(function (mark) { mark.classList.remove('is-flash') })
    }, 1600)
  }

  function scrollToComment (id) {
    const marks = markElements.get(String(id))
    if (!marks || !marks.length) return false
    if (marks[0].scrollIntoView) {
      marks[0].scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
    flashMarks(marks)
    return true
  }

  function scrollListToComment (id) {
    const item = $list.children('[data-comment-id]').filter(function () {
      return $(this).attr('data-comment-id') === String(id)
    })
    if (!item.length) return
    const node = item[0]
    const target = node.offsetTop - listEl.clientHeight / 2 + node.offsetHeight / 2
    if (listEl.scrollTo) listEl.scrollTo({ top: Math.max(0, target), behavior: 'smooth' })
    else listEl.scrollTop = Math.max(0, target)
    // brief highlight so the target entry is obvious after the jump
    $list.children('.is-highlight').removeClass('is-highlight')
    item.addClass('is-highlight')
    window.setTimeout(function () { item.removeClass('is-highlight') }, 1800)
  }

  // -------------------------------------------------------------------------
  // 事件
  // -------------------------------------------------------------------------

  $panel.on('click.uicomments', '.ui-comment-tab', function () {
    const target = $(this).attr('data-ui-panel-tab')
    // 目前就在评论 Tab 上，再点一次不重新拉取
    if (target === activeTab) return
    setTab(target)
  })

  $panel.on('change.uicomments', '.ui-comment-only-unresolved', renderList)

  $panel.on('click.uicomments', '.ui-comment-quote-clear', function () {
    if (pendingAnchor) pendingAnchor.quote = ''
    renderQuotePreview()
  })

  $panel.on('click.uicomments', '.ui-comment-send', submitComment)

  $composer.on('keydown.uicomments', '.ui-comment-input', function (event) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      submitComment()
    }
  })

  $list.on('click.uicomments', '.ui-comment-resolve', function (event) {
    event.preventDefault()
    event.stopPropagation()
    const button = $(this)
    const id = button.closest('.ui-comment-item').attr('data-comment-id')
    const index = indexOfComment(id)
    if (index === -1) return
    const next = !comments[index].resolved
    button.prop('disabled', true)
    requestJSON(endpoint + '/' + encodeURIComponent(id) + '/resolve', {
      method: 'POST',
      body: { resolved: next }
    })
      .then(function (data) {
        const single = unwrapComment(data)
        if (single && single.id !== undefined) upsertComment(single)
        else comments[index].resolved = next
        applyMarks()
        renderList()
      })
      .catch(function () {
        button.prop('disabled', false)
        setStatus('更新失败')
      })
  })

  $list.on('click.uicomments', '.ui-comment-delete', function (event) {
    event.preventDefault()
    event.stopPropagation()
    const button = $(this)
    const id = button.closest('.ui-comment-item').attr('data-comment-id')
    if (!window.confirm('删除这条评论？')) return
    button.prop('disabled', true)
    requestJSON(endpoint + '/' + encodeURIComponent(id), { method: 'DELETE' })
      .then(function () {
        removeComment(id)
        applyMarks()
        renderList()
      })
      .catch(function () {
        button.prop('disabled', false)
        setStatus('删除失败')
      })
  })

  $list.on('click.uicomments', '.ui-comment-edit', function (event) {
    event.preventDefault()
    event.stopPropagation()
    const item = $(this).closest('.ui-comment-item')
    const id = item.attr('data-comment-id')
    const index = indexOfComment(id)
    if (index === -1 || item.find('.ui-comment-edit-box').length) return

    const content = item.find('.ui-comment-content')
    const box = $('<div class="ui-comment-edit-box">')
    const input = $('<textarea class="ui-comment-edit-input" rows="3">').val(comments[index].content)
    const save = $('<button type="button" class="ui-comment-action ui-comment-edit-save">').text('保存')
    const cancel = $('<button type="button" class="ui-comment-action ui-comment-edit-cancel">').text('取消')
    box.append(input).append($('<div class="ui-comment-edit-actions">').append(save).append(cancel))
    content.hide().after(box)
    input.trigger('focus')

    cancel.on('click', function () {
      box.remove()
      content.show()
    })
    save.on('click', function () {
      const value = String(input.val() || '').trim()
      if (!value) return
      save.prop('disabled', true)
      requestJSON(endpoint + '/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: { content: value }
      })
        .then(function (data) {
          const single = unwrapComment(data)
          if (single && single.id !== undefined) upsertComment(single)
          else comments[index].content = value
          applyMarks()
          renderList()
        })
        .catch(function () {
          save.prop('disabled', false)
          setStatus('保存失败')
        })
    })
  })

  $list.on('click.uicomments', '.ui-comment-item', function (event) {
    if ($(event.target).closest('button, textarea, input, a').length) return
    if ($(this).find('.ui-comment-edit-box').length) return
    scrollToComment($(this).attr('data-comment-id'))
  })

  $doc.on('click.uicomments', '.' + MARK_CLASS + ', .' + FLAG_CLASS, function (event) {
    event.preventDefault()
    const id = this.getAttribute('data-comment-id')
    if (!id) return
    setTab('comments')
    window.setTimeout(function () { scrollListToComment(id) }, 60)
  })

  $(document).on('mouseup.uicomments', handleMouseUp)

  // 记下按下点是否落在编辑器里：拖选到编辑器外面再松手时，
  // mouseup 的 target 已经不在 .CodeMirror 内了，仅靠它可以漏判。
  $(document).on('mousedown.uicomments', function (event) {
    const editor = getEditor(event.target)
    const wrapper = editor && typeof editor.getWrapperElement === 'function'
      ? editor.getWrapperElement()
      : null
    pointerDownInEditor = !!wrapper && (wrapper === event.target || $.contains(wrapper, event.target))
  })

  // 点卡片外面关闭；卡片内自由操作，选字、右键都不受影响
  $(document).on('mousedown.uicomments', function (event) {
    if (!floatEl) return
    if ($.contains(floatEl, event.target) || floatEl === event.target) return
    closeFloat()
  })

  // Esc 关闭；Ctrl/Cmd+Enter 提交交给输入框自身处理
  $(document).on('keydown.uicomments', function (event) {
    if (event.key !== 'Escape' || !floatEl) return
    closeFloat()
  })

  $(window).on('resize.uicomments', queueLayout)
  $(window).on('resize.uicomments', refreshFlags)
  $(window).on('resize.uicomments', queueFloatPosition)
  $(window).on('scroll.uicomments', queueLayout)
  // scroll 不冒泡，委托绑不上，必须直接绑在滚动容器上
  if (viewAreaEl) $(viewAreaEl).on('scroll.uicomments', queueFloatPosition)

  $(document).on('visibilitychange.uicomments', function () {
    if (!document.hidden && activeTab === 'comments') refresh()
  })

  // 编辑正文会触发预览重渲染，批注必须跟着重建
  if (typeof window.MutationObserver === 'function') {
    docObserver = new window.MutationObserver(function (records) {
      if (mutating || destroyed || !records.length) return
      flatCache = null
      window.requestAnimationFrame(function () {
        if (!destroyed) applyMarks()
      })
    })
    docObserver.observe(docRoot, { childList: true, subtree: true, characterData: true })
  }

  // 面板收起/展开会让预览列变宽或变窄，选区随之在视口里横向移动。
  // 只重排高亮不够，浮层也要跟着挪，否则它会停在旧位置上。
  if (typeof window.ResizeObserver === 'function' && viewAreaEl) {
    viewAreaObserver = new window.ResizeObserver(function () {
      queueLayout()
      queueFloatPosition()
    })
    viewAreaObserver.observe(viewAreaEl)
  }

  setTab('toc')
  renderQuotePreview()

  return {
    refresh: function () { return refresh() },
    // 只重算权限，不发请求：socket 刚送到登录态时用
    syncPermission: function () { if (!destroyed) syncComposerState() },
    addComment: addComment,
    destroy: function () {
      if (destroyed) return
      destroyed = true
      stopPolling()
      $(document).off('.uicomments')
      $(window).off('.uicomments')
      $('body').off('.uicomments')
      $panel.off('.uicomments')
      $list.off('.uicomments')
      $composer.off('.uicomments')
      $doc.off('.uicomments')
      if (docObserver) docObserver.disconnect()
      if (viewAreaObserver) viewAreaObserver.disconnect()
      docObserver = null
      viewAreaObserver = null
      closeFloat()
      unbindEditorScroll()
      clearMarks()
      markElements = new Map()
      comments = []
      $list.children('.ui-comment-item').remove()
      $commentPanel.prop('hidden', true)
      $panel.removeClass('is-comment-mode has-comment-tabs')
      panelEl.classList.remove('is-comment-mode', 'has-comment-tabs')
      if (viewAreaEl) {
        viewAreaEl.classList.remove('has-comment-panel')
        viewAreaEl.style.removeProperty('--ui-comment-panel-width')
        if (!viewAreaEl.classList.contains('has-toc-panel')) {
          viewAreaEl.style.removeProperty('--ui-toc-current-width')
        }
        $(viewAreaEl).off('.uicomments')
      }
    }
  }
}
