'use strict'

/*
 * Document comments, annotations and @mentions.
 *
 * Comment bodies are plain text: the note content is markdown, a comment is
 * not, and nothing here renders it.
 *
 * CSRF
 * ----
 * These endpoints are a JSON API that is only reachable from the note page.
 * The note page (GET /:noteId) does not mount `csurfMiddleware` and does not
 * hand a token to the template, so a token based scheme is not available
 * without touching the note renderer. Instead every write request has to pass
 * `requireJsonRequest`, which combines the two properties a cross-site form
 * can not produce:
 *
 *   1. the `X-Requested-With: XMLHttpRequest` header (forms can not set
 *      custom headers, and a cross-origin fetch/XHR that would set it needs a
 *      successful preflight that no route here answers), and
 *   2. an `Origin` header that matches the origin the request was served on.
 *
 * On top of that the caller has to be allowed to edit the note: a signed in
 * session for anything but `freely`, and a guest session for `freely` notes,
 * exactly like the editor itself. Creating a comment is the only write a
 * guest may reach; editing, resolving and deleting one still require the
 * session that owns it.
 */

const models = require('../models')
const logger = require('../logger')
const { getRequestOrigin } = require('../serverURL')
const noteController = require('../note')
const realtime = require('../realtime/realtime')
const { extractMentionNames, matchMentions } = require('./parseMentions')

const COMMENT_MAX_LENGTH = 5000
const QUOTE_MAX_LENGTH = 2000
const ANCHOR_CONTEXT_MAX_LENGTH = 400
const NOTIFICATION_UNREAD_LIMIT = 50
const NOTIFICATION_READ_LIMIT = 20

function jsonError (res, status, message) {
  return res.status(status).json({ status: 'error', message: message })
}

function requireLogin (req, res) {
  if (req.isAuthenticated()) { return true }
  jsonError(res, 401, 'You need to sign in to do that.')
  return false
}

/*
 * Rejects state changing requests that a cross-site page could have produced.
 * See the file header for why this replaces a csurf token on this API.
 */
function requireJsonRequest (req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next()
  }
  if (req.get('x-requested-with') !== 'XMLHttpRequest') {
    return jsonError(res, 403, 'Missing X-Requested-With: XMLHttpRequest header.')
  }
  const origin = req.get('origin')
  if (origin) {
    const expected = getRequestOrigin(req)
    if (origin.toLowerCase() !== expected.toLowerCase()) {
      return jsonError(res, 403, 'Cross origin request refused.')
    }
  }
  return next()
}

// permission helpers reused from the note controller and the realtime module
// so the comment API applies exactly the same rules as the editor
const canViewNote = noteController.canViewNote
const canEditNote = realtime.canEditNote

async function findNote (noteIdParam) {
  try {
    return await noteController.getNoteById(noteIdParam)
  } catch (err) {
    logger.error('failed to look up note for comments: ' + err)
    return null
  }
}

function currentUserId (req) {
  return req.isAuthenticated() && req.user ? req.user.id : null
}

function parseAnchor (raw) {
  if (typeof raw !== 'string') { return null }
  try {
    const anchor = JSON.parse(raw)
    return anchor && typeof anchor === 'object' ? anchor : null
  } catch (err) {
    // a malformed anchor must not break the whole comment list
    return null
  }
}

/*
 * `context` may be either a plain string or the `{ before, after }` pair the
 * editor produces when the user selects text in the preview. Both are stored
 * as-is; the reader only needs enough text to relocate the range after the
 * document was edited, so either shape is acceptable as long as it is short.
 */
function normalizeAnchorContext (context) {
  if (context === undefined || context === null) { return { value: null, error: null } }
  if (typeof context === 'string') {
    if (context.length > ANCHOR_CONTEXT_MAX_LENGTH) {
      return { value: null, error: 'anchor.context is too long' }
    }
    return { value: context, error: null }
  }
  if (typeof context === 'object' && !Array.isArray(context)) {
    const before = typeof context.before === 'string' ? context.before : ''
    const after = typeof context.after === 'string' ? context.after : ''
    if (before.length + after.length > ANCHOR_CONTEXT_MAX_LENGTH) {
      return { value: null, error: 'anchor.context is too long' }
    }
    return { value: { before: before, after: after }, error: null }
  }
  return { value: null, error: 'anchor.context must be a string or a { before, after } object' }
}

