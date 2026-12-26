const SCHEMAS = {
  core: {
    title: 'Core Teams',
    roleLabel: 'Team Applied',
    showRole: true,
    fields: [
      { key: 'resume', label: 'Resume (30%)' },
      { key: 'portfolio', label: 'Port/Proj (50%)' },
      { key: 'bonus', label: 'Bonus (20%)' },
      { key: 'interviewer', label: 'Interviewer (20%)' }
    ]
  },
  officer: {
    title: 'Officer Positions',
    roleLabel: 'Position Applied',
    showRole: true,
    fields: [
      { key: 'resume', label: 'Resume (20%)' },
      { key: 'advocacy', label: 'Advocacy (20%)' },
      { key: 'portfolio', label: 'Portfolio (30%)' },
      { key: 'interviewer', label: 'Interview (30%)' }
    ]
  },
  pulse: {
    title: 'Pulse Team',
    roleLabel: 'Role',
    showRole: false,
    fields: [
      { key: 'resume', label: 'Resume (20%)' },
      { key: 'portfolio', label: 'Portfolio (60%)' },
      { key: 'interviewer', label: 'Interviewer (20%)' }
    ]
  }
};

let activeTab = 'core';
let applicants = [];
let questions = [];

// DOM refs
const scoringSection = document.getElementById('scoringSection');
const questionsSection = document.getElementById('questionsSection');
const guidelinesSection = document.getElementById('guidelinesSection');
const scoringTable = document.getElementById('scoringTable');
const tableHead = document.getElementById('tableHead');
const tableBody = document.getElementById('tableBody');
const emptyState = document.getElementById('emptyState');
const searchInput = document.getElementById('searchInput');
const resultFilter = document.getElementById('resultFilter');
const exportCsvBtn = document.getElementById('exportCsvBtn');
const addApplicantBtn = document.getElementById('addApplicantBtn');

const applicantModal = document.getElementById('applicantModal');
const applicantForm = document.getElementById('applicantForm');
const modalTitle = document.getElementById('modalTitle');
const formId = document.getElementById('formId');
const formName = document.getElementById('formName');
const formEmail = document.getElementById('formEmail');
const formRole = document.getElementById('formRole');
const formRemarks = document.getElementById('formRemarks');
const roleGroup = document.getElementById('roleGroup');
const roleLabel = document.getElementById('roleLabel');
const formScoresI1 = document.getElementById('formScoresI1');
const formScoresI2 = document.getElementById('formScoresI2');

const questionModal = document.getElementById('questionModal');
const questionForm = document.getElementById('questionForm');
const questionTeamFilter = document.getElementById('questionTeamFilter');
const questionsContainer = document.getElementById('questionsContainer');

const toastEl = document.getElementById('toast');
let toastTimer;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2400);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchStats() {
  const res = await fetch('/api/stats');
  const s = await res.json();
  document.getElementById('statTotal').textContent = s.total;
  document.getElementById('statPassed').textContent = s.passed;
  document.getElementById('statFailed').textContent = s.failed;
  document.getElementById('statThreshold').textContent = s.threshold;
}

async function fetchApplicants() {
  if (!SCHEMAS[activeTab]) return;
  const params = new URLSearchParams({ category: activeTab });
  if (searchInput.value.trim()) params.set('search', searchInput.value.trim());
  if (resultFilter.value) params.set('result', resultFilter.value);

  const res = await fetch(`/api/applicants?${params}`);
  applicants = await res.json();
  renderTable();
}

