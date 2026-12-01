/* eslint-env node, mocha */
'use strict'

const assert = require('assert')

// the helper is dependency free, so the test needs no database connection
const { collectAuthors } = require('../lib/revisionAuthors')

describe('revision authors', function () {
  const alice = '11111111-1111-1111-1111-111111111111'
  const bob = '22222222-2222-2222-2222-222222222222'

  it('collects unique user ids from authorship tuples', function () {
    const authors = collectAuthors([
      [alice, 0, 5, 100, 100],
      [alice, 5, 10, 100, 120],
      [bob, 10, 20, 110, 110]
    ])
    assert.strictEqual(authors.length, 2)
    assert.deepStrictEqual(authors.map(function (a) { return a.userId }), [alice, bob])
  })

  it('ignores anonymous edits', function () {
    const authors = collectAuthors([
      [null, 0, 5, 100, 100],
      [bob, 5, 10, 100, 100]
    ])
    assert.deepStrictEqual(authors.map(function (a) { return a.userId }), [bob])
  })

  it('returns an empty list for missing or malformed data', function () {
    assert.deepStrictEqual(collectAuthors(null), [])
    assert.deepStrictEqual(collectAuthors([]), [])
    assert.deepStrictEqual(collectAuthors(['nope']), [])
  })

  it('falls back to the note authorship when the revision has none', function () {
    const authors = collectAuthors([], [[alice, 0, 3, 100, 100]])
    assert.deepStrictEqual(authors.map(function (a) { return a.userId }), [alice])
  })
})