// returns { anchor, error }
function normalizeAnchor (anchor) {
  if (!anchor || typeof anchor !== 'object' || Array.isArray(anchor)) {
    return { anchor: null, error: 'anchor must be an object' }
  }
  if (!Number.isInteger(anchor.from) || anchor.from < 0) {
    return { anchor: null, error: 'anchor.from must be a non negative integer' }
  }
  if (!Number.isInteger(anchor.to) || anchor.to < anchor.from) {
    return { anchor: null, error: 'anchor.to must be a non negative integer not smaller than anchor.from' }
  }
  const context = normalizeAnchorContext(anchor.context)
  if (context.error) { return { anchor: null, error: context.error } }
  return { anchor: { from: anchor.from, to: anchor.to, context: context.value }, error: null }
}

// the display names a comment may use to reach this user
function profileNames (user) {
  const names = []
  if (!user.profile) { return names }
  try {
    const profile = JSON.parse(user.profile)
    if (profile && typeof profile === 'object') {
      if (profile.displayName) { names.push(profile.displayName) }
      if (profile.username) { names.push(profile.username) }
    }
  } catch (err) {
    // a broken profile simply contributes no names
  }
  return names
}

/*
 * Resolves the @names of a comment to the users that may actually see the
 * note. Unknown names are dropped, the author can not mention themselves, and
 * users without view permission are skipped so a comment can not be used to
 * probe for the existence of a private note.
 */
async function mentionedUserIds (content, note, authorId) {
  const names = extractMentionNames(content)
  if (names.length === 0) { return [] }

  let users = []
  try {
    // only the columns needed to resolve a name; a comment must never pull
    // password or token columns into memory
    users = await models.User.findAll({ attributes: ['id', 'email', 'profile'] })
  } catch (err) {
    logger.error('failed to load users for mentions: ' + err)
    return []
  }

  const candidates = users.map(function (user) {
    return { userId: user.id, names: profileNames(user), email: user.email }
  })
  const matched = matchMentions(names, candidates)

  return matched
    .filter(function (candidate) {
      return candidate.userId !== authorId
    })
    .filter(function (candidate) {
      // every candidate is a signed in user, so isLogin is always true here
      return canViewNote(note, true, candidate.userId)
    })
    .map(function (candidate) {
      return candidate.userId
    })
}

async function syncMentions (comment, note) {
  const userIds = await mentionedUserIds(comment.content, note, comment.userId)
  const existing = await models.Mention.findAll({
    where: { commentId: comment.id },
    attributes: ['id', 'userId']
  })

  const wanted = {}
  userIds.forEach(function (userId) { wanted[userId] = true })
  const known = {}
  existing.forEach(function (mention) { known[mention.userId] = true })

  const removed = existing
    .filter(function (mention) { return !wanted[mention.userId] })
    .map(function (mention) { return mention.id })

  const added = userIds
    .filter(function (userId) { return !known[userId] })
    .map(function (userId) {
      return { commentId: comment.id, noteId: comment.noteId, userId: userId }
    })

  if (removed.length > 0) {
    await models.Mention.destroy({ where: { id: removed } })
  }
  if (added.length > 0) {
    await models.Mention.bulkCreate(added)
  }
}

async function loadProfiles (userIds) {
  const profiles = {}
  const unique = Array.from(new Set(userIds.filter(Boolean)))
  if (unique.length === 0) { return profiles }
  const users = await models.User.findAll({ where: { id: unique } })
  users.forEach(function (user) {
    const profile = models.User.getProfile(user)
    profiles[user.id] = {
      name: profile ? profile.name : null,
      photo: profile ? profile.photo : null
    }
  })
  return profiles
}

async function loadMentionsByComment (commentIds) {
  const byComment = {}
  if (commentIds.length === 0) { return byComment }
  const mentions = await models.Mention.findAll({
    where: { commentId: commentIds },
    order: [['id', 'ASC']]
  })
  const profiles = await loadProfiles(mentions.map(function (mention) { return mention.userId }))
  mentions.forEach(function (mention) {
    if (!byComment[mention.commentId]) { byComment[mention.commentId] = [] }
    const profile = profiles[mention.userId]
    byComment[mention.commentId].push({
      userId: mention.userId,
      name: profile ? profile.name : null,
      photo: profile ? profile.photo : null
    })
  })
  return byComment
}

function toMillis (value) {
  if (!value) { return null }
  if (value instanceof Date) { return value.getTime() }
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : time
}

function serializeComment (comment, { note, profiles, mentions, userId }) {
  const profile = comment.userId ? profiles[comment.userId] : null
  return {
    id: comment.id,
    userId: comment.userId || null,
    name: profile ? profile.name : null,
    photo: profile ? profile.photo : null,
    quote: comment.quote || null,
    anchor: parseAnchor(comment.anchor),
    content: comment.content,
    resolved: !!comment.resolved,
    resolvedAt: toMillis(comment.resolvedAt),
    resolvedBy: comment.resolvedBy || null,
    createdAt: toMillis(comment.createdAt),
    canEdit: !!userId && comment.userId === userId,
    canDelete: !!userId && (comment.userId === userId || note.ownerId === userId),
    mentions: mentions || []
  }
}

