'use strict'

/*
 * Password hashing based on Node.js built-in scrypt (crypto.scrypt).
 *
 * The stored format is byte-compatible with scrypt-kdf@2.x, which this module
 * replaces (scrypt-kdf has no longer maintained releases and pulled in an
 * unnecessary dependency chain):
 *
 *   offset  size  field
 *   0       6     ASCII "scrypt"
 *   6       1     format version (0)
 *   7       1     logN
 *   8       4     r, big-endian uint32
 *   12      4     p, big-endian uint32
 *   16      32    salt
 *   48      16    sha256(bytes 0..47) truncated to 16 bytes
 *   64      32    HMAC-SHA256(key = scrypt(passphrase, salt, 64)[32..63],
 *                             data = bytes 0..63)
 *
 * Users' `password` columns hold `Buffer#toString('hex')` of these 96 bytes,
 * so hashes created by scrypt-kdf keep verifying after the swap.
 */

const crypto = require('crypto')
const os = require('os')
const { promisify } = require('util')

const cryptoScrypt = promisify(crypto.scrypt)

const KEY_LENGTH = 96
const HEADER = 'scrypt'
const MAX_MEM = 2 ** 31 - 1

function checkPassphrase (passphrase) {
  if (typeof passphrase !== 'string' && !ArrayBuffer.isView(passphrase)) {
    throw new TypeError('Passphrase must be a string, TypedArray, or Buffer')
  }
}

function checkKey (key) {
  if (!(key instanceof Uint8Array)) {
    throw new TypeError('Key must be a Buffer')
  }
  if (key.length !== KEY_LENGTH) {
    throw new RangeError('Invalid key')
  }
}

function hmacKeyFor (passphrase, salt, logN, r, p) {
  return cryptoScrypt(passphrase, salt, 64, {
    N: 2 ** logN,
    r,
    p,
    maxmem: MAX_MEM
  })
}

/**
 * Derive a 96 byte key blob from a passphrase.
 *
 * @param {string|TypedArray|Buffer} passphrase
 * @param {{ logN: number, r?: number, p?: number }} params
 * @returns {Promise<Buffer>}
 */
async function kdf (passphrase, params) {
  checkPassphrase(passphrase)
  if (typeof params !== 'object' || params == null) {
    throw new TypeError('Params must be an object')
  }

  const logN = Math.round(params.logN)
  const r = Math.round(params.r === undefined ? 8 : params.r)
  const p = Math.round(params.p === undefined ? 1 : params.p)
  if (Number.isNaN(logN) || logN !== params.logN) {
    throw new RangeError(`Parameter logN must be an integer; received ${params.logN}`)
  }
  if (logN < 1 || logN > 30) {
    throw new RangeError(`Parameter logN must be between 1 and 30; received ${logN}`)
  }
  if (Number.isNaN(r) || r <= 0) {
    throw new RangeError(`Parameter r must be a positive integer; received ${params.r}`)
  }
  if (Number.isNaN(p) || p <= 0) {
    throw new RangeError(`Parameter p must be a positive integer; received ${params.p}`)
  }

  const buffer = Buffer.alloc(KEY_LENGTH)
  buffer.write(HEADER, 0, 6, 'ascii')
  buffer[6] = 0 // format version
  buffer[7] = logN
  buffer.writeUInt32BE(r, 8)
  buffer.writeUInt32BE(p, 12)

  const salt = crypto.randomBytes(32)
  salt.copy(buffer, 16)

  const checksum = crypto.createHash('sha256').update(buffer.subarray(0, 48)).digest().subarray(0, 16)
  checksum.copy(buffer, 48)

  const scryptKey = await hmacKeyFor(passphrase, buffer.subarray(16, 48), logN, r, p)
  const hmac = crypto.createHmac('sha256', scryptKey.subarray(32)).update(buffer.subarray(0, 64)).digest()
  hmac.copy(buffer, 64)

  return buffer
}

/**
 * Check whether a key blob was derived from a passphrase.
 *
 * @param {Buffer|Uint8Array} key
 * @param {string|TypedArray|Buffer} passphrase
 * @returns {Promise<boolean>}
 */
async function verify (key, passphrase) {
  checkKey(key)
  checkPassphrase(passphrase)

  const buffer = Buffer.from(key.buffer, key.byteOffset, key.byteLength)

  if (buffer.toString('ascii', 0, 6) !== HEADER) {
    return false
  }

  const checksum = crypto.createHash('sha256').update(buffer.subarray(0, 48)).digest().subarray(0, 16)
  const storedChecksum = buffer.subarray(48, 64)
  if (!crypto.timingSafeEqual(checksum, storedChecksum)) {
    return false
  }

  const logN = buffer[7]
  const r = buffer.readUInt32BE(8)
  const p = buffer.readUInt32BE(12)

  const scryptKey = await hmacKeyFor(passphrase, buffer.subarray(16, 48), logN, r, p)
  const hmac = crypto.createHmac('sha256', scryptKey.subarray(32)).update(buffer.subarray(0, 64)).digest()

  return crypto.timingSafeEqual(hmac, buffer.subarray(64, 96))
}

/**
 * Read the scrypt parameters out of a key blob.
 *
 * @param {Buffer|Uint8Array} key
 * @returns {{ logN: number, r: number, p: number }}
 */
function viewParams (key) {
  checkKey(key)
  const buffer = Buffer.from(key.buffer, key.byteOffset, key.byteLength)
  return {
    logN: buffer[7],
    r: buffer.readUInt32BE(8),
    p: buffer.readUInt32BE(12)
  }
}

/**
 * Pick scrypt parameters that take roughly `maxtime` seconds on this machine.
 * Same behaviour as scrypt-kdf's pickParams, so new hashes look like old ones.
 *
 * @param {number} maxtime seconds
 * @param {number} [maxmem] bytes
 * @param {number} [maxmemfrac]
 * @returns {{ logN: number, r: number, p: number }}
 */
function pickParams (maxtime, maxmem, maxmemfrac) {
  if (!maxmem) maxmem = os.totalmem()
  if (!maxmemfrac || maxmemfrac > 0.5) maxmemfrac = 0.5

  const physicalMemory = os.totalmem()
  const memlimit = Math.max(Math.min(physicalMemory * maxmemfrac, maxmem), 1024 * 1024)

  let i = 0
  const start = process.hrtime.bigint()
  while (Number(process.hrtime.bigint() - start) / 1e6 < 1) {
    crypto.scryptSync('', '', 64, { N: 128, r: 1, p: 1 })
    i += 512
  }
  const duration = Number(process.hrtime.bigint() - start) / 1e9
  const opps = i / duration

  const opslimit = Math.max(opps * maxtime, 2 ** 15)
  const r = 8

  let p
  let logN = 0
  if (opslimit < memlimit / 32) {
    p = 1
    const maxN = opslimit / (r * 4)
    while (1 << logN <= maxN / 2 && logN < 63) logN++
  } else {
    const maxN = memlimit / (r * 128)
    while (1 << logN <= maxN / 2 && logN < 63) logN++
    const maxrp = Math.min((opslimit / 4) / (1 << logN), 0x3fffffff)
    p = Math.round(maxrp / r)
  }

  return { logN, r, p }
}

module.exports = { kdf, verify, viewParams, pickParams }
