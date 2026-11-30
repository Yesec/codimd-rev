/* eslint-env node, mocha */
'use strict'

const assert = require('assert')
const { parseUsersFile } = require('../lib/users/parse')

describe('users file parser', function () {
  it('parses plain and hashed passwords', function () {
    const parsed = parseUsersFile([
      'users:',
      '  - email: Alice@Example.com',
      '    password: secret-one',
      '  - email: bob@example.com',
      '    passwordHash: "AABB"',
      ''
    ].join('\n'))
    assert.strictEqual(parsed.updateExisting, false)
    assert.strictEqual(parsed.users.length, 2)
    assert.deepStrictEqual(parsed.users[0], {
      email: 'alice@example.com',
      password: 'secret-one',
      passwordHash: null
    })
    assert.deepStrictEqual(parsed.users[1], {
      email: 'bob@example.com',
      password: null,
      passwordHash: 'aabb'
    })
  })

  it('reads updateExisting', function () {
    const parsed = parseUsersFile('updateExisting: true\nusers:\n  - email: a@b.co\n    password: x\n')
    assert.strictEqual(parsed.updateExisting, true)
  })

  it('rejects an empty list', function () {
    assert.throws(function () { parseUsersFile('users: []\n') }, /non-empty list/)
  })

  it('rejects duplicate emails', function () {
    assert.throws(function () {
      parseUsersFile('users:\n  - email: a@b.co\n    password: x\n  - email: A@B.co\n    password: y\n')
    }, /duplicate email/)
  })

  it('rejects unknown user keys', function () {
    assert.throws(function () {
      parseUsersFile('users:\n  - email: a@b.co\n    passwrod: x\n')
    }, /unknown key/)
  })

  it('rejects both password and passwordHash', function () {
    assert.throws(function () {
      parseUsersFile('users:\n  - email: a@b.co\n    password: x\n    passwordHash: "aa"\n')
    }, /exactly one/)
  })

  it('rejects an invalid email', function () {
    assert.throws(function () {
      parseUsersFile('users:\n  - email: not-an-email\n    password: x\n')
    }, /valid email/)
  })

  it('rejects a malformed password hash', function () {
    assert.throws(function () {
      parseUsersFile('users:\n  - email: a@b.co\n    passwordHash: "xyz"\n')
    }, /hex string/)
  })
})
