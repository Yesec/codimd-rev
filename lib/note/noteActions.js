'use strict'

const fs = require('fs')
const shortId = require('../shortid')
const querystring = require('querystring')
const moment = require('moment')
const { Pandoc } = require('@hackmd/pandoc.js')
const { renderMarkdownToPdf } = require('./pdfExport')

const config = require('../config')
const { getServerURL } = require('../serverURL')
const logger = require('../logger')
const { Note, Revision, User } = require('../models')
const { errorInternalError, errorNotFound } = require('../response')

function actionPublish (req, res, note) {
  res.redirect(getServerURL(req) + '/s/' + (note.alias || note.shortid))
}

function actionSlide (req, res, note) {
  res.redirect(getServerURL(req) + '/p/' + (note.alias || note.shortid))
}

function actionDownload (req, res, note) {
  const body = note.content
  const title = Note.decodeTitle(note.title)
  const filename = encodeURIComponent(title)
  res.set({
    'Access-Control-Allow-Origin': '*', // allow CORS as API
    'Access-Control-Allow-Headers': 'Range',
    'Access-Control-Expose-Headers': 'Cache-Control, Content-Encoding, Content-Range',
    'Content-Type': 'text/markdown; charset=UTF-8',
    'Cache-Control': 'private',
    'Content-disposition': 'attachment; filename=' + filename + '.md',
    'X-Robots-Tag': 'noindex, nofollow' // prevent crawling
  })
  res.send(body)
}

function actionInfo (req, res, note) {
  const body = note.content
  const extracted = Note.extractMeta(body)
  const markdown = extracted.markdown
  const meta = Note.parseMeta(extracted.meta)
  const createtime = note.createdAt
  const updatetime = note.lastchangeAt
  const title = Note.decodeTitle(note.title)

  const data = {
    title: meta.title || title,
    description: meta.description || (markdown ? Note.generateDescription(markdown) : null),
    viewcount: note.viewcount,
    createtime: createtime,
    updatetime: updatetime
  }

  res.set({
    'Access-Control-Allow-Origin': '*', // allow CORS as API
    'Access-Control-Allow-Headers': 'Range',
    'Access-Control-Expose-Headers': 'Cache-Control, Content-Encoding, Content-Range',
    'Cache-Control': 'private', // only cache by client
    'X-Robots-Tag': 'noindex, nofollow' // prevent crawling
  })
  res.send(data)
}

