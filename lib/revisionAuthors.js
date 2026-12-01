'use strict'

/*
 * Authorship helpers.
 *
 * The `Notes.authorship` column stores a list of tuples:
 *
 *   [userId, startPos, endPos, createdAt, updatedAt]
 *
 * One tuple per contiguous region that a user wrote. For display purposes only
 * the set of users matters, so this module reduces the tuples to that set.
 *
 * Kept free of model/database imports so it can be unit tested on its own.
 */

function collectAuthors (authorship, fallbackAuthorship) {
  if (!Array.isArray(authorship) || authorship.length === 0) {
    authorship = fallbackAuthorship
  }
  const seen = {}
  const authors = []
  if (!Array.isArray(authorship)) { return authors }
  for (let i = 0; i < authorship.length; i++) {
    const entry = authorship[i]
    if (!Array.isArray(entry) || !entry[0]) { continue }
    const userId = entry[0]
    if (seen[userId]) { continue }
    seen[userId] = true
    authors.push({ userId: userId, updatedAt: entry[4] || entry[3] || null })
  }
  return authors
}

module.exports = { collectAuthors }
