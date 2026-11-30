'use strict'

const fs = require('fs')
const path = require('path')
const Router = require('express').Router
const formidable = require('formidable')

const mime = require('mime-types')

const config = require('../config')
const logger = require('../logger')
const response = require('../response')

const imageRouter = module.exports = Router()

// Number of bytes needed to recognise every image format we accept.
const MAGIC_BYTES = 64

/**
 * Detect an image mime type from the file header.
 *
 * This replaces `read-chunk` + `image-type`: both are unmaintained (image-type
 * is ESM-only from v5 on) and the check only ever needed a handful of magic
 * numbers for the formats allowed by config.allowedUploadMimeTypes.
 *
 * @param {Buffer} buffer
 * @returns {string|null} mime type or null when the header is not recognised
 */
function detectImageMimeType (buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return 'image/png'
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }

  // GIF: "GIF87a" or "GIF89a"
  if (buffer.length >= 6 && buffer.toString('ascii', 0, 3) === 'GIF') {
    return 'image/gif'
  }

  // BMP: "BM"
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'image/bmp'
  }

  // TIFF: "II*\0" (little endian) or "MM\0*" (big endian)
  if (buffer.length >= 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))) {
    return 'image/tiff'
  }

  // WebP: "RIFF" .... "WEBP"
  if (buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp'
  }

  return null
}

function checkImageValid (filepath) {
  try {
    const buffer = Buffer.alloc(MAGIC_BYTES)
    const fd = fs.openSync(filepath, 'r')
    let bytesRead
    try {
      bytesRead = fs.readSync(fd, buffer, 0, MAGIC_BYTES, 0)
    } finally {
      fs.closeSync(fd)
    }

    const mimetypeFromBuf = detectImageMimeType(buffer.subarray(0, bytesRead))
    const mimeTypeFromExt = mime.lookup(path.extname(filepath))

    return mimetypeFromBuf && config.allowedUploadMimeTypes.includes(mimetypeFromBuf) &&
          mimeTypeFromExt && config.allowedUploadMimeTypes.includes(mimeTypeFromExt)
  } catch (err) {
    logger.error(err)
    return false
  }
}

// upload image
imageRouter.post('/uploadimage', function (req, res) {
  var form = new formidable.IncomingForm({
    keepExtensions: true
  })

  form.parse(req, function (err, fields, files) {
    var image = files.image
    // formidable v3 hands back a single File or an array of Files
    if (Array.isArray(image)) image = image[0]

    if (err || !image || !image.filepath) {
      response.errorForbidden(req, res)
    } else {
      if (config.debug) {
        logger.info('SERVER received uploadimage: ' + JSON.stringify(image))
      }

      if (!checkImageValid(image.filepath)) {
        return response.errorForbidden(req, res)
      }

      const uploadProvider = require('./' + config.imageUploadType)
      uploadProvider.uploadImage(image.filepath, function (err, url) {
        // remove temporary upload file, and ignore any error
        fs.unlink(image.filepath, () => {})
        if (err !== null) {
          logger.error(err)
          return res.status(500).end('upload image error')
        }
        res.send({
          link: url
        })
      }, req)
    }
  })
})
