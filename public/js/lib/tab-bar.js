/* eslint-env browser */

/*
 * 多文档标签栏
 *
 * 标签是会话内的：存在 localStorage 的 codimdOpenNotes 里，刷新还在，换浏览器
 * 或换设备就没了。这里不做任何服务端持久化，也不碰笔记内容。
 *
 * 顺序按 openedAt 升序，而 openedAt 只在笔记第一次进入列表时写一次：之后无论
 * 怎么点击标签都不再改它，标签位置保持稳定。超过 MAX_ENTRIES 个时从头丢掉最早
 * 打开的。进笔记页时登记当前笔记：没有就新增并盖上时间戳，已有就只同步标题。
 *
 * 标题优先取 socket 的 refresh / check 事件里的 data.title，拿不到时退回
 * <title> 的第一段；两个来源都写进 currentTitle，后到的覆盖先到的。
 *
 * 标题是用户可控内容，只经 textContent / setAttribute 写入，不拼 HTML 字符串。
 *
 * 同域多个浏览器标签页共用一份 localStorage：每次写之前都重新读一遍，把覆盖
 * 窗口压到最小；storage 事件来了就按对方写的内容重画。两个页面的读-改-写仍然
 * 可能互相覆盖，这里只保证「本页面开着的笔记不会从标签栏里消失」。
 */

const STORAGE_KEY = 'codimdOpenNotes'
const MAX_ENTRIES = 12
const TITLE_LIMIT = 18
const FALLBACK_TITLE = '未命名'

const ROOT_SELECTOR = '.ui-tab-bar'
const LIST_SELECTOR = '.ui-tab-bar-list'

const TAB_CLASS = 'ui-tab'
const ACTIVE_CLASS = 'is-active'
const LABEL_CLASS = 'ui-tab-label'
const CLOSE_CLASS = 'ui-tab-close'
const LINK_CLASS = 'ui-tab-link'

const WEB_TITLE_SUFFIX = /\s+-\s+(CodiMD(-Rev)?|Collaborative markdown notes)\s*$/i
const LEADING_UNREAD_DOT = /^\u2022\s*/

function noop () {}

function normalizeSpace (value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
}

// 按码位截断，避免把 emoji 或代理对切成半个字符
function truncateTitle (value) {
  const chars = Array.from(normalizeSpace(value))
  if (chars.length <= TITLE_LIMIT) return chars.join('')
  return chars.slice(0, TITLE_LIMIT).join('') + '\u2026'
}

function normalizeEntry (value) {
  if (!value || typeof value !== 'object') return null
  if (typeof value.id !== 'string') return null
  const id = normalizeSpace(value.id)
  if (!id) return null
  const openedAt = typeof value.openedAt === 'number' && isFinite(value.openedAt) ? value.openedAt : 0
  return {
    id: id,
    title: normalizeSpace(value.title) || FALLBACK_TITLE,
    openedAt: openedAt
  }
}

function readEntries () {
  let raw = null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch (e) {
    // 隐私模式下 getItem 也可能抛异常，当作没有历史
    return []
  }
  if (!raw) return []

  let parsed = null
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    // 存的内容被写坏了，直接丢弃；下次落盘会覆盖掉
    return []
  }
  if (!Array.isArray(parsed)) return []

  const entries = []
  for (let i = 0; i < parsed.length; i++) {
    const entry = normalizeEntry(parsed[i])
    if (entry) entries.push(entry)
  }
  return entries
}

function writeEntries (entries) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
  } catch (e) {
    // 配额满或被禁用：本次会话仍然可用，只是刷新后不保留
  }
}

// 同一个 id 只留一条，取 openedAt 较新的那条
function dedupe (entries) {
  const seen = Object.create(null)
  const out = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const at = seen[entry.id]
    if (at === undefined) {
      seen[entry.id] = out.length
      out.push(entry)
    } else if (out[at].openedAt <= entry.openedAt) {
      out[at] = entry
    }
  }
  return out
}

function sortEntries (entries) {
  return entries.slice().sort(function (a, b) { return a.openedAt - b.openedAt })
}

function trimEntries (entries) {
  if (entries.length <= MAX_ENTRIES) return entries
  return entries.slice(entries.length - MAX_ENTRIES)
}

function indexOfId (entries, id) {
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].id === id) return i
  }
  return -1
}

// <title> 是「标题 - CodiMD-Rev」；默认标题和读取中的占位标题都返回空串
function parseDocumentTitle (raw) {
  let text = normalizeSpace(raw).replace(LEADING_UNREAD_DOT, '')
  if (!text) return ''

  if (WEB_TITLE_SUFFIX.test(text)) {
    text = normalizeSpace(text.replace(WEB_TITLE_SUFFIX, ''))
  } else {
    const dash = text.indexOf(' - ')
    if (dash !== -1) text = normalizeSpace(text.slice(0, dash))
  }

  if (/^codimd(-rev)?$/i.test(text)) return ''
  if (/^collaborative markdown notes$/i.test(text)) return ''
  return text
}

