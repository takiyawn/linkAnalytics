require('dotenv').config();
const express = require('express');
const { nanoid } = require('nanoid');
const { pool, redisClient, connectRedis } = require('./db');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// POST /api/shorten
// body: { url: "https://example.com/very/long/path", alias?: "custom-name" }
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

    // cache the mapping so redirects don't hit Postgres every time
    await redisClient.set(`link:${shortCode}`, url, { EX: 86400 }); // 24h cache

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

// GET /:shortCode - redirect + log click
app.get('/:shortCode', async (req, res) => {
  const { shortCode } = req.params;

  try {
    let originalUrl = await redisClient.get(`link:${shortCode}`);
    let linkId = null;

    if (originalUrl) {
      // cache hit - still need link id for logging, fetch lightweight
      const idResult = await pool.query('SELECT id FROM links WHERE short_code = $1 AND is_active = true', [shortCode]);
      if (idResult.rows.length === 0) return res.status(404).json({ error: 'Link not found' });
      linkId = idResult.rows[0].id;
    } else {
      // cache miss - go to Postgres, then repopulate cache
      const result = await pool.query(
        'SELECT id, original_url FROM links WHERE short_code = $1 AND is_active = true',
        [shortCode]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Link not found' });
      }
      originalUrl = result.rows[0].original_url;
      linkId = result.rows[0].id;
      await redisClient.set(`link:${shortCode}`, originalUrl, { EX: 86400 });
    }

    // redirect immediately, don't block on logging
    res.redirect(302, originalUrl);

    // log click asynchronously (fire and forget)
    const ua = req.headers['user-agent'] || '';
    const referrer = req.headers['referer'] || null;
    const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress;

    const deviceType = /mobile/i.test(ua) ? 'mobile' : /tablet/i.test(ua) ? 'tablet' : 'desktop';
    const browser = /chrome/i.test(ua) ? 'Chrome'
      : /firefox/i.test(ua) ? 'Firefox'
      : /safari/i.test(ua) ? 'Safari'
      : /edge/i.test(ua) ? 'Edge'
      : 'Other';

    pool.query(
      `INSERT INTO clicks (link_id, ip_address, device_type, browser, referrer)
       VALUES ($1, $2, $3, $4, $5)`,
      [linkId, ip, deviceType, browser, referrer]
    ).catch((err) => console.error('Click logging failed:', err));

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.listen(PORT, async () => {
  await connectRedis();
  console.log(`Server running on ${BASE_URL}`);
});