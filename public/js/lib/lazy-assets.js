import { serverurl } from './config'

/*
 * MathJax and mermaid are heavy (MathJax alone is about a megabyte) and most
 * notes do not use either. The note page loads them on demand instead of on
 * every request; each library is requested at most once per page.
 */

const state = {
  mathjax: null,
  mermaid: null
}

function loadScript (src) {
  return new Promise(function (resolve, reject) {
    const script = document.createElement('script')
    script.src = src
    script.defer = true
    script.onload = function () { resolve() }
    script.onerror = function () { reject(new Error('failed to load ' + src)) }
    document.head.appendChild(script)
  })
}

function stripCode (text) {
  return String(text)
    .replace(/(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/g, '\n')
    .replace(/`[^`\n]*`/g, '')
}

export function containsMath (text) {
  if (!text) { return false }
  // fenced and inline code must not trigger a megabyte of MathJax
  var prose = stripCode(text)
  return /(^|[^\\$])\$(?![\s$])[^\n$]+?\$|\$\$[\s\S]+?\$\$|\\\([\s\S]+?\\\)/.test(prose)
}

export function containsMermaid (text) {
  if (!text) { return false }
  return /(^|\n)\s*(`{3,}|~{3,})\s*mermaid\b/.test(text)
}

function waitForMathJaxHub () {
  return new Promise(function (resolve) {
    var deadline = Date.now() + 15000
    var check = function () {
      if (window.MathJax && window.MathJax.Hub && window.MathJax.Hub.Queue) {
        // a queued callback runs after MathJax finished its own startup
        window.MathJax.Hub.Queue(function () { resolve() })
        return
      }
      if (Date.now() > deadline) {
        resolve()
        return
      }
      window.setTimeout(check, 100)
    }
    check()
  })
}

export function ensureMathJax () {
  if (!state.mathjax) {
    var steps = []
    if (!window.MathJax) {
      steps.push(loadScript(serverurl + '/js/mathjax-config-extra.js'))
    }
    // the config query makes MathJax load TeX-AMS-MML_HTMLorMML itself; loading
    // Safe.js separately races with MathJax startup and throws
    steps.push(loadScript(serverurl + '/build/MathJax/MathJax.js?config=TeX-AMS-MML_HTMLorMML'))
    state.mathjax = steps.reduce(function (chain, step) {
      return chain.then(function () { return step })
    }, Promise.resolve())
      .then(waitForMathJaxHub)
      .catch(function (err) {
        console.warn('MathJax could not be loaded', err)
      })
  }
  return state.mathjax
}

export function ensureMermaid () {
  if (!state.mermaid) {
    state.mermaid = loadScript(serverurl + '/build/mermaid/mermaid.min.js')
      .then(function () {
        if (!window.mermaid) { return }
        window.mermaid.initialize({ startOnLoad: false })
        window.mermaid.parseError = function (err) { console.warn(err) }
      })
      .catch(function (err) {
        console.warn('mermaid could not be loaded', err)
      })
  }
  return state.mermaid
}
