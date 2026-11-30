'use strict'

/* global WebSocket, fetch */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const { pathToFileURL } = require('url')

const config = require('../config')

/*
 * Print stylesheet used for PDF export. It mirrors the typography of the
 * preview as far as plain CSS can, including a light syntax highlighting
 * theme for code blocks.
 */
const PDF_STYLES = `
  @page { size: A4; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body {
    margin: 0;
    color: #24292e;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial,
      "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
    font-size: 11pt;
    line-height: 1.65;
    word-wrap: break-word;
  }
  .markdown-body h1, .markdown-body h2, .markdown-body h3,
  .markdown-body h4, .markdown-body h5, .markdown-body h6 {
    margin: 1.4em 0 0.6em;
    font-weight: 600;
    line-height: 1.3;
    page-break-after: avoid;
  }
  .markdown-body h1 { font-size: 22pt; border-bottom: 1px solid #e1e4e8; padding-bottom: 0.3em; }
  .markdown-body h2 { font-size: 17pt; border-bottom: 1px solid #eaecef; padding-bottom: 0.3em; }
  .markdown-body h3 { font-size: 14pt; }
  .markdown-body h4 { font-size: 12.5pt; }
  .markdown-body h5 { font-size: 11.5pt; }
  .markdown-body h6 { font-size: 11pt; color: #6a737d; }
  .markdown-body p, .markdown-body blockquote, .markdown-body ul,
  .markdown-body ol, .markdown-body table, .markdown-body pre {
    margin: 0 0 0.9em;
  }
  .markdown-body ul, .markdown-body ol { padding-left: 1.6em; }
  .markdown-body li + li { margin-top: 0.2em; }
  .markdown-body a { color: #0366d6; text-decoration: none; }
  .markdown-body blockquote {
    color: #6a737d;
    border-left: 4px solid #dfe2e5;
    padding: 0 1em;
    margin-left: 0;
  }
  .markdown-body hr { border: 0; border-top: 1px solid #e1e4e8; margin: 1.4em 0; }
  .markdown-body img { max-width: 100%; page-break-inside: avoid; }
  .markdown-body code {
    font-family: SFMono-Regular, Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 88%;
    background: #f6f8fa;
    padding: 0.15em 0.35em;
    border-radius: 3px;
  }
  .markdown-body pre {
    background: #f6f8fa;
    padding: 12px 14px;
    border-radius: 6px;
    page-break-inside: avoid;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .markdown-body pre code { background: transparent; padding: 0; font-size: 90%; }
  .markdown-body table {
    border-collapse: collapse;
    width: 100%;
    page-break-inside: avoid;
    display: block;
    overflow-x: auto;
  }
  .markdown-body table th, .markdown-body table td {
    border: 1px solid #dfe2e5;
    padding: 6px 10px;
  }
  .markdown-body table th { background: #f6f8fa; font-weight: 600; }
  .markdown-body figure { margin: 0 0 1em; }
  .markdown-body figcaption { color: #6a737d; font-size: 90%; text-align: center; }
  .hljs-comment, .hljs-quote { color: #6a737d; }
  .hljs-keyword, .hljs-selector-tag, .hljs-type { color: #d73a49; }
  .hljs-string, .hljs-attr, .hljs-template-tag, .hljs-addition { color: #032f62; }
  .hljs-number, .hljs-literal, .hljs-variable, .hljs-template-variable { color: #005cc5; }
  .hljs-title, .hljs-section, .hljs-function .hljs-title { color: #6f42c1; }
  .hljs-built_in, .hljs-class .hljs-title { color: #e36209; }
  .hljs-meta { color: #005cc5; }
  .hljs-emphasis { font-style: italic; }
  .hljs-strong { font-weight: 600; }
`

const PDF_CHROME_CANDIDATES = {
  win32: [
    'Google/Chrome/Application/chrome.exe',
    'Google/Chrome Beta/Application/chrome.exe',
    'Microsoft/Edge/Application/msedge.exe'
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium'
  ]
}