function renderTable() {
  const schema = SCHEMAS[activeTab];
  scoringTable.className = `scoring-table theme-${activeTab}`;

  // Header
  const headCols = [
    '<th>Name</th>',
    '<th>TSU Email</th>',
    schema.showRole ? `<th>${schema.roleLabel}</th>` : '',
    ...schema.fields.map(f => `<th>${f.label.replace('(', 'I1 (')}</th>`),
    '<th>Total I1</th>',
    ...schema.fields.map(f => `<th>${f.label.replace('(', 'I2 (')}</th>`),
    '<th>Total I2</th>',
    '<th>Final</th>',
    '<th>Results</th>',
    '<th>Remarks</th>',
    '<th>Actions</th>'
  ];
  tableHead.innerHTML = `<tr>${headCols.join('')}</tr>`;

  if (!applicants.length) {
    tableBody.innerHTML = '';
    emptyState.classList.remove('hidden');
    return;
  }
  emptyState.classList.add('hidden');

  tableBody.innerHTML = applicants.map(row => {
    const i1Cells = schema.fields.map(f => {
      const col = `${f.key}_i1`;
      const val = row[col] === null || row[col] === undefined ? '' : row[col];
      return `<td class="num i1-cell"><input class="score-input" type="number" min="0" max="100" step="0.5" data-id="${row.id}" data-field="${col}" value="${val}" placeholder="-" /></td>`;
    }).join('');

    const i2Cells = schema.fields.map(f => {
      const col = `${f.key}_i2`;
      const val = row[col] === null || row[col] === undefined ? '' : row[col];
      return `<td class="num i2-cell"><input class="score-input" type="number" min="0" max="100" step="0.5" data-id="${row.id}" data-field="${col}" value="${val}" placeholder="-" /></td>`;
    }).join('');

    const badgeClass = row.result === 'Passed' ? 'badge-passed' : 'badge-failed';

    return `
      <tr data-id="${row.id}">
        <td><strong>${escapeHtml(row.name)}</strong></td>
        <td>${row.email ? `<a href="mailto:${escapeHtml(row.email)}">${escapeHtml(row.email)}</a>` : '<span style="color:#94a3b8">—</span>'}</td>
        ${schema.showRole ? `<td>${escapeHtml(row.role_applied)}</td>` : ''}
        ${i1Cells}
        <td class="total-cell">${row.total_i1}</td>
        ${i2Cells}
        <td class="total-cell">${row.total_i2}</td>
        <td class="final-cell">${row.final_score}</td>
        <td class="num"><span class="badge ${badgeClass}">${escapeHtml(row.result)}</span></td>
        <td><input class="remarks-input" type="text" data-id="${row.id}" data-field="remarks" value="${escapeHtml(row.remarks)}" placeholder="Add note..." /></td>
        <td>
          <div class="row-actions">
            <button class="icon-btn" onclick="openEditModal(${row.id})">Edit</button>
            <button class="icon-btn del" onclick="deleteApplicant(${row.id}, '${escapeHtml(row.name).replace(/'/g, "\\'")}')">Del</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Bind inline edits
  tableBody.querySelectorAll('.score-input, .remarks-input').forEach(inp => {
    inp.addEventListener('change', handleInlineUpdate);
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        inp.blur();
      }
    });
  });
}

async function handleInlineUpdate(e) {
  const inp = e.target;
  const id = inp.dataset.id;
  const field = inp.dataset.field;
  let value = inp.value;

  if (inp.type === 'number') {
    if (value === '') {
      value = null;
    } else {
      const n = Number(value);
      if (Number.isNaN(n) || n < 0 || n > 100) {
        showToast('Score must be between 0 and 100');
        fetchApplicants();
        return;
      }
      value = n;
    }
  }

  const res = await fetch(`/api/applicants/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ [field]: value })
  });

  if (res.ok) {
    showToast('Saved to database');
    await fetchApplicants();
    await fetchStats();
  } else {
    showToast('Failed to save update');
  }
}

function buildScoreInputs(container, suffix, values = {}) {
  const schema = SCHEMAS[activeTab];
  container.innerHTML = schema.fields.map(f => {
    const col = `${f.key}_${suffix}`;
    const v = values[col] === null || values[col] === undefined ? '' : values[col];
    return `
      <div class="form-group">
        <label>${f.label}</label>
        <input class="input" type="number" min="0" max="100" step="0.5" name="${col}" value="${v}" placeholder="0-100" />
      </div>
    `;
  }).join('');
}

function openAddModal() {
  const schema = SCHEMAS[activeTab];
  modalTitle.textContent = `Add ${schema.title} Applicant`;
  formId.value = '';
  formName.value = '';
  formEmail.value = '';
  formRole.value = activeTab === 'pulse' ? 'Pulse' : '';
  formRemarks.value = '';
  roleLabel.textContent = schema.roleLabel;
  roleGroup.classList.toggle('hidden', !schema.showRole);
  buildScoreInputs(formScoresI1, 'i1');
  buildScoreInputs(formScoresI2, 'i2');
  applicantModal.classList.remove('hidden');
}

window.openEditModal = function(id) {
  const row = applicants.find(a => a.id === id);
  if (!row) return;
  const schema = SCHEMAS[activeTab];
  modalTitle.textContent = `Edit Applicant — ${row.name}`;
  formId.value = row.id;
  formName.value = row.name;
  formEmail.value = row.email || '';
  formRole.value = row.role_applied || '';
  formRemarks.value = row.remarks || '';
  roleLabel.textContent = schema.roleLabel;
  roleGroup.classList.toggle('hidden', !schema.showRole);
  buildScoreInputs(formScoresI1, 'i1', row);
  buildScoreInputs(formScoresI2, 'i2', row);
  applicantModal.classList.remove('hidden');
};

window.deleteApplicant = async function(id, name) {
  if (!confirm(`Delete "${name}" from the database?`)) return;
  const res = await fetch(`/api/applicants/${id}`, { method: 'DELETE' });
  if (res.ok) {
    showToast('Applicant deleted');
    await fetchApplicants();
    await fetchStats();
  }
};

applicantForm.addEventListener('submit', async e => {
  e.preventDefault();
  const payload = {
    category: activeTab,
    name: formName.value.trim(),
    email: formEmail.value.trim(),
    role_applied: formRole.value.trim(),
    remarks: formRemarks.value.trim()
  };

  applicantForm.querySelectorAll('.form-scores input').forEach(inp => {
    payload[inp.name] = inp.value === '' ? null : Number(inp.value);
  });

  const id = formId.value;
  const url = id ? `/api/applicants/${id}` : '/api/applicants';
  const method = id ? 'PUT' : 'POST';

  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (res.ok) {
    applicantModal.classList.add('hidden');
    showToast(id ? 'Applicant updated' : 'Applicant added');
    await fetchApplicants();
    await fetchStats();
  } else {
    const err = await res.json();
    showToast(err.error || 'Error saving applicant');
  }
});

