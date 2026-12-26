const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'progden.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS applicants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL CHECK(category IN ('core', 'officer', 'pulse')),
    name TEXT NOT NULL,
    email TEXT DEFAULT '',
    role_applied TEXT DEFAULT '',
    resume_i1 REAL,
    advocacy_i1 REAL,
    portfolio_i1 REAL,
    bonus_i1 REAL,
    interviewer_i1 REAL,
    total_i1 REAL DEFAULT 0,
    resume_i2 REAL,
    advocacy_i2 REAL,
    portfolio_i2 REAL,
    bonus_i2 REAL,
    interviewer_i2 REAL,
    total_i2 REAL DEFAULT 0,
    final_score REAL DEFAULT 0,
    result TEXT DEFAULT 'Failed',
    remarks TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_set TEXT NOT NULL,
    category_group TEXT NOT NULL,
    question TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

function hashPassword(password) {
  return crypto.createHash('sha256').update(`progden_salt_${password}`).digest('hex');
}

function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (Number.isNaN(n)) return null;
  return Math.max(0, Math.min(100, n));
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function computeScores(row, passThreshold = 75) {
  const r1 = toNum(row.resume_i1) ?? 0;
  const a1 = toNum(row.advocacy_i1) ?? 0;
  const p1 = toNum(row.portfolio_i1) ?? 0;
  const b1 = toNum(row.bonus_i1) ?? 0;
  const i1 = toNum(row.interviewer_i1) ?? 0;

  const r2 = toNum(row.resume_i2) ?? 0;
  const a2 = toNum(row.advocacy_i2) ?? 0;
  const p2 = toNum(row.portfolio_i2) ?? 0;
  const b2 = toNum(row.bonus_i2) ?? 0;
  const i2 = toNum(row.interviewer_i2) ?? 0;

  let total_i1 = 0;
  let total_i2 = 0;

  if (row.category === 'core') {
    total_i1 = round2(r1 * 0.30 + p1 * 0.50 + b1 * 0.20 + i1 * 0.20);
    total_i2 = round2(r2 * 0.30 + p2 * 0.50 + b2 * 0.20 + i2 * 0.20);
  } else if (row.category === 'officer') {
    total_i1 = round2(r1 * 0.20 + a1 * 0.20 + p1 * 0.30 + i1 * 0.30);
    total_i2 = round2(r2 * 0.20 + a2 * 0.20 + p2 * 0.30 + i2 * 0.30);
  } else if (row.category === 'pulse') {
    total_i1 = round2(r1 * 0.20 + p1 * 0.60 + i1 * 0.20);
    total_i2 = round2(r2 * 0.20 + p2 * 0.60 + i2 * 0.20);
  }

  const final_score = round2((total_i1 + total_i2) / 2);
  const result = final_score >= passThreshold ? 'Passed' : 'Failed';

  return {
    resume_i1: toNum(row.resume_i1),
    advocacy_i1: toNum(row.advocacy_i1),
    portfolio_i1: toNum(row.portfolio_i1),
    bonus_i1: toNum(row.bonus_i1),
    interviewer_i1: toNum(row.interviewer_i1),
    total_i1,
    resume_i2: toNum(row.resume_i2),
    advocacy_i2: toNum(row.advocacy_i2),
    portfolio_i2: toNum(row.portfolio_i2),
    bonus_i2: toNum(row.bonus_i2),
    interviewer_i2: toNum(row.interviewer_i2),
    total_i2,
    final_score,
    result
  };
}

function getPassThreshold() {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('pass_threshold');
  return row ? Number(row.value) : 75;
}

function recalcAllApplicants() {
  const threshold = getPassThreshold();
  const rows = db.prepare('SELECT * FROM applicants').all();
  const upd = db.prepare(`
    UPDATE applicants
    SET total_i1 = ?, total_i2 = ?, final_score = ?, result = ?, updated_at = datetime('now')
    WHERE id = ?
  `);
  for (const r of rows) {
    const c = computeScores(r, threshold);
    upd.run(c.total_i1, c.total_i2, c.final_score, c.result, r.id);
  }
}