let pdfMarkdownIt = null

function mdEscape (text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function getPdfMarkdownIt () {
  if (pdfMarkdownIt) { return pdfMarkdownIt }
  const MarkdownIt = require('markdown-it')
  const hljs = require('highlight.js')
  pdfMarkdownIt = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: !!config.defaultUseHardbreak,
    highlight: function (code, language) {
      try {
        const lang = (language || '').split(/[\s:]/)[0]
        if (lang && hljs.getLanguage(lang)) {
          return '<pre class="hljs"><code>' + hljs.highlight(code, { language: lang }).value + '</code></pre>'
        }
        return '<pre class="hljs"><code>' + hljs.highlightAuto(code).value + '</code></pre>'
      } catch (e) {
        return '<pre class="hljs"><code>' + mdEscape(code) + '</code></pre>'
      }
    }
  })
  return pdfMarkdownIt
}

// Math and Mermaid are rendered by the browser before printing; keep them away
// from the markdown parser so it cannot mangle TeX or diagram source.
const ASSET_ROOT = path.join(__dirname, '..', '..', 'public', 'build')
const MATHJAX_SCRIPT = path.join(ASSET_ROOT, 'MathJax', 'MathJax.js')
const MERMAID_SCRIPT = path.join(ASSET_ROOT, 'mermaid', 'mermaid.min.js')

