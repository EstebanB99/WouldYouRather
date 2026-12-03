'use strict';

require('dotenv').config();

const path = require('node:path');
const express = require('express');
const mysql = require('mysql2/promise');

const required = ['TIDB_HOST', 'TIDB_USER', 'TIDB_PASSWORD', 'TIDB_DATABASE'];
const missing = required.filter(name => !process.env[name]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
}

const ssl = { minVersion: 'TLSv1.2' };
if (process.env.TIDB_SSL_CA) {
  ssl.ca = process.env.TIDB_SSL_CA.replace(/\\n/g, '\n');
}

const pool = mysql.createPool({
  host: process.env.TIDB_HOST,
  port: Number(process.env.TIDB_PORT || 4000),
  user: process.env.TIDB_USER,
  password: process.env.TIDB_PASSWORD,
  database: process.env.TIDB_DATABASE,
  ssl,
  timezone: 'Z',
  waitForConnections: true,
  connectionLimit: 10,
  maxIdle: 5,
  idleTimeout: 60000,
  enableKeepAlive: true
});

let sessionsHaveDayColumn = true;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

const asyncRoute = handler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

const utcDay = () => new Date().toISOString().slice(0, 10);
const utcNextDay = day => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000)
  .toISOString()
  .slice(0, 10);

app.get('/healthz', asyncRoute(async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
}));

app.get('/api/game', asyncRoute(async (req, res) => {
  const limit = req.query.limit === undefined ? 7 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return res.status(400).json({ error: 'limit must be an integer from 1 to 50.' });
  }

  const day = utcDay();
  const sessionDayFilter = sessionsHaveDayColumn
    ? { sql: 'day = ?', parameters: [day] }
    : {
      sql: 'submitted_at >= ? AND submitted_at < ?',
      parameters: [`${day} 00:00:00`, `${utcNextDay(day)} 00:00:00`]
    };
  const [rows] = await pool.execute(
    `SELECT q.id, q.option_a AS optionA, q.option_b AS optionB,
       (SELECT COUNT(*) FROM sessions WHERE ${sessionDayFilter.sql}) AS sessionsToday
     FROM questions q
     WHERE q.is_active = 1
     ORDER BY q.id
     LIMIT ${limit}`,
    sessionDayFilter.parameters
  );

  res.json({
    questions: rows.map(({ id, optionA, optionB }) => ({ id, optionA, optionB })),
    isFirst: rows.length > 0 && Number(rows[0].sessionsToday) === 0
  });
}));

app.get('/api/stats/:questionId', asyncRoute(async (req, res) => {
  const questionId = Number(req.params.questionId);
  if (!Number.isSafeInteger(questionId) || questionId < 1) {
    return res.status(400).json({ error: 'questionId must be a positive integer.' });
  }

  const [rows] = await pool.execute(
    `SELECT count_a AS a, count_b AS b
     FROM question_stats
     WHERE day = ? AND question_id = ?`,
    [utcDay(), questionId]
  );
  const stats = rows[0] || { a: 0, b: 0 };
  res.json({ a: Number(stats.a), b: Number(stats.b) });
}));

app.post('/api/sessions', asyncRoute(async (req, res) => {
  const { sessionId, answers } = req.body || {};
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9-]{1,36}$/.test(sessionId)) {
    return res.status(400).json({ error: 'sessionId must be a valid session identifier.' });
  }
  if (!Array.isArray(answers) || answers.length < 1 || answers.length > 50) {
    return res.status(400).json({ error: 'answers must contain between 1 and 50 choices.' });
  }

  const seen = new Set();
  for (const answer of answers) {
    if (!answer || !Number.isSafeInteger(answer.questionId) || answer.questionId < 1 ||
        (answer.choice !== 'a' && answer.choice !== 'b') || seen.has(answer.questionId)) {
      return res.status(400).json({ error: 'Each answer needs a unique questionId and choice a or b.' });
    }
    seen.add(answer.questionId);
  }

  const day = utcDay();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [sessionResult] = await connection.execute(
      sessionsHaveDayColumn
        ? 'INSERT IGNORE INTO sessions (id, day) VALUES (?, ?)'
        : 'INSERT IGNORE INTO sessions (id) VALUES (?)',
      sessionsHaveDayColumn ? [sessionId, day] : [sessionId]
    );

    if (sessionResult.affectedRows === 0) {
      await connection.commit();
      return res.json({ ok: true, duplicate: true });
    }

    const rowValues = answers.map(() => '(?, ?, ?, ?)').join(', ');
    const parameters = [];
    for (const answer of answers) {
      parameters.push(
        day,
        answer.questionId,
        answer.choice === 'a' ? 1 : 0,
        answer.choice === 'b' ? 1 : 0
      );
    }

    await connection.execute(
      `INSERT INTO question_stats (day, question_id, count_a, count_b)
       VALUES ${rowValues}
       ON DUPLICATE KEY UPDATE
         count_a = question_stats.count_a + VALUES(count_a),
         count_b = question_stats.count_b + VALUES(count_b)`,
      parameters
    );
    await connection.commit();
    res.json({ ok: true });
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error('Failed to roll back answer submission:', rollbackError);
    }
    throw error;
  } finally {
    connection.release();
  }
}));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'Would You Rather.html'));
});

app.get('/node_modules/lottie-web/build/player/lottie.min.js', (req, res) => {
  res.sendFile(require.resolve('lottie-web/build/player/lottie.min.js'));
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

app.use((error, req, res, next) => {
  console.error('Request failed:', error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: 'Internal server error.' });
});

const port = Number(process.env.PORT || 3000);
async function start() {
  const [questionColumns] = await pool.query('SHOW COLUMNS FROM questions');
  const questionColumnNames = new Set(questionColumns.map(column => column.Field));
  if (!['id', 'option_a', 'option_b', 'is_active'].every(name => questionColumnNames.has(name))) {
    throw new Error('questions must contain id, option_a, option_b, and is_active columns.');
  }

  const [statsColumns] = await pool.query('SHOW COLUMNS FROM question_stats');
  const statsColumnNames = new Set(statsColumns.map(column => column.Field));
  if (!['day', 'question_id', 'count_a', 'count_b'].every(name => statsColumnNames.has(name))) {
    throw new Error('question_stats must contain day, question_id, count_a, and count_b columns.');
  }

  const [sessionColumns] = await pool.query('SHOW COLUMNS FROM sessions');
  const columnNames = new Set(sessionColumns.map(column => column.Field));
  if (!columnNames.has('id') ||
      (!columnNames.has('day') && !columnNames.has('submitted_at'))) {
    throw new Error('sessions must contain id and either day or submitted_at columns.');
  }
  sessionsHaveDayColumn = columnNames.has('day');
  console.log(`Session dates use the ${sessionsHaveDayColumn ? 'day' : 'submitted_at'} column.`);
  await pool.query('SELECT 1');
  app.listen(port, () => console.log(`Would You Rather server listening on port ${port}`));
}

start().catch(async error => {
  console.error('Could not start the server:', error);
  await pool.end();
  process.exitCode = 1;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await pool.end();
    process.exit(0);
  });
}
