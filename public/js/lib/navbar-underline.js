/* eslint-env browser */

/**
 * Sliding underline for the top navigation bars.
 *
 * `initNavbarUnderline(selector, options)` decorates every <ul> matched by
 * `selector` with one absolutely positioned line. The line slides to the item
 * under the pointer and falls back to the active item once the pointer leaves
 * the list. Neither the <li> nor the <a> styles are touched: the only DOM
 * changes are a host class on the <ul> and one extra <span> child.
 *
 * Options:
 *   activeClass  class name that marks the current item (default 'active')
 *
 * Repeated calls on the same <ul> are safe: the existing line is reused and
 * only its geometry is refreshed. The returned controller exposes refresh()
 * for callers that change the active item themselves and destroy() to undo
 * everything.
 *
 * The vertical position is not an option: the script parks the line on the
 * bottom edge of the link box and public/css/navbar-underline.css nudges it
 * with margin-bottom where a bar needs it (the light navbar does).
 */

const HOST_CLASS = 'cmd-underline-host'
const LINE_CLASS = 'cmd-underline'
const READY_CLASS = 'cmd-underline-ready'
const HIDDEN_CLASS = 'cmd-underline-hidden'

const DEFAULTS = {
  activeClass: 'active'
}

const instances = new WeakMap()

function round (value) {
  return Math.round(value * 100) / 100
}

function directChild (element, tagName) {
  const children = element.children

  for (let i = 0; i < children.length; i++) {
    if (children[i].tagName === tagName) return children[i]
  }

  return null
}

function collectItems (host) {
  const items = []
  const children = host.children

  for (let i = 0; i < children.length; i++) {
    const child = children[i]

    // Nested lists (dropdown menus) are not menu items of this bar, and the
    // landing page keeps floated <div> blocks next to its <li> buttons, so only
    // direct <li> children with a direct <a> count.
    if (child.tagName !== 'LI') continue
    if (directChild(child, 'A')) items.push(child)
  }

  return items
}

function findLine (host) {
  const children = host.children

  for (let i = 0; i < children.length; i++) {
    if (children[i].classList.contains(LINE_CLASS)) return children[i]
  }

  return null
}

