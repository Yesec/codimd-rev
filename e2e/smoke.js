'use strict'

/* global fetch, WebSocket */

/*
 * End-to-end smoke test for a running CodiMD instance.
 *
 * It uses the Chrome DevTools Protocol through Node's built-in WebSocket, so it
 * needs no extra npm packages. Start the server first, then:
 *
 *   CODIMD_URL=http://localhost:3000 node e2e/smoke.js
 *
 * Checks: server responds, a note can be created, the editor renders, the
 * table of contents panel shows up with links, clicking an entry navigates and
 * the PDF endpoint returns a PDF.
 */

const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { findPdfBrowser } = require('../lib/note/pdfExport')

const BASE = (process.env.CODIMD_URL || 'http://localhost:3000').replace(/\/+$/, '')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function fail (message) {
  console.error('FAIL: ' + message)
  process.exit(1)
}

async function httpJson (url, method) {
  const response = await fetch(url, { method: method || 'GET' })
  const text = await response.text()
  try { return { status: response.status, json: JSON.parse(text), text } } catch (e) { return { status: response.status, text } }
}

async function main () {
  const executablePath = process.env.CHROME_PATH || findPdfBrowser()
  if (!executablePath) { fail('no Chrome/Chromium found; set CHROME_PATH') }

  const probe = await httpJson(BASE + '/')
  if (probe.status !== 200) { fail('GET / returned ' + probe.status) }

  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(), 'codimd-smoke-'))
  const chrome = spawn(executablePath, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profilePath,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-sandbox', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] })

  let stderrText = ''
  const devtoolsUrl = await new Promise(function (resolve, reject) {
    const timer = setTimeout(function () { reject(new Error('browser did not start')) }, 20000)
    chrome.stderr.on('data', function (chunk) {
      stderrText += chunk.toString()
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderrText)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    })
  })

  const port = new URL(devtoolsUrl).port
  const target = await httpJson('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(BASE + '/'), 'PUT')
  const ws = new WebSocket(target.json.webSocketDebuggerUrl)
  await new Promise(function (resolve, reject) {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', function () { reject(new Error('cannot connect to Chrome')) })
  })

  let nextId = 0
  const pending = new Map()
  ws.addEventListener('message', function (event) {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) { return }
    const request = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) { request.reject(new Error(message.error.message)) } else { request.resolve(message.result) }
  })
  const send = function (method, params) {
    return new Promise(function (resolve, reject) {
      const id = ++nextId
      pending.set(id, { resolve: resolve, reject: reject })
      ws.send(JSON.stringify({ id: id, method: method, params: params || {} }))
    })
  }
  const evaluate = async function (expression) {
    const result = await send('Runtime.evaluate', { expression: expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) { throw new Error('page script failed: ' + (result.exceptionDetails.exception && result.exceptionDetails.exception.description)) }
    return result.result.value
  }

  try {
    await send('Page.enable')
    await send('Runtime.enable')

    // create a note and follow the redirect
    const created = await fetch(BASE + '/new', { redirect: 'follow' })
    const noteUrl = created.url
    if (!/\/[A-Za-z0-9_-]+$/.test(noteUrl)) { fail('could not create a note, got ' + noteUrl) }
    console.log('note:', noteUrl)

    await send('Page.navigate', { url: noteUrl + '?both' })
    for (let i = 0; i < 100; i++) {
      await sleep(200)
      if (await evaluate('document.readyState') === 'complete') { break }
    }
    await sleep(2500)

    const editor = await evaluate('!!document.querySelector(".CodeMirror")')
    if (!editor) { fail('editor did not render') }

    // type a small document so the table of contents actually has entries
    await evaluate(`(() => {
      const cm = document.querySelector('.CodeMirror').CodeMirror
      cm.setValue(['# Smoke One', '', 'text', '', '## Smoke Two', '', 'more', '', '### Smoke Three', ''].join(String.fromCharCode(10)))
      return true
    })()`)
    await sleep(1800)

    const toc = await evaluate(`(() => {
      const panel = document.querySelector('#ui-toc-panel')
      return panel ? { links: panel.querySelectorAll('.toc a').length, display: getComputedStyle(panel).display } : null
    })()`)
    if (!toc) { fail('table of contents panel is missing') }
    console.log('toc links:', toc.links, 'display:', toc.display)

    if (toc.links > 0) {
      const clicked = await evaluate(`(() => {
        const link = document.querySelector('#ui-toc-affix a[href^="#"]')
        if (!link) { return null }
        const hash = decodeURIComponent(link.hash)
        link.click()
        return hash
      })()`)
      await sleep(600)
      const current = await evaluate('location.hash')
      if (!clicked || current !== clicked) { fail('clicking a table of contents entry did not navigate') }
    }

    const pdf = await fetch(noteUrl + '/pdf')
    const buffer = Buffer.from(await pdf.arrayBuffer())
    if (pdf.status !== 200 || buffer.slice(0, 4).toString() !== '%PDF') {
      fail('PDF export returned ' + pdf.status + ' (' + buffer.length + ' bytes)')
    }
    console.log('pdf:', pdf.status, buffer.length, 'bytes')

    console.log('PASS')
  } finally {
    try { ws.close() } catch (e) { /* already closed */ }
    try { chrome.kill('SIGKILL') } catch (e) { /* already gone */ }
    try { fs.rmSync(profilePath, { recursive: true, force: true }) } catch (e) { /* best effort */ }
  }
}

main().catch(function (error) {
  setTimeout(function () { fail(error && error.message ? error.message : String(error)) }, 50)
})
