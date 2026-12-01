'use strict'

/*
 * Pure helpers for "@mention" handling in document comments.
 *
 * Kept free of model/database imports so the parsing rules can be unit tested
 * on their own. It can not live in lib/models: lib/models/index.js scans that
 * directory and loads every file as a Sequelize model.
 *
 * Two stages:
 *   1. extractMentionNames(content)  -> candidate names written in the text
 *   2. matchMentions(names, users)   -> which of those candidates are real users
 *
 * Matching is intentionally separated from extraction, because "who is a real
 * user" needs the database while "what did the author type" does not.
 */

// An "@" only starts a mention when it begins a token: it must not be the
// local part of an email address such as "me@example.com", so the character in
// front of it can be neither a word character nor another "@".
// The name itself may contain letters, digits, underscores, dots, dashes and
// CJK characters; leading/trailing dots and dashes are trimmed afterwards so
// that "@alice." at the end of a sentence resolves to "alice".
const MENTION_PATTERN = /(^|[^\w@])@([\w\u4e00-\u9fa5.-]+)/g
const TRIM_PATTERN = /^[.-]+|[.-]+$/g

function normalizeKey (value) {
  if (typeof value !== 'string') { return null }
  const key = value.trim().toLowerCase()
  return key || null
}

function emailPrefix (email) {
  if (typeof email !== 'string') { return null }
  const at = email.indexOf('@')
  if (at <= 0) { return null }
  return email.slice(0, at)
}

/**
 * Collect every `@name` written in a comment body.
 *
 * Returns de-duplicated names in the order they were first mentioned, keeping
 * the spelling of the first occurrence. A bare "@" followed by punctuation, or
 * by nothing at all, is not a mention.
 */
function extractMentionNames (content) {
  const names = []
  if (typeof content !== 'string' || content.length === 0) { return names }

  const seen = {}
  // A module level /g regex keeps its own lastIndex, reset it so repeated and
  // interleaved calls start from the beginning of the new string.
  MENTION_PATTERN.lastIndex = 0
  let match = MENTION_PATTERN.exec(content)
  while (match !== null) {
    const name = match[2].replace(TRIM_PATTERN, '')
    const key = normalizeKey(name)
    if (key && !seen[key]) {
      seen[key] = true
      names.push(name)
    }
    match = MENTION_PATTERN.exec(content)
  }
  return names
}

function candidateKeys (candidate) {
  const keys = []
  if (Array.isArray(candidate.names)) {
    candidate.names.forEach(function (name) { keys.push(name) })
  }
  keys.push(emailPrefix(candidate.email))
  return keys.map(normalizeKey).filter(Boolean)
}

/**
 * Reduce extracted mention names to the candidates they actually point at.
 *
 * `candidates` is a list of `{ userId, names: [...], email }`, where `names`
 * holds the display names and user names a comment may use. A name matches a
 * candidate when it equals one of those names, or the part of the email before
 * the "@". Matching is case-insensitive. Unknown names are dropped silently and
 * each user is returned at most once.
 */
function matchMentions (names, candidates) {
  const matched = []
  if (!Array.isArray(names) || !Array.isArray(candidates)) { return matched }

  const byKey = {}
  candidates.forEach(function (candidate) {
    if (!candidate || !candidate.userId) { return }
    candidateKeys(candidate).forEach(function (key) {
      if (!byKey[key]) { byKey[key] = candidate }
    })
  })

  const seen = {}
  names.forEach(function (name) {
    const key = normalizeKey(name)
    if (!key) { return }
    const candidate = byKey[key]
    if (!candidate || seen[candidate.userId]) { return }
    seen[candidate.userId] = true
    matched.push(candidate)
  })
  return matched
}

module.exports = { extractMentionNames, matchMentions }
