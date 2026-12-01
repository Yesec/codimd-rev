/* eslint-env node, mocha */
'use strict'

const assert = require('assert')

// the parser is dependency free, so the test needs no database connection
const { extractMentionNames, matchMentions } = require('../lib/comment/parseMentions')

describe('comment mentions', function () {
  describe('extractMentionNames', function () {
    it('extracts a plain english name', function () {
      assert.deepStrictEqual(extractMentionNames('hi @alice'), ['alice'])
    })

    it('extracts a chinese name', function () {
      assert.deepStrictEqual(extractMentionNames('请 @张三 看一下'), ['张三'])
    })

    it('extracts names with dots, dashes and underscores', function () {
      assert.deepStrictEqual(
        extractMentionNames('@foo.bar @baz-qux @under_score'),
        ['foo.bar', 'baz-qux', 'under_score']
      )
    })

    it('extracts several mentions from one text', function () {
      assert.deepStrictEqual(
        extractMentionNames('@alice and @bob: please review'),
        ['alice', 'bob']
      )
    })

    it('returns an empty list when there is no mention', function () {
      assert.deepStrictEqual(extractMentionNames('no mentions here'), [])
      assert.deepStrictEqual(extractMentionNames(''), [])
      assert.deepStrictEqual(extractMentionNames(null), [])
      assert.deepStrictEqual(extractMentionNames(undefined), [])
    })

    it('removes duplicates case insensitively and keeps the first spelling', function () {
      assert.deepStrictEqual(
        extractMentionNames('@alice @alice @Alice'),
        ['alice']
      )
      assert.deepStrictEqual(
        extractMentionNames('@Alice @alice'),
        ['Alice']
      )
    })

    it('does not match an at sign followed by punctuation or nothing', function () {
      assert.deepStrictEqual(extractMentionNames('@ @@@ hello'), [])
      assert.deepStrictEqual(extractMentionNames('mail me @'), [])
      assert.deepStrictEqual(extractMentionNames('price @ 100'), [])
    })

    it('does not treat the local part of an email address as a mention', function () {
      assert.deepStrictEqual(extractMentionNames('write to me@example.com'), [])
    })

    it('trims trailing dots and dashes from a name', function () {
      assert.deepStrictEqual(extractMentionNames('cc @alice.'), ['alice'])
      assert.deepStrictEqual(extractMentionNames('cc @alice- now'), ['alice'])
    })

    it('does not leak state between calls', function () {
      assert.deepStrictEqual(extractMentionNames('@alice'), ['alice'])
      assert.deepStrictEqual(extractMentionNames('@bob'), ['bob'])
    })
  })

  describe('matchMentions', function () {
    const alice = { userId: 'u-alice', names: ['alice', 'Alice Smith'], email: 'alice@example.com' }
    const bob = { userId: 'u-bob', names: ['bob'], email: 'bob@corp.example' }
    const carol = { userId: 'u-carol', names: ['张三'], email: 'zhangsan@example.com' }

    it('matches a display name', function () {
      const matched = matchMentions(['Alice Smith'], [alice, bob])
      assert.deepStrictEqual(matched.map(function (m) { return m.userId }), ['u-alice'])
    })

    it('matches an email prefix', function () {
      const matched = matchMentions(['bob'], [alice, bob])
      assert.deepStrictEqual(matched.map(function (m) { return m.userId }), ['u-bob'])
    })

    it('matches a chinese name', function () {
      const matched = matchMentions(['张三'], [alice, carol])
      assert.deepStrictEqual(matched.map(function (m) { return m.userId }), ['u-carol'])
    })

    it('is case insensitive', function () {
      const matched = matchMentions(['ALICE'], [alice, bob])
      assert.deepStrictEqual(matched.map(function (m) { return m.userId }), ['u-alice'])
    })

    it('drops unknown names without failing', function () {
      const matched = matchMentions(['nobody'], [alice, bob])
      assert.deepStrictEqual(matched, [])
    })

    it('returns each user at most once', function () {
      const matched = matchMentions(['alice', 'alice@example.com'.split('@')[0], 'Alice Smith'], [alice, bob])
      assert.deepStrictEqual(matched.map(function (m) { return m.userId }), ['u-alice'])
    })

    it('tolerates malformed input', function () {
      assert.deepStrictEqual(matchMentions(null, [alice]), [])
      assert.deepStrictEqual(matchMentions(['alice'], null), [])
      assert.deepStrictEqual(matchMentions(['alice'], [null, {}, { userId: null }]), [])
    })
  })

  describe('extract then match', function () {
    it('resolves both a name and an email prefix in one comment', function () {
      const candidates = [
        { userId: 'u-alice', names: ['Alice Smith'], email: 'alice@example.com' },
        { userId: 'u-bob', names: ['bob'], email: 'bob@corp.example' }
      ]
      const names = extractMentionNames('@Alice Smith 和 @bob 请看下这段')
      const matched = matchMentions(names, candidates)
      assert.deepStrictEqual(
        matched.map(function (m) { return m.userId }),
        ['u-alice', 'u-bob']
      )
    })
  })
})
