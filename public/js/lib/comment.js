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
 * 所有用户输入都用 text() 写入；@提及先把文本转义再拼 span。
 */

const POLL_INTERVAL = 15000
const CONTEXT_PADDING = 40
const CONTEXT_LIMIT = 500
const QUOTE_LIMIT = 500

const MARK_CLASS = 'ui-comment-mark'
const FLAG_CLASS = 'ui-comment-anchor-flag'
const FLAG_HOST_CLASS = 'ui-comment-anchor-host'
const SELECTION_BUTTON_CLASS = 'ui-comment-selection-button'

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
      const error = new Error('HTTP ' + response.status)
      error.status = response.status
      throw error
    }
    return response.json().catch(function () { return {} })
  })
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
  }

  let comments = []
  let activeTab = 'toc'
  let pendingAnchor = null
  let selectionDraft = null
  let markElements = new Map()
  let pollTimer = null
  let destroyed = false
  let mutating = false
  let flatCache = null
  let lastPanelWidth = 240
  let selectionButtonEl = null
  let layoutQueued = false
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
    const quote = (selectionDraft && selectionDraft.quote) ||
      (pendingAnchor && pendingAnchor.quote) || ''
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
    selectionDraft = null
    renderQuotePreview()
    setStatus('')
  }

  function submitComment () {
    if (!canCommentNow() || destroyed) return
    const content = String($input.val() || '').trim()
    if (!content) {
      setStatus('请输入评论内容')
      $input.trigger('focus')
      return
    }
    const body = { content: content }
    if (pendingAnchor) {
      if (pendingAnchor.quote) body.quote = pendingAnchor.quote.slice(0, QUOTE_LIMIT)
      const from = Number(pendingAnchor.from)
      const to = Number(pendingAnchor.to)
      if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
        body.anchor = { from: from, to: to }
        // context 只在确实拿到前后文时才带上，避免给后端塞 null
        if (pendingAnchor.context && typeof pendingAnchor.context === 'object') {
          body.anchor.context = pendingAnchor.context
        }
      }
    }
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
      .catch(function () {
        setStatus('发送失败，请重试')
      })
      .then(function () {
        $send.prop('disabled', false)
      })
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

  function hideSelectionButton () {
    if (selectionButtonEl) {
      $(selectionButtonEl).remove()
      selectionButtonEl = null
    }
    selectionDraft = null
  }

  function positionSelectionButton (rect) {
    if (!selectionButtonEl) return
    const top = rect.top + window.pageYOffset
    const left = rect.left + window.pageXOffset + rect.width / 2
    $(selectionButtonEl).css({
      top: Math.max(4, top - 34) + 'px',
      left: left + 'px'
    })
  }

  function showSelectionButton (rect, draft) {
    hideSelectionButton()
    selectionDraft = draft
    selectionButtonEl = $('<button type="button">')
      .addClass(SELECTION_BUTTON_CLASS)
      .text('添加评论')
      .appendTo(document.body)[0]
    positionSelectionButton(rect)
  }

  function repositionSelectionButton () {
    if (!selectionButtonEl || !selectionDraft || !selectionDraft.range) return
    let rect
    try {
      rect = selectionDraft.range.getBoundingClientRect()
    } catch (error) {
      hideSelectionButton()
      return
    }
    if (!rect || (!rect.width && !rect.height)) {
      hideSelectionButton()
      return
    }
    positionSelectionButton(rect)
  }

  function selectionInsideDoc (range) {
    const container = range.commonAncestorContainer
    return container === docRoot || docRoot.contains(container)
  }

  function handleMouseUp (event) {
    if (!canCommentNow() || destroyed) return
    if ($(event.target).closest('.' + SELECTION_BUTTON_CLASS).length) return
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      hideSelectionButton()
      return
    }
    const range = selection.getRangeAt(0)
    if (!selectionInsideDoc(range)) {
      hideSelectionButton()
      return
    }
    const from = charOffset(docRoot, range.startContainer, range.startOffset)
    const to = charOffset(docRoot, range.endContainer, range.endOffset)
    if (from < 0 || to <= from) {
      hideSelectionButton()
      return
    }
    const quote = String(range.toString() || '').trim()
    if (!quote) {
      hideSelectionButton()
      return
    }
    const rect = range.getBoundingClientRect()
    if (!rect || (!rect.width && !rect.height)) {
      hideSelectionButton()
      return
    }
    const flat = getFlatText()
    showSelectionButton(rect, {
      from: from,
      to: to,
      quote: quote.slice(0, QUOTE_LIMIT),
      context: {
        before: flat.slice(Math.max(0, from - CONTEXT_PADDING), from).slice(-CONTEXT_LIMIT),
        after: flat.slice(to, to + CONTEXT_PADDING).slice(0, CONTEXT_LIMIT)
      },
      range: range.cloneRange()
    })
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
    hideSelectionButton()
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
    if (selectionDraft) selectionDraft.quote = ''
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

  $(document).on('mousedown.uicomments', function (event) {
    if ($(event.target).closest('.' + SELECTION_BUTTON_CLASS).length) return
    if ($(event.target).closest('#doc').length) return
    if (selectionButtonEl) hideSelectionButton()
  })

  $('body').on('click.uicomments', '.' + SELECTION_BUTTON_CLASS, function (event) {
    event.preventDefault()
    const draft = selectionDraft
    if (!draft) return
    const selection = window.getSelection()
    if (selection && selection.removeAllRanges) selection.removeAllRanges()
    addComment(draft)
  })

  $(window).on('resize.uicomments', queueLayout)
  $(window).on('resize.uicomments', refreshFlags)
  $(window).on('scroll.uicomments', queueLayout)
  $(window).on('scroll.uicomments', repositionSelectionButton)
  // scroll 不冒泡，委托绑不上，必须直接绑在滚动容器上
  if (viewAreaEl) $(viewAreaEl).on('scroll.uicomments', repositionSelectionButton)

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

  // 面板收起/展开、窗口缩放都会改变预览列的位置，重新摆一次
  if (typeof window.ResizeObserver === 'function' && viewAreaEl) {
    viewAreaObserver = new window.ResizeObserver(queueLayout)
    viewAreaObserver.observe(viewAreaEl)
  }

  setTab('toc')
  renderQuotePreview()

  return {
    refresh: function () { return refresh() },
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
      hideSelectionButton()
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
