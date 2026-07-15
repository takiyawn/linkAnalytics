require('dotenv').config();
const express = require('express');
const { nanoid } = require('nanoid');
const { pool, redisClient, connectRedis } = require('./db');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

app.post('/api/shorten', async (req, res) => {
  const { url, alias } = req.body;

  if (!url || !/^https?:\/\//.test(url)) {
    return res.status(400).json({ error: 'Valid url (with http:// or https://) is required' });
  }

  try {
    if (alias) {
      const existing = await pool.query('SELECT id FROM links WHERE custom_alias = $1', [alias]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Alias already taken' });
      }
    }

    const shortCode = alias || nanoid(7);

    const result = await pool.query(
      `INSERT INTO links (short_code, original_url, custom_alias)
       VALUES ($1, $2, $3)
       RETURNING id, short_code, original_url, created_at`,
      [shortCode, url, alias || null]
    );

    const link = result.rows[0];

    await redisClient.set(`link:${shortCode}`, url, { EX: 86400 });

    res.status(201).json({
      short_url: `${BASE_URL}/${link.short_code}`,
      short_code: link.short_code,
      original_url: link.original_url,
      created_at: link.created_at,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.listen(PORT, async () => {
  await connectRedis();
  console.log(`Server running on ${BASE_URL}`);
});

//server