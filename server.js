const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { db, hashPassword, computeScores, getPassThreshold, recalcAllApplicants } = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- SSE Realtime Clients ---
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

function getSessionUser(token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.email, u.role
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);
  return row || null;
}

function requireAdmin(req, res, next) {
  const token = extractToken(req);
  const user = getSessionUser(token);
  if (!user || user.role !== 'admin') {
    return res.status(401).json({ error: 'Unauthorized. Please sign in as admin.' });
  }
  req.user = user;
  next();
}

// --- Auth Routes ---
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  const user = db.prepare('SELECT id, email, password_hash, role FROM users WHERE LOWER(email) = LOWER(?)').get(String(email).trim());
  if (!user || user.password_hash !== hashPassword(String(password))) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);
  res.json({ token, user: { id: user.id, email: user.email, role: user.role } });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractToken(req);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const token = extractToken(req);
  const user = getSessionUser(token);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  res.json({ user });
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
app.get('/api/stats', requireAdmin, (req, res) => {
  const threshold = getPassThreshold();
  const rows = db.prepare('SELECT category, result, final_score FROM applicants').all();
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
      ? Math.round((catRows.reduce((s, r) => s + (r.final_score || 0), 0) / catRows.length) * 100) / 100
      : 0;
  }
  res.json(stats);
});

// --- Settings ---
app.put('/api/settings/threshold', requireAdmin, (req, res) => {
  const n = Number(req.body?.threshold);
  if (Number.isNaN(n) || n < 0 || n > 120) {
    return res.status(400).json({ error: 'Threshold must be between 0 and 120.' });
  }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('pass_threshold', String(n));
  recalcAllApplicants();
  broadcast('update', { type: 'settings', threshold: n });
  res.json({ threshold: n });
});

