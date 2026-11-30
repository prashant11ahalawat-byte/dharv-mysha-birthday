const path = require('path');
const fs = require('fs');
const config = require('./config');

let dbInstance = null;
let adapter = null; // 'postgres', 'better-sqlite3', 'node:sqlite', or 'json-store'
let jsonStorePath = null;
let jsonMemoryCache = [];
let pgPool = null;

async function initDB() {
  // Option 1: Persistent PostgreSQL (if DATABASE_URL is provided, e.g. from Render Postgres)
  if (process.env.DATABASE_URL) {
    try {
      const { Pool } = require('pg');
      pgPool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
      });

      await pgPool.query(`
        CREATE TABLE IF NOT EXISTS rsvps (
          id SERIAL PRIMARY KEY,
          name VARCHAR(100) NOT NULL,
          attending INTEGER NOT NULL,
          adults INTEGER NOT NULL DEFAULT 0,
          kids INTEGER NOT NULL DEFAULT 0,
          total_guests INTEGER NOT NULL DEFAULT 0,
          phone VARCHAR(50) DEFAULT '',
          message TEXT DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL
        );
      `);

      adapter = 'postgres';
      console.log('✅ Connected to persistent PostgreSQL database!');
      return;
    } catch (pgErr) {
      console.error('⚠️ Failed to connect to PostgreSQL, falling back to local storage:', pgErr.message);
    }
  }

  const dbFile = path.resolve(__dirname, config.DB_PATH);
  jsonStorePath = path.resolve(__dirname, 'rsvps.json');

  // Option 2: better-sqlite3
  try {
    const Database = require('better-sqlite3');
    const db = new Database(dbFile);
    db.pragma('journal_mode = WAL');
    adapter = 'better-sqlite3';
    dbInstance = db;
  } catch (err1) {
    // Option 3: node:sqlite (Node 22.5+)
    try {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(dbFile);
      adapter = 'node:sqlite';
      dbInstance = db;
    } catch (err2) {
      // Option 4: Pure JSON Persistent Store
      adapter = 'json-store';
      if (fs.existsSync(jsonStorePath)) {
        try {
          const raw = fs.readFileSync(jsonStorePath, 'utf8');
          jsonMemoryCache = JSON.parse(raw) || [];
        } catch (e) {
          jsonMemoryCache = [];
        }
      } else {
        jsonMemoryCache = [];
        saveJSONStore();
      }
    }
  }

  // Setup SQL tables if using SQLite
  if (adapter === 'better-sqlite3' || adapter === 'node:sqlite') {
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS rsvps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        attending INTEGER NOT NULL,
        adults INTEGER NOT NULL DEFAULT 0,
        kids INTEGER NOT NULL DEFAULT 0,
        total_guests INTEGER NOT NULL DEFAULT 0,
        phone TEXT DEFAULT '',
        message TEXT DEFAULT '',
        created_at TEXT NOT NULL
      )
    `;
    dbInstance.exec(createTableSQL);
  }

  console.log(`✅ Database initialized using [${adapter}] storage engine.`);
}

function saveJSONStore() {
  try {
    fs.writeFileSync(jsonStorePath, JSON.stringify(jsonMemoryCache, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing to JSON store:', err);
  }
}

async function addRSVP({ name, attending, adults, kids, phone, message }) {
  if (!adapter) await initDB();

  const isAttending = attending ? 1 : 0;
  const adultsNum = isAttending ? Math.max(0, parseInt(adults, 10) || 0) : 0;
  const kidsNum = isAttending ? Math.max(0, parseInt(kids, 10) || 0) : 0;
  const totalGuests = isAttending ? (adultsNum + kidsNum) : 0;
  const now = new Date().toISOString();

  const cleanName = (name || '').trim();
  const cleanPhone = (phone || '').trim();
  const cleanMessage = (message || '').trim();

  if (adapter === 'postgres') {
    const res = await pgPool.query(`
      INSERT INTO rsvps (name, attending, adults, kids, total_guests, phone, message, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id, name, attending, adults, kids, total_guests, phone, message, created_at
    `, [cleanName, isAttending, adultsNum, kidsNum, totalGuests, cleanPhone, cleanMessage, now]);
    return res.rows[0];
  }

  if (adapter === 'better-sqlite3' || adapter === 'node:sqlite') {
    const stmt = dbInstance.prepare(`
      INSERT INTO rsvps (name, attending, adults, kids, total_guests, phone, message, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const info = stmt.run(cleanName, isAttending, adultsNum, kidsNum, totalGuests, cleanPhone, cleanMessage, now);
    return {
      id: info.lastInsertRowid,
      name: cleanName,
      attending: isAttending,
      adults: adultsNum,
      kids: kidsNum,
      total_guests: totalGuests,
      phone: cleanPhone,
      message: cleanMessage,
      created_at: now
    };
  }

  // json-store
  const nextId = jsonMemoryCache.length > 0
    ? Math.max(...jsonMemoryCache.map(r => r.id || 0)) + 1
    : 1;

  const newRecord = {
    id: nextId,
    name: cleanName,
    attending: isAttending,
    adults: adultsNum,
    kids: kidsNum,
    total_guests: totalGuests,
    phone: cleanPhone,
    message: cleanMessage,
    created_at: now
  };

  jsonMemoryCache.unshift(newRecord);
  saveJSONStore();
  return newRecord;
}

