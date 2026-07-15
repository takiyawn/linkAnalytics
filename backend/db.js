require('dotenv').config();
const { Pool } = require('pg');
const { createClient } = require('redis');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const redisClient = createClient({ url: process.env.REDIS_URL });
redisClient.on('error', (err) => console.error('Redis error:', err));

async function connectRedis() {
  if (!redisClient.isOpen) {
    await redisClient.connect();
  }
}

module.exports = { pool, redisClient, connectRedis };

//sets up postgres and redis connections
//once, and in one place
//so index.js can import them
//instead of reconnecting everytime