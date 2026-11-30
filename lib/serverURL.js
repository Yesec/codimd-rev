'use strict'

const config = require('./config')

/*
 * URLs that are rendered into pages (asset links, note links, redirects) are
 * derived from the request instead of the configured domain. That way an
 * instance stays usable when it is opened through a different host name, a
 * LAN address or a port than the one in CMD_DOMAIN - the browser's CSP
 * "self" directive then matches the assets again.
 *
 * OAuth/SAML callbacks and other canonical URLs keep using config.serverURL,
 * because providers compare those against a pre-registered value.
 */

function firstHeaderValue (value) {
  if (!value) { return '' }
  return String(value).split(',')[0].trim()
}

function getRequestProtocol (req) {
  if (config.protocolUseSSL) { return 'https' }

  const forwarded = firstHeaderValue(req.get && req.get('x-forwarded-proto')).toLowerCase()
  if (forwarded === 'https' || forwarded === 'http') { return forwarded }

  return req.secure ? 'https' : 'http'
}

function getRequestHost (req) {
  const forwardedHost = firstHeaderValue(req.get && req.get('x-forwarded-host'))
  if (forwardedHost) { return forwardedHost }

  const host = firstHeaderValue(req.get && req.get('host'))
  if (host) { return host }

  return config.domain || 'localhost'
}

function getRequestOrigin (req) {
  if (!req || typeof req.get !== 'function') { return config.serverURL }
  return getRequestProtocol(req) + '://' + getRequestHost(req)
}

function getServerURL (req) {
  if (!req || typeof req.get !== 'function') { return config.serverURL }
  return getRequestOrigin(req) + (config.urlPath ? '/' + config.urlPath : '')
}

module.exports = { getServerURL, getRequestOrigin, getRequestHost, getRequestProtocol }
