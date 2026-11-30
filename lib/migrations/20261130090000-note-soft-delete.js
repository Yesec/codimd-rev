'use strict'

module.exports = {
  up: async function (queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('Notes')
    if (table.deletedAt) { return }
    return queryInterface.addColumn('Notes', 'deletedAt', {
      type: Sequelize.DATE,
      allowNull: true
    })
  },
  down: async function (queryInterface) {
    const table = await queryInterface.describeTable('Notes')
    if (!table.deletedAt) { return }
    return queryInterface.removeColumn('Notes', 'deletedAt')
  }
}
