/* eslint-env browser, jquery */
/* global moment */

/*
 * @提及通知入口
 *
 * 铃铛的骨架写在 header.ejs / body.ejs 里，默认 display:none。是否登录不由前端
 * cookie 推断：直接看 GET /notifications 的结果，401 就保持隐藏，拿到数据才把
 * 入口显示出来，访客因此看不到这个入口。
 *
 * 接口返回的 noteTitle / quote / content / from.name 都是用户可控内容，这里全部
 * 用 textContent 写入，不拼接 HTML 字符串；头像加载失败时退回名字首字母色块。
 *
 * 轮询间隔 60 秒，document.hidden 时跳过这一轮。
 */

const POLL_INTERVAL = 60 * 1000
const MAX_VISIBLE = 20
const MAX_BADGE = 99
const CONTENT_LIMIT = 60
const QUOTE_LIMIT = 40

const ENTRY_SELECTOR = '.ui-notification-entry'
const MENU_SELECTOR = '.ui-notification-menu'
const BADGE_SELECTOR = '.ui-notification-badge'
const ITEM_CLASS = 'ui-notification-item'
const ITEM_SELECTOR = '.' + ITEM_CLASS
const LINK_SELECTOR = '.ui-notification-link'
const MARK_ALL_SELECTOR = '.ui-notification-mark-all'

function noop () {}

function normalizeSpace (value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
}

function truncate (value, limit) {
  const text = normalizeSpace(value)
  if (text.length <= limit) return text
  return text.slice(0, limit - 1) + '…'
}

function initialOf (name) {
  const text = normalizeSpace(name)
  if (!text) return '?'
  return text.charAt(0).toUpperCase()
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
  if (typeof value !== 'number' || !isFinite(value)) return ''
  if (typeof moment !== 'function') return ''
  const time = moment(value)
  if (!time.isValid()) return ''
  return time.fromNow()
}

// Element#closest 在老板本浏览器里没有，这里手写一个向上查找
function matchesSelector (el, selector) {
  const matcher = el.matches || el.msMatchesSelector || el.webkitMatchesSelector
  if (!matcher) return false
  return matcher.call(el, selector)
}

function closestElement (node, selector) {
  let current = node
  while (current && current.nodeType === 1) {
    if (matchesSelector(current, selector)) return current
    current = current.parentNode
  }
  return null
}

