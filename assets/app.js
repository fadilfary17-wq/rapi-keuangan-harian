(() => {
  'use strict';

  const STORAGE = 'keuanganFadil.v1';
  const SETTINGS = 'keuanganFadil.settings.v1';
  const DEFAULT_CATEGORIES = {
    income: ['Gaji', 'Freelance', 'Bonus', 'Lainnya'],
    expense: ['Makan', 'Transport', 'Tagihan', 'Belanja', 'Kesehatan', 'Lainnya']
  };
  const COLORS = ['#187451', '#e49a5a', '#6686b4', '#b87088', '#8c9f50', '#8271ae', '#50a0a4', '#b58b4a'];
  const emptyData = () => ({ transactions: [], goals: [], savingsLogs: [], categories: [] });
  let data = emptyData();
  let settings = loadSettings();
  let monthlyChart = null;
  let categoryChart = null;
  let activeView = 'dashboard';
  let busy = false;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const currency = value => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value) || 0);
  const number = value => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Number(value) || 0);
  const today = () => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const thisMonth = () => today().slice(0, 7);
  const id = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `kf-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const localDateString = value => {
    const text = String(value || '').trim();
    if (!text) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) return text.slice(0, 10);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const monthOf = value => localDateString(value).slice(0, 7);
  const periodTransactions = () => {
    const from = $('#transaction-from').value;
    const to = $('#transaction-to').value;
    if (from || to) return data.transactions.filter(tx => (!from || tx.date >= from) && (!to || tx.date <= to));
    return transactionsInMonth($('#transaction-month').value || thisMonth());
  };
  const displayDate = value => {
    if (!value) return '—';
    const d = new Date(`${localDateString(value)}T12:00:00`);
    return Number.isNaN(d.getTime()) ? escapeHtml(value) : new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  };
  const monthLabel = value => {
    if (!value) return '';
    const d = new Date(`${value}-01T12:00:00`);
    return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat('id-ID', { month: 'short', year: '2-digit' }).format(d);
  };
  const goalBalance = () => data.goals.reduce((sum, goal) => sum + (Number(goal.current_amount) || 0), 0);
  const netSavingsInMonth = month => data.savingsLogs.filter(log => monthOf(log.created_at) === month).reduce((sum, log) => sum + (log.type === 'deposit' ? 1 : -1) * (Number(log.amount) || 0), 0);
  const transactionsInMonth = month => data.transactions.filter(tx => monthOf(tx.date) === month);
  const totals = list => list.reduce((acc, tx) => {
    if (tx.type === 'income') acc.income += Number(tx.amount) || 0;
    if (tx.type === 'expense') acc.expense += Number(tx.amount) || 0;
    return acc;
  }, { income: 0, expense: 0 });

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS)) || { url: '', token: '' }; }
    catch { return { url: '', token: '' }; }
  }
  function saveLocal() {
    localStorage.setItem(STORAGE, JSON.stringify(data));
  }
  function loadLocal() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE));
      data = normalizeData(stored || {});
    } catch { data = emptyData(); }
  }
  function normalizeData(source) {
    const next = { ...emptyData(), ...(source || {}) };
    next.transactions = (Array.isArray(next.transactions) ? next.transactions : []).map(tx => ({ ...tx, date: localDateString(tx.date) }));
    next.goals = (Array.isArray(next.goals) ? next.goals : []).map(goal => ({ ...goal, deadline: localDateString(goal.deadline) }));
    next.savingsLogs = Array.isArray(next.savingsLogs) ? next.savingsLogs : [];
    next.categories = Array.isArray(next.categories) ? next.categories : [];
    return next;
  }
  function isRemote() { return Boolean(settings.url && settings.token); }
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), 2700);
  }
  function setBusy(value) { busy = value; }
  function setConnection() {
    const dot = $('#connection-dot');
    const label = $('#connection-label');
    const detail = $('#connection-detail');
    dot.classList.toggle('online', isRemote());
    label.textContent = isRemote() ? 'Google Spreadsheet' : 'Penyimpanan lokal';
    detail.textContent = isRemote() ? 'Data terhubung ke Apps Script.' : 'Data tersimpan di browser ini.';
    const status = $('#settings-status');
    if (status) {
      status.className = 'settings-status' + (isRemote() ? ' ok' : '');
      status.textContent = isRemote() ? `Terhubung ke ${settings.url}` : 'Mode lokal aktif. Data tersimpan hanya di browser yang sedang digunakan.';
    }
    if ($('#script-url')) $('#script-url').value = settings.url || '';
    if ($('#api-token')) $('#api-token').value = settings.token || '';
  }
  function setSettingsStatus(message, kind = '') {
    const el = $('#settings-status');
    el.className = `settings-status${kind ? ` ${kind}` : ''}`;
    el.textContent = message;
  }

  function jsonp(url, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const callback = `__kfCallback_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const script = document.createElement('script');
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        delete window[callback];
        script.remove();
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error('Koneksi Apps Script melewati batas waktu.')); }, timeout);
      window[callback] = result => { cleanup(); resolve(result); };
      script.onerror = () => { cleanup(); reject(new Error('Tidak dapat membaca respons Apps Script. Periksa URL, token, dan akses deployment.')); };
      const target = new URL(url);
      target.searchParams.set('action', 'read');
      target.searchParams.set('token', settings.token);
      target.searchParams.set('callback', callback);
      target.searchParams.set('_', String(Date.now()));
      script.src = target.toString();
      document.head.appendChild(script);
    });
  }
  async function remoteRead() {
    const result = await jsonp(settings.url);
    if (!result || result.ok !== true || !result.data) throw new Error(result?.error || 'Respons backend tidak sesuai.');
    data = normalizeData(result.data);
    return data;
  }
  async function refreshData(showToast = false) {
    if (isRemote()) {
      try {
        await remoteRead();
      } catch (error) {
        setSettingsStatus(`${error.message} Data layar tetap menampilkan muatan terakhir.`, 'err');
        throw error;
      }
    } else loadLocal();
    renderAll();
    if (showToast) toast(isRemote() ? 'Data berhasil dimuat ulang.' : 'Data lokal dimuat ulang.');
  }
  async function remotePost(payload) {
    // text/plain is a CORS-safelisted content type; Apps Script may redirect its response.
    // The opaque POST is followed by a JSONP read so UI success reflects spreadsheet state.
    await fetch(settings.url, {
      method: 'POST', mode: 'no-cors', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ...payload, token: settings.token })
    });
    await remoteRead();
  }
  async function mutate(payload, verify) {
    if (busy) throw new Error('Tunggu operasi sebelumnya selesai.');
    setBusy(true);
    try {
      if (isRemote()) {
        await remotePost(payload);
        if (verify && !verify(data)) throw new Error('Perubahan belum terlihat di spreadsheet. Coba muat ulang atau periksa koneksi.');
      } else {
        applyLocal(payload);
        saveLocal();
      }
      renderAll();
      return true;
    } finally { setBusy(false); }
  }
  function applyLocal(payload) {
    if (payload.action === 'transaction.upsert') {
      const tx = payload.transaction;
      const index = data.transactions.findIndex(item => item.id === tx.id);
      if (index < 0) data.transactions.push(tx); else data.transactions[index] = tx;
      const existing = data.categories.some(c => c.type === tx.type && c.name.toLowerCase() === tx.category.toLowerCase());
      if (!existing) data.categories.push({ name: tx.category, type: tx.type });
    } else if (payload.action === 'transaction.delete') {
      data.transactions = data.transactions.filter(tx => tx.id !== payload.id);
    } else if (payload.action === 'goal.create') {
      data.goals.push(payload.goal);
    } else if (payload.action === 'savings.move') {
      const goal = data.goals.find(item => item.id === payload.goal_id);
      if (!goal) throw new Error('Target tabungan tidak ditemukan.');
      const amount = Number(payload.amount) || 0;
      if (payload.type === 'withdraw' && amount > Number(goal.current_amount)) throw new Error('Saldo tabungan tidak mencukupi.');
      goal.current_amount = Number(goal.current_amount) + (payload.type === 'deposit' ? amount : -amount);
      goal.status = Number(goal.current_amount) >= Number(goal.target_amount) ? 'completed' : 'active';
      goal.updated_at = payload.created_at;
      data.savingsLogs.push({ id: payload.id, goal_id: payload.goal_id, type: payload.type, amount, account: payload.account, note: payload.note, created_at: payload.created_at });
    } else if (payload.action === 'category.add') {
      if (!data.categories.some(c => c.type === payload.category.type && c.name.toLowerCase() === payload.category.name.toLowerCase())) data.categories.push(payload.category);
    }
  }

  function optionsFor(type, selected = '') {
    const defaults = DEFAULT_CATEGORIES[type] || [];
    const saved = data.categories.filter(c => c.type === type || !c.type).map(c => c.name);
    const names = [...new Set([...defaults, ...saved])].sort((a, b) => a.localeCompare(b, 'id'));
    if (selected && !names.some(name => name.toLowerCase() === selected.toLowerCase())) names.unshift(selected);
    return names.map(name => `<option value="${escapeHtml(name)}"${name === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
  }
  function emptyBlock(title, message, action = '') {
    return `<div class="empty"><strong>${escapeHtml(title)}</strong>${escapeHtml(message)}${action ? `<div style="margin-top:13px">${action}</div>` : ''}</div>`;
  }
  function table(rows, headers, empty) {
    if (!rows.length) return empty;
    const body = Array.isArray(rows) ? rows.join('') : String(rows);
    return `<table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
  }
  function txRows(list, withActions = false) {
    return list.map(tx => `<tr><td>${displayDate(tx.date)}</td><td><span class="tag ${tx.type === 'income' ? 'income-tag' : 'expense-tag'}">${tx.type === 'income' ? 'Pemasukan' : 'Pengeluaran'}</span></td><td>${escapeHtml(tx.category)}</td><td>${escapeHtml(tx.account || '—')}</td><td class="amount ${tx.type}">${tx.type === 'income' ? '+' : '−'} ${currency(tx.amount)}</td><td class="muted">${escapeHtml(tx.note || '—')}</td>${withActions ? `<td><div class="row-actions"><button class="button icon small" data-edit-tx="${escapeHtml(tx.id)}" aria-label="Edit transaksi">✎</button><button class="button icon small danger" data-delete-tx="${escapeHtml(tx.id)}" aria-label="Hapus transaksi">×</button></div></td>` : ''}</tr>`).join('');
  }
  function renderDashboard() {
    const month = $('#dashboard-month').value || thisMonth();
    const monthTx = transactionsInMonth(month);
    const sums = totals(monthTx);
    const difference = sums.income - sums.expense;
    const savingsFlow = netSavingsInMonth(month);
    const netCash = difference - savingsFlow;
    $('#sum-income').textContent = currency(sums.income);
    $('#sum-expense').textContent = currency(sums.expense);
    $('#sum-difference').textContent = currency(difference);
    $('#sum-difference').className = `card-value ${difference > 0 ? 'positive' : difference < 0 ? 'negative' : ''}`;
    $('#sum-difference-hint').textContent = difference > 0 ? 'Surplus pada bulan ini' : difference < 0 ? 'Defisit pada bulan ini' : 'Pemasukan dikurangi pengeluaran';
    $('#sum-savings').textContent = currency(goalBalance());
    $('#sum-net').textContent = currency(netCash);
    $('#sum-net').className = `card-value ${netCash > 0 ? 'positive' : netCash < 0 ? 'negative' : ''}`;
    $('#recent-table').innerHTML = table(txRows([...data.transactions].sort((a, b) => `${b.date}${b.created_at || ''}`.localeCompare(`${a.date}${a.created_at || ''}`)).slice(0, 6)), ['Tanggal', 'Jenis', 'Kategori', 'Akun', 'Nominal', 'Catatan'], emptyBlock('Belum ada transaksi', 'Catatan pemasukan dan pengeluaran akan muncul di sini.', '<button class="button primary small" data-goto="transactions">Catat transaksi</button>'));
    renderCharts(month);
  }
  function renderCharts(selectedMonth) {
    if (!window.Chart) {
      $('.grid-two').innerHTML = '<section class="panel">Grafik belum dapat dimuat. Periksa koneksi internet untuk memuat Chart.js.</section>';
      return;
    }
    const monthKeys = [];
    const anchor = new Date(`${selectedMonth}-01T12:00:00`);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(anchor.getFullYear(), anchor.getMonth() - i, 1, 12);
      monthKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    const income = monthKeys.map(m => totals(transactionsInMonth(m)).income);
    const expense = monthKeys.map(m => totals(transactionsInMonth(m)).expense);
    const savings = monthKeys.map(m => netSavingsInMonth(m));
    const monthlyData = { labels: monthKeys.map(monthLabel), datasets: [
        { label: 'Pemasukan', data: income, backgroundColor: '#187451', borderRadius: 5, maxBarThickness: 24 },
        { label: 'Pengeluaran', data: expense, backgroundColor: '#e49a5a', borderRadius: 5, maxBarThickness: 24 },
        { label: 'Tabungan bersih', data: savings, backgroundColor: '#9fb1a4', borderRadius: 5, maxBarThickness: 24 }
      ] };
    if (monthlyChart) {
      monthlyChart.data = monthlyData;
      monthlyChart.update('none');
    } else {
      monthlyChart = new Chart($('#monthly-chart'), {
        type: 'bar', data: monthlyData,
        options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { position: 'bottom', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, font: { family: 'DM Sans', size: 10 } } }, tooltip: { callbacks: { label: context => `${context.dataset.label}: ${currency(context.raw)}` } } }, scales: { x: { grid: { display: false }, ticks: { font: { family: 'DM Sans', size: 10 } } }, y: { beginAtZero: true, grid: { color: '#edf1ed' }, ticks: { font: { family: 'DM Sans', size: 10 }, callback: value => value === 0 ? 'Rp 0' : `Rp ${number(value)}` } } } }
      });
    }
    const catMap = new Map();
    transactionsInMonth(selectedMonth).filter(tx => tx.type === 'expense').forEach(tx => catMap.set(tx.category, (catMap.get(tx.category) || 0) + (Number(tx.amount) || 0)));
    const catEntries = [...catMap.entries()].sort((a, b) => b[1] - a[1]);
    const categoryData = catEntries.length
      ? { labels: catEntries.map(x => x[0]), datasets: [{ data: catEntries.map(x => x[1]), backgroundColor: catEntries.map((_, i) => COLORS[i % COLORS.length]), borderWidth: 2, borderColor: '#fff', hoverOffset: 5 }] }
      : { labels: ['Belum ada data'], datasets: [{ data: [0], backgroundColor: ['#edf1ed'], borderWidth: 2, borderColor: '#fff', hoverOffset: 0 }] };
    if (categoryChart) {
      categoryChart.data = categoryData;
      categoryChart.update('none');
    } else {
      categoryChart = new Chart($('#category-chart'), {
        type: 'doughnut', data: categoryData,
        options: { responsive: true, maintainAspectRatio: false, cutout: '66%', plugins: { legend: { position: 'bottom', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, font: { family: 'DM Sans', size: 10 }, padding: 13 } }, tooltip: { callbacks: { label: context => `${context.label}: ${currency(context.raw)}` } } } }
      });
    }
  }
  function renderTransactions() {
    const rowsInPeriod = periodTransactions();
    const filter = $('#type-filter').value;
    const filtered = rowsInPeriod.filter(tx => filter === 'all' || tx.type === filter).sort((a, b) => `${b.date}${b.created_at || ''}`.localeCompare(`${a.date}${a.created_at || ''}`));
    const sums = totals(rowsInPeriod);
    const difference = sums.income - sums.expense;
    $('#tx-income').textContent = currency(sums.income);
    $('#tx-expense').textContent = currency(sums.expense);
    $('#tx-difference').textContent = currency(difference);
    $('#tx-difference').className = `card-value ${difference > 0 ? 'positive' : difference < 0 ? 'negative' : ''}`;
    $('#tx-difference-hint').textContent = difference > 0 ? 'Surplus' : difference < 0 ? 'Defisit' : 'Belum ada transaksi';
    $('#tx-count').textContent = `${filtered.length} transaksi`;
    $('#transactions-table').innerHTML = table(txRows(filtered, true), ['Tanggal', 'Jenis', 'Kategori', 'Akun', 'Nominal', 'Catatan', 'Aksi'], emptyBlock('Belum ada transaksi', 'Pilih bulan lain atau tambahkan catatan pertama.', '<button class="button primary small" data-open-transaction>Tambah transaksi</button>'));
    const daily = new Map();
    rowsInPeriod.forEach(tx => {
      if (!daily.has(tx.date)) daily.set(tx.date, { income: 0, expense: 0 });
      daily.get(tx.date)[tx.type] += Number(tx.amount) || 0;
    });
    const dailyRows = [...daily.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, s]) => `<tr><td>${displayDate(date)}</td><td class="amount income">${currency(s.income)}</td><td class="amount expense">${currency(s.expense)}</td><td class="amount">${currency(s.income - s.expense)}</td></tr>`);
    $('#daily-table').innerHTML = table(dailyRows, ['Tanggal', 'Pemasukan', 'Pengeluaran', 'Selisih'], emptyBlock('Belum ada rekap', 'Rekap harian muncul setelah transaksi dicatat.'));
    const cats = new Map();
    rowsInPeriod.forEach(tx => {
      const key = `${tx.type}\u0000${tx.category}`;
      if (!cats.has(key)) cats.set(key, { type: tx.type, name: tx.category, total: 0, count: 0 });
      const row = cats.get(key); row.total += Number(tx.amount) || 0; row.count++;
    });
    const catRows = [...cats.values()].sort((a, b) => b.total - a.total).map(row => `<tr><td>${escapeHtml(row.name)}</td><td><span class="tag ${row.type === 'income' ? 'income-tag' : 'expense-tag'}">${row.type === 'income' ? 'Pemasukan' : 'Pengeluaran'}</span></td><td>${row.count}</td><td class="amount">${currency(row.total)}</td></tr>`);
    $('#category-table').innerHTML = table(catRows, ['Kategori', 'Jenis', 'Jumlah', 'Total'], emptyBlock('Belum ada rekap', 'Rekap kategori muncul setelah transaksi dicatat.'));
  }
  function renderSavings() {
    const goals = [...data.goals].sort((a, b) => String(a.name).localeCompare(String(b.name), 'id'));
    const totalTarget = goals.reduce((sum, goal) => sum + (Number(goal.target_amount) || 0), 0);
    const current = goalBalance();
    const allTimeDeposits = data.savingsLogs.filter(x => x.type === 'deposit').reduce((sum, x) => sum + Number(x.amount || 0), 0);
    $('#savings-overview').innerHTML = `<article class="summary-card"><div class="card-top">Saldo tabungan <span class="card-icon">◎</span></div><div class="card-value">${currency(current)}</div><div class="card-hint">Saldo target saat ini</div></article><article class="summary-card"><div class="card-top">Total target <span class="card-icon">⌖</span></div><div class="card-value">${currency(totalTarget)}</div><div class="card-hint">Akumulasi nominal tujuan</div></article><article class="summary-card"><div class="card-top">Total setoran <span class="card-icon">↗</span></div><div class="card-value">${currency(allTimeDeposits)}</div><div class="card-hint">Sepanjang waktu, sebelum penarikan</div></article>`;
    $('#goal-count').textContent = `${goals.length} target`;
    $('#goals-list').innerHTML = goals.length ? goals.map(goal => {
      const amount = Number(goal.current_amount) || 0; const target = Number(goal.target_amount) || 0; const pct = target ? Math.min(100, Math.max(0, amount / target * 100)) : 0;
      return `<article class="goal-card"><div class="goal-top"><div><div class="goal-name">${escapeHtml(goal.name)}</div><div class="goal-deadline">${goal.deadline ? `Target ${displayDate(goal.deadline)}` : 'Tanpa tenggat'}</div></div><span class="tag ${goal.status === 'completed' ? 'income-tag' : ''}">${goal.status === 'completed' ? 'Tercapai' : 'Berjalan'}</span></div><div class="goal-amount">${currency(amount)}</div><div class="goal-target">dari ${currency(target)}</div><div class="progress"><span style="width:${pct}%"></span></div><div class="goal-footer"><span>${number(pct)}% tercapai</span><span>${currency(Math.max(0, target - amount))} tersisa</span></div><div class="goal-buttons"><button class="button soft small" data-move-goal="deposit" data-goal-id="${escapeHtml(goal.id)}">＋ Setor</button><button class="button small" data-move-goal="withdraw" data-goal-id="${escapeHtml(goal.id)}">− Tarik</button></div></article>`;
    }).join('') : emptyBlock('Belum ada target tabungan', 'Buat target pribadi saat sudah siap. Saldo awalnya selalu Rp 0.', '<button class="button primary small" data-open-goal>Buat target tabungan</button>');
    const logRows = [...data.savingsLogs].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(log => {
      const goal = data.goals.find(g => g.id === log.goal_id);
      return `<tr><td>${displayDate(log.created_at)}</td><td>${escapeHtml(goal?.name || 'Target dihapus')}</td><td><span class="tag ${log.type === 'deposit' ? 'income-tag' : 'expense-tag'}">${log.type === 'deposit' ? 'Setor' : 'Tarik'}</span></td><td>${escapeHtml(log.account || '—')}</td><td class="amount ${log.type === 'deposit' ? 'income' : 'expense'}">${log.type === 'deposit' ? '+' : '−'} ${currency(log.amount)}</td><td class="muted">${escapeHtml(log.note || '—')}</td></tr>`;
    });
    $('#savings-log-table').innerHTML = table(logRows, ['Tanggal', 'Target', 'Jenis', 'Akun', 'Nominal', 'Catatan'], emptyBlock('Belum ada mutasi', 'Setoran atau penarikan akan tercatat di sini.'));
  }
  function renderAll() {
    setConnection();
    renderDashboard();
    renderTransactions();
    renderSavings();
  }
  function goTo(view) {
    activeView = view;
    $$('.screen').forEach(screen => screen.classList.toggle('active', screen.id === `view-${view}`));
    $$('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
    if (view === 'dashboard') renderDashboard();
    if (view === 'transactions') renderTransactions();
    if (view === 'savings') renderSavings();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function openModal(title, html) {
    $('#modal-title').textContent = title;
    $('#modal-content').innerHTML = html;
    $('#modal-backdrop').classList.add('open');
    setTimeout(() => $('#modal-content input, #modal-content select')?.focus(), 30);
  }
  function closeModal() { $('#modal-backdrop').classList.remove('open'); $('#modal-content').innerHTML = ''; }
  function moneyField(idName, label, value = '', required = true) {
    return `<div class="field"><label for="${idName}">${label}</label><div class="input-money"><span>Rp</span><input id="${idName}" name="${idName}" inputmode="numeric" autocomplete="off" placeholder="0" value="${value ? number(value) : ''}" ${required ? 'required' : ''}></div></div>`;
  }
  function readMoney(input) { return Number(String(input || '').replace(/[^0-9]/g, '')) || 0; }
  function formatMoneyInput(input) { const value = readMoney(input.value); input.value = value ? number(value) : ''; }
  function openTransactionForm(tx = null) {
    const type = tx?.type || 'expense';
    openModal(tx ? 'Edit transaksi' : 'Catat transaksi', `<form id="transaction-form" data-id="${escapeHtml(tx?.id || '')}"><div class="form-grid"><div class="field"><label for="tx-date">Tanggal</label><input id="tx-date" name="date" type="date" value="${escapeHtml(tx ? localDateString(tx.date) : today())}" required></div><div class="field"><label for="tx-type">Jenis</label><select id="tx-type" name="type"><option value="income"${type === 'income' ? ' selected' : ''}>Pemasukan</option><option value="expense"${type === 'expense' ? ' selected' : ''}>Pengeluaran</option></select></div><div class="field"><label for="tx-category">Kategori</label><div style="display:flex;gap:6px"><select id="tx-category" name="category" required style="flex:1">${optionsFor(type, tx?.category || '')}</select><button type="button" id="add-category-inline" class="button" aria-label="Tambah kategori">＋</button></div></div><div class="field"><label for="tx-account">Akun</label><input id="tx-account" name="account" value="${escapeHtml(tx?.account || '')}" placeholder="Tunai, bank, e-wallet" required></div>${moneyField('tx-amount', 'Nominal', tx?.amount || '')}<div class="field"><label for="tx-note">Catatan</label><input id="tx-note" name="note" value="${escapeHtml(tx?.note || '')}" maxlength="240" placeholder="Opsional"></div></div><div class="modal-actions"><button class="button" type="button" data-cancel>Batalkan</button><button class="button primary" type="submit">${tx ? 'Simpan perubahan' : 'Simpan transaksi'}</button></div></form>`);
  }
  function openGoalForm() {
    openModal('Buat target tabungan', `<form id="goal-form"><div class="form-grid"><div class="field full"><label for="goal-name">Nama target</label><input id="goal-name" name="name" maxlength="100" placeholder="Nama target Anda" required></div>${moneyField('goal-target', 'Nominal target')}<div class="field"><label for="goal-deadline">Tenggat <span class="muted">(opsional)</span></label><input id="goal-deadline" name="deadline" type="date"></div></div><p class="field-help" style="margin-top:12px">Saldo awal target ini Rp 0. Setoran dan penarikan akan masuk ke riwayat mutasi.</p><div class="modal-actions"><button class="button" type="button" data-cancel>Batalkan</button><button class="button primary" type="submit">Buat target</button></div></form>`);
  }
  function openMoveForm(goalId, type) {
    const goal = data.goals.find(item => item.id === goalId);
    if (!goal) return;
    const isDeposit = type === 'deposit';
    openModal(isDeposit ? 'Setor tabungan' : 'Tarik tabungan', `<form id="move-form" data-goal-id="${escapeHtml(goalId)}" data-type="${type}"><p style="margin:0 0 15px;color:var(--muted);font-size:12px">${escapeHtml(goal.name)} · saldo saat ini <strong style="color:var(--ink)">${currency(goal.current_amount)}</strong></p><div class="form-grid">${moneyField('move-amount', 'Nominal')}<div class="field"><label for="move-account">Akun</label><input id="move-account" name="account" placeholder="Tunai, bank, e-wallet" required></div><div class="field full"><label for="move-note">Catatan <span class="muted">(opsional)</span></label><input id="move-note" name="note" maxlength="240" placeholder="Catatan singkat"></div></div><div class="modal-actions"><button class="button" type="button" data-cancel>Batalkan</button><button class="button primary" type="submit">${isDeposit ? 'Simpan setoran' : 'Simpan penarikan'}</button></div></form>`);
  }
  function updateCategoryOptions() {
    const type = $('#tx-type').value;
    const select = $('#tx-category');
    const prior = select.value;
    select.innerHTML = optionsFor(type, '');
    if ([...select.options].some(option => option.value === prior)) select.value = prior;
  }
  async function addCategoryFromForm() {
    const name = window.prompt('Nama kategori baru:');
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed) return toast('Nama kategori tidak boleh kosong.');
    if (trimmed.length > 60) return toast('Nama kategori maksimal 60 karakter.');
    const type = $('#tx-type').value;
    const known = [...DEFAULT_CATEGORIES[type], ...data.categories.filter(c => c.type === type).map(c => c.name)];
    if (known.some(item => item.toLowerCase() === trimmed.toLowerCase())) return toast('Kategori itu sudah tersedia.');
    const category = { name: trimmed, type };
    try {
      await mutate({ action: 'category.add', category });
      updateCategoryOptions();
      $('#tx-category').value = trimmed;
      toast('Kategori ditambahkan.');
    } catch (error) { toast(error.message); }
  }
  function exportCsv() {
    const month = $('#transaction-month').value || thisMonth();
    const from = $('#transaction-from').value;
    const to = $('#transaction-to').value;
    const rows = periodTransactions().sort((a, b) => a.date.localeCompare(b.date));
    const columns = ['Tanggal', 'Jenis', 'Kategori', 'Akun', 'Nominal_IDR', 'Catatan'];
    const csvCell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const csv = '\ufeff' + [columns, ...rows.map(tx => [tx.date, tx.type === 'income' ? 'Pemasukan' : 'Pengeluaran', tx.category, tx.account, Number(tx.amount) || 0, tx.note || ''])].map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const filenamePeriod = from || to ? `${from || 'awal'}-sampai-${to || 'akhir'}` : month;
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `keuangan-fadil-${filenamePeriod}.csv`; a.click(); URL.revokeObjectURL(a.href);
  }

  document.addEventListener('click', async event => {
    const viewButton = event.target.closest('[data-view]');
    if (viewButton) return goTo(viewButton.dataset.view);
    const goto = event.target.closest('[data-goto]');
    if (goto) return goTo(goto.dataset.goto);
    if (event.target.closest('#quick-add, #add-transaction, [data-open-transaction]')) { openTransactionForm(); return; }
    if (event.target.closest('#add-goal, [data-open-goal]')) { openGoalForm(); return; }
    if (event.target.closest('#modal-close, [data-cancel]')) { closeModal(); return; }
    if (event.target.id === 'modal-backdrop') { closeModal(); return; }
    if (event.target.closest('#add-category-inline')) { addCategoryFromForm(); return; }
    const edit = event.target.closest('[data-edit-tx]');
    if (edit) { const tx = data.transactions.find(item => item.id === edit.dataset.editTx); if (tx) openTransactionForm(tx); return; }
    const del = event.target.closest('[data-delete-tx]');
    if (del) {
      const tx = data.transactions.find(item => item.id === del.dataset.deleteTx);
      if (!tx || !window.confirm(`Hapus transaksi ${tx.category} sebesar ${currency(tx.amount)}?`)) return;
      try { await mutate({ action: 'transaction.delete', id: tx.id }, current => !current.transactions.some(item => item.id === tx.id)); toast('Transaksi dihapus.'); }
      catch (error) { toast(error.message); }
      return;
    }
    const move = event.target.closest('[data-move-goal]');
    if (move) { openMoveForm(move.dataset.goalId, move.dataset.moveGoal); return; }
    if (event.target.closest('#export-csv')) exportCsv();
    if (event.target.closest('#refresh-data')) {
      try { await refreshData(true); } catch (error) { toast(error.message); }
    }
    if (event.target.closest('#disconnect')) {
      settings = { url: '', token: '' }; localStorage.removeItem(SETTINGS); loadLocal(); renderAll(); setSettingsStatus('Mode lokal aktif. Data tersimpan hanya di browser ini.'); toast('Kembali ke penyimpanan lokal.');
    }
  });
  document.addEventListener('input', event => {
    if (event.target.matches('#tx-amount, #goal-target, #move-amount')) formatMoneyInput(event.target);
  });
  document.addEventListener('change', event => {
    if (event.target.id === 'tx-type') updateCategoryOptions();
    if (event.target.id === 'dashboard-month') { $('#transaction-month').value = event.target.value; $('#transaction-from').value = ''; $('#transaction-to').value = ''; renderDashboard(); renderTransactions(); }
    if (event.target.id === 'transaction-month') { $('#transaction-from').value = ''; $('#transaction-to').value = ''; $('#dashboard-month').value = event.target.value; renderTransactions(); renderDashboard(); }
    if (event.target.id === 'transaction-from' || event.target.id === 'transaction-to') {
      if (event.target.value) $('#transaction-month').value = '';
      else if (!$('#transaction-from').value && !$('#transaction-to').value) $('#transaction-month').value = $('#dashboard-month').value || thisMonth();
      if ($('#transaction-from').value && $('#transaction-to').value && $('#transaction-from').value > $('#transaction-to').value) {
        const other = event.target.id === 'transaction-from' ? $('#transaction-to') : $('#transaction-from');
        other.value = event.target.value;
      }
      renderTransactions();
    }
    if (event.target.id === 'type-filter') renderTransactions();
  });
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id === 'transaction-form') {
      event.preventDefault();
      const amount = readMoney($('#tx-amount').value);
      if (!Number.isSafeInteger(amount) || amount <= 0) return toast('Nominal harus lebih dari Rp 0.');
      const prior = data.transactions.find(item => item.id === form.dataset.id);
      const tx = { id: form.dataset.id || id(), date: $('#tx-date').value, type: $('#tx-type').value, category: $('#tx-category').value.trim(), account: $('#tx-account').value.trim(), amount, note: $('#tx-note').value.trim(), created_at: prior?.created_at || new Date().toISOString() };
      if (!tx.date || !tx.category || !tx.account) return toast('Lengkapi tanggal, kategori, dan akun.');
      try { await mutate({ action: 'transaction.upsert', transaction: tx }, current => current.transactions.some(item => item.id === tx.id)); closeModal(); toast(form.dataset.id ? 'Transaksi diperbarui.' : 'Transaksi tersimpan.'); }
      catch (error) { toast(error.message); }
    } else if (form.id === 'goal-form') {
      event.preventDefault();
      const target = readMoney($('#goal-target').value);
      if (!Number.isSafeInteger(target) || target <= 0) return toast('Nominal target harus lebih dari Rp 0.');
      const goal = { id: id(), name: $('#goal-name').value.trim(), target_amount: target, current_amount: 0, deadline: $('#goal-deadline').value, status: 'active', updated_at: new Date().toISOString() };
      if (!goal.name) return toast('Nama target wajib diisi.');
      try { await mutate({ action: 'goal.create', goal }, current => current.goals.some(item => item.id === goal.id)); closeModal(); toast('Target tabungan dibuat dengan saldo Rp 0.'); }
      catch (error) { toast(error.message); }
    } else if (form.id === 'move-form') {
      event.preventDefault();
      const amount = readMoney($('#move-amount').value);
      if (!Number.isSafeInteger(amount) || amount <= 0) return toast('Nominal harus lebih dari Rp 0.');
      const payload = { action: 'savings.move', id: id(), goal_id: form.dataset.goalId, type: form.dataset.type, amount, account: $('#move-account').value.trim(), note: $('#move-note').value.trim(), created_at: new Date().toISOString() };
      const before = data.savingsLogs.length;
      try { await mutate(payload, current => current.savingsLogs.length > before); closeModal(); toast(payload.type === 'deposit' ? 'Setoran tabungan tercatat.' : 'Penarikan tabungan tercatat.'); }
      catch (error) { toast(error.message); }
    } else if (form.id === 'settings-form') {
      event.preventDefault();
      const url = $('#script-url').value.trim(); const token = $('#api-token').value.trim();
      if (!url || !token) return setSettingsStatus('Isi URL Web App dan API token, atau pilih penyimpanan lokal.', 'err');
      try { const parsed = new URL(url); if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error(); }
      catch { return setSettingsStatus('URL Web App tidak valid.', 'err'); }
      settings = { url, token }; localStorage.setItem(SETTINGS, JSON.stringify(settings)); setConnection(); setSettingsStatus('Menguji koneksi…');
      try { await remoteRead(); renderAll(); setSettingsStatus('Koneksi berhasil. Data dari Google Spreadsheet sudah dimuat.', 'ok'); toast('Google Spreadsheet terhubung.'); }
      catch (error) { settings = { url: '', token: '' }; localStorage.removeItem(SETTINGS); loadLocal(); renderAll(); $('#script-url').value = url; $('#api-token').value = token; setSettingsStatus(`Koneksi gagal: ${error.message}`, 'err'); }
    }
  });

  function init() {
    $('#today-label').textContent = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    $('#dashboard-month').value = thisMonth();
    $('#transaction-month').value = thisMonth();
    $('#transaction-from').value = '';
    $('#transaction-to').value = '';
    setConnection();
    if (!isRemote()) loadLocal();
    renderAll();
    if (isRemote()) refreshData().catch(error => setSettingsStatus(`Tidak dapat memuat data: ${error.message}`, 'err'));
  }
  init();
})();
