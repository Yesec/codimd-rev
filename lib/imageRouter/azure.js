'use strict'
const path = require('path')

const config = require('../config')
const logger = require('../logger')

const { BlobServiceClient } = require('@azure/storage-blob')

exports.uploadImage = function (imagePath, callback) {
  if (!imagePath || typeof imagePath !== 'string') {
    callback(new Error('Image path is missing or wrong'), null)
    return
  }

  if (!callback || typeof callback !== 'function') {
    logger.error('Callback has to be a function')
    return
  }

  let blobClient
  try {
    const serviceClient = BlobServiceClient.fromConnectionString(config.azure.connectionString)
    const containerClient = serviceClient.getContainerClient(config.azure.container)
    const blockBlobClient = containerClient.getBlockBlobClient(path.basename(imagePath))
    blobClient = { containerClient, blockBlobClient }
  } catch (err) {
    callback(new Error(err.message), null)
    return
  }

  blobClient.containerClient.createIfNotExists({ access: 'blob' }).then(function () {
    return blobClient.blockBlobClient.uploadFile(imagePath)
  }).then(function () {
    callback(null, blobClient.blockBlobClient.url)
  }).catch(function (err) {
    callback(new Error(err.message), null)
  })
}
