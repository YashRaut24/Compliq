const mongoose = require("mongoose");
const { logger } = require("./services/logger");

async function connectDB() {
  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error("MONGODB_URI is not set");
  }

  await mongoose.connect(uri);
  logger.info({ database: mongoose.connection.name }, "db.connected");
}

module.exports = connectDB;