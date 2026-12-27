const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { pool, initDb, hashPassword, computeScores, getPassThreshold, recalcAllApplicants } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure Postgres schema & seed are initialized on API requests
app.use('/api', async (req, res, next) => {
  try {
    await initDb();
    next();
  } catch (err) {
    console.error('Database init error:', err);
    res.status(500).json({ error: err.message || 'Database connection failed' });
  }
});

// --- SSE Realtime Clients (works on persistent servers; Vercel stays connected briefly or polls) ---
const sseClients = new Set();

function broadcast(event, payload = {}) {
  const data = `event: ${event}\ndata: ${JSON.stringify({ ...payload, ts: Date.now() })}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

// --- Auth Helpers ---
function extractToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  if (req.query.token) return String(req.query.token).trim();
  return '';
}

async function getSessionUser(token) {
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.role, u.display_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = $1`,
    [token]
  );
  return rows[0] || null;
}

async function requireAdmin(req, res, next) {
  try {
    const token = extractToken(req);
    const user = await getSessionUser(token);
    if (!user || user.role !== 'admin') {
      return res.status(401).json({ error: 'Unauthorized. Please sign in as admin.' });
    }
    req.user = user;
    next();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// --- Health Check ---
app.get('/api/health', async (req, res) => {
  try {
    const [u, a, q] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS c FROM users'),
      pool.query('SELECT COUNT(*)::int AS c FROM applicants'),
      pool.query('SELECT COUNT(*)::int AS c FROM questions')
    ]);
    res.json({
      ok: true,
      db: 'connected',
      users: u.rows[0].c,
      applicants: a.rows[0].c,
      questions: q.rows[0].c
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Auth Routes ---
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const { rows } = await pool.query(
      'SELECT id, email, password_hash, role, display_name FROM users WHERE LOWER(email) = LOWER($1)',
      [String(email).trim()]
    );
    const user = rows[0];
    if (!user || user.password_hash !== hashPassword(String(password))) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    const token = crypto.randomBytes(24).toString('hex');
    await pool.query('INSERT INTO sessions (token, user_id) VALUES ($1, $2)', [token, user.id]);
    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        display_name: user.display_name || user.email.split('@')[0]
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const token = extractToken(req);
    if (token) await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const user = await getSessionUser(extractToken(req));
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    res.json({ user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Live Presence & Figma-style Cursors (Postgres-backed for Vercel serverless) ---
app.post('/api/presence', requireAdmin, async (req, res) => {
  try {
    const { client_id, name, color, x, y, active_tab, editing_cell } = req.body || {};
    if (!client_id) return res.status(400).json({ error: 'client_id required' });

    await pool.query(
      `INSERT INTO presence (client_id, name, color, x, y, active_tab, editing_cell, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (client_id) DO UPDATE SET
         name = EXCLUDED.name,
         color = EXCLUDED.color,
         x = EXCLUDED.x,
         y = EXCLUDED.y,
         active_tab = EXCLUDED.active_tab,
         editing_cell = EXCLUDED.editing_cell,
         updated_at = NOW()`,
      [
        String(client_id).slice(0, 64),
        String(name || 'Interviewer').slice(0, 40),
        String(color || '#8b5cf6').slice(0, 20),
        Number.isFinite(Number(x)) ? Number(x) : 0,
        Number.isFinite(Number(y)) ? Number(y) : 0,
        String(active_tab || 'core').slice(0, 20),
        String(editing_cell || '').slice(0, 64)
      ]
    );

    await pool.query("DELETE FROM presence WHERE updated_at < NOW() - INTERVAL '30 seconds'");
    const { rows } = await pool.query(
      `SELECT client_id, name, color, x, y, active_tab, editing_cell
       FROM presence
       WHERE updated_at >= NOW() - INTERVAL '12 seconds'
       ORDER BY updated_at DESC`
    );
    res.json({ peers: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Realtime SSE Stream ---
app.get('/api/events', requireAdmin, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, clients: sseClients.size + 1 })}\n\n`);
  sseClients.add(res);

  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { clearInterval(heartbeat); sseClients.delete(res); }
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  });
});

// --- Summary Stats ---
app.get('/api/stats', requireAdmin, async (req, res) => {
  try {
    const threshold = await getPassThreshold();
    const { rows } = await pool.query('SELECT category, result, final_score FROM applicants');
    const stats = {
      threshold,
      total: rows.length,
      passed: rows.filter(r => r.result === 'Passed').length,
      failed: rows.filter(r => r.result === 'Failed').length,
      byCategory: {
        core: { total: 0, passed: 0, failed: 0, avg: 0 },
        officer: { total: 0, passed: 0, failed: 0, avg: 0 },
        pulse: { total: 0, passed: 0, failed: 0, avg: 0 }
      }
    };
    for (const cat of ['core', 'officer', 'pulse']) {
      const catRows = rows.filter(r => r.category === cat);
      stats.byCategory[cat].total = catRows.length;
      stats.byCategory[cat].passed = catRows.filter(r => r.result === 'Passed').length;
      stats.byCategory[cat].failed = catRows.filter(r => r.result === 'Failed').length;
      stats.byCategory[cat].avg = catRows.length
        ? Math.round((catRows.reduce((s, r) => s + (Number(r.final_score) || 0), 0) / catRows.length) * 100) / 100
        : 0;
    }
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Settings ---
app.put('/api/settings/threshold', requireAdmin, async (req, res) => {
  try {
    const n = Number(req.body?.threshold);
    if (Number.isNaN(n) || n < 0 || n > 120) {
      return res.status(400).json({ error: 'Threshold must be between 0 and 120.' });
    }
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ('pass_threshold', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [String(n)]
    );
    await recalcAllApplicants();
    broadcast('update', { type: 'settings', threshold: n });
    res.json({ threshold: n });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Applicants CRUD ---
app.get('/api/applicants', requireAdmin, async (req, res) => {
  try {
    const { category, search, result } = req.query;
    let sql = 'SELECT * FROM applicants WHERE 1=1';
    const params = [];

    if (category && ['core', 'officer', 'pulse'].includes(category)) {
      params.push(category);
      sql += ` AND category = $${params.length}`;
    }
    if (result && ['Passed', 'Failed'].includes(result)) {
      params.push(result);
      sql += ` AND result = $${params.length}`;
    }
    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      const idx = params.length;
      sql += ` AND (LOWER(name) LIKE $${idx} OR LOWER(email) LIKE $${idx} OR LOWER(role_applied) LIKE $${idx} OR LOWER(remarks) LIKE $${idx})`;
    }

    sql += ' ORDER BY id ASC';
    const { rows } = await pool.query(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/applicants', requireAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    const category = body.category;
    if (!['core', 'officer', 'pulse'].includes(category)) {
      return res.status(400).json({ error: 'Invalid category. Must be core, officer, or pulse.' });
    }
    const name = String(body.name || '').trim();
    if (!name) {
      return res.status(400).json({ error: 'Applicant name is required.' });
    }

    const threshold = await getPassThreshold();
    const c = computeScores({ ...body, category }, threshold);

    const { rows } = await pool.query(
      `INSERT INTO applicants (
        category, name, email, role_applied,
        resume_i1, advocacy_i1, portfolio_i1, bonus_i1, interviewer_i1, total_i1,
        resume_i2, advocacy_i2, portfolio_i2, bonus_i2, interviewer_i2, total_i2,
        final_score, result, remarks
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      RETURNING *`,
      [
        category, name,
        String(body.email || '').trim(),
        String(body.role_applied || (category === 'pulse' ? 'Pulse' : '')).trim(),
        c.resume_i1, c.advocacy_i1, c.portfolio_i1, c.bonus_i1, c.interviewer_i1, c.total_i1,
        c.resume_i2, c.advocacy_i2, c.portfolio_i2, c.bonus_i2, c.interviewer_i2, c.total_i2,
        c.final_score, c.result,
        String(body.remarks || '').trim()
      ]
    );

    broadcast('update', { type: 'applicants', category });
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error('POST /api/applicants error:', err);
    res.status(500).json({ error: err.message || 'Database error while adding applicant.' });
  }
});

app.post('/api/applicants/:id/duplicate', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { rows: found } = await pool.query('SELECT * FROM applicants WHERE id = $1', [id]);
    const existing = found[0];
    if (!existing) return res.status(404).json({ error: 'Applicant not found.' });

    const { rows } = await pool.query(
      `INSERT INTO applicants (
        category, name, email, role_applied,
        resume_i1, advocacy_i1, portfolio_i1, bonus_i1, interviewer_i1, total_i1,
        resume_i2, advocacy_i2, portfolio_i2, bonus_i2, interviewer_i2, total_i2,
        final_score, result, remarks
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      RETURNING *`,
      [
        existing.category, `${existing.name} (Copy)`, existing.email, existing.role_applied,
        existing.resume_i1, existing.advocacy_i1, existing.portfolio_i1, existing.bonus_i1, existing.interviewer_i1, existing.total_i1,
        existing.resume_i2, existing.advocacy_i2, existing.portfolio_i2, existing.bonus_i2, existing.interviewer_i2, existing.total_i2,
        existing.final_score, existing.result, existing.remarks
      ]
    );
    broadcast('update', { type: 'applicants', category: existing.category });
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/applicants/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { rows: found } = await pool.query('SELECT * FROM applicants WHERE id = $1', [id]);
    const existing = found[0];
    if (!existing) return res.status(404).json({ error: 'Applicant not found.' });

    const body = req.body || {};
    const merged = {
      category: existing.category,
      name: body.name !== undefined ? String(body.name).trim() : existing.name,
      email: body.email !== undefined ? String(body.email).trim() : existing.email,
      role_applied: body.role_applied !== undefined ? String(body.role_applied).trim() : existing.role_applied,
      resume_i1: body.resume_i1 !== undefined ? body.resume_i1 : existing.resume_i1,
      advocacy_i1: body.advocacy_i1 !== undefined ? body.advocacy_i1 : existing.advocacy_i1,
      portfolio_i1: body.portfolio_i1 !== undefined ? body.portfolio_i1 : existing.portfolio_i1,
      bonus_i1: body.bonus_i1 !== undefined ? body.bonus_i1 : existing.bonus_i1,
      interviewer_i1: body.interviewer_i1 !== undefined ? body.interviewer_i1 : existing.interviewer_i1,
      resume_i2: body.resume_i2 !== undefined ? body.resume_i2 : existing.resume_i2,
      advocacy_i2: body.advocacy_i2 !== undefined ? body.advocacy_i2 : existing.advocacy_i2,
      portfolio_i2: body.portfolio_i2 !== undefined ? body.portfolio_i2 : existing.portfolio_i2,
      bonus_i2: body.bonus_i2 !== undefined ? body.bonus_i2 : existing.bonus_i2,
      interviewer_i2: body.interviewer_i2 !== undefined ? body.interviewer_i2 : existing.interviewer_i2,
      remarks: body.remarks !== undefined ? String(body.remarks).trim() : existing.remarks
    };

    if (!merged.name) return res.status(400).json({ error: 'Applicant name cannot be empty.' });

    const threshold = await getPassThreshold();
    const c = computeScores(merged, threshold);

    const { rows } = await pool.query(
      `UPDATE applicants SET
        name=$1, email=$2, role_applied=$3,
        resume_i1=$4, advocacy_i1=$5, portfolio_i1=$6, bonus_i1=$7, interviewer_i1=$8, total_i1=$9,
        resume_i2=$10, advocacy_i2=$11, portfolio_i2=$12, bonus_i2=$13, interviewer_i2=$14, total_i2=$15,
        final_score=$16, result=$17, remarks=$18, updated_at=NOW()
      WHERE id=$19 RETURNING *`,
      [
        merged.name, merged.email, merged.role_applied,
        c.resume_i1, c.advocacy_i1, c.portfolio_i1, c.bonus_i1, c.interviewer_i1, c.total_i1,
        c.resume_i2, c.advocacy_i2, c.portfolio_i2, c.bonus_i2, c.interviewer_i2, c.total_i2,
        c.final_score, c.result, merged.remarks, id
      ]
    );

    broadcast('update', { type: 'applicants', category: existing.category });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/applicants/clear-scores/:category', requireAdmin, async (req, res) => {
  try {
    const cat = req.params.category;
    if (!['core', 'officer', 'pulse'].includes(cat)) return res.status(400).json({ error: 'Invalid category.' });
    await pool.query(
      `UPDATE applicants SET
        resume_i1=NULL, advocacy_i1=NULL, portfolio_i1=NULL, bonus_i1=NULL, interviewer_i1=NULL, total_i1=0,
        resume_i2=NULL, advocacy_i2=NULL, portfolio_i2=NULL, bonus_i2=NULL, interviewer_i2=NULL, total_i2=0,
        final_score=0, result='Failed', updated_at=NOW()
      WHERE category=$1`,
      [cat]
    );
    broadcast('update', { type: 'applicants', category: cat });
    res.json({ cleared: true, category: cat });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/applicants/clear-all/:category', requireAdmin, async (req, res) => {
  try {
    const cat = req.params.category;
    if (!['core', 'officer', 'pulse'].includes(cat)) return res.status(400).json({ error: 'Invalid category.' });
    const info = await pool.query('DELETE FROM applicants WHERE category = $1', [cat]);
    broadcast('update', { type: 'applicants', category: cat });
    res.json({ deleted: info.rowCount, category: cat });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/applicants/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { rows } = await pool.query('DELETE FROM applicants WHERE id = $1 RETURNING category', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Applicant not found.' });
    broadcast('update', { type: 'applicants', category: rows[0].category });
    res.json({ deleted: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- CSV Export ---
app.get('/api/export/:category', requireAdmin, async (req, res) => {
  try {
    const cat = req.params.category;
    if (!['core', 'officer', 'pulse'].includes(cat)) return res.status(400).json({ error: 'Invalid category.' });
    const { rows } = await pool.query('SELECT * FROM applicants WHERE category = $1 ORDER BY id ASC', [cat]);

    const esc = v => {
      const s = v === null || v === undefined ? '' : String(v);
      return (s.includes(',') || s.includes('"') || s.includes('\n')) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    let headers = [];
    let lines = [];
    if (cat === 'core') {
      headers = ['Name', 'TSU Email', 'Team Applied', 'Resume I1 (30%)', 'Port/Proj I1 (50%)', 'Bonus I1 (20%)', 'Interviewer 1 (20%)', 'Total I1', 'Resume I2 (30%)', 'Port/Proj I2 (50%)', 'Bonus I2 (20%)', 'Interviewer 2 (20%)', 'Total I2', 'Final', 'Results', 'Remarks'];
      lines = rows.map(r => [r.name, r.email, r.role_applied, r.resume_i1, r.portfolio_i1, r.bonus_i1, r.interviewer_i1, r.total_i1, r.resume_i2, r.portfolio_i2, r.bonus_i2, r.interviewer_i2, r.total_i2, r.final_score, r.result, r.remarks]);
    } else if (cat === 'officer') {
      headers = ['Name', 'TSU Email', 'Position Applied', 'Resume I1 (20%)', 'Advocacy I1 (20%)', 'Portfolio I1 (30%)', 'Interview 1 (30%)', 'Total I1', 'Resume I2 (20%)', 'Advocacy I2 (20%)', 'Portfolio I2 (30%)', 'Interview 2 (30%)', 'Total I2', 'Final', 'Results', 'Remarks'];
      lines = rows.map(r => [r.name, r.email, r.role_applied, r.resume_i1, r.advocacy_i1, r.portfolio_i1, r.interviewer_i1, r.total_i1, r.resume_i2, r.advocacy_i2, r.portfolio_i2, r.interviewer_i2, r.total_i2, r.final_score, r.result, r.remarks]);
    } else {
      headers = ['Name', 'TSU Email', 'Resume I1 (20%)', 'Portfolio I1 (60%)', 'Interviewer 1 (20%)', 'Total I1', 'Resume I2 (20%)', 'Portfolio I2 (60%)', 'Interviewer 2 (20%)', 'Total I2', 'Final', 'Results', 'Remarks'];
      lines = rows.map(r => [r.name, r.email, r.resume_i1, r.portfolio_i1, r.interviewer_i1, r.total_i1, r.resume_i2, r.portfolio_i2, r.interviewer_i2, r.total_i2, r.final_score, r.result, r.remarks]);
    }

    const csv = [headers.map(esc).join(','), ...lines.map(l => l.map(esc).join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="progden-${cat}-scores.csv"`);
    res.send(csv);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Questions CRUD ---
app.get('/api/questions', requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM questions ORDER BY team_set ASC, category_group ASC, sort_order ASC, id ASC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/questions', requireAdmin, async (req, res) => {
  try {
    const { team_set, category_group, question } = req.body || {};
    if (!team_set || !category_group || !question || !question.trim()) {
      return res.status(400).json({ error: 'team_set, category_group, and question are required.' });
    }
    const { rows: maxRows } = await pool.query(
      'SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM questions WHERE team_set = $1 AND category_group = $2',
      [team_set, category_group]
    );
    const { rows } = await pool.query(
      'INSERT INTO questions (team_set, category_group, question, sort_order) VALUES ($1, $2, $3, $4) RETURNING *',
      [team_set.trim(), category_group.trim(), question.trim(), maxRows[0].m + 1]
    );
    broadcast('update', { type: 'questions' });
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/questions/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { question } = req.body || {};
    if (!question || !String(question).trim()) return res.status(400).json({ error: 'Question text is required.' });
    const { rows } = await pool.query('UPDATE questions SET question = $1 WHERE id = $2 RETURNING *', [String(question).trim(), id]);
    if (!rows.length) return res.status(404).json({ error: 'Question not found.' });
    broadcast('update', { type: 'questions' });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/questions/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const info = await pool.query('DELETE FROM questions WHERE id = $1', [id]);
    if (info.rowCount === 0) return res.status(404).json({ error: 'Question not found.' });
    broadcast('update', { type: 'questions' });
    res.json({ deleted: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Fallback for SPA routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`ProgDen Recruitment Tracker running at http://localhost:${PORT}`);
  });
}

module.exports = app;