function seedIfEmpty() {
  // Always ensure admin user exists
  const adminEmail = 'pdadmin@gmail.com';
  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!existingAdmin) {
    db.prepare('INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)').run(
      adminEmail,
      hashPassword('Pr0gD3nP4ssw0rd'),
      'admin'
    );
  }

  const thresholdRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('pass_threshold');
  if (!thresholdRow) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('pass_threshold', '75');
  }

  const count = db.prepare('SELECT COUNT(*) as c FROM applicants').get().c;
  if (count === 0) {
    const insertApplicant = db.prepare(`
      INSERT INTO applicants (
        category, name, email, role_applied,
        resume_i1, advocacy_i1, portfolio_i1, bonus_i1, interviewer_i1, total_i1,
        resume_i2, advocacy_i2, portfolio_i2, bonus_i2, interviewer_i2, total_i2,
        final_score, result, remarks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedRows = [
      // CORE TEAMS
      { category: 'core', name: 'Ravenjosh Quimbao', email: 'rp.quimbao00315@student.tsu.edu.ph', role_applied: 'Web and App', resume_i1: 100, portfolio_i1: 85, bonus_i1: 80, interviewer_i1: 80, resume_i2: 100, portfolio_i2: 95, bonus_i2: 80, interviewer_i2: 80, remarks: '' },
      { category: 'core', name: 'Arjay Lumawod', email: 'as.lumawod80090@student.tsu.edu.ph', role_applied: 'Web and App', resume_i1: 100, portfolio_i1: 100, bonus_i1: 100, interviewer_i1: 100, resume_i2: 100, portfolio_i2: 100, bonus_i2: 100, interviewer_i2: 100, remarks: '' },
      { category: 'core', name: 'Ernesto Bustos Jr.', email: 'ejm.bustos00322@student.tsu.edu.ph', role_applied: 'Web and App', resume_i1: 95, portfolio_i1: 100, bonus_i1: 100, interviewer_i1: 100, resume_i2: 100, portfolio_i2: 100, bonus_i2: 100, interviewer_i2: 100, remarks: '' },
      { category: 'core', name: 'Gabriel Tolentino', email: 'gb.tolentino00826@student.tsu.edu.ph', role_applied: 'Game Dev', resume_i1: 100, portfolio_i1: 100, bonus_i1: 100, interviewer_i1: 95, resume_i2: 100, portfolio_i2: 100, bonus_i2: 100, interviewer_i2: 95, remarks: '' },
      { category: 'core', name: 'Ethan Bautista', email: 'djs.bautista00373@student.tsu.edu.ph', role_applied: 'Game Dev', resume_i1: 80, portfolio_i1: 85, bonus_i1: 60, interviewer_i1: 80, resume_i2: 80, portfolio_i2: 60, bonus_i2: 60, interviewer_i2: 80, remarks: '' },
      { category: 'core', name: 'Romeo Flores', email: 'rrg.flores00120@student.tsu.edu.ph', role_applied: 'Game Dev', resume_i1: 75, portfolio_i1: 85, bonus_i1: 80, interviewer_i1: 80, resume_i2: 75, portfolio_i2: 85, bonus_i2: 80, interviewer_i2: 80, remarks: '' },
      { category: 'core', name: 'Nhuewhen Kennedy Gutierrez', email: 'nhuewengutierrez@student.tsu.edu.ph', role_applied: 'Compe Team', resume_i1: 90, portfolio_i1: 100, bonus_i1: 100, interviewer_i1: 95, resume_i2: 90, portfolio_i2: 100, bonus_i2: 100, interviewer_i2: 95, remarks: '' },
      { category: 'core', name: 'Raphael Dizon', email: '', role_applied: 'Web and App', resume_i1: 90, portfolio_i1: 100, bonus_i1: 100, interviewer_i1: 100, resume_i2: 90, portfolio_i2: 100, bonus_i2: 100, interviewer_i2: 100, remarks: '' },
      { category: 'core', name: 'Yhael Magbato', email: 'yne.magbato00749@student.tsu.edu.ph', role_applied: 'Web and App', resume_i1: 75, portfolio_i1: 85, bonus_i1: 50, interviewer_i1: 60, resume_i2: 75, portfolio_i2: 85, bonus_i2: 50, interviewer_i2: 60, remarks: '' },
      { category: 'core', name: 'Jeremy Alric Guy Sanchez Malgapo', email: 'jags.malgapo00479@student.tsu.edu.ph', role_applied: 'Web and App', resume_i1: 65, portfolio_i1: 60, bonus_i1: 15, interviewer_i1: 85, resume_i2: 65, portfolio_i2: 60, bonus_i2: 75, interviewer_i2: 85, remarks: '' },
      { category: 'core', name: 'Diego G. Garcia', email: 'dg.garcia00101@student.tsu.edu.ph', role_applied: 'Web and App', resume_i1: 100, portfolio_i1: 95, bonus_i1: 65, interviewer_i1: 85, resume_i2: 100, portfolio_i2: 95, bonus_i2: 65, interviewer_i2: 85, remarks: '' },
      { category: 'core', name: 'Miko Alcaraz', email: '', role_applied: 'Web and App', resume_i1: 80, portfolio_i1: 90, bonus_i1: 75, interviewer_i1: 90, resume_i2: 80, portfolio_i2: 90, bonus_i2: 75, interviewer_i2: 90, remarks: '' },
      { category: 'core', name: 'Reena Angela Golingan', email: 'ra.golingan00283@student.tsu.edu.ph', role_applied: 'Web and App', resume_i1: 100, portfolio_i1: 100, bonus_i1: 95, interviewer_i1: 100, resume_i2: 100, portfolio_i2: 100, bonus_i2: 95, interviewer_i2: 100, remarks: '' },
      { category: 'core', name: 'Gian Vincent Tan', email: 'gv.tan00604@student.edu.ph', role_applied: 'Web and App', resume_i1: 95, portfolio_i1: 100, bonus_i1: 100, interviewer_i1: 100, resume_i2: null, portfolio_i2: null, bonus_i2: null, interviewer_i2: null, remarks: '' },
      { category: 'core', name: 'Ishmael Lapus', email: '', role_applied: 'Multimedia', resume_i1: null, portfolio_i1: null, bonus_i1: null, interviewer_i1: null, resume_i2: null, portfolio_i2: null, bonus_i2: null, interviewer_i2: null, remarks: '' },
      { category: 'core', name: 'Mary Jazlyn Pineda', email: 'maryjazlynpineda@gmail.com', role_applied: 'Web and App', resume_i1: 100, portfolio_i1: 100, bonus_i1: 95, interviewer_i1: 100, resume_i2: null, portfolio_i2: null, bonus_i2: null, interviewer_i2: null, remarks: '' },

      // OFFICER POSITIONS
      { category: 'officer', name: 'Ernesto M. Bustos Jr.', email: 'ejm.bustos00322@student.tsu.edu.ph', role_applied: 'App. of Compe', resume_i1: 97, advocacy_i1: 99, portfolio_i1: 100, interviewer_i1: 99, resume_i2: 96, advocacy_i2: 98, portfolio_i2: 99, interviewer_i2: 99, remarks: '' },
      { category: 'officer', name: 'Airish Lei D. Cruz', email: 'aldr.cruz00089@student.tsu.edu.ph', role_applied: 'App. Of Multimedia', resume_i1: 98, advocacy_i1: 95, portfolio_i1: 100, interviewer_i1: 97, resume_i2: 97, advocacy_i2: 95, portfolio_i2: 99, interviewer_i2: 99, remarks: '' },
      { category: 'officer', name: 'April Lybr T. Salmasan', email: 'Al.salmasab00146@student.tsu.edu.ph', role_applied: 'App. Of Compe', resume_i1: 98, advocacy_i1: 97, portfolio_i1: 100, interviewer_i1: 99, resume_i2: 95, advocacy_i2: 96, portfolio_i2: 100, interviewer_i2: 96, remarks: '' },
      { category: 'officer', name: 'Tristan Gwenn P. Estacio', email: 'tg.estacio00286@student.tsu.edu.ph', role_applied: 'App. Head of Dev', resume_i1: 94, advocacy_i1: 90, portfolio_i1: 90, interviewer_i1: 98, resume_i2: 94, advocacy_i2: 90, portfolio_i2: 90, interviewer_i2: 90, remarks: '' },
      { category: 'officer', name: 'Lothyssia Cryzl L. Bonifacio', email: 'lc.bonifacio00985@student.tsu.edu.ph', role_applied: 'App. Of Multimedia', resume_i1: 98, advocacy_i1: 95, portfolio_i1: 100, interviewer_i1: 97, resume_i2: 97, advocacy_i2: 95, portfolio_i2: 99, interviewer_i2: 99, remarks: '' },
      { category: 'officer', name: 'John Michael Mendoza', email: 'jm.mendoza00503@student.tsu.edu.ph', role_applied: 'App. of BusManager', resume_i1: 80, advocacy_i1: 85, portfolio_i1: 80, interviewer_i1: 80, resume_i2: 80, advocacy_i2: 85, portfolio_i2: 80, interviewer_i2: 80, remarks: '' },
      { category: 'officer', name: 'Reymark R. Bumatay', email: 'rr.bumatay01971@student.tsu.edu.ph', role_applied: 'App. Of Executive Secretary', resume_i1: 100, advocacy_i1: 100, portfolio_i1: 98, interviewer_i1: 100, resume_i2: 99, advocacy_i2: 99, portfolio_i2: 99, interviewer_i2: 100, remarks: '' },
      { category: 'officer', name: 'King Paolo Franco', email: '', role_applied: 'Web and App Team Lead', resume_i1: 99, advocacy_i1: 99, portfolio_i1: 99, interviewer_i1: 99, resume_i2: 99, advocacy_i2: 99, portfolio_i2: 99, interviewer_i2: 99, remarks: '' },

      // PULSE TEAM
      { category: 'pulse', name: 'Alexis R. Cartagena', email: 'ar.cartagena01105@student.tsu.edu.ph', role_applied: 'Pulse', resume_i1: 90, portfolio_i1: 85, interviewer_i1: 100, resume_i2: 90, portfolio_i2: 85, interviewer_i2: 100, remarks: 'alight, canva, capcut' },
      { category: 'pulse', name: 'Airish Lei D. Cruz', email: 'aldr.cruz00089@student.tsu.edu.ph', role_applied: 'Pulse', resume_i1: 100, portfolio_i1: 100, interviewer_i1: 100, resume_i2: 100, portfolio_i2: 100, interviewer_i2: 100, remarks: 'canva' },
      { category: 'pulse', name: 'Rhean Kimberly R. Esteban', email: 'rkr.esteban00207@student.tsu.edu.ph', role_applied: 'Pulse', resume_i1: 90, portfolio_i1: 90, interviewer_i1: 100, resume_i2: 90, portfolio_i2: 90, interviewer_i2: 100, remarks: 'alight, canva' },
      { category: 'pulse', name: 'Alexa Gertrude D. Asuncion', email: 'agd.asuncion00499@student.tsu.edu.ph', role_applied: 'Pulse', resume_i1: 85, portfolio_i1: 80, interviewer_i1: 100, resume_i2: 85, portfolio_i2: 80, interviewer_i2: 100, remarks: 'alight, canva' },
      { category: 'pulse', name: 'Reena Mae F. Golingan', email: 'ra.golingan00283@student.tsu.edu.ph', role_applied: 'Pulse', resume_i1: 100, portfolio_i1: 100, interviewer_i1: 100, resume_i2: 100, portfolio_i2: 100, interviewer_i2: 100, remarks: '' },
      { category: 'pulse', name: 'Lothyssia Cryzl L. Bonifacio', email: 'lc.bonifacio00985@student.tsu.edu.ph', role_applied: 'Pulse', resume_i1: 100, portfolio_i1: 100, interviewer_i1: 100, resume_i2: 100, portfolio_i2: 100, interviewer_i2: 100, remarks: 'captions' },
      { category: 'pulse', name: 'Ahiah Krishna C. Canlas', email: 'ak.canlas00324@student.tsu.edu.ph', role_applied: 'Pulse', resume_i1: 100, portfolio_i1: 100, interviewer_i1: 100, resume_i2: null, portfolio_i2: null, interviewer_i2: null, remarks: 'adobe' }
    ];

    const threshold = getPassThreshold();
    for (const r of seedRows) {
      const c = computeScores(r, threshold);
      insertApplicant.run(
        r.category, r.name, r.email || '', r.role_applied || '',
        c.resume_i1, c.advocacy_i1, c.portfolio_i1, c.bonus_i1, c.interviewer_i1, c.total_i1,
        c.resume_i2, c.advocacy_i2, c.portfolio_i2, c.bonus_i2, c.interviewer_i2, c.total_i2,
        c.final_score, c.result, r.remarks || ''
      );
    }
  }

  const qCount = db.prepare('SELECT COUNT(*) as c FROM questions').get().c;
  if (qCount === 0) {
    const insertQ = db.prepare('INSERT INTO questions (team_set, category_group, question, sort_order) VALUES (?, ?, ?, ?)');
    const questionSets = [
      {
        team_set: 'Web & App',
        category_group: 'Set A (General)',
        items: [
          'Introduce yourself',
          'Why join ProgDen Web and App',
          'Are u gonna be active sa org? if yes then how?',
          'What is your tech stack?',
          'Personally, what are you looking for in Programmers\' Den?',
          'How do you see Programmers\' Den helping you grow as a student and future web/app developer?',
          'Are u willing to participate in our sessions, hands-on coding workshops, or hackathons?',
          'Do you have any background in programming or web/app development?',
          'Have you ran for different organizational positions or had leadership experience in tech/coding projects?'
        ]
      },
      {
        team_set: 'Web & App',
        category_group: 'Set B (Projects)',
        items: [
          'What motivated you to apply specifically for the Web & App division?',
          'What tech stack, tools, or frameworks are you currently comfortable using, or excited to learn?',
          'How do you usually handle getting stuck on a project or building something?',
          'Web and app development often involves teamwork. How do you approach collaborating with others on code or design?',
          'If assigned to a group project within ProgDen, how do you manage your time alongside academics?',
          'Are you interested in learning both Frontend and Backend (Full-stack), or do you prefer specializing in one specific area?',
          'Are u willing to participate in our sessions, hands-on coding workshops, or hackathons?',
          'What kind of project would you love to build or contribute to during your time in Programmers\' Den?',
          'Have you ever used version control tools like GitHub/Git, or design tools like Figma before?'
        ]
      },
      {
        team_set: 'Multimedia / Pulse',
        category_group: 'Set A (General)',
        items: [
          'Introduce yourself',
          'Why join ProgDen Multimedia',
          'Are u gonna be active sa org? if yes then how?',
          'Which area of multimedia do u prefer or excel in?',
          'Personally, what are you looking for in Programmers\' Den?',
          'How do you see Programmers\' Den helping you grow as a student and improve your skill?',
          'Are u willing to participate in our session or workshops?',
          'How do you handle pressure when working on technical tasks or deadlines?',
          'Have you ran for different organizational positions or held media/creative roles in the past years?'
        ]
      },
      {
        team_set: 'Multimedia / Pulse',
        category_group: 'Set B (MM Specific Skills)',
        items: [
          'What do you know mostly about Pulse?',
          'What multimedia skills are you currently comfortable using, or excited to learn?',
          '(IF ARTIST) How do you handle design feedback or revisions when an officer/team lead requests changes to your layout?',
          '(IF ARTIST OR V-EDITOR) How do you handle visual creative blocks or tight deadlines when working on a poster or video requirement?',
          '(IF ARTIST) If given a theme on short notice for a ProgDen event pubmat, what is your usual design process?',
          '(Content Writer) Have you written anything (captions, write-ups, articles) for an organization or project before?',
          '(IF V-EDITOR) What is your video creation process?',
          '(Content Writer) How do you ensure your tone/caption matches the brand or theme of an event?',
          '(IF V-EDITOR) What editing software or apps do you primarily use, and how do you handle tight rendering deadlines?'
        ]
      },
      {
        team_set: 'Game Dev',
        category_group: 'Set A (General)',
        items: [
          'Introduce yourself',
          'Why join ProgDen Game Dev / Multimedia',
          'Are u gonna be active sa org? if yes then how?',
          'Have you created any games before?',
          'Personally, what are you looking for in Programmers\' Den?',
          'How do you see Programmers\' Den helping you grow as a student and improve your skill?',
          'Are u willing to participate in our session or workshops?',
          'How do you handle pressure when working on technical tasks or deadlines?',
          'Have you ran for different organizational positions in the past years?'
        ]
      },
      {
        team_set: 'Game Dev',
        category_group: 'Set B (Specifics)',
        items: [
          'What game engine, framework, or tools are you currently comfortable using or excited to learn?',
          'Have you ever participated in a Game Jam, or built a personal game/prototype before?',
          'How do you manage your time when working on a game project alongside academic requirements?',
          'Personally, what are you hoping to build or learn while in ProgDen Game Dev?',
          'How do you think you will contribute to Game Dev?',
          'What are some personal skillsets do you have that are similar to Game Dev?'
        ]
      },
      {
        team_set: 'Compe Team',
        category_group: 'Set A (General)',
        items: [
          'Introduce yourself',
          'Why join ProgDen Competitive Programming Team',
          'Are u gonna be active sa org? if yes then how?',
          'If you have knowledge on doing a specific task, as part of the compe team, are you okay with sharing that as a speaker?',
          'Personally, what are you looking for in Programmers\' Den?',
          'How do you see Programmers\' Den helping you grow as a student and improve your skill?',
          'Are u willing to participate in our session or workshops?',
          'Are you sure that you will join any of the competitions ProgDen will join?',
          'Have you joined any competitions in the past years?'
        ]
      },
      {
        team_set: 'Compe Team',
        category_group: 'Set B (Experience)',
        items: [
          'What programming languages or problem-solving platforms are you most comfortable with?',
          'How do you handle high-pressure situations or tight time constraints during a competition?',
          'How do you approach working in a team when solving a problem under pressure?',
          'How familiar are you with Data Structures & Algorithms (DSA)?',
          'How do you prepare to present a technical solution or project demo in front of a panel of judges?',
          'How do you handle unexpected or difficult technical questions during a judge Q&A session?'
        ]
      },
      {
        team_set: 'Officers',
        category_group: 'Set A (General)',
        items: [
          'Introduce yourself',
          'Why are you applying specifically for an Apprentice / Team Lead role in Programmers\' Den?',
          'What is your leadership style? (e.g., hands-on, supportive, delegative, structured/agile).',
          'How do you manage your time balancing your academic load, personal life, and leading an entire team or project?',
          'What is your advocacy?',
          'Personally, what legacy or impact do you want to leave in ProgDen through this leadership position?',
          'Do you have any experience in leading, or being in a position in the past years?'
        ]
      },
      {
        team_set: 'Officers',
        category_group: 'Set B (If Apprentice)',
        items: [
          'As an apprentice working closely with Executive Officers, how do you handle feedback or constructive criticism when learning the ropes?',
          'Where do you see yourself in ProgDen after completing this apprenticeship?',
          'If a senior officer gives you a high-level task with vague instructions, what steps do you take to clarify and complete it successfully?',
          'If you realize you won\'t be able to finish an assigned task on time due to personal or academic reasons, how and when do you communicate this to your lead officer?',
          'Based on how ProgDen currently operates, what is one process, event, or workflow you\'ve observed that you would like to help improve as an apprentice?'
        ]
      },
      {
        team_set: 'Officers',
        category_group: 'Set C (If Team Leader)',
        items: [
          'As a team leader, you will be expected to guide and support your members. How do you plan to mentor them and address skill gaps within your team?',
          'If you were to conduct an internal workshop or sharing session for your team, what specific topic or skill would you teach, and why?',
          'How comfortable are you with public speaking, facilitating meetings, or presenting in front of an audience?',
          'How do you keep members engaged and interactive during online or face-to-face team sessions?',
          'If a team member is struggling to follow along or loses interest during a training session, how would you approach and support them?'
        ]
      }
    ];

    for (const set of questionSets) {
      set.items.forEach((q, idx) => {
        insertQ.run(set.team_set, set.category_group, q, idx + 1);
      });
    }
  }
}

seedIfEmpty();

module.exports = {
  db,
  dbPath,
  hashPassword,
  computeScores,
  getPassThreshold,
  recalcAllApplicants,
  toNum
};