function prepareMarkdown (source) {
  const markdownTokens = []
  const htmlTokens = []
  const markdownToken = (value) => {
    const id = 'CMDPDFMDTOKEN' + markdownTokens.length + 'END'
    markdownTokens.push(value)
    return id
  }
  const htmlToken = (value) => {
    const id = 'CMDPDFHTMLTOKEN' + htmlTokens.length + 'END'
    htmlTokens.push(value)
    return id
  }

  let text = String(source || '')

  // fenced code blocks: mermaid is rendered by the browser, the rest goes back to markdown-it
  text = text.replace(/(^|\n)([ \t]{0,3})(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)(?:\n\2\3[ \t]*(?=\n|$)|$)/g,
    function (all, lead, indent, marker, info, body) {
      const language = String(info || '').trim().split(/\s+/)[0].toLowerCase()
      if (language === 'mermaid') {
        return lead + '\n\n' + htmlToken('<div class="mermaid">' + mdEscape(body.trim()) + '</div>') + '\n\n'
      }
      return lead + '\n\n' + markdownToken(all.replace(/^\n/, '')) + '\n\n'
    })

  // inline code must not be searched for math either
  text = text.replace(/`[^`\n]*`/g, function (match) { return markdownToken(match) })

  // display math first, then inline math
  text = text.replace(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, function (all, tex) {
    return htmlToken('<div class="math math-display">\\[' + mdEscape(tex.trim()) + '\\]</div>')
  })
  text = text.replace(/(?<!\\)\$(?![\s$])([^\n$]+?)(?<![\s\\])\$(?!\d)/g, function (all, tex) {
    return htmlToken('<span class="math math-inline">\\(' + mdEscape(tex) + '\\)</span>')
  })

  markdownTokens.forEach(function (value, index) {
    text = text.split('CMDPDFMDTOKEN' + index + 'END').join(value)
  })

  return {
    markdown: text,
    restore: function (html) {
      return htmlTokens.reduce(function (result, value, index) {
        return result.split('CMDPDFHTMLTOKEN' + index + 'END').join(value)
      }, html)
    }
  }
}

function buildPdfHtml (markdown, title, baseUrl) {
  const prepared = prepareMarkdown(markdown)
  const body = prepared.restore(getPdfMarkdownIt().render(prepared.markdown))
  const needsMath = body.indexOf('class="math ') !== -1
  const needsMermaid = body.indexOf('class="mermaid"') !== -1
  const scripts = []

  if (needsMath && fs.existsSync(MATHJAX_SCRIPT)) {
    scripts.push('<script type="text/x-mathjax-config">' +
      'MathJax.Hub.Config({' +
      'showMathMenu:false,messageStyle:"none",' +
      'tex2jax:{inlineMath:[["\\\\(","\\\\)"]],displayMath:[["\\\\[","\\\\]"]],processEscapes:true,' +
      'skipTags:["script","noscript","style","textarea","pre","code"]},' +
      '"HTML-CSS":{availableFonts:["TeX"],preferredFont:"TeX",scale:100},SVG:{scale:100}' +
      '});</script>')
    scripts.push('<script src="' + pathToFileURL(MATHJAX_SCRIPT).href + '?config=TeX-AMS-MML_HTMLorMML"></script>')
  }
  if (needsMermaid && fs.existsSync(MERMAID_SCRIPT)) {
    scripts.push('<script src="' + pathToFileURL(MERMAID_SCRIPT).href + '"></script>')
    scripts.push('<script>if(window.mermaid){mermaid.initialize({startOnLoad:true,theme:"default",securityLevel:"loose"})}</script>')
  }

  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<title>' + mdEscape(title) + '</title>' +
    '<base href="' + mdEscape(baseUrl.endsWith('/') ? baseUrl : baseUrl + '/') + '">' +
    '<style>' + PDF_STYLES + '</style>' + scripts.join('') + '</head>' +
    '<body><article class="markdown-body">' + body + '</article></body></html>'
}

// find a Chromium based browser usable for PDF printing
function findPdfBrowser () {
  const candidates = []
  if (config.pdfExportChromePath) { candidates.push(config.pdfExportChromePath) }
  if (process.env.PUPPETEER_EXECUTABLE_PATH) { candidates.push(process.env.PUPPETEER_EXECUTABLE_PATH) }

  if (process.platform === 'win32') {
    const roots = [
      process.env.PROGRAMFILES,
      process.env['PROGRAMFILES(X86)'],
      process.env.LOCALAPPDATA
    ].filter(Boolean)
    for (const root of roots) {
      for (const suffix of PDF_CHROME_CANDIDATES.win32) {
        candidates.push(path.join(root, suffix))
      }
    }
  } else {
    const list = PDF_CHROME_CANDIDATES[process.platform] || PDF_CHROME_CANDIDATES.linux
    for (const candidate of list) { candidates.push(candidate) }
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) { return candidate }
    } catch (e) {
      // ignore unreadable candidates
    }
  }
  return null
}

function connectToPage (wsUrl) {
  const ws = new WebSocket(wsUrl)
  let nextId = 0
  const pending = new Map()

  const opened = new Promise(function (resolve, reject) {
    ws.addEventListener('open', resolve)
    ws.addEventListener('error', function () { reject(new Error('could not connect to the browser debugging endpoint')) })
  })

  ws.addEventListener('message', function (event) {
    let message
    try { message = JSON.parse(event.data) } catch (e) { return }
    if (!message.id || !pending.has(message.id)) { return }
    const request = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) { request.reject(new Error(message.error.message || 'browser command failed')) } else { request.resolve(message.result) }
  })

  const send = function (method, params) {
    return new Promise(function (resolve, reject) {
      const id = ++nextId
      pending.set(id, { resolve: resolve, reject: reject })
      ws.send(JSON.stringify({ id: id, method: method, params: params || {} }))
    })
  }

  return { ws: ws, opened: opened, send: send }
}

async function printWithCdp (executablePath, htmlPath, pdfPath) {
  const profilePath = fs.mkdtempSync(path.join(os.tmpdir(), 'codimd-pdf-'))
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profilePath,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-sandbox',
    '--allow-file-access-from-files',
    '--hide-scrollbars',
    'about:blank'
  ]

  const child = spawn(executablePath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  let stderrText = ''
  let pageWs = null
  let client = null

  try {
    const devtoolsUrl = await new Promise(function (resolve, reject) {
      const timer = setTimeout(function () { reject(new Error('browser did not expose a debugging port in time')) }, 20000)
      const onData = function (chunk) {
        stderrText += chunk.toString()
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderrText)
        if (match) {
          clearTimeout(timer)
          child.stderr.removeListener('data', onData)
          resolve(match[1])
        }
      }
      child.stderr.on('data', onData)
      child.once('exit', function (code) {
        clearTimeout(timer)
        reject(new Error('browser exited before the page was printed (code ' + code + ')'))
      })
    })

    const port = new URL(devtoolsUrl).port
    const fileUrl = pathToFileURL(htmlPath).href
    const target = await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(fileUrl), { method: 'PUT' })
      .then(function (response) { return response.json() })
    pageWs = target.webSocketDebuggerUrl

    client = connectToPage(pageWs)
    await client.opened
    await client.send('Page.enable')
    await client.send('Runtime.enable')

    await client.send('Runtime.evaluate', {
      awaitPromise: true,
      expression: `(async () => {
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        for (let i = 0; i < 200 && document.readyState !== 'complete'; i++) { await sleep(50); }
        for (let i = 0; i < 160 && !(window.MathJax && window.MathJax.Hub); i++) { await sleep(50); }
        if (window.MathJax && window.MathJax.Hub) {
          await new Promise((resolve) => window.MathJax.Hub.Queue(['Typeset', window.MathJax.Hub], resolve));
        }
        if (window.mermaid && document.querySelector('.mermaid')) {
          try { await window.mermaid.run({ querySelector: '.mermaid' }); } catch (e) {}
        }
        for (let i = 0; i < 120; i++) {
          const pending = document.querySelectorAll('.mermaid').length;
          const done = document.querySelectorAll('.mermaid svg').length;
          if (!pending || done >= pending) { break; }
          await sleep(100);
        }
        return true;
      })()`
    })

    const printed = await client.send('Page.printToPDF', {
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="width:100%;font-size:9px;color:#777;text-align:center;padding:0 10mm">' +
        '<span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      marginTop: 0.62,
      marginBottom: 0.72,
      marginLeft: 0.55,
      marginRight: 0.55,
      format: 'A4',
      preferCSSPageSize: false
    })

    const buffer = Buffer.from(printed.data, 'base64')
    if (!buffer.length) { throw new Error('browser returned an empty PDF') }
    fs.writeFileSync(pdfPath, buffer)
  } catch (err) {
    const detail = stderrText.split('\n').filter(function (line) {
      return line && !/externally_managed|web_applications|DevTools listening/.test(line)
    }).slice(-3).join(' | ')
    throw new Error(err.message + (detail ? ' (' + detail + ')' : ''))
  } finally {
    try { if (client && client.ws) { client.ws.close() } } catch (e) { /* already closed */ }
    try { child.kill('SIGKILL') } catch (e) { /* already gone */ }
    try { fs.rmSync(profilePath, { recursive: true, force: true }) } catch (e) { /* best effort */ }
  }
}

async function renderMarkdownToPdf (markdown, title, baseUrl, pdfPath) {
  const executablePath = findPdfBrowser()
  if (!executablePath) {
    throw new Error('No Chrome or Chromium executable found for PDF export. ' +
      'Install a browser or set "pdfExportChromePath" / CMD_PDF_EXPORT_CHROME_PATH')
  }

  pdfPath = path.resolve(pdfPath)
  const htmlPath = pdfPath + '.html'
  fs.writeFileSync(htmlPath, buildPdfHtml(markdown, title, baseUrl))
  try {
    await printWithCdp(executablePath, htmlPath, pdfPath)
  } finally {
    fs.unlink(htmlPath, function () {})
  }
}

module.exports = { renderMarkdownToPdf, buildPdfHtml, findPdfBrowser }
