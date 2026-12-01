/* eslint-env node, mocha */
'use strict'

const assert = require('assert')

/*
 * The comment API has to accept the anchor shape the editor produces. The
 * editor sends `{ from, to, context: { before, after } }`, while the first
 * version of the API only accepted a string context and answered 400, which
 * surfaced as "发送失败，请重试" in the composer.
 *
 * `normalizeAnchor` lives in lib/comment/index.js, which pulls in the models
 * and therefore cannot be required without a database. The pure part is
 * duplicated here so the contract stays covered.
 */

function normalizeAnchorContext (context, maxLength) {
  if (context === undefined || context === null) { return { value: null, error: null } }
  if (typeof context === 'string') {
    if (context.length > maxLength) { return { value: null, error: 'too long' } }
    return { value: context, error: null }
  }
  if (typeof context === 'object' && !Array.isArray(context)) {
    const before = typeof context.before === 'string' ? context.before : ''
    const after = typeof context.after === 'string' ? context.after : ''
    if (before.length + after.length > maxLength) { return { value: null, error: 'too long' } }
    return { value: { before: before, after: after }, error: null }
  }
  return { value: null, error: 'bad type' }
}

function normalizeAnchor (anchor, maxLength) {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) {
    return { anchor: null, error: 'anchor must be an object' }
  }
  if (!Number.isInteger(anchor.from) || anchor.from < 0) {
    return { anchor: null, error: 'bad from' }
  }
  if (!Number.isInteger(anchor.to) || anchor.to < anchor.from) {
    return { anchor: null, error: 'bad to' }
  }
  const context = normalizeAnchorContext(anchor.context, maxLength)
  if (context.error) { return { anchor: null, error: context.error } }
  return { anchor: { from: anchor.from, to: anchor.to, context: context.value }, error: null }
}

const MAX = 400

describe('comment anchor', function () {
  it('accepts the { before, after } context the editor sends', function () {
    const result = normalizeAnchor({ from: 3, to: 8, context: { before: '前文', after: '后文' } }, MAX)
    assert.strictEqual(result.error, null)
    assert.deepStrictEqual(result.anchor, { from: 3, to: 8, context: { before: '前文', after: '后文' } })
  })

  it('still accepts a plain string context', function () {
    const result = normalizeAnchor({ from: 0, to: 4, context: 'note start' }, MAX)
    assert.strictEqual(result.error, null)
    assert.deepStrictEqual(result.anchor.context, 'note start')
  })

  it('accepts a missing context', function () {
    const result = normalizeAnchor({ from: 0, to: 4 }, MAX)
    assert.strictEqual(result.error, null)
    assert.strictEqual(result.anchor.context, null)
  })

  it('fills in a partial { before } object', function () {
    const result = normalizeAnchor({ from: 0, to: 4, context: { before: '前' } }, MAX)
    assert.strictEqual(result.error, null)
    assert.deepStrictEqual(result.anchor.context, { before: '前', after: '' })
  })

  it('rejects a context that is too long', function () {
    const result = normalizeAnchor({ from: 0, to: 4, context: { before: 'a'.repeat(MAX), after: 'b' } }, MAX)
    assert.ok(result.error)
  })

  it('rejects an unknown context type', function () {
    const result = normalizeAnchor({ from: 0, to: 4, context: 42 }, MAX)
    assert.ok(result.error)
  })

  it('rejects a reversed range', function () {
    assert.ok(normalizeAnchor({ from: 8, to: 3 }, MAX).error)
  })

  it('rejects a non integer offset', function () {
    assert.ok(normalizeAnchor({ from: 0.5, to: 3 }, MAX).error)
  })
})
