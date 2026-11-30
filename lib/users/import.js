'use strict'

/*
 * Provision accounts from a YAML file at container startup.
 *
 *   CMD_USERS_FILE=/codimd/users/users.yml node ./lib/users/import.js
 *
 * Existing accounts are left alone unless the file sets `updateExisting: true`,
 * in which case their password is replaced. Accounts are never deleted.
 */

const models = require('../models')
const logger = require('../logger')
const { readUsersFile } = require('./parse')

async function findUserByEmail (email) {
  return models.User.findOne({
    where: models.sequelize.where(
      models.sequelize.fn('LOWER', models.sequelize.col('email')),
      email
    )
  })
}

function finalHash (user) {
  if (user.passwordHash) { return Promise.resolve(user.passwordHash) }
  return models.User.hashPassword(user.password)
}

async function importUsers (filePath) {
  const parsed = readUsersFile(filePath)
  if (!parsed) {
    logger.info('users file not found at ' + filePath + ', skipping account import')
    return { missing: true, created: 0, updated: 0, skipped: 0 }
  }

  const counts = { missing: false, created: 0, updated: 0, skipped: 0 }
  for (const entry of parsed.users) {
    const hash = await finalHash(entry)
    const existing = await findUserByEmail(entry.email)

    if (!existing) {
      // create with an empty password so the beforeCreate hook does not hash
      // an already hashed value, then store the final hash directly
      const user = await models.User.create({ email: entry.email, password: null })
      await models.User.update({ password: hash }, { where: { id: user.id } })
      counts.created++
      logger.info('created user ' + entry.email)
      continue
    }

    if (parsed.updateExisting) {
      await models.User.update({ password: hash }, { where: { id: existing.id } })
      counts.updated++
      logger.info('updated password for ' + entry.email)
    } else {
      counts.skipped++
      logger.info('user ' + entry.email + ' exists, skipping (set updateExisting: true to replace the password)')
    }
  }
  return counts
}

async function main () {
  const filePath = process.argv[2] || process.env.CMD_USERS_FILE
  if (!filePath) {
    logger.info('CMD_USERS_FILE is not set, skipping account import')
    await models.sequelize.close()
    process.exit(0)
  }
  try {
    const counts = await importUsers(filePath)
    if (!counts.missing) {
      logger.info('user import finished: ' + counts.created + ' created, ' +
        counts.updated + ' updated, ' + counts.skipped + ' skipped')
    }
    await models.sequelize.close()
    process.exit(0)
  } catch (err) {
    logger.error('user import failed: ' + err.message)
    try { await models.sequelize.close() } catch (closeErr) { /* already closed */ }
    process.exit(1)
  }
}

if (require.main === module) {
  main()
}

module.exports = { importUsers }