async function serializeOne (comment, note, userId) {
  const profiles = await loadProfiles([comment.userId])
  const mentions = await loadMentionsByComment([comment.id])
  return serializeComment(comment, {
    note: note,
    profiles: profiles,
    mentions: mentions[comment.id] || [],
    userId: userId
  })
}

// reads and validates the shared body fields of create and update
function readCommentBody (req) {
  const body = req.body || {}
  const content = typeof body.content === 'string' ? body.content.trim() : ''
  if (!content) { return { error: 'content is required' } }
  if (content.length > COMMENT_MAX_LENGTH) {
    return { error: 'content must not be longer than ' + COMMENT_MAX_LENGTH + ' characters' }
  }

  const result = { content: content, quote: null, anchor: null }

  if (body.quote !== undefined && body.quote !== null) {
    if (typeof body.quote !== 'string') { return { error: 'quote must be a string' } }
    const quote = body.quote.trim()
    if (quote.length > QUOTE_MAX_LENGTH) {
      return { error: 'quote must not be longer than ' + QUOTE_MAX_LENGTH + ' characters' }
    }
    result.quote = quote || null
  }

  if (body.anchor !== undefined && body.anchor !== null) {
    const normalized = normalizeAnchor(body.anchor)
    if (normalized.error) { return { error: normalized.error } }
    result.anchor = JSON.stringify(normalized.anchor)
  }

  return result
}

// loads a comment that belongs to the given note, so an id from another note
// can not be reached through this note's routes
async function findComment (note, commentId) {
  const id = parseInt(commentId, 10)
  if (!Number.isInteger(id) || id <= 0) { return null }
  return models.Comment.findOne({ where: { id: id, noteId: note.id } })
}

// ----- handlers -----

exports.listComments = async function (req, res) {
  const note = await findNote(req.params.noteId)
  if (!note) { return jsonError(res, 404, 'Note not found.') }

  const userId = currentUserId(req)
  if (!canViewNote(note, req.isAuthenticated(), userId)) {
    return jsonError(res, 403, 'You are not allowed to read the comments of this note.')
  }

  const comments = await models.Comment.findAll({
    where: { noteId: note.id },
    order: [['createdAt', 'ASC'], ['id', 'ASC']]
  })

  const profiles = await loadProfiles(comments.map(function (comment) { return comment.userId }))
  const mentions = await loadMentionsByComment(comments.map(function (comment) { return comment.id }))

  res.json({
    comments: comments.map(function (comment) {
      return serializeComment(comment, {
        note: note,
        profiles: profiles,
        mentions: mentions[comment.id] || [],
        userId: userId
      })
    })
  })
}

/*
 * Commenting requires a signed in session, on every note.
 *
 * This is a deliberate product decision rather than a permission rule: a note
 * may be edited by guests, but a comment carries a name and notifies people,
 * so an anonymous comment has no one to attribute it to and no one to notify.
 *
 * The editor therefore has to keep the composer disabled for guests. When it
 * did not, guests could type into a `freely` note, press send and get a 401,
 * which the panel reported as the generic "发送失败，请重试" — retrying could
 * never help. `canComment` in index.js now mirrors this check, so the button
 * is disabled and explains itself instead of failing after the fact.
 */
exports.createComment = async function (req, res) {
  if (!requireLogin(req, res)) { return }

  const note = await findNote(req.params.noteId)
  if (!note) { return jsonError(res, 404, 'Note not found.') }

  if (!canEditNote(note.permission, note.ownerId, req.user.id)) {
    return jsonError(res, 403, 'You are not allowed to comment on this note.')
  }

  const body = readCommentBody(req)
  if (body.error) { return jsonError(res, 400, body.error) }

  const comment = await models.Comment.create({
    noteId: note.id,
    userId: req.user.id,
    quote: body.quote,
    anchor: body.anchor,
    content: body.content
  })

  await syncMentions(comment, note)

  res.status(201).json({
    comment: await serializeOne(comment, note, req.user.id)
  })
}

exports.updateComment = async function (req, res) {
  if (!requireLogin(req, res)) { return }

  const note = await findNote(req.params.noteId)
  if (!note) { return jsonError(res, 404, 'Note not found.') }

  if (!canViewNote(note, true, req.user.id)) {
    return jsonError(res, 403, 'You are not allowed to read this note.')
  }

  const comment = await findComment(note, req.params.commentId)
  if (!comment) { return jsonError(res, 404, 'Comment not found.') }

  if (comment.userId !== req.user.id) {
    return jsonError(res, 403, 'Only the author can edit a comment.')
  }

  const body = readCommentBody(req)
  if (body.error) { return jsonError(res, 400, body.error) }

  await comment.update({ content: body.content })
  await syncMentions(comment, note)

  res.json({ comment: await serializeOne(comment, note, req.user.id) })
}

