'use strict'

const { getRequestOrigin } = require('../serverURL')

module.exports = function (req, res, next) {
  if (req.method === 'GET' && req.path.substr(-1) === '/' && req.path.length > 1) {
    const queryString = req.url.slice(req.path.length)
    const urlPath = req.path.slice(0, -1)
    res.redirect(301, getRequestOrigin(req) + urlPath + queryString)
  } else {
    next()
  }
}
