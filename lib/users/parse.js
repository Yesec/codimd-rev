'use strict'

const fs = require('fs')
const yaml = require('js-yaml')
const validator = require('validator')

const ROOT_KEYS = ['users', 'updateExisting']
const USER_KEYS = ['email', 'password', 'passwordHash']

function parseUsersFile (text) {
  let document
  try {
    document = yaml.load(text)
  } catch (err) {
    throw new Error('invalid YAML: ' + err.message)
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error('top level must be a mapping')
  }
  Object.keys(document).forEach(function (key) {
    if (ROOT_KEYS.indexOf(key) === -1) {
      throw new Error('unknown top-level key "' + key + '" (allowed: ' + ROOT_KEYS.join(', ') + ')')
    }
  })
  if (!Array.isArray(document.users) || document.users.length === 0) {
    throw new Error('"users" must be a non-empty list')
  }
  if (document.updateExisting !== undefined && typeof document.updateExisting !== 'boolean') {
    throw new Error('"updateExisting" must be true or false')
  }

  const seen = new Set()
  const users = document.users.map(function (entry, index) {
    const where = 'users[' + index + ']'
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(where + ' must be a mapping')
    }
    Object.keys(entry).forEach(function (key) {
      if (USER_KEYS.indexOf(key) === -1) {
        throw new Error(where + ': unknown key "' + key + '" (allowed: ' + USER_KEYS.join(', ') + ')')
      }
    })
    const email = String(entry.email || '').trim().toLowerCase()
    if (!validator.isEmail(email)) {
      throw new Error(where + ': "' + entry.email + '" is not a valid email address')
    }
    if (seen.has(email)) {
      throw new Error(where + ': duplicate email ' + email)
    }
    seen.add(email)

    const hasPassword = typeof entry.password === 'string' && entry.password.length > 0
    const hasHash = typeof entry.passwordHash === 'string' && entry.passwordHash.length > 0
    if (hasPassword === hasHash) {
      throw new Error(where + ': provide exactly one of "password" or "passwordHash"')
    }
    if (hasHash && (!/^[0-9a-fA-F]+$/.test(entry.passwordHash) || entry.passwordHash.length % 2 !== 0)) {
      throw new Error(where + ': "passwordHash" must be an even-length hex string')
    }

    return {
      email: email,
      password: hasPassword ? entry.password : null,
      passwordHash: hasHash ? entry.passwordHash.toLowerCase() : null
    }
  })

  return {
    users: users,
    updateExisting: document.updateExisting === true
  }
}

function readUsersFile (filePath) {
  if (!filePath || !fs.existsSync(filePath)) { return null }
  return parseUsersFile(fs.readFileSync(filePath, 'utf8'))
}

module.exports = { parseUsersFile, readUsersFile }
