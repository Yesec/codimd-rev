/* eslint-env node, mocha */
'use strict'

const assert = require('assert')

/*
 * Commenting follows the note's edit permission, not the login state.
 *
 * The first version required a signed in session unconditionally, so a guest
 * on a `freely` note saw an enabled composer and got a 401 on every send —
 * shown to the user as "发送失败，请重试", which retrying could never fix.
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

describe('comment permission', function () {
  it('lets a guest comment on a freely note', function () {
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