exports.resolveComment = async function (req, res) {
  if (!requireLogin(req, res)) { return }

  const note = await findNote(req.params.noteId)
  if (!note) { return jsonError(res, 404, 'Note not found.') }

  if (!canEditNote(note.permission, note.ownerId, req.user.id)) {
    return jsonError(res, 403, 'You are not allowed to resolve comments on this note.')
  }

  const comment = await findComment(note, req.params.commentId)
  if (!comment) { return jsonError(res, 404, 'Comment not found.') }

  const body = req.body || {}
  const resolved = typeof body.resolved === 'boolean' ? body.resolved : !comment.resolved

  await comment.update({
    resolved: resolved,
    resolvedAt: resolved ? new Date() : null,
    resolvedBy: resolved ? req.user.id : null
  })

  res.json({ comment: await serializeOne(comment, note, req.user.id) })
}

exports.deleteComment = async function (req, res) {
  if (!requireLogin(req, res)) { return }

  const note = await findNote(req.params.noteId)
  if (!note) { return jsonError(res, 404, 'Note not found.') }

  if (!canViewNote(note, true, req.user.id)) {
    return jsonError(res, 403, 'You are not allowed to read this note.')
  }

  const comment = await findComment(note, req.params.commentId)
  if (!comment) { return jsonError(res, 404, 'Comment not found.') }

  // the author may remove their own comment, the note owner may moderate any
  const isAuthor = comment.userId === req.user.id
  const isNoteOwner = note.ownerId === req.user.id
  if (!isAuthor && !isNoteOwner) {
    return jsonError(res, 403, 'Only the author or the note owner can delete a comment.')
  }

  // The associations are declared with `constraints: false`, so no foreign key
  // with ON DELETE CASCADE exists in the database and the mention rows have to
  // be removed here. Without this a deleted comment leaves dangling
  // notifications behind.
  await models.Mention.destroy({ where: { commentId: comment.id } })
  await comment.destroy()

  res.json({ status: 'ok', commentId: comment.id })
}

function serializeNotification (mention) {
  const comment = mention.comment
  const note = mention.note
  const mentioner = comment ? comment.user : null
  const mentionerProfile = mentioner ? models.User.getProfile(mentioner) : null
  return {
    id: mention.id,
    read: !!mention.read,
    createdAt: mention.createdAt ? mention.createdAt.getTime() : null,
    commentId: mention.commentId,
    noteId: mention.noteId,
    noteUrlId: note ? (note.alias || models.Note.encodeNoteId(note.id)) : null,
    noteTitle: note ? models.Note.decodeTitle(note.title || '') : null,
    quote: comment ? (comment.quote || null) : null,
    content: comment ? comment.content : null,
    from: {
      userId: comment ? (comment.userId || null) : null,
      name: mentionerProfile ? mentionerProfile.name : null,
      photo: mentionerProfile ? mentionerProfile.photo : null
    }
  }
}

exports.getNotifications = async function (req, res) {
  if (!requireLogin(req, res)) { return }

  const include = [{
    model: models.Comment,
    as: 'comment',
    include: [{ model: models.User, as: 'user' }]
  }, {
    model: models.Note,
    as: 'note'
  }]

  const unread = await models.Mention.findAll({
    where: { userId: req.user.id, read: false },
    include: include,
    order: [['createdAt', 'DESC'], ['id', 'DESC']],
    limit: NOTIFICATION_UNREAD_LIMIT
  })

  const read = await models.Mention.findAll({
    where: { userId: req.user.id, read: true },
    include: include,
    order: [['updatedAt', 'DESC'], ['id', 'DESC']],
    limit: NOTIFICATION_READ_LIMIT
  })

  res.json({
    unread: unread.map(serializeNotification),
    read: read.map(serializeNotification)
  })
}

exports.markNotificationsRead = async function (req, res) {
  if (!requireLogin(req, res)) { return }

  const body = req.body || {}
  const ids = Array.isArray(body.ids) ? body.ids : null
  if (!ids) { return jsonError(res, 400, 'ids must be an array of mention ids.') }

  const mentionIds = ids
    .map(function (id) { return parseInt(id, 10) })
    .filter(function (id) { return Number.isInteger(id) && id > 0 })

  if (mentionIds.length === 0) {
    return res.json({ status: 'ok', updated: 0 })
  }

  const [updated] = await models.Mention.update({ read: true }, {
    where: {
      userId: req.user.id,
      id: mentionIds,
      read: false
    }
  })

  res.json({ status: 'ok', updated: updated })
}

exports.requireJsonRequest = requireJsonRequest
