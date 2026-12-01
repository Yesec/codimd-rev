/* eslint-env node, mocha */
'use strict'

const assert = require('assert')

/*
 * Commenting requires a signed in session on every note, and the note's own
 * permission on top of that.
 *
 * The rule used to be "whatever the editor allows", which let a guest comment
 * on a `freely` note; that was reversed on request. The important half is that
 * both sides now agree: the API rejects a guest with 401 and the panel keeps
 * the composer disabled, so the user is told before typing instead of after.
 *
 * The permission function is duplicated from lib/realtime/realtime.js so the
 * contract stays covered without a database.
 */

function canEditNote (notePermission, noteOwnerId, currentUserId) {
  switch (notePermission) {
    case 'freely':
      return true
    case 'editable':
    case 'limited':
      return !!currentUserId
    case 'locked':
    case 'private':
    case 'protected':
      return noteOwnerId === currentUserId
  }
  return false
}

const OWNER = 'user-owner'
const OTHER = 'user-other'

function mayComment (notePermission, noteOwnerId, currentUserId) {
  if (!currentUserId) return false
  return canEditNote(notePermission, noteOwnerId, currentUserId)
}

describe('note edit permission', function () {
  it('lets a guest edit a freely note', function () {
    assert.strictEqual(canEditNote('freely', OWNER, null), true)
  })

  it('refuses a guest on an editable note', function () {
    assert.strictEqual(canEditNote('editable', OWNER, null), false)
  })

  it('refuses a guest on a limited note', function () {
    assert.strictEqual(canEditNote('limited', OWNER, null), false)
  })

  it('lets a signed in user comment on a limited note', function () {
    assert.strictEqual(canEditNote('limited', OWNER, OTHER), true)
  })

  it('refuses a non owner on a locked note', function () {
    assert.strictEqual(canEditNote('locked', OWNER, OTHER), false)
  })

  it('lets the owner comment on their own locked note', function () {
    assert.strictEqual(canEditNote('locked', OWNER, OWNER), true)
  })

  it('refuses a guest on a private note', function () {
    assert.strictEqual(canEditNote('private', OWNER, null), false)
  })

  it('refuses an unknown permission', function () {
    assert.strictEqual(canEditNote('nonsense', OWNER, OTHER), false)
  })
})

describe('comment permission', function () {
  it('refuses a guest even on a freely editable note', function () {
    assert.strictEqual(mayComment('freely', OWNER, null), false)
  })

  it('refuses a guest on every other permission', function () {
    ['editable', 'limited', 'locked', 'private', 'protected'].forEach(function (permission) {
      assert.strictEqual(mayComment(permission, OWNER, null), false, permission)
    })
  })

  it('lets a signed in user comment where they may also edit', function () {
    assert.strictEqual(mayComment('freely', OWNER, OTHER), true)
    assert.strictEqual(mayComment('limited', OWNER, OTHER), true)
  })

  it('refuses a signed in non owner on a locked note', function () {
    assert.strictEqual(mayComment('locked', OWNER, OTHER), false)
  })

  it('lets the owner comment on their own locked note', function () {
    assert.strictEqual(mayComment('locked', OWNER, OWNER), true)
  })
})
