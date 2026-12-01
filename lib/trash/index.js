'use strict'

const Sequelize = require('sequelize')
const moment = require('moment')
const models = require('../models')
const logger = require('../logger')

const Op = Sequelize.Op

function noteTitle (note) {
  const title = models.Note.decodeTitle(note.title || '')
  return title || null
}

function trashNote (note) {
  return {
    urlId: models.Note.encodeNoteId(note.id),
    title: noteTitle(note),
    // the raw Date stringifies to "Tue Dec 01 2026 ... (Coordinated Universal Time)"
    deletedAt: note.deletedAt ? moment(note.deletedAt).format('YYYY-MM-DD HH:mm') : ''
  }
}

exports.getTrash = async function (req, res) {
  /*
   * There is no `/login` route: signing in happens in a dialog on the landing
   * page. Redirecting there used to fall through to `GET /:noteId`, which
   * matched a note whose alias happened to be "login" and showed an empty
   * document instead. Render the page with a prompt so the address stays put
   * and the visitor is told what to do.
   */
  if (!req.isAuthenticated()) {
    return res.render('trash.ejs', {
      title: 'Trash',
      notes: [],
      csrfToken: req.csrfToken(),
      needsSignin: true
    })
  }
  let notes = []
  try {
    notes = await models.Note.findAll({
      where: {
        ownerId: req.user.id,
        deletedAt: { [Op.ne]: null }
      },
      paranoid: false,
      order: [['deletedAt', 'DESC']],
      limit: 200
    })
  } catch (err) {
    logger.error('failed to list deleted notes: ' + err)
  }
  res.render('trash.ejs', {
    title: 'Trash',
    notes: notes.map(trashNote),
    csrfToken: req.csrfToken()
  })
}

exports.restoreNote = async function (req, res) {
  if (!req.isAuthenticated()) {
    return res.status(403).send('Forbidden')
  }
  try {
    const noteId = await models.Note.parseNoteIdAsync(req.params.noteId)
    const restored = await models.Note.restore({
      where: { id: noteId, ownerId: req.user.id }
    })
    logger.info('restored note ' + noteId + ': ' + restored)
  } catch (err) {
    logger.error('failed to restore note: ' + err)
  }
  res.redirect(res.locals.serverURL + '/trash')
}

exports.deleteNotePermanently = async function (req, res) {
  if (!req.isAuthenticated()) {
    return res.status(403).send('Forbidden')
  }
  try {
    const noteId = await models.Note.parseNoteIdAsync(req.params.noteId)
    await models.Note.destroy({
      where: { id: noteId, ownerId: req.user.id },
      force: true
    })
  } catch (err) {
    logger.error('failed to delete note permanently: ' + err)
  }
  res.redirect(res.locals.serverURL + '/trash')
}