async function getAllRSVPs() {
  if (!adapter) await initDB();

  if (adapter === 'postgres') {
    const res = await pgPool.query(`
      SELECT id, name, attending, adults, kids, total_guests, phone, message, created_at
      FROM rsvps
      ORDER BY id DESC
    `);
    return res.rows;
  }

  if (adapter === 'better-sqlite3' || adapter === 'node:sqlite') {
    const stmt = dbInstance.prepare(`
      SELECT id, name, attending, adults, kids, total_guests, phone, message, created_at
      FROM rsvps
      ORDER BY id DESC
    `);
    return stmt.all();
  }

  return [...jsonMemoryCache];
}

async function getPublicWishes() {
  if (!adapter) await initDB();

  if (adapter === 'postgres') {
    const res = await pgPool.query(`
      SELECT name, message, created_at
      FROM rsvps
      WHERE message IS NOT NULL AND TRIM(message) != ''
      ORDER BY id DESC
      LIMIT 50
    `);
    return res.rows;
  }

  if (adapter === 'better-sqlite3' || adapter === 'node:sqlite') {
    const sql = `
      SELECT name, message, created_at
      FROM rsvps
      WHERE message IS NOT NULL AND TRIM(message) != ''
      ORDER BY id DESC
      LIMIT 50
    `;
    return dbInstance.prepare(sql).all();
  }

  return jsonMemoryCache
    .filter(r => r.message && r.message.trim().length > 0)
    .map(r => ({ name: r.name, message: r.message, created_at: r.created_at }))
    .slice(0, 50);
}

async function getSummaryMetrics() {
  if (!adapter) await initDB();

  if (adapter === 'postgres') {
    const res = await pgPool.query(`
      SELECT 
        COUNT(*) as total_responses,
        COALESCE(SUM(CASE WHEN attending = 1 THEN 1 ELSE 0 END), 0) as families_attending,
        COALESCE(SUM(CASE WHEN attending = 0 THEN 1 ELSE 0 END), 0) as cant_make_it,
        COALESCE(SUM(CASE WHEN attending = 1 THEN adults ELSE 0 END), 0) as total_adults,
        COALESCE(SUM(CASE WHEN attending = 1 THEN kids ELSE 0 END), 0) as total_kids,
        COALESCE(SUM(CASE WHEN attending = 1 THEN total_guests ELSE 0 END), 0) as total_guests
      FROM rsvps
    `);
    const row = res.rows[0] || {};
    return {
      total_responses: Number(row.total_responses) || 0,
      families_attending: Number(row.families_attending) || 0,
      cant_make_it: Number(row.cant_make_it) || 0,
      total_adults: Number(row.total_adults) || 0,
      total_kids: Number(row.total_kids) || 0,
      total_guests: Number(row.total_guests) || 0
    };
  }

  if (adapter === 'better-sqlite3' || adapter === 'node:sqlite') {
    const rows = dbInstance.prepare(`
      SELECT 
        COUNT(*) as total_responses,
        COALESCE(SUM(CASE WHEN attending = 1 THEN 1 ELSE 0 END), 0) as families_attending,
        COALESCE(SUM(CASE WHEN attending = 0 THEN 1 ELSE 0 END), 0) as cant_make_it,
        COALESCE(SUM(CASE WHEN attending = 1 THEN adults ELSE 0 END), 0) as total_adults,
        COALESCE(SUM(CASE WHEN attending = 1 THEN kids ELSE 0 END), 0) as total_kids,
        COALESCE(SUM(CASE WHEN attending = 1 THEN total_guests ELSE 0 END), 0) as total_guests
      FROM rsvps
    `).get();

    return {
      total_responses: Number(rows.total_responses) || 0,
      families_attending: Number(rows.families_attending) || 0,
      cant_make_it: Number(rows.cant_make_it) || 0,
      total_adults: Number(rows.total_adults) || 0,
      total_kids: Number(rows.total_kids) || 0,
      total_guests: Number(rows.total_guests) || 0
    };
  }

  const total_responses = jsonMemoryCache.length;
  let families_attending = 0;
  let cant_make_it = 0;
  let total_adults = 0;
  let total_kids = 0;
  let total_guests = 0;

  jsonMemoryCache.forEach(r => {
    if (r.attending === 1 || r.attending === true) {
      families_attending++;
      total_adults += (r.adults || 0);
      total_kids += (r.kids || 0);
      total_guests += (r.total_guests || 0);
    } else {
      cant_make_it++;
    }
  });

  return {
    total_responses,
    families_attending,
    cant_make_it,
    total_adults,
    total_kids,
    total_guests
  };
}

async function deleteRSVP(id) {
  if (!adapter) await initDB();

  const numId = parseInt(id, 10);
  if (!numId) return false;

  if (adapter === 'postgres') {
    const res = await pgPool.query(`DELETE FROM rsvps WHERE id = $1`, [numId]);
    return res.rowCount > 0;
  }

  if (adapter === 'better-sqlite3' || adapter === 'node:sqlite') {
    const stmt = dbInstance.prepare(`DELETE FROM rsvps WHERE id = ?`);
    const info = stmt.run(numId);
    return info.changes > 0;
  }

  const initialLen = jsonMemoryCache.length;
  jsonMemoryCache = jsonMemoryCache.filter(r => r.id !== numId);
  if (jsonMemoryCache.length !== initialLen) {
    saveJSONStore();
    return true;
  }
  return false;
}

module.exports = {
  initDB,
  addRSVP,
  getAllRSVPs,
  getPublicWishes,
  getSummaryMetrics,
  deleteRSVP
};