function createList (host, settings) {
  const existing = instances.get(host)

  if (existing) {
    existing.update(settings)
    return existing
  }

  const current = Object.assign({}, settings)
  let line = null
  let items = collectItems(host)
  let hovered = null
  let resizeTimer = null
  let readyFrame = null
  let destroyed = false

  function isMeasurable () {
    return !destroyed && host.getClientRects().length > 0
  }

  function activeItem () {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (item.classList.contains(current.activeClass)) return item
      if (item.getAttribute('aria-current') !== null) return item
    }

    return null
  }

  function openDropdown () {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (item.classList.contains('dropdown') && item.classList.contains('open')) {
        return item
      }
    }

    return null
  }

  // An expanded dropdown keeps the line on its toggle, otherwise the line
  // belongs to the active item.
  function restingItem () {
    return openDropdown() || activeItem()
  }

  function resolveItem (target) {
    let node = target

    while (node && node !== host) {
      if (node.parentNode === host && node.tagName === 'LI') {
        if (directChild(node, 'A')) return node
      }

      node = node.parentNode
    }

    return null
  }

  // The line is created once per list and starts hidden: a list without an
  // active item (or without <li> children at all, like the editor toolbar that
  // holds buttons) never shows it until the pointer enters a real item.
  function ensureLine () {
    if (line) return line

    line = findLine(host)

    if (!line) {
      line = document.createElement('span')
      line.className = LINE_CLASS + ' ' + HIDDEN_CLASS
      line.setAttribute('aria-hidden', 'true')
      host.appendChild(line)
    }

    host.classList.add(HOST_CLASS)

    return line
  }

  // The transition is switched on one frame after the first placement, so the
  // line does not animate in from the left edge on page load. The same trick
  // makes a resize or a re-init jump instead of animate.
  function scheduleReady () {
    if (readyFrame || destroyed) return

    readyFrame = window.requestAnimationFrame(function () {
      readyFrame = null
      if (!destroyed && line) line.classList.add(READY_CLASS)
    })
  }

  function hide () {
    if (line) line.classList.add(HIDDEN_CLASS)
  }

  function place (item, animate) {
    const link = directChild(item, 'A')
    if (!link) return hide()

    const hostRect = host.getBoundingClientRect()
    const linkRect = link.getBoundingClientRect()

    // A collapsed (display:none) bar reports a zero sized link.
    if (!linkRect.width && !linkRect.height) return hide()

    // A line created right now must not animate in from the default position,
    // even when the placement was triggered by a hover.
    const fresh = !line
    const target = ensureLine()

    if (!animate || fresh) {
      target.classList.remove(READY_CLASS)
      scheduleReady()
    }

    target.style.width = round(linkRect.width) + 'px'
    target.style.bottom = round(hostRect.bottom - linkRect.bottom) + 'px'
    target.style.transform = 'translateX(' + round(linkRect.left - hostRect.left) + 'px)'
    target.classList.remove(HIDDEN_CLASS)
  }

  function sync (animate) {
    if (destroyed) return
    if (!isMeasurable()) return hide()

    const target = hovered || restingItem()
    if (!target) return hide()

    place(target, animate)
  }

  function onMouseOver (event) {
    if (destroyed) return

    const next = resolveItem(event.target)

    // The pointer is allowed to sit on the <ul> itself (padding, the gaps
    // between two items, the floated buttons on the landing page). Only an item
    // under the pointer moves the line, leaving the bar resets it.
    if (!next || next === hovered) return

    hovered = next
    sync(true)
  }

  function onMouseLeave () {
    if (destroyed || !hovered) return

    hovered = null
    sync(true)
  }

  function onResize () {
    if (destroyed) return
    if (resizeTimer) window.clearTimeout(resizeTimer)

    resizeTimer = window.setTimeout(function () {
      resizeTimer = null
      if (destroyed) return

      items = collectItems(host)
      if (hovered && items.indexOf(hovered) === -1) hovered = null
      sync(false)
    }, 100)
  }

  function refresh () {
    if (destroyed) return controller

    items = collectItems(host)
    if (hovered && items.indexOf(hovered) === -1) hovered = null
    sync(false)

    return controller
  }

  function update (nextSettings) {
    Object.assign(current, nextSettings)
    return refresh()
  }

  function destroy () {
    if (destroyed) return

    destroyed = true

    if (readyFrame) {
      window.cancelAnimationFrame(readyFrame)
      readyFrame = null
    }

    if (resizeTimer) {
      window.clearTimeout(resizeTimer)
      resizeTimer = null
    }

    host.removeEventListener('mouseover', onMouseOver)
    host.removeEventListener('mouseleave', onMouseLeave)
    window.removeEventListener('resize', onResize)
    window.removeEventListener('orientationchange', onResize)

    if (line && line.parentNode) line.parentNode.removeChild(line)

    host.classList.remove(HOST_CLASS)
    line = null
    hovered = null
    items = []
    instances.delete(host)
  }

  const controller = {
    host: host,
    refresh: refresh,
    update: update,
    destroy: destroy
  }

  host.addEventListener('mouseover', onMouseOver)
  host.addEventListener('mouseleave', onMouseLeave)
  window.addEventListener('resize', onResize)
  window.addEventListener('orientationchange', onResize)

  // A list without a single item is not a menu (the editor toolbar holds
  // buttons), so it is left completely untouched.
  if (items.length > 0) ensureLine()

  // The first placement must not animate in from the default position.
  sync(false)

  // Web fonts can change the width of the labels after the first paint.
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
    document.fonts.ready.then(function () {
      if (!destroyed) sync(false)
    })
  }

  instances.set(host, controller)

  return controller
}

export function initNavbarUnderline (selector, options) {
  const settings = Object.assign({}, DEFAULTS, options)
  const hosts = document.querySelectorAll(selector)
  const lists = []

  for (let i = 0; i < hosts.length; i++) {
    lists.push(createList(hosts[i], settings))
  }

  return {
    lists: lists,
    refresh: function () {
      for (let i = 0; i < lists.length; i++) lists[i].refresh()
    },
    destroy: function () {
      for (let i = 0; i < lists.length; i++) lists[i].destroy()
    }
  }
}