function closestClass (node, className, root) {
  let current = node
  while (current && current !== root) {
    if (current.nodeType === 1 && current.classList && current.classList.contains(className)) return current
    current = current.parentNode
  }
  return null
}

function clearChildren (node) {
  while (node.firstChild) node.removeChild(node.firstChild)
}

export function initTabBar (options) {
  const settings = options || {}
  const noteId = normalizeSpace(settings.noteId)
  const root = settings.root || document.querySelector(ROOT_SELECTOR)
  const list = root ? root.querySelector(LIST_SELECTOR) : null

  if (!noteId || !root || !list) {
    return {
      refresh: noop,
      destroy: noop,
      close: noop
    }
  }

  const rawBase = normalizeSpace(settings.serverurl || window.serverurl || '')
  const baseUrl = (rawBase || window.location.origin).replace(/\/+$/, '')

  let entries = []
  let currentTitle = ''
  let observedSocket = null
  let titleObserver = null
  let destroyed = false
  // 关掉当前标签后正在跳转：跳转不是同步完成的，旧页面在卸载前还可能收到标题
  // 变化。这期间不再写列表，否则刚删掉的这条会在跳转前被补回来。
  let leaving = false

  function noteHref (id) {
    return baseUrl + '/' + encodeURIComponent(id)
  }

  // 保存 + 重排 + 渲染。所有写入都从这里走，保证内存和 localStorage 一致。
  function commit (next) {
    entries = trimEntries(sortEntries(dedupe(next)))
    writeEntries(entries)
    render(false)
    return entries
  }

  function createTab (entry) {
    const active = entry.id === noteId

    const tab = document.createElement('div')
    tab.className = TAB_CLASS
    tab.setAttribute('data-note-id', entry.id)
    if (active) tab.classList.add(ACTIVE_CLASS)

    const link = document.createElement('a')
    link.className = LINK_CLASS
    link.href = noteHref(entry.id)
    link.title = entry.title
    if (active) link.setAttribute('aria-current', 'page')

    const label = document.createElement('span')
    label.className = LABEL_CLASS
    label.textContent = truncateTitle(entry.title)
    link.appendChild(label)
    tab.appendChild(link)

    const close = document.createElement('button')
    close.type = 'button'
    close.className = CLOSE_CLASS
    close.title = '关闭'
    close.setAttribute('aria-label', '关闭 ' + entry.title)
    close.textContent = '\u00d7'
    tab.appendChild(close)

    return tab
  }

  // 当前标签在列表里有横向溢出且看不见时，把它滚进视野
  function revealActive () {
    const active = list.querySelector('.' + ACTIVE_CLASS)
    if (!active || typeof active.getBoundingClientRect !== 'function') return
    const tabRect = active.getBoundingClientRect()
    const listRect = list.getBoundingClientRect()
    if (tabRect.left < listRect.left) {
      list.scrollLeft -= listRect.left - tabRect.left
    } else if (tabRect.right > listRect.right) {
      list.scrollLeft += tabRect.right - listRect.right
    }
  }

  function render (reveal) {
    if (destroyed) return
    // 重建子节点会把横向滚动位置复位，这里还原
    const scroll = list.scrollLeft
    clearChildren(list)
    for (let i = 0; i < entries.length; i++) {
      list.appendChild(createTab(entries[i]))
    }
    list.scrollLeft = scroll
    if (reveal) revealActive()
  }

  // 保证当前笔记在列表里：没有就补一条，已有就按需更新标题 / 打开时间
  /*
   * openedAt decides insertion order, and it is only written when a note first
   * enters the list. Re-stamping it on every visit made the strip reshuffle
   * itself under the pointer: clicking the third tab moved it to the end, so
   * the next click needed a fresh search for wherever it had gone. Once a tab
   * exists it keeps its slot for as long as it is open.
   */
  function ensureCurrent (next, title) {
    const text = normalizeSpace(title)
    if (text) currentTitle = text

    const index = indexOfId(next, noteId)
    if (index === -1) {
      next.push({
        id: noteId,
        title: currentTitle || FALLBACK_TITLE,
        openedAt: Date.now()
      })
      return next
    }

    if (currentTitle && next[index].title !== currentTitle) {
      next[index].title = currentTitle
    }
    return next
  }

  // 进页面时登记当前笔记：没有就新增，已经有了就只同步标题，不动位置
  function touchCurrent (title) {
    return commit(ensureCurrent(dedupe(readEntries()), title))
  }

  // 标题后来变了（socket 推来新标题，或正文改出了新的一级标题）：只改标题，
  // 不动 openedAt，免得编辑过程中标签在列表里反复换位置
  function applyTitle (title) {
    const text = normalizeSpace(title)
    if (destroyed || leaving || !text || text === currentTitle) return
    currentTitle = text

    const next = dedupe(readEntries())
    const index = indexOfId(next, noteId)
    if (index === -1) {
      // 另一个页面把它删掉了，但本页面还开着这条笔记：补回去
      commit(ensureCurrent(next, text))
      return
    }
    if (next[index].title === text) return
    next[index].title = text
    commit(next)
  }

  function closeTab (id) {
    if (destroyed || !id) return

    const next = dedupe(readEntries())
    const index = indexOfId(next, id)
    if (index === -1) return

    const wasActive = id === noteId
    next.splice(index, 1)

    // 关掉的是当前标签：先落到原位置的（右侧）标签，没有就落到左侧那个
    const neighbor = wasActive ? (next[index] || next[index - 1] || null) : null

    // 跳转不是同步完成的，旧页面还会收到标题变化和 storage 事件；先关掉写入，
    // 否则刚删掉的这条会在跳转前被补回来
    if (wasActive) leaving = true

    entries = trimEntries(sortEntries(next))
    writeEntries(entries)
    render(false)

    if (!wasActive) return
    window.location.href = neighbor ? noteHref(neighbor.id) : baseUrl + '/'
  }

  function onListClick (event) {
    const close = closestClass(event.target, CLOSE_CLASS, list)
    if (!close) return
    const tab = closestClass(close, TAB_CLASS, list)
    if (!tab) return
    event.preventDefault()
    event.stopPropagation()
    closeTab(tab.getAttribute('data-note-id'))
  }

  // 中键在 Windows 上默认进自动滚动，按下就吃掉；同时拦住链接的「新标签页打开」
  function onListMouseDown (event) {
    if (event.button === 1) event.preventDefault()
  }

  function onListAuxClick (event) {
    if (event.button !== 1) return
    const tab = closestClass(event.target, TAB_CLASS, list)
    if (!tab) return
    event.preventDefault()
    closeTab(tab.getAttribute('data-note-id'))
  }

  // 竖着滚变成横着滚；没有横向溢出就不拦，页面照常滚
  function onListWheel (event) {
    if (list.scrollWidth <= list.clientWidth + 1) return
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
    if (!delta) return
    event.preventDefault()
    list.scrollLeft += delta
  }

  function onSocketData (data) {
    if (destroyed || !data) return
    applyTitle(data.title)
  }

  // 正文里改标题后 document.title 会被 index.js 重写，这里跟一下
  function onTitleMutation () {
    if (destroyed) return
    applyTitle(parseDocumentTitle(document.title))
  }

  // 同一个浏览器的其它标签页改了同一份列表：跟着重画
  function onStorage (event) {
    if (destroyed) return
    if (event && typeof event.key === 'string' && event.key !== STORAGE_KEY) return

    const next = dedupe(readEntries())
    if (indexOfId(next, noteId) === -1) {
      commit(ensureCurrent(next, currentTitle))
      return
    }
    entries = trimEntries(sortEntries(next))
    render(false)
  }

  function bindSocket (socket) {
    if (!socket || typeof socket.on !== 'function') return
    observedSocket = socket
    socket.on('refresh', onSocketData)
    socket.on('check', onSocketData)
  }

  function observeTitle () {
    if (typeof window.MutationObserver !== 'function' || !document.head) return
    titleObserver = new window.MutationObserver(onTitleMutation)
    titleObserver.observe(document.head, {
      childList: true,
      characterData: true,
      subtree: true
    })
  }

  function refresh () {
    if (destroyed) return api
    entries = trimEntries(sortEntries(dedupe(readEntries())))
    render(false)
    return api
  }

  function destroy () {
    if (destroyed) return
    destroyed = true

    list.removeEventListener('click', onListClick)
    list.removeEventListener('mousedown', onListMouseDown)
    list.removeEventListener('auxclick', onListAuxClick)
    list.removeEventListener('wheel', onListWheel)
    window.removeEventListener('storage', onStorage)

    if (titleObserver) {
      titleObserver.disconnect()
      titleObserver = null
    }

    if (observedSocket && typeof observedSocket.off === 'function') {
      observedSocket.off('refresh', onSocketData)
      observedSocket.off('check', onSocketData)
    }
    observedSocket = null

    clearChildren(list)
    root.classList.remove('is-ready')
  }

  const api = {
    refresh: refresh,
    destroy: destroy,
    close: closeTab
  }

  list.addEventListener('click', onListClick)
  list.addEventListener('mousedown', onListMouseDown)
  list.addEventListener('auxclick', onListAuxClick)
  list.addEventListener('wheel', onListWheel, { passive: false })
  window.addEventListener('storage', onStorage)

  const known = readEntries()
  const isNew = indexOfId(known, noteId) === -1
  currentTitle = parseDocumentTitle(document.title)
  touchCurrent(currentTitle)
  // 首次登记才把当前标签滚进视野，已经在列表里说明位置是上次留下的
  if (isNew) revealActive()

  bindSocket(settings.socket)
  observeTitle()

  root.classList.add('is-ready')

  return api
}

export default initTabBar