// 接口前缀：优先用调用方给的 serverurl，否则用页面上的全局值，
// 两者都没有时退回同源相对路径
function resolveApiRoot (options) {
  const settings = options || {}
  const explicit = typeof settings.serverurl === 'string' ? settings.serverurl : ''
  if (explicit) return explicit.replace(/\/+$/, '')
  const globalRoot = typeof window !== 'undefined' && typeof window.serverurl === 'string'
    ? window.serverurl
    : ''
  if (globalRoot) return globalRoot.replace(/\/+$/, '')
  return ''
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

function createAvatar (from) {
  const person = from || {}
  const name = person.name == null ? '' : String(person.name)

  const avatar = document.createElement('span')
  avatar.className = 'ui-notification-avatar'
  avatar.style.backgroundColor = colorForName(name)

  const initial = document.createElement('span')
  initial.className = 'ui-notification-avatar-initial'
  initial.textContent = initialOf(name)
  avatar.appendChild(initial)

  const photo = normalizeSpace(person.photo)
  if (photo) {
    const image = document.createElement('img')
    image.className = 'ui-notification-avatar-image'
    image.alt = ''
    // 离线局域网里 gravatar 多半加载不出来，失败就退回首字母色块
    image.onerror = function () {
      image.onerror = null
      if (image.parentNode) image.parentNode.removeChild(image)
    }
    image.src = photo
    avatar.appendChild(image)
  }

  return avatar
}

function createItem (mention) {
  const item = document.createElement('li')
  item.className = ITEM_CLASS + (mention.read ? '' : ' is-unread')
  item.setAttribute('data-mention-id', String(mention.id))

  const link = document.createElement('a')
  link.className = 'ui-notification-link'
  link.href = '#'
  link.setAttribute('data-note-url-id', mention.noteUrlId == null ? '' : String(mention.noteUrlId))

  link.appendChild(createAvatar(mention.from))

  const body = document.createElement('span')
  body.className = 'ui-notification-body'

  const headline = document.createElement('span')
  headline.className = 'ui-notification-headline'

  const name = document.createElement('span')
  name.className = 'ui-notification-name'
  const fromName = mention.from && mention.from.name != null ? String(mention.from.name) : ''
  name.textContent = fromName || '某人'
  headline.appendChild(name)

  headline.appendChild(document.createTextNode(' 在《'))

  const note = document.createElement('span')
  note.className = 'ui-notification-note'
  note.textContent = normalizeSpace(mention.noteTitle) || '未命名笔记'
  headline.appendChild(note)

  headline.appendChild(document.createTextNode('》里@了你'))
  body.appendChild(headline)

  const content = truncate(mention.content, CONTENT_LIMIT)
  if (content) {
    const contentEl = document.createElement('span')
    contentEl.className = 'ui-notification-content'
    contentEl.textContent = content
    body.appendChild(contentEl)
  }

  const quote = truncate(mention.quote, QUOTE_LIMIT)
  if (quote) {
    const quoteEl = document.createElement('span')
    quoteEl.className = 'ui-notification-quote'
    quoteEl.textContent = quote
    body.appendChild(quoteEl)
  }

  const time = formatRelativeTime(mention.createdAt)
  if (time) {
    const timeEl = document.createElement('span')
    timeEl.className = 'ui-notification-time'
    timeEl.textContent = time
    body.appendChild(timeEl)
  }

  link.appendChild(body)
  item.appendChild(link)
  return item
}

function clearChildren (element) {
  if (!element) return
  while (element.firstChild) element.removeChild(element.firstChild)
}

function renderMenu (menu, items, unreadTotal) {
  clearChildren(menu)

  const head = document.createElement('li')
  head.className = 'ui-notification-head'

  const title = document.createElement('span')
  title.className = 'ui-notification-head-title'
  title.textContent = '通知'
  head.appendChild(title)

  if (unreadTotal > 0) {
    const markAll = document.createElement('a')
    markAll.className = 'ui-notification-mark-all'
    markAll.href = '#'
    markAll.textContent = '全部标记已读'
    head.appendChild(markAll)
  }

  menu.appendChild(head)

  if (!items.length) {
    const empty = document.createElement('li')
    empty.className = 'ui-notification-empty'
    empty.textContent = '暂无通知'
    menu.appendChild(empty)
    return
  }

  items.forEach(function (mention) {
    menu.appendChild(createItem(mention))
  })
}

export default function initNotifications (options) {
  const root = resolveApiRoot(options)

  let entries = []
  let items = []
  let unreadIds = []
  let timer = null
  let inFlight = false
  let destroyed = false

  function noteLink (noteUrlId) {
    const id = String(noteUrlId == null ? '' : noteUrlId).replace(/^\/+/, '')
    return root + '/' + encodeURIComponent(id)
  }

  function showEntries (visible) {
    entries.forEach(function (entry) {
      entry.style.display = visible ? 'block' : 'none'
    })
  }

  function updateBadge () {
    const count = unreadIds.length
    entries.forEach(function (entry) {
      const badge = entry.querySelector(BADGE_SELECTOR)
      if (!badge) return
      if (count > 0) {
        badge.textContent = count > MAX_BADGE ? MAX_BADGE + '+' : String(count)
        badge.classList.remove('is-hidden')
      } else {
        badge.textContent = ''
        badge.classList.add('is-hidden')
      }
    })
  }

  function render () {
    entries.forEach(function (entry) {
      const menu = entry.querySelector(MENU_SELECTOR)
      if (menu) renderMenu(menu, items, unreadIds.length)
    })
    showEntries(items.length > 0)
    updateBadge()
  }

  function applyPayload (payload) {
    const data = payload || {}
    const unread = Array.isArray(data.unread) ? data.unread : []
    const read = Array.isArray(data.read) ? data.read : []

    items = unread.concat(read).slice(0, MAX_VISIBLE)
    // 后端把未读和已读分成两个数组，这里再按 read 过滤一遍，避免两个数组
    // 同时出现同一条时把已读的也算进徽标
    unreadIds = unread
      .filter(function (mention) { return mention && !mention.read && Number.isInteger(mention.id) })
      .map(function (mention) { return mention.id })

    render()
  }

  function applyRead (ids) {
    const wanted = {}
    ids.forEach(function (id) { wanted[id] = true })

    items.forEach(function (mention) {
      if (wanted[mention.id]) mention.read = true
    })
    unreadIds = unreadIds.filter(function (id) { return !wanted[id] })

    render()
  }

  function markRead (ids) {
    if (!ids.length) return Promise.resolve(null)
    return requestJSON(root + '/notifications/read', {
      method: 'POST',
      body: { ids: ids }
    }).then(function (result) {
      if (destroyed) return null
      applyRead(ids)
      return result
    }).catch(noop)
  }

  function refresh () {
    if (destroyed || inFlight) return Promise.resolve(null)
    inFlight = true
    return requestJSON(root + '/notifications')
      .then(function (payload) {
        inFlight = false
        if (destroyed) return null
        applyPayload(payload)
        return payload
      })
      .catch(function (error) {
        inFlight = false
        if (destroyed) return null
        if (error && error.status === 401) {
          // 未登录：入口保持隐藏
          items = []
          unreadIds = []
          showEntries(false)
        }
        return null
      })
  }

  function tick () {
    if (destroyed || document.hidden) return
    refresh()
  }

  function markAllRead () {
    const ids = unreadIds.slice()
    if (!ids.length) return
    markRead(ids)
  }

  function openMention (item, link) {
    const mentionId = item ? parseInt(item.getAttribute('data-mention-id'), 10) : NaN
    // 先发标记已读，再同步打开新标签页；两次调用都在同一个点击回调里，
    // window.open 不会被弹窗拦截
    if (Number.isInteger(mentionId) && mentionId > 0) markRead([mentionId])

    const noteUrlId = link.getAttribute('data-note-url-id')
    if (noteUrlId) window.open(noteLink(noteUrlId), '_blank')
  }

  function onDocumentClick (event) {
    const target = event.target
    if (!target || target.nodeType !== 1) return

    const markAll = closestElement(target, MARK_ALL_SELECTOR)
    if (markAll && closestElement(markAll, MENU_SELECTOR)) {
      event.preventDefault()
      markAllRead()
      return
    }

    const link = closestElement(target, LINK_SELECTOR)
    if (!link || !closestElement(link, MENU_SELECTOR)) return

    event.preventDefault()
    openMention(closestElement(link, ITEM_SELECTOR), link)
  }

  function destroy () {
    if (destroyed) return
    destroyed = true
    if (timer !== null) {
      window.clearInterval(timer)
      timer = null
    }
    document.removeEventListener('click', onDocumentClick, false)
    entries.forEach(function (entry) {
      clearChildren(entry.querySelector(MENU_SELECTOR))
      entry.style.display = 'none'
    })
    entries = []
    items = []
    unreadIds = []
  }

  entries = Array.prototype.slice.call(document.querySelectorAll(ENTRY_SELECTOR))
  if (!entries.length) return { refresh: noop, destroy: noop }

  document.addEventListener('click', onDocumentClick, false)
  refresh()
  timer = window.setInterval(tick, POLL_INTERVAL)

  return {
    refresh: refresh,
    destroy: destroy
  }
}