function actionPDF (req, res, note) {
  const url = getServerURL(req)
  const body = note.content
  const extracted = Note.extractMeta(body)
  let content = extracted.markdown
  const title = Note.decodeTitle(note.title)

  if (!fs.existsSync(config.tmpPath)) {
    fs.mkdirSync(config.tmpPath, { recursive: true })
  }
  const pdfPath = config.tmpPath + '/' + Date.now() + '-' + shortId.generate() + '.pdf'
  content = content.replace(/\]\(\//g, '](' + url + '/')

  let pdfPromise
  try {
    pdfPromise = renderMarkdownToPdf(content, title || 'CodiMD-Rev', url, pdfPath)
  } catch (err) {
    logger.error('PDF export failed: ' + (err && err.stack ? err.stack : err))
    return errorInternalError(req, res)
  }

  pdfPromise.then(() => {
    if (!fs.existsSync(pdfPath)) {
      logger.error('PDF seems to not be generated as expected. File doesn\'t exist: ' + pdfPath)
      return errorInternalError(req, res)
    }
    const stream = fs.createReadStream(pdfPath)
    let filename = title || 'CodiMD-Rev'
    // Be careful of special characters
    filename = encodeURIComponent(filename)
    // Ideally this should strip them
    res.setHeader('Content-disposition', 'attachment; filename="' + filename + '.pdf"')
    res.setHeader('Cache-Control', 'private')
    res.setHeader('Content-Type', 'application/pdf; charset=UTF-8')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow') // prevent crawling
    stream.on('end', () => {
      stream.close()
      fs.unlink(pdfPath, () => {})
    })
    stream.on('error', (err) => {
      logger.error('PDF stream failed: ' + err.message)
      fs.unlink(pdfPath, () => {})
      if (!res.headersSent) { errorInternalError(req, res) }
    })
    stream.pipe(res)
  }).catch((err) => {
    logger.error('PDF export failed: ' + (err && err.stack ? err.stack : err))
    if (!res.headersSent) { errorInternalError(req, res) }
  })
}

const outputFormats = {
  asciidoc: 'text/plain',
  context: 'application/x-latex',
  epub: 'application/epub+zip',
  epub3: 'application/epub+zip',
  latex: 'application/x-latex',
  odt: 'application/vnd.oasis.opendocument.text',
  pdf: 'application/pdf',
  rst: 'text/plain',
  rtf: 'application/rtf',
  textile: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
}

async function actionPandoc (req, res, note) {
  var url = getServerURL(req)
  var body = note.content
  var extracted = Note.extractMeta(body)
  var content = extracted.markdown
  var title = Note.decodeTitle(note.title)

  if (!fs.existsSync(config.tmpPath)) {
    fs.mkdirSync(config.tmpPath)
  }
  const pandoc = new Pandoc()

  var path = config.tmpPath + '/' + Date.now()
  content = content.replace(/\]\(\//g, '](' + url + '/')

  const { exportType } = req.query
  if (typeof exportType !== 'string') {
    return res.sendStatus(400)
  }

  const contentType = outputFormats[exportType]
  if (!contentType) {
    return res.sendStatus(400)
  }

  try {
    // TODO: timeout rejection
    await pandoc.convertToFile(content, 'markdown', exportType, path, [
      '--metadata', `title=${title}`, '--sandbox'
    ])

    var stream = fs.createReadStream(path)
    var filename = title
    // Be careful of special characters
    filename = encodeURIComponent(filename)
    // Ideally this should strip them
    res.setHeader('Content-disposition', `attachment; filename="${filename}.${exportType}"`)
    res.setHeader('Cache-Control', 'private')
    res.setHeader('Content-Type', `${contentType}; charset=UTF-8`)
    res.setHeader('X-Robots-Tag', 'noindex, nofollow') // prevent crawling
    stream.pipe(res)
  } catch (err) {
    // TODO: handle error
    res.json({
      message: err.message
    })
  }
}

function actionGist (req, res, note) {
  const data = {
    client_id: config.github.clientID,
    redirect_uri: config.serverURL + '/auth/github/callback/' + Note.encodeNoteId(note.id) + '/gist',
    scope: 'gist',
    state: shortId.generate()
  }
  const query = querystring.stringify(data)
  res.redirect('https://github.com/login/oauth/authorize?' + query)
}

// revision authors are stored as user ids; resolve them to display names so the
// history list can label who changed a version
async function getAuthorProfiles (authorIds) {
  const profiles = {}
  if (!authorIds.length) { return profiles }
  try {
    const users = await User.findAll({
      where: { id: authorIds }
    })
    users.forEach(function (user) {
      const profile = User.getProfile(user)
      if (profile) {
        profiles[user.id] = {
          name: profile.name,
          photo: profile.photo
        }
      }
    })
  } catch (err) {
    logger.error('failed to load revision authors: ' + err)
  }
  return profiles
}

function actionRevision (req, res, note) {
  const actionId = req.params.actionId
  if (actionId) {
    const time = moment(parseInt(actionId))
    if (!time.isValid()) {
      return errorNotFound(req, res)
    }
    Revision.getPatchedNoteRevisionByTime(note, time, function (err, content) {
      if (err) {
        logger.error(err)
        return errorInternalError(req, res)
      }
      if (!content) {
        return errorNotFound(req, res)
      }
      res.set({
        'Access-Control-Allow-Origin': '*', // allow CORS as API
        'Access-Control-Allow-Headers': 'Range',
        'Access-Control-Expose-Headers': 'Cache-Control, Content-Encoding, Content-Range',
        'Cache-Control': 'private', // only cache by client
        'X-Robots-Tag': 'noindex, nofollow' // prevent crawling
      })
      res.send(content)
    })
  } else {
    Revision.getNoteRevisions(note, async function (err, data) {
      if (err) {
        logger.error(err)
        return errorInternalError(req, res)
      }
      const authorIds = []
      data.forEach(function (revision) {
        revision.authors.forEach(function (author) {
          if (authorIds.indexOf(author.userId) === -1) { authorIds.push(author.userId) }
        })
      })
      const profiles = await getAuthorProfiles(authorIds)
      data.forEach(function (revision) {
        revision.authors = revision.authors.map(function (author) {
          return {
            name: profiles[author.userId] ? profiles[author.userId].name : null,
            photo: profiles[author.userId] ? profiles[author.userId].photo : null
          }
        })
      })
      const result = {
        revision: data
      }
      res.set({
        'Access-Control-Allow-Origin': '*', // allow CORS as API
        'Access-Control-Allow-Headers': 'Range',
        'Access-Control-Expose-Headers': 'Cache-Control, Content-Encoding, Content-Range',
        'Cache-Control': 'private', // only cache by client
        'X-Robots-Tag': 'noindex, nofollow' // prevent crawling
      })
      res.send(result)
    })
  }
}

exports.actionPublish = actionPublish
exports.actionSlide = actionSlide
exports.actionDownload = actionDownload
exports.actionInfo = actionInfo
exports.actionPDF = actionPDF
exports.actionGist = actionGist
exports.actionPandoc = actionPandoc
exports.actionRevision = actionRevision
