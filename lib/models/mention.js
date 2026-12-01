'use strict'
// external modules
var Sequelize = require('sequelize')

module.exports = function (sequelize, DataTypes) {
  var Mention = sequelize.define('Mention', {
    id: {
      type: Sequelize.INTEGER,
      primaryKey: true,
      autoIncrement: true
    },
    commentId: {
      type: Sequelize.INTEGER,
      allowNull: false
    },
    noteId: {
      type: DataTypes.UUID,
      allowNull: false
    },
    // the user that was mentioned
    userId: {
      type: DataTypes.UUID,
      allowNull: false
    },
    read: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false
    }
  }, {
    indexes: [
      {
        fields: ['userId', 'read']
      },
      {
        fields: ['commentId']
      }
    ]
  })

  Mention.associate = function (models) {
    Mention.belongsTo(models.Comment, {
      foreignKey: 'commentId',
      as: 'comment',
      constraints: false,
      onDelete: 'CASCADE',
      hooks: true
    })
    Mention.belongsTo(models.User, {
      foreignKey: 'userId',
      as: 'user',
      constraints: false,
      onDelete: 'CASCADE',
      hooks: true
    })
    Mention.belongsTo(models.Note, {
      foreignKey: 'noteId',
      as: 'note',
      constraints: false,
      onDelete: 'CASCADE',
      hooks: true
    })
  }

  return Mention
}