// --- Questions ---
async function fetchQuestions() {
  const res = await fetch('/api/questions');
  questions = await res.json();

  const teams = [...new Set(questions.map(q => q.team_set))];
  const current = questionTeamFilter.value;
  questionTeamFilter.innerHTML = '<option value="">All Teams</option>' +
    teams.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
  if (teams.includes(current)) questionTeamFilter.value = current;

  renderQuestions();
}

function renderQuestions() {
  const filterTeam = questionTeamFilter.value;
  const filtered = filterTeam ? questions.filter(q => q.team_set === filterTeam) : questions;

  const grouped = {};
  for (const q of filtered) {
    const key = `${q.team_set}|||${q.category_group}`;
    if (!grouped[key]) grouped[key] = { team: q.team_set, group: q.category_group, items: [] };
    grouped[key].items.push(q);
  }

  questionsContainer.innerHTML = Object.values(grouped).map(g => `
    <div class="q-card">
      <div class="q-card-header">
        <strong>${escapeHtml(g.team)}</strong>
        <span>${escapeHtml(g.group)}</span>
      </div>
      <ul class="q-list">
        ${g.items.map(item => `
          <li class="q-item">
            <span>${escapeHtml(item.question)}</span>
            <button class="btn btn-danger" onclick="deleteQuestion(${item.id})">×</button>
          </li>
        `).join('')}
      </ul>
    </div>
  `).join('');
}

window.deleteQuestion = async function(id) {
  const res = await fetch(`/api/questions/${id}`, { method: 'DELETE' });
  if (res.ok) {
    showToast('Question removed');
    fetchQuestions();
  }
};

questionForm.addEventListener('submit', async e => {
  e.preventDefault();
  const res = await fetch('/api/questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      team_set: document.getElementById('qTeamSet').value,
      category_group: document.getElementById('qCategoryGroup').value.trim(),
      question: document.getElementById('qText').value.trim()
    })
  });
  if (res.ok) {
    questionModal.classList.add('hidden');
    document.getElementById('qText').value = '';
    showToast('Question added');
    fetchQuestions();
  }
});

// --- Tabs & Events ---
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeTab = btn.dataset.tab;

    scoringSection.classList.toggle('hidden', !SCHEMAS[activeTab]);
    questionsSection.classList.toggle('hidden', activeTab !== 'questions');
    guidelinesSection.classList.toggle('hidden', activeTab !== 'guidelines');

    if (SCHEMAS[activeTab]) fetchApplicants();
    if (activeTab === 'questions') fetchQuestions();
  });
});

searchInput.addEventListener('input', () => fetchApplicants());
resultFilter.addEventListener('change', () => fetchApplicants());
document.getElementById('clearFiltersBtn').addEventListener('click', () => {
  searchInput.value = '';
  resultFilter.value = '';
  fetchApplicants();
});
document.getElementById('clearScoresBtn').addEventListener('click', async () => {
  const title = SCHEMAS[activeTab].title;
  if (!confirm(`Clear all scores for ${title}? Applicant names and emails will be kept.`)) return;
  const res = await fetch(`/api/applicants/clear-scores/${activeTab}`, { method: 'POST' });
  if (res.ok) {
    showToast(`Cleared scores for ${title}`);
    await fetchApplicants();
    await fetchStats();
  }
});
document.getElementById('clearAllBtn').addEventListener('click', async () => {
  const title = SCHEMAS[activeTab].title;
  if (!confirm(`DELETE ALL applicants in ${title}? This cannot be undone.`)) return;
  const res = await fetch(`/api/applicants/clear-all/${activeTab}`, { method: 'DELETE' });
  if (res.ok) {
    showToast(`Cleared all applicants in ${title}`);
    await fetchApplicants();
    await fetchStats();
  }
});
questionTeamFilter.addEventListener('change', () => renderQuestions());
exportCsvBtn.addEventListener('click', () => {
  window.location.href = `/api/export/${activeTab}`;
});
addApplicantBtn.addEventListener('click', openAddModal);

document.getElementById('closeApplicantModal').addEventListener('click', () => applicantModal.classList.add('hidden'));
document.getElementById('cancelApplicantBtn').addEventListener('click', () => applicantModal.classList.add('hidden'));

document.getElementById('addQuestionBtn').addEventListener('click', () => questionModal.classList.remove('hidden'));
document.getElementById('closeQuestionModal').addEventListener('click', () => questionModal.classList.add('hidden'));
document.getElementById('cancelQuestionBtn').addEventListener('click', () => questionModal.classList.add('hidden'));

// Initial load
fetchStats();
fetchApplicants();