// --- Applicants CRUD ---
app.get('/api/applicants', requireAdmin, (req, res) => {
  const { category, search, result } = req.query;
  let sql = 'SELECT * FROM applicants WHERE 1=1';
  const params = [];

  if (category && ['core', 'officer', 'pulse'].includes(category)) {
    sql += ' AND category = ?';
    params.push(category);
  }
  if (result && ['Passed', 'Failed'].includes(result)) {
    sql += ' AND result = ?';
    params.push(result);
  }
  if (search && search.trim()) {
    sql += ' AND (LOWER(name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(role_applied) LIKE ? OR LOWER(remarks) LIKE ?)';
    const q = `%${search.trim().toLowerCase()}%`;
    params.push(q, q, q, q);
  }

  sql += ' ORDER BY id ASC';
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

app.post('/api/applicants', requireAdmin, (req, res) => {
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

    const threshold = getPassThreshold();
    const c = computeScores({ ...body, category }, threshold);

    const stmt = db.prepare(`
      INSERT INTO applicants (
        category, name, email, role_applied,
        resume_i1, advocacy_i1, portfolio_i1, bonus_i1, interviewer_i1, total_i1,
        resume_i2, advocacy_i2, portfolio_i2, bonus_i2, interviewer_i2, total_i2,
        final_score, result, remarks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = stmt.run(
      category,
      name,
      String(body.email || '').trim(),
      String(body.role_applied || (category === 'pulse' ? 'Pulse' : '')).trim(),
      c.resume_i1, c.advocacy_i1, c.portfolio_i1, c.bonus_i1, c.interviewer_i1, c.total_i1,
      c.resume_i2, c.advocacy_i2, c.portfolio_i2, c.bonus_i2, c.interviewer_i2, c.total_i2,
      c.final_score, c.result,
      String(body.remarks || '').trim()
    );

    const created = db.prepare('SELECT * FROM applicants WHERE id = ?').get(info.lastInsertRowid);
    broadcast('update', { type: 'applicants', category });
    res.status(201).json(created);
  } catch (err) {
    console.error('POST /api/applicants error:', err);
    res.status(500).json({ error: err.message || 'Database error while adding applicant.' });
  }
});

app.post('/api/applicants/:id/duplicate', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM applicants WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Applicant not found.' });

  const info = db.prepare(`
    INSERT INTO applicants (
      category, name, email, role_applied,
      resume_i1, advocacy_i1, portfolio_i1, bonus_i1, interviewer_i1, total_i1,
      resume_i2, advocacy_i2, portfolio_i2, bonus_i2, interviewer_i2, total_i2,
      final_score, result, remarks
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    existing.category,
    `${existing.name} (Copy)`,
    existing.email,
    existing.role_applied,
    existing.resume_i1, existing.advocacy_i1, existing.portfolio_i1, existing.bonus_i1, existing.interviewer_i1, existing.total_i1,
    existing.resume_i2, existing.advocacy_i2, existing.portfolio_i2, existing.bonus_i2, existing.interviewer_i2, existing.total_i2,
    existing.final_score, existing.result, existing.remarks
  );
  const created = db.prepare('SELECT * FROM applicants WHERE id = ?').get(info.lastInsertRowid);
  broadcast('update', { type: 'applicants', category: existing.category });
  res.status(201).json(created);
});

app.put('/api/applicants/:id', requireAdmin, (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM applicants WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Applicant not found.' });
    }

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

    if (!merged.name) {
      return res.status(400).json({ error: 'Applicant name cannot be empty.' });
    }

    const threshold = getPassThreshold();
    const c = computeScores(merged, threshold);

    db.prepare(`
      UPDATE applicants SET
        name = ?, email = ?, role_applied = ?,
        resume_i1 = ?, advocacy_i1 = ?, portfolio_i1 = ?, bonus_i1 = ?, interviewer_i1 = ?, total_i1 = ?,
        resume_i2 = ?, advocacy_i2 = ?, portfolio_i2 = ?, bonus_i2 = ?, interviewer_i2 = ?, total_i2 = ?,
        final_score = ?, result = ?, remarks = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      merged.name, merged.email, merged.role_applied,
      c.resume_i1, c.advocacy_i1, c.portfolio_i1, c.bonus_i1, c.interviewer_i1, c.total_i1,
      c.resume_i2, c.advocacy_i2, c.portfolio_i2, c.bonus_i2, c.interviewer_i2, c.total_i2,
      c.final_score, c.result, merged.remarks,
      id
    );

    const updated = db.prepare('SELECT * FROM applicants WHERE id = ?').get(id);
    broadcast('update', { type: 'applicants', category: existing.category });
    res.json(updated);
  } catch (err) {
    console.error('PUT /api/applicants error:', err);
    res.status(500).json({ error: err.message || 'Database error while updating applicant.' });
  }
});

// Clear all scores for a category (keeps applicants)
app.post('/api/applicants/clear-scores/:category', requireAdmin, (req, res) => {
  const cat = req.params.category;
  if (!['core', 'officer', 'pulse'].includes(cat)) {
    return res.status(400).json({ error: 'Invalid category.' });
  }
  db.prepare(`
    UPDATE applicants SET
      resume_i1 = NULL, advocacy_i1 = NULL, portfolio_i1 = NULL, bonus_i1 = NULL, interviewer_i1 = NULL, total_i1 = 0,
      resume_i2 = NULL, advocacy_i2 = NULL, portfolio_i2 = NULL, bonus_i2 = NULL, interviewer_i2 = NULL, total_i2 = 0,
      final_score = 0, result = 'Failed', updated_at = datetime('now')
    WHERE category = ?
  `).run(cat);
  broadcast('update', { type: 'applicants', category: cat });
  res.json({ cleared: true, category: cat });
});

// Delete all applicants in a category
app.delete('/api/applicants/clear-all/:category', requireAdmin, (req, res) => {
  const cat = req.params.category;
  if (!['core', 'officer', 'pulse'].includes(cat)) {
    return res.status(400).json({ error: 'Invalid category.' });
  }
  const info = db.prepare('DELETE FROM applicants WHERE category = ?').run(cat);
  broadcast('update', { type: 'applicants', category: cat });
  res.json({ deleted: info.changes, category: cat });
});

app.delete('/api/applicants/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT category FROM applicants WHERE id = ?').get(id);
  const info = db.prepare('DELETE FROM applicants WHERE id = ?').run(id);
  if (info.changes === 0) {
    return res.status(404).json({ error: 'Applicant not found.' });
  }
  broadcast('update', { type: 'applicants', category: existing?.category });
  res.json({ deleted: true, id });
});

// --- CSV Export ---
app.get('/api/export/:category', requireAdmin, (req, res) => {
  const cat = req.params.category;
  if (!['core', 'officer', 'pulse'].includes(cat)) {
    return res.status(400).json({ error: 'Invalid category.' });
  }
  const rows = db.prepare('SELECT * FROM applicants WHERE category = ? ORDER BY id ASC').all(cat);

  const esc = v => {
    const s = v === null || v === undefined ? '' : String(v);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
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
});

// --- Questions CRUD ---
app.get('/api/questions', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM questions ORDER BY team_set ASC, category_group ASC, sort_order ASC, id ASC').all();
  res.json(rows);
});

app.post('/api/questions', requireAdmin, (req, res) => {
  const { team_set, category_group, question } = req.body || {};
  if (!team_set || !category_group || !question || !question.trim()) {
    return res.status(400).json({ error: 'team_set, category_group, and question are required.' });
  }
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM questions WHERE team_set = ? AND category_group = ?').get(team_set, category_group).m;
  const info = db.prepare('INSERT INTO questions (team_set, category_group, question, sort_order) VALUES (?, ?, ?, ?)').run(
    team_set.trim(), category_group.trim(), question.trim(), maxOrder + 1
  );
  const created = db.prepare('SELECT * FROM questions WHERE id = ?').get(info.lastInsertRowid);
  broadcast('update', { type: 'questions' });
  res.status(201).json(created);
});

app.put('/api/questions/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const { question } = req.body || {};
  if (!question || !String(question).trim()) {
    return res.status(400).json({ error: 'Question text is required.' });
  }
  const info = db.prepare('UPDATE questions SET question = ? WHERE id = ?').run(String(question).trim(), id);
  if (info.changes === 0) return res.status(404).json({ error: 'Question not found.' });
  const updated = db.prepare('SELECT * FROM questions WHERE id = ?').get(id);
  broadcast('update', { type: 'questions' });
  res.json(updated);
});

app.delete('/api/questions/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const info = db.prepare('DELETE FROM questions WHERE id = ?').run(id);
  if (info.changes === 0) return res.status(404).json({ error: 'Question not found.' });
  broadcast('update', { type: 'questions' });
  res.json({ deleted: true, id });
});

app.listen(PORT, () => {
  console.log(`ProgDen Recruitment Tracker running at http://localhost:${PORT}`);
});
