'use strict'

/*
 * Replacement for `shortid`, which is unmaintained and ships an outdated
 * `nanoid` inside. IDs keep the character set shortid used
 * (`0-9A-Za-z_-`, i.e. URL and filesystem safe) and a comparable length,
 * so existing routes (`/s/:shortid`, `/p/:shortid`), file names and stored
 * note ids stay valid.
 */

const { customAlphabet } = require('nanoid')

const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_'
const ID_LENGTH = 10

const generate = customAlphabet(alphabet, ID_LENGTH)

/**
 * Same contract as shortid.isValid(): a path segment counts as a note short id
 * when it is 7-14 characters of the shortid alphabet. New ids are 10
 * characters and ids created before this change were 7-14, so both pass.
 *
 * @param {unknown} id
 * @returns {boolean}
 */
function isValid (id) {
  if (typeof id !== 'string') return false
  return /^[-_a-zA-Z0-9]{7,14}$/.test(id)
}

exports.alphabet = alphabet
exports.characters = alphabet
exports.ID_LENGTH = ID_LENGTH
exports.generate = generate
exports.isValid = isValid
