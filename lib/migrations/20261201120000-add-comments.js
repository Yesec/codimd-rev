'use strict'

/*
 * Comments and Mentions.
 *
 * `app.js` runs `sequelize.sync()` on startup, so on an existing installation
 * both tables usually exist before this migration runs. Every step here is
 * therefore guarded through `describeTable` / `showIndex`: a table that is
 * already there is not created again, a column that is already there is not
 * added again, and an index that is already there is skipped.
 *
 * The index names are the ones Sequelize derives for the model definitions in
 * lib/models/comment.js and lib/models/mention.js, so the guards also cover
 * indexes that `sync()` created.
 */

const COMMENTS_TABLE = 'Comments'
const MENTIONS_TABLE = 'Mentions'

const COMMENTS_INDEXES = [
  { name: 'comments_note_id_created_at', fields: ['noteId', 'createdAt'] },
  { name: 'comments_note_id_resolved', fields: ['noteId', 'resolved'] }
]

const MENTIONS_INDEXES = [
  { name: 'mentions_user_id_read', fields: ['userId', 'read'] },
  { name: 'mentions_comment_id', fields: ['commentId'] }
]

// returns the column map, or null when the table does not exist
async function describeOrNull (queryInterface, tableName) {
  try {
    return await queryInterface.describeTable(tableName)
  } catch (err) {
    return null
  }
}

async function addIndexIfMissing (queryInterface, tableName, indexName, fields) {
  let indexes = []
  try {
    indexes = await queryInterface.showIndex(tableName)
  } catch (err) {
    indexes = []
  }
  const exists = indexes.some(function (index) {
    return index.name === indexName
  })
  if (exists) { return }
  await queryInterface.addIndex(tableName, fields, { name: indexName })
}

async function addColumnIfMissing (queryInterface, tableName, columnName, definition) {
  const columns = await describeOrNull(queryInterface, tableName)
  // no table means nothing was created yet, the createTable step owns the columns
  if (!columns || columns[columnName]) { return }
  await queryInterface.addColumn(tableName, columnName, definition)
}

module.exports = {
  up: async function (queryInterface, Sequelize) {
    if (!(await describeOrNull(queryInterface, COMMENTS_TABLE))) {
      await queryInterface.createTable(COMMENTS_TABLE, {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false
        },
        noteId: {
          type: Sequelize.UUID,
          allowNull: false
        },
        userId: {
          type: Sequelize.UUID,
          allowNull: true
        },
        quote: {
          type: Sequelize.TEXT,
          allowNull: true
        },
        anchor: {
          type: Sequelize.TEXT,
          allowNull: true
        },
        content: {
          type: Sequelize.TEXT,
          allowNull: false
        },
        resolved: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: false
        },
        resolvedAt: {
          type: Sequelize.DATE,
          allowNull: true
        },
        resolvedBy: {
          type: Sequelize.UUID,
          allowNull: true
        },
        createdAt: {
          type: Sequelize.DATE,
          allowNull: false
        },
        updatedAt: {
          type: Sequelize.DATE,
          allowNull: false
        }
      })
    } else {
      // a table created by an older build may miss one of the columns
      await addColumnIfMissing(queryInterface, COMMENTS_TABLE, 'quote', Sequelize.TEXT)
      await addColumnIfMissing(queryInterface, COMMENTS_TABLE, 'anchor', Sequelize.TEXT)
      await addColumnIfMissing(queryInterface, COMMENTS_TABLE, 'resolved', {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false
      })
      await addColumnIfMissing(queryInterface, COMMENTS_TABLE, 'resolvedAt', Sequelize.DATE)
      await addColumnIfMissing(queryInterface, COMMENTS_TABLE, 'resolvedBy', Sequelize.UUID)
    }

    for (const index of COMMENTS_INDEXES) {
      await addIndexIfMissing(queryInterface, COMMENTS_TABLE, index.name, index.fields)
    }

    if (!(await describeOrNull(queryInterface, MENTIONS_TABLE))) {
      await queryInterface.createTable(MENTIONS_TABLE, {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false
        },
        commentId: {
          type: Sequelize.INTEGER,
          allowNull: false
        },
        noteId: {
          type: Sequelize.UUID,
          allowNull: false
        },
        userId: {
          type: Sequelize.UUID,
          allowNull: false
        },
        read: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: false
        },
        createdAt: {
          type: Sequelize.DATE,
          allowNull: false
        },
        updatedAt: {
          type: Sequelize.DATE,
          allowNull: false
        }
      })
    }

    for (const index of MENTIONS_INDEXES) {
      await addIndexIfMissing(queryInterface, MENTIONS_TABLE, index.name, index.fields)
    }
  },

  down: async function (queryInterface) {
    // drops in reverse dependency order; both are guarded so a repeated or
    // partial run does not fail on a missing table
    if (await describeOrNull(queryInterface, MENTIONS_TABLE)) {
      await queryInterface.dropTable(MENTIONS_TABLE)
    }
    if (await describeOrNull(queryInterface, COMMENTS_TABLE)) {
      await queryInterface.dropTable(COMMENTS_TABLE)
    }
  }
}
