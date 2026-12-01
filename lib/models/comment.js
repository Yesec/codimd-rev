'use strict'
// external modules
var Sequelize = require('sequelize')

module.exports = function (sequelize, DataTypes) {
  var Comment = sequelize.define('Comment', {
    id: {
      type: Sequelize.INTEGER,
      primaryKey: true,
      autoIncrement: true
    },
    noteId: {
      type: DataTypes.UUID,
      allowNull: false
    },
    // null for comments written before the author logged in / was removed
    userId: {
      type: DataTypes.UUID,
      allowNull: true
    },
    // the annotated passage, null for a document level comment
    quote: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    // JSON string: { "from": 12, "to": 30, "context": "..." }
    // offsets are character offsets into Notes.content, not line numbers
    anchor: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    // plain text, markdown is not rendered
    content: {
      type: DataTypes.TEXT,
      allowNull: false
    },
    resolved: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false
    },
    resolvedAt: {
      type: DataTypes.DATE,
      allowNull: true
    },
    resolvedBy: {
      type: DataTypes.UUID,
      allowNull: true
    }
  }, {
    indexes: [
      {
        fields: ['noteId', 'createdAt']
      },
      {
        fields: ['noteId', 'resolved']
      }
    ]
  })

  Comment.associate = function (models) {
    Comment.belongsTo(models.Note, {
      foreignKey: 'noteId',
      as: 'note',
      constraints: false,
      onDelete: 'CASCADE',
      hooks: true
    })
    Comment.belongsTo(models.User, {
      foreignKey: 'userId',
      as: 'user',
      constraints: false,
      onDelete: 'CASCADE',
      hooks: true
    })
  }

  return Comment
}
