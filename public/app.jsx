const { useState, useEffect, useCallback, useRef } = React;

const CORE_TEAM_OPTIONS = ['Web and App', 'Game Dev', 'Multimedia', 'Pulse', 'Compe'];

function parseTeams(str) {
  if (!str) return [];
  return String(str)
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => (s.toLowerCase() === 'compe team' ? 'Compe' : s));
}

function TeamCheckboxesCell({ id, value, peerEditor, onSave }) {
  const [selected, setSelected] = useState(() => parseTeams(value));

  useEffect(() => {
    setSelected(parseTeams(value));
  }, [value]);

  const toggle = team => {
    const next = selected.includes(team)
      ? selected.filter(t => t !== team)
      : [...selected, team];
    setSelected(next);
    onSave(id, 'role_applied', next.join(', '), null, true);
  };

  return (
    <td
      className={peerEditor ? 'peer-editing-cell' : ''}
      style={peerEditor ? { '--peer-color': peerEditor.color } : undefined}
    >
      {peerEditor && <span className="cell-peer-tag" style={{ background: peerEditor.color }}>{peerEditor.name}</span>}
      <div className="team-checks">
        {CORE_TEAM_OPTIONS.map(team => {
          const checked = selected.includes(team);
          return (
            <label key={team} className={`team-check-pill ${checked ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(team)}
              />
              <span>{team}</span>
            </label>
          );
        })}
      </div>
    </td>
  );
}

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

function computeLocalScores(row, threshold = 75) {
  const num = v => (v === null || v === undefined || v === '' ? 0 : Math.max(0, Math.min(100, Number(v) || 0)));
  const r2 = n => Math.round(n * 100) / 100;
  let total_i1 = 0, total_i2 = 0;
  if (row.category === 'core') {
    total_i1 = r2(num(row.resume_i1) * 0.3 + num(row.portfolio_i1) * 0.5 + num(row.bonus_i1) * 0.2 + num(row.interviewer_i1) * 0.2);
    total_i2 = r2(num(row.resume_i2) * 0.3 + num(row.portfolio_i2) * 0.5 + num(row.bonus_i2) * 0.2 + num(row.interviewer_i2) * 0.2);
  } else if (row.category === 'officer') {
    total_i1 = r2(num(row.resume_i1) * 0.2 + num(row.advocacy_i1) * 0.2 + num(row.portfolio_i1) * 0.3 + num(row.interviewer_i1) * 0.3);
    total_i2 = r2(num(row.resume_i2) * 0.2 + num(row.advocacy_i2) * 0.2 + num(row.portfolio_i2) * 0.3 + num(row.interviewer_i2) * 0.3);
  } else {
    total_i1 = r2(num(row.resume_i1) * 0.2 + num(row.portfolio_i1) * 0.6 + num(row.interviewer_i1) * 0.2);
    total_i2 = r2(num(row.resume_i2) * 0.2 + num(row.portfolio_i2) * 0.6 + num(row.interviewer_i2) * 0.2);
  }
  const final_score = r2((total_i1 + total_i2) / 2);
  return { ...row, total_i1, total_i2, final_score, result: final_score >= threshold ? 'Passed' : 'Failed' };
}

function TextCell({ id, field, value, placeholder, bold, peerEditor, onFocusCell, onBlurCell, onSave }) {
  const [local, setLocal] = useState(value || '');
  const focusedRef = useRef(false);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!focusedRef.current) setLocal(value || '');
  }, [value]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const scheduleSave = nextVal => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      if (field === 'name' && !nextVal.trim()) return;
      onSave(id, field, nextVal.trim(), null, true);
    }, 300);
  };

  return (
    <td
      className={peerEditor ? 'peer-editing-cell' : ''}
      style={peerEditor ? { '--peer-color': peerEditor.color } : undefined}
    >
      {peerEditor && <span className="cell-peer-tag" style={{ background: peerEditor.color }}>{peerEditor.name}</span>}
      <input
        className={`text-input ${bold ? 'bold-input' : ''}`}
        type="text"
        value={local}
        placeholder={placeholder}
        onFocus={() => { focusedRef.current = true; onFocusCell(`${id}:${field}`); }}
        onChange={e => {
          const v = e.target.value;
          setLocal(v);
          scheduleSave(v);
        }}
        onBlur={() => {
          focusedRef.current = false;
          onBlurCell();
          clearTimeout(timerRef.current);
          if (field === 'name' && !local.trim()) {
            setLocal(value || '');
            return;
          }
          if (local.trim() !== (value || '')) {
            onSave(id, field, local.trim(), null, true);
          }
        }}
      />
    </td>
  );
}

function ScoreCell({ id, field, value, className, peerEditor, onFocusCell, onBlurCell, onSave }) {
  const [local, setLocal] = useState(value ?? '');
  const focusedRef = useRef(false);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!focusedRef.current) setLocal(value ?? '');
  }, [value]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const saveValue = raw => {
    if (raw === '' || raw === null || raw === undefined) {
      onSave(id, field, null, null, true);
      return;
    }
    const n = Number(raw);
    if (Number.isNaN(n) || n < 0 || n > 100) {
      onSave(id, field, undefined, 'Score must be 0–100', true);
      return;
    }
    onSave(id, field, n, null, true);
  };

  return (
    <td
      className={`num ${className} ${peerEditor ? 'peer-editing-cell' : ''}`}
      style={peerEditor ? { '--peer-color': peerEditor.color } : undefined}
    >
      {peerEditor && <span className="cell-peer-tag" style={{ background: peerEditor.color }}>{peerEditor.name}</span>}
      <input
        className="score-input"
        type="number"
        min="0"
        max="100"
        step="0.5"
        value={local}
        placeholder="-"
        onFocus={() => { focusedRef.current = true; onFocusCell(`${id}:${field}`); }}
        onChange={e => {
          const v = e.target.value;
          setLocal(v);
          clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => saveValue(v), 280);
        }}
        onBlur={() => {
          focusedRef.current = false;
          onBlurCell();
          clearTimeout(timerRef.current);
          const prev = value ?? '';
          if (String(local) !== String(prev)) saveValue(local);
        }}
      />
    </td>
  );
}

function LoginScreen({ onAdminLogin, onGuestTrial }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async e => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Login failed');
      } else {
        onAdminLogin(data.token, data.user);
      }
    } catch {
      setError('Cannot connect to server');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card glass">
        <div className="login-brand">
          <img src="assets/pd-logo.jpg" alt="PD Logo" className="login-logo" />
          <img src="assets/pd-wordmark.png" alt="Programmers' Den" className="login-wordmark" />
        </div>
        <p className="login-sub">Recruitment Portal · Sign in with your PD account, or try as a guest.</p>

        <form onSubmit={handleSubmit} className="login-form">
          <div className="form-group">
            <label>Email</label>
            <input
              className="input"
              type="email"
              required
              placeholder="pdadmin@gmail.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>Password</label>
            <input
              className="input"
              type="password"
              required
              placeholder="Enter password"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </div>
          {error && <div className="login-error">{error}</div>}
          <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="login-divider"><span>or</span></div>

        <button type="button" className="btn btn-purple btn-block" onClick={onGuestTrial}>
          Continue as Guest Trial
        </button>
        <p className="guest-note">Guest trial hides all real applicant records and uses a temporary blank workspace.</p>
      </div>
    </div>
  );
}

function App() {
  const [auth, setAuth] = useState(() => {
    const saved = localStorage.getItem('pd_token');
    return saved
      ? {
          mode: 'admin',
          token: saved,
          email: localStorage.getItem('pd_email') || 'pdadmin@gmail.com',
          display_name: localStorage.getItem('pd_display_name') || 'PD Admin'
        }
      : null;
  });

  const [activeTab, setActiveTab] = useState('core');
  const [stats, setStats] = useState({ total: 0, passed: 0, failed: 0, threshold: 75 });
  const [applicants, setApplicants] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [search, setSearch] = useState('');
  const [resultFilter, setResultFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [qTeamFilter, setQTeamFilter] = useState('');
  const [toast, setToast] = useState('');
  const [liveStatus, setLiveStatus] = useState('offline'); // 'live' | 'slow' | 'offline'
  const [latencyMs, setLatencyMs] = useState(0);
  const [peers, setPeers] = useState([]);
  const pendingSavesRef = useRef(new Map()); // key: `${id}:${field}` -> { id, field, value }

  // Per-TAB unique identity using sessionStorage so 2 tabs in the same browser see each other's cursors!
  const clientIdRef = useRef(
    sessionStorage.getItem('pd_tab_client_id') ||
    (() => {
      const id = 'tab_' + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem('pd_tab_client_id', id);
      return id;
    })()
  );
  const myColorRef = useRef(
    sessionStorage.getItem('pd_tab_color') ||
    (() => {
      const palette = ['#22c55e', '#8b5cf6', '#ec4899', '#0ea5e9', '#f59e0b', '#14b8a6', '#a855f7'];
      const c = palette[Math.floor(Math.random() * palette.length)];
      sessionStorage.setItem('pd_tab_color', c);
      return c;
    })()
  );
  const [myName, setMyName] = useState(
    () => localStorage.getItem('pd_display_name') || 'PD Interviewer'
  );
  const cursorPosRef = useRef({ x: 0.5, y: 0.5 });
  const editingCellRef = useRef('');

  // Guest-only isolated state (never touches server DB)
  const [guestData, setGuestData] = useState([]);
  const [guestQuestions, setGuestQuestions] = useState([]);
  const [guestThreshold, setGuestThreshold] = useState(75);
  const guestNextId = useRef(1);

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [formData, setFormData] = useState({});

  const [qModalOpen, setQModalOpen] = useState(false);
  const [editingQ, setEditingQ] = useState(null);
  const [qForm, setQForm] = useState({ team_set: 'Web & App', category_group: 'Set A (General)', question: '' });

  const showToast = useCallback(msg => {
    setToast(msg);
    setTimeout(() => setToast(prev => (prev === msg ? '' : prev)), 2200);
  }, []);

  const authHeaders = useCallback(() => ({
    'Content-Type': 'application/json',
    ...(auth?.token ? { Authorization: `Bearer ${auth.token}` } : {})
  }), [auth]);

  const handleLogout = useCallback(async () => {
    if (auth?.mode === 'admin' && auth.token) {
      fetch('/api/auth/logout', { method: 'POST', headers: authHeaders() }).catch(() => {});
    }
    localStorage.removeItem('pd_token');
    localStorage.removeItem('pd_email');
    localStorage.removeItem('pd_display_name');
    setAuth(null);
    setApplicants([]);
    setQuestions([]);
    setPeers([]);
    setLiveStatus('offline');
  }, [auth, authHeaders]);

  const fetchStats = useCallback(async () => {
    if (!auth) return;
    if (auth.mode === 'guest') {
      setStats({
        threshold: guestThreshold,
        total: guestData.length,
        passed: guestData.filter(r => r.result === 'Passed').length,
        failed: guestData.filter(r => r.result === 'Failed').length
      });
      return;
    }
    const res = await fetch('/api/stats', { headers: authHeaders() });
    if (res.status === 401) { handleLogout(); return; }
    if (res.ok) setStats(await res.json());
  }, [auth, authHeaders, guestData, guestThreshold, handleLogout]);

  const fetchApplicants = useCallback(async () => {
    if (!auth || !SCHEMAS[activeTab]) return;
    if (auth.mode === 'guest') {
      const q = search.trim().toLowerCase();
      const filtered = guestData.filter(r => {
        if (r.category !== activeTab) return false;
        if (resultFilter && r.result !== resultFilter) return false;
        if (activeTab === 'core' && teamFilter && !parseTeams(r.role_applied).includes(teamFilter)) return false;
        if (q && ![r.name, r.email, r.role_applied, r.remarks].some(s => String(s || '').toLowerCase().includes(q))) return false;
        return true;
      });
      setApplicants(filtered);
      return;
    }
    const params = new URLSearchParams({ category: activeTab });
    if (search.trim()) params.set('search', search.trim());
    if (resultFilter) params.set('result', resultFilter);
    const res = await fetch(`/api/applicants?${params}`, { headers: authHeaders() });
    if (res.status === 401) { handleLogout(); return; }
    if (res.ok) {
      let rows = await res.json();
      if (activeTab === 'core' && teamFilter) {
        rows = rows.filter(r => parseTeams(r.role_applied).includes(teamFilter));
      }
      setApplicants(rows);
    }
  }, [auth, activeTab, search, resultFilter, teamFilter, authHeaders, guestData, handleLogout]);

  const fetchQuestions = useCallback(async () => {
    if (!auth) return;
    if (auth.mode === 'guest') {
      setQuestions(guestQuestions);
      return;
    }
    const res = await fetch('/api/questions', { headers: authHeaders() });
    if (res.status === 401) { handleLogout(); return; }
    if (res.ok) setQuestions(await res.json());
  }, [auth, authHeaders, guestQuestions, handleLogout]);

  useEffect(() => { fetchStats(); }, [fetchStats]);
  useEffect(() => {
    if (SCHEMAS[activeTab]) fetchApplicants();
    if (activeTab === 'questions') fetchQuestions();
  }, [activeTab, fetchApplicants, fetchQuestions]);

  // Track local mouse position (normalized 0..1)
  useEffect(() => {
    const onMove = e => {
      cursorPosRef.current = {
        x: Math.max(0, Math.min(1, e.clientX / (window.innerWidth || 1))),
        y: Math.max(0, Math.min(1, e.clientY / (window.innerHeight || 1)))
      };
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  // Adaptive low-connectivity presence + data sync (no overlapping requests, pauses when tab hidden)
  useEffect(() => {
    if (auth?.mode !== 'admin' || !auth.token) {
      setLiveStatus('offline');
      setPeers([]);
      return;
    }

    let cancelled = false;
    let presenceTimer = null;
    let dataTimer = null;
    let presenceInFlight = false;
    let dataInFlight = false;
    let currentStatus = 'live';

    const onOnline = () => {
      if (!cancelled) {
        currentStatus = 'live';
        setLiveStatus('live');
      }
    };
    const onOffline = () => {
      if (!cancelled) {
        currentStatus = 'offline';
        setLiveStatus('offline');
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const flushPendingSaves = async () => {
      if (pendingSavesRef.current.size === 0) return;
      const entries = [...pendingSavesRef.current.entries()];
      for (const [key, item] of entries) {
        try {
          const res = await fetch(`/api/applicants/${item.id}`, {
            method: 'PUT',
            headers: authHeaders(),
            body: JSON.stringify({ [item.field]: item.value })
          });
          if (res.ok) pendingSavesRef.current.delete(key);
        } catch {
          break;
        }
      }
    };

    const runPresence = async () => {
      if (cancelled) return;
      if (!navigator.onLine) {
        currentStatus = 'offline';
        setLiveStatus('offline');
        presenceTimer = setTimeout(runPresence, 3000);
        return;
      }
      if (document.hidden || presenceInFlight) {
        presenceTimer = setTimeout(runPresence, 1500);
        return;
      }

      presenceInFlight = true;
      const start = performance.now();
      const ctrl = new AbortController();
      const abortId = setTimeout(() => ctrl.abort(), 4500);

      try {
        const res = await fetch('/api/presence', {
          method: 'POST',
          headers: authHeaders(),
          signal: ctrl.signal,
          body: JSON.stringify({
            client_id: clientIdRef.current,
            name: myName,
            color: myColorRef.current,
            x: cursorPosRef.current.x,
            y: cursorPosRef.current.y,
            active_tab: activeTab,
            editing_cell: editingCellRef.current
          })
        });
        clearTimeout(abortId);
        const ms = Math.round(performance.now() - start);
        if (!cancelled) {
          setLatencyMs(ms);
          if (res.ok) {
            const data = await res.json();
            setPeers((data.peers || []).filter(p => p.client_id !== clientIdRef.current));
            currentStatus = ms >= 1200 ? 'slow' : 'live';
            setLiveStatus(currentStatus);
            flushPendingSaves();
          } else {
            currentStatus = 'slow';
            setLiveStatus('slow');
          }
        }
      } catch {
        clearTimeout(abortId);
        if (!cancelled) {
          currentStatus = navigator.onLine ? 'slow' : 'offline';
          setLiveStatus(currentStatus);
        }
      } finally {
        presenceInFlight = false;
        if (!cancelled) {
          const delay = currentStatus === 'live' ? 750 : 2500;
          presenceTimer = setTimeout(runPresence, delay);
        }
      }
    };

    const runDataSync = async () => {
      if (cancelled) return;
      if (!navigator.onLine || document.hidden || dataInFlight) {
        dataTimer = setTimeout(runDataSync, 3000);
        return;
      }
      dataInFlight = true;
      try {
        await Promise.all([
          fetchStats(),
          SCHEMAS[activeTab] ? fetchApplicants() : Promise.resolve(),
          activeTab === 'questions' ? fetchQuestions() : Promise.resolve()
        ]);
      } catch {
        // handled by presence status
      } finally {
        dataInFlight = false;
        if (!cancelled) {
          const delay = currentStatus === 'live' ? 2000 : 5000;
          dataTimer = setTimeout(runDataSync, delay);
        }
      }
    };

    runPresence();
    dataTimer = setTimeout(runDataSync, 2000);

    return () => {
      cancelled = true;
      clearTimeout(presenceTimer);
      clearTimeout(dataTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [auth, activeTab, myName, authHeaders, fetchStats, fetchApplicants, fetchQuestions]);

  const handleThresholdEdit = async () => {
    const input = prompt('Enter new pass threshold (0–120):', stats.threshold);
    if (input === null) return;
    const n = Number(input);
    if (Number.isNaN(n) || n < 0 || n > 120) {
      showToast('Invalid threshold');
      return;
    }
    if (auth.mode === 'guest') {
      setGuestThreshold(n);
      setGuestData(prev => prev.map(r => computeLocalScores(r, n)));
      showToast(`Pass mark updated to ${n} (Guest)`);
      return;
    }
    const res = await fetch('/api/settings/threshold', {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify({ threshold: n })
    });
    if (res.ok) {
      showToast(`Pass mark updated to ${n}`);
      fetchStats();
      fetchApplicants();
    }
  };

  const handleInlineSave = async (id, field, value, err, silent = false) => {
    if (err) { showToast(err); return; }
    if (auth.mode === 'guest') {
      setGuestData(prev => prev.map(r => r.id === id ? computeLocalScores({ ...r, [field]: value }, guestThreshold) : r));
      if (!silent) showToast('Saved (Guest)');
      return;
    }
    const start = performance.now();
    try {
      const res = await fetch(`/api/applicants/${id}`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({ [field]: value })
      });
      const ms = Math.round(performance.now() - start);
      if (ms >= 1200) setLiveStatus('slow');
      if (res.ok) {
        pendingSavesRef.current.delete(`${id}:${field}`);
        const updated = await res.json();
        setApplicants(prev => prev.map(r => r.id === id ? updated : r));
        fetchStats();
        if (!silent) showToast('Saved');
      } else {
        const data = await res.json().catch(() => ({}));
        showToast(data.error || 'Save failed');
      }
    } catch {
      pendingSavesRef.current.set(`${id}:${field}`, { id, field, value });
      setLiveStatus(navigator.onLine ? 'slow' : 'offline');
      showToast('Poor connectivity — queued to retry');
    }
  };

  const openAdd = () => {
    setEditing(null);
    setFormData({
      name: '',
      email: '',
      role_applied: activeTab === 'pulse' ? 'Pulse' : '',
      remarks: ''
    });
    setModalOpen(true);
  };

  const openEdit = row => {
    setEditing(row);
    setFormData({ ...row });
    setModalOpen(true);
  };

  const handleSaveApplicant = async e => {
    e.preventDefault();
    if (!formData.name || !formData.name.trim()) {
      showToast('Name is required');
      return;
    }
    const payload = { ...formData, category: activeTab };

    if (auth.mode === 'guest') {
      if (editing) {
        setGuestData(prev => prev.map(r => r.id === editing.id ? computeLocalScores({ ...r, ...payload }, guestThreshold) : r));
        showToast('Updated (Guest)');
      } else {
        const newRow = computeLocalScores({ ...payload, id: guestNextId.current++ }, guestThreshold);
        setGuestData(prev => [...prev, newRow]);
        showToast('Added (Guest)');
      }
      setModalOpen(false);
      return;
    }

    const url = editing ? `/api/applicants/${editing.id}` : '/api/applicants';
    const method = editing ? 'PUT' : 'POST';
    try {
      const res = await fetch(url, {
        method,
        headers: authHeaders(),
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setModalOpen(false);
        showToast(editing ? 'Updated applicant' : 'Added applicant');
        fetchApplicants();
        fetchStats();
      } else {
        showToast(data.error || 'Failed to save applicant');
      }
    } catch {
      showToast('Network error saving applicant');
    }
  };

  const handleDuplicate = async row => {
    if (auth.mode === 'guest') {
      const copy = { ...row, id: guestNextId.current++, name: `${row.name} (Copy)` };
      setGuestData(prev => [...prev, copy]);
      showToast('Duplicated (Guest)');
      return;
    }
    const res = await fetch(`/api/applicants/${row.id}/duplicate`, {
      method: 'POST',
      headers: authHeaders()
    });
    if (res.ok) {
      showToast('Applicant duplicated');
      fetchApplicants();
      fetchStats();
    }
  };

  const handleDelete = async row => {
    if (!confirm(`Delete "${row.name}"?`)) return;
    if (auth.mode === 'guest') {
      setGuestData(prev => prev.filter(r => r.id !== row.id));
      showToast('Deleted (Guest)');
      return;
    }
    const res = await fetch(`/api/applicants/${row.id}`, {
      method: 'DELETE',
      headers: authHeaders()
    });
    if (res.ok) {
      showToast('Deleted');
      fetchApplicants();
      fetchStats();
    }
  };

  const handleClearScores = async () => {
    const title = SCHEMAS[activeTab].title;
    if (!confirm(`Clear all scores for ${title}? Applicant names will be kept.`)) return;
    if (auth.mode === 'guest') {
      setGuestData(prev => prev.map(r => r.category === activeTab ? computeLocalScores({
        ...r,
        resume_i1: null, advocacy_i1: null, portfolio_i1: null, bonus_i1: null, interviewer_i1: null,
        resume_i2: null, advocacy_i2: null, portfolio_i2: null, bonus_i2: null, interviewer_i2: null
      }, guestThreshold) : r));
      showToast(`Cleared scores in ${title} (Guest)`);
      return;
    }
    const res = await fetch(`/api/applicants/clear-scores/${activeTab}`, {
      method: 'POST',
      headers: authHeaders()
    });
    if (res.ok) {
      showToast(`Cleared scores in ${title}`);
      fetchApplicants();
      fetchStats();
    }
  };

  const handleClearAll = async () => {
    const title = SCHEMAS[activeTab].title;
    if (!confirm(`DELETE ALL applicants in ${title}? This cannot be undone.`)) return;
    if (auth.mode === 'guest') {
      setGuestData(prev => prev.filter(r => r.category !== activeTab));
      showToast(`Cleared all in ${title} (Guest)`);
      return;
    }
    const res = await fetch(`/api/applicants/clear-all/${activeTab}`, {
      method: 'DELETE',
      headers: authHeaders()
    });
    if (res.ok) {
      showToast(`Cleared all in ${title}`);
      fetchApplicants();
      fetchStats();
    }
  };

  const openAddQ = () => {
    setEditingQ(null);
    setQForm({ team_set: 'Web & App', category_group: 'Set A (General)', question: '' });
    setQModalOpen(true);
  };

  const openEditQ = item => {
    setEditingQ(item);
    setQForm({ team_set: item.team_set, category_group: item.category_group, question: item.question });
    setQModalOpen(true);
  };

  const handleSaveQuestion = async e => {
    e.preventDefault();
    if (auth.mode === 'guest') {
      if (editingQ) {
        setGuestQuestions(prev => prev.map(q => q.id === editingQ.id ? { ...q, question: qForm.question } : q));
      } else {
        setGuestQuestions(prev => [...prev, { ...qForm, id: Date.now() }]);
      }
      setQModalOpen(false);
      showToast('Saved question (Guest)');
      return;
    }
    const url = editingQ ? `/api/questions/${editingQ.id}` : '/api/questions';
    const method = editingQ ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: authHeaders(),
      body: JSON.stringify(qForm)
    });
    if (res.ok) {
      setQModalOpen(false);
      showToast(editingQ ? 'Question updated' : 'Question added');
      fetchQuestions();
    }
  };

  const handleDeleteQuestion = async id => {
    if (auth.mode === 'guest') {
      setGuestQuestions(prev => prev.filter(q => q.id !== id));
      return;
    }
    const res = await fetch(`/api/questions/${id}`, {
      method: 'DELETE',
      headers: authHeaders()
    });
    if (res.ok) {
      showToast('Question removed');
      fetchQuestions();
    }
  };

  const handleExportCsv = () => {
    if (auth.mode === 'guest') {
      showToast('Export CSV is available for signed-in accounts');
      return;
    }
    window.location.href = `/api/export/${activeTab}?token=${encodeURIComponent(auth.token)}`;
  };

  if (!auth) {
    return (
      <LoginScreen
        onAdminLogin={(token, user) => {
          const displayName = user.display_name || user.email.split('@')[0];
          localStorage.setItem('pd_token', token);
          localStorage.setItem('pd_email', user.email);
          localStorage.setItem('pd_display_name', displayName);
          setMyName(displayName);
          setAuth({ mode: 'admin', token, email: user.email, display_name: displayName });
        }}
        onGuestTrial={() => {
          setAuth({ mode: 'guest', email: 'Guest Trial' });
        }}
      />
    );
  }

  const schema = SCHEMAS[activeTab];
  const teams = [...new Set(questions.map(q => q.team_set))];
  const groupedQuestions = Object.values(
    questions
      .filter(q => !qTeamFilter || q.team_set === qTeamFilter)
      .reduce((acc, q) => {
        const key = `${q.team_set}|||${q.category_group}`;
        if (!acc[key]) acc[key] = { team: q.team_set, group: q.category_group, items: [] };
        acc[key].items.push(q);
        return acc;
      }, {})
  );

  // Map cellKey ("id:field") -> peer editing it
  const cellEditors = {};
  for (const p of peers) {
    if (p.editing_cell) cellEditors[p.editing_cell] = p;
  }

  return (
    <div className="app-shell">
      <header className="topbar glass">
        <div className="topbar-brand">
          <img src="assets/pd-logo.jpg" alt="PD Logo" className="topbar-logo" />
          <img src="assets/pd-wordmark.png" alt="Programmers' Den" className="topbar-wordmark" />
          <span className="topbar-tag">Recruitment</span>
        </div>
        <div className="topbar-right">
          {auth.mode === 'admin' ? (
            <>
              <span
                className={`live-pill ${liveStatus}`}
                title={latencyMs ? `Ping: ${latencyMs}ms` : 'Connection status'}
              >
                ● {liveStatus === 'live'
                  ? `Live · ${peers.length + 1} online`
                  : liveStatus === 'slow'
                    ? `Bad connectivity (${latencyMs}ms)`
                    : 'Offline — retrying...'}
              </span>
              <button
                className="user-pill clickable-pill"
                title="Click to change your cursor name"
                onClick={() => {
                  const next = prompt('Your interviewer display name (shown on cursor):', myName);
                  if (next && next.trim()) {
                    setMyName(next.trim());
                    localStorage.setItem('pd_display_name', next.trim());
                  }
                }}
              >
                {myName}
              </button>
            </>
          ) : (
            <span className="guest-pill">Guest Trial (Hidden DB)</span>
          )}
          <button className="btn btn-secondary btn-sm" onClick={handleLogout}>Sign Out</button>
        </div>
      </header>

      <main className="container">
        <section className="stats-grid">
          <div className="stat-card glass">
            <span className="stat-label">Total</span>
            <strong className="stat-value">{stats.total}</strong>
          </div>
          <div className="stat-card glass passed">
            <span className="stat-label">Passed</span>
            <strong className="stat-value">{stats.passed}</strong>
          </div>
          <div className="stat-card glass failed">
            <span className="stat-label">Failed</span>
            <strong className="stat-value">{stats.failed}</strong>
          </div>
          <div className="stat-card glass clickable" onClick={handleThresholdEdit} title="Click to edit pass mark">
            <span className="stat-label">Pass Mark (Edit)</span>
            <strong className="stat-value">{stats.threshold}</strong>
          </div>
        </section>

        <nav className="tabs">
          {[
            ['core', 'Core Teams'],
            ['officer', 'Officer Positions'],
            ['pulse', 'Pulse Team'],
            ['questions', 'Questions'],
            ['guidelines', 'Guidelines']
          ].map(([key, label]) => (
            <button
              key={key}
              className={`tab ${activeTab === key ? 'active' : ''}`}
              data-tab={key}
              onClick={() => setActiveTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>

        {schema && (
          <section className="panel glass">
            <div className="toolbar">
              <div className="toolbar-left">
                <input
                  className="input"
                  placeholder="Search applicants..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
                <select className="select" value={resultFilter} onChange={e => setResultFilter(e.target.value)}>
                  <option value="">All Results</option>
                  <option value="Passed">Passed</option>
                  <option value="Failed">Failed</option>
                </select>
                {activeTab === 'core' && (
                  <select className="select" value={teamFilter} onChange={e => setTeamFilter(e.target.value)}>
                    <option value="">All Teams</option>
                    {CORE_TEAM_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                )}
                <button className="btn btn-secondary" onClick={() => { setSearch(''); setResultFilter(''); setTeamFilter(''); }}>
                  Clear Filters
                </button>
              </div>
              <div className="toolbar-right">
                <button className="btn btn-secondary" onClick={handleClearScores}>Clear Scores</button>
                <button className="btn btn-danger" onClick={handleClearAll}>Clear All</button>
                <button className="btn btn-secondary" onClick={handleExportCsv}>Export CSV</button>
                <button className="btn btn-primary" onClick={openAdd}>+ Add Applicant</button>
              </div>
            </div>

            <div className="table-wrapper">
              <table className={`scoring-table theme-${activeTab}`}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>TSU Email</th>
                    {schema.showRole && <th>{schema.roleLabel}</th>}
                    {schema.fields.map(f => <th key={`h1-${f.key}`}>{f.label.replace('(', 'I1 (')}</th>)}
                    <th>Total I1</th>
                    {schema.fields.map(f => <th key={`h2-${f.key}`}>{f.label.replace('(', 'I2 (')}</th>)}
                    <th>Total I2</th>
                    <th>Final</th>
                    <th>Result</th>
                    <th>Remarks</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {applicants.map(row => (
                    <tr key={row.id}>
                      <TextCell
                        id={row.id} field="name" value={row.name} placeholder="Name" bold
                        peerEditor={cellEditors[`${row.id}:name`]}
                        onFocusCell={k => { editingCellRef.current = k; }}
                        onBlurCell={() => { editingCellRef.current = ''; }}
                        onSave={handleInlineSave}
                      />
                      <TextCell
                        id={row.id} field="email" value={row.email} placeholder="email@tsu.edu.ph"
                        peerEditor={cellEditors[`${row.id}:email`]}
                        onFocusCell={k => { editingCellRef.current = k; }}
                        onBlurCell={() => { editingCellRef.current = ''; }}
                        onSave={handleInlineSave}
                      />
                      {schema.showRole && (
                        activeTab === 'core' ? (
                          <TeamCheckboxesCell
                            id={row.id}
                            value={row.role_applied}
                            peerEditor={cellEditors[`${row.id}:role_applied`]}
                            onSave={handleInlineSave}
                          />
                        ) : (
                          <TextCell
                            id={row.id} field="role_applied" value={row.role_applied} placeholder="Role/Team"
                            peerEditor={cellEditors[`${row.id}:role_applied`]}
                            onFocusCell={k => { editingCellRef.current = k; }}
                            onBlurCell={() => { editingCellRef.current = ''; }}
                            onSave={handleInlineSave}
                          />
                        )
                      )}
                      {schema.fields.map(f => (
                        <ScoreCell
                          key={`i1-${f.key}`} id={row.id} field={`${f.key}_i1`} value={row[`${f.key}_i1`]} className="i1-cell"
                          peerEditor={cellEditors[`${row.id}:${f.key}_i1`]}
                          onFocusCell={k => { editingCellRef.current = k; }}
                          onBlurCell={() => { editingCellRef.current = ''; }}
                          onSave={handleInlineSave}
                        />
                      ))}
                      <td className="total-cell">{row.total_i1}</td>
                      {schema.fields.map(f => (
                        <ScoreCell
                          key={`i2-${f.key}`} id={row.id} field={`${f.key}_i2`} value={row[`${f.key}_i2`]} className="i2-cell"
                          peerEditor={cellEditors[`${row.id}:${f.key}_i2`]}
                          onFocusCell={k => { editingCellRef.current = k; }}
                          onBlurCell={() => { editingCellRef.current = ''; }}
                          onSave={handleInlineSave}
                        />
                      ))}
                      <td className="total-cell">{row.total_i2}</td>
                      <td className="final-cell">{row.final_score}</td>
                      <td className="num">
                        <span className={`badge ${row.result === 'Passed' ? 'badge-passed' : 'badge-failed'}`}>
                          {row.result}
                        </span>
                      </td>
                      <TextCell
                        id={row.id} field="remarks" value={row.remarks} placeholder="Add note..."
                        peerEditor={cellEditors[`${row.id}:remarks`]}
                        onFocusCell={k => { editingCellRef.current = k; }}
                        onBlurCell={() => { editingCellRef.current = ''; }}
                        onSave={handleInlineSave}
                      />
                      <td>
                        <div className="row-actions">
                          <button className="icon-btn" onClick={() => openEdit(row)}>Edit</button>
                          <button className="icon-btn" onClick={() => handleDuplicate(row)}>Copy</button>
                          <button className="icon-btn del" onClick={() => handleDelete(row)}>Del</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {applicants.length === 0 && (
                <div className="empty-state">
                  {auth.mode === 'guest'
                    ? 'Guest sandbox is empty. Click "+ Add Applicant" to try adding and scoring!'
                    : 'No applicants found.'}
                </div>
              )}
            </div>
          </section>
        )}

        {activeTab === 'questions' && (
          <section className="panel glass">
            <div className="toolbar">
              <div className="toolbar-left">
                <select className="select" value={qTeamFilter} onChange={e => setQTeamFilter(e.target.value)}>
                  <option value="">All Teams</option>
                  {teams.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="toolbar-right">
                <button className="btn btn-primary" onClick={openAddQ}>+ Add Question</button>
              </div>
            </div>
            <div className="questions-grid">
              {groupedQuestions.map(g => (
                <div className="q-card glass-inner" key={`${g.team}-${g.group}`}>
                  <div className="q-card-header">
                    <strong>{g.team}</strong>
                    <span>{g.group}</span>
                  </div>
                  <ul className="q-list">
                    {g.items.map(item => (
                      <li className="q-item" key={item.id}>
                        <span>{item.question}</span>
                        <div className="row-actions">
                          <button className="icon-btn" onClick={() => openEditQ(item)}>Edit</button>
                          <button className="icon-btn del" onClick={() => handleDeleteQuestion(item.id)}>×</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {groupedQuestions.length === 0 && (
              <div className="empty-state">No questions yet. Click "+ Add Question" to create one.</div>
            )}
          </section>
        )}

        {activeTab === 'guidelines' && (
          <section className="panel glass">
            <div className="guidelines-layout">
              <div className="guide-card glass-inner">
                <h2>Officer Guidelines</h2>
                <ol className="steps-list">
                  <li><strong>Document Verification:</strong> Collect Resume and Past Positions Document (if officer position).</li>
                  <li><strong>Interview Proper:</strong> Proceed with Set A general questions.</li>
                  <li><strong>Setup:</strong> Allow the candidate time to set up their device.</li>
                  <li><strong>Briefing:</strong> Inform them of the 8-minute max presentation limit.</li>
                  <li><strong>Project Showcase:</strong> Let the candidate present their work.</li>
                  <li><strong>Follow-Up Questions:</strong> Ask clarifying questions (Set B / Set C).</li>
                  <li><strong>Scoring:</strong> Evaluate 0–100. Do not reveal scores to the candidate.</li>
                </ol>
              </div>
              <div className="guide-card glass-inner accent-card">
                <h2>Schedule & Weights</h2>
                <p><strong>When:</strong> 10:00 AM – 1:00 PM, July 28</p>
                <p><strong>Reminder:</strong> Mag lunch na before 10:00 AM.</p>
                <ul className="weights-list">
                  <li><strong>Core Teams (Max 120):</strong> Resume 30%, Port/Proj 50%, Bonus 20%, Interviewer 20%</li>
                  <li><strong>Officer Positions (Max 100):</strong> Resume 20%, Advocacy 20%, Portfolio 30%, Interview 30%</li>
                  <li><strong>Pulse Team (Max 100):</strong> Resume 20%, Portfolio 60%, Interviewer 20%</li>
                  <li><strong>Final:</strong> Average of Total I1 & I2 (Passed ≥ {stats.threshold})</li>
                </ul>
              </div>
            </div>
          </section>
        )}
      </main>

      {modalOpen && schema && (
        <div className="modal">
          <div className="modal-backdrop" onClick={() => setModalOpen(false)} />
          <div className="modal-content glass">
            <div className="modal-header">
              <h2>{editing ? `Edit ${editing.name}` : `Add to ${schema.title}`}</h2>
              <button className="modal-close" onClick={() => setModalOpen(false)}>×</button>
            </div>
            <form onSubmit={handleSaveApplicant}>
              <div className="form-row">
                <div className="form-group">
                  <label>Name *</label>
                  <input className="input" required value={formData.name || ''} onChange={e => setFormData({ ...formData, name: e.target.value })} />
                </div>
                <div className="form-group">
                  <label>TSU Email</label>
                  <input className="input" type="email" value={formData.email || ''} onChange={e => setFormData({ ...formData, email: e.target.value })} />
                </div>
              </div>
              <div className="form-row">
                {schema.showRole && (
                  <div className="form-group">
                    <label>{schema.roleLabel}</label>
                    {activeTab === 'core' ? (
                      <div className="team-checks modal-team-checks">
                        {CORE_TEAM_OPTIONS.map(team => {
                          const current = parseTeams(formData.role_applied);
                          const checked = current.includes(team);
                          return (
                            <label key={team} className={`team-check-pill ${checked ? 'checked' : ''}`}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const next = checked
                                    ? current.filter(t => t !== team)
                                    : [...current, team];
                                  setFormData({ ...formData, role_applied: next.join(', ') });
                                }}
                              />
                              <span>{team}</span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <input className="input" value={formData.role_applied || ''} onChange={e => setFormData({ ...formData, role_applied: e.target.value })} />
                    )}
                  </div>
                )}
                <div className="form-group">
                  <label>Remarks</label>
                  <input className="input" value={formData.remarks || ''} onChange={e => setFormData({ ...formData, remarks: e.target.value })} />
                </div>
              </div>

              <div className="form-divider">Interviewer 1 (0–100)</div>
              <div className="form-scores">
                {schema.fields.map(f => (
                  <div className="form-group" key={`m1-${f.key}`}>
                    <label>{f.label}</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={formData[`${f.key}_i1`] ?? ''}
                      onChange={e => setFormData({ ...formData, [`${f.key}_i1`]: e.target.value === '' ? null : Number(e.target.value) })}
                    />
                  </div>
                ))}
              </div>

              <div className="form-divider">Interviewer 2 (0–100)</div>
              <div className="form-scores">
                {schema.fields.map(f => (
                  <div className="form-group" key={`m2-${f.key}`}>
                    <label>{f.label}</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={formData[`${f.key}_i2`] ?? ''}
                      onChange={e => setFormData({ ...formData, [`${f.key}_i2`]: e.target.value === '' ? null : Number(e.target.value) })}
                    />
                  </div>
                ))}
              </div>

              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {qModalOpen && (
        <div className="modal">
          <div className="modal-backdrop" onClick={() => setQModalOpen(false)} />
          <div className="modal-content glass">
            <div className="modal-header">
              <h2>{editingQ ? 'Edit Question' : 'Add Question'}</h2>
              <button className="modal-close" onClick={() => setQModalOpen(false)}>×</button>
            </div>
            <form onSubmit={handleSaveQuestion}>
              {!editingQ && (
                <div className="form-row">
                  <div className="form-group">
                    <label>Team Set</label>
                    <select className="select" value={qForm.team_set} onChange={e => setQForm({ ...qForm, team_set: e.target.value })}>
                      <option value="Web & App">Web & App</option>
                      <option value="Multimedia / Pulse">Multimedia / Pulse</option>
                      <option value="Game Dev">Game Dev</option>
                      <option value="Compe Team">Compe Team</option>
                      <option value="Officers">Officers</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Group</label>
                    <input className="input" required value={qForm.category_group} onChange={e => setQForm({ ...qForm, category_group: e.target.value })} />
                  </div>
                </div>
              )}
              <div className="form-group">
                <label>Question *</label>
                <textarea className="input" rows="3" required value={qForm.question} onChange={e => setQForm({ ...qForm, question: e.target.value })} />
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setQModalOpen(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Save</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && <div className="toast glass">{toast}</div>}

      {/* Figma-style Live Cursors */}
      {auth.mode === 'admin' && peers.length > 0 && (
        <div className="cursors-layer" aria-hidden="true">
          {peers
            .filter(p => p.active_tab === activeTab)
            .map(p => (
              <div
                key={p.client_id}
                className="remote-cursor"
                style={{
                  transform: `translate3d(${(p.x || 0) * 100}vw, ${(p.y || 0) * 100}vh, 0)`
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill={p.color || '#8b5cf6'}>
                  <path d="M4 2l16 9-7 2-3 8L4 2z" stroke="#ffffff" strokeWidth="2" strokeLinejoin="round" />
                </svg>
                <span className="cursor-label" style={{ background: p.color || '#8b5cf6' }}>
                  {p.name}
                </span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
