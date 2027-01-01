/**
 * Keuangan Fadil — Google Apps Script backend.
 * Bind this project to the destination spreadsheet, or set SPREADSHEET_ID in
 * Project Settings → Script Properties. Set API_TOKEN there as well.
 */
const SHEET_DEFINITIONS = {
  Transactions: ['id', 'date', 'type', 'category', 'account', 'amount', 'note', 'created_at'],
  SavingsGoals: ['id', 'name', 'target_amount', 'current_amount', 'deadline', 'status', 'updated_at'],
  SavingsLogs: ['id', 'goal_id', 'type', 'amount', 'account', 'note', 'created_at'],
  Categories: ['name', 'type']
};

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    verifyToken_(params.token);
    ensureSheets_();
    const payload = { ok: true, data: readAll_() };
    return respond_(payload, params.callback);
  } catch (error) {
    const params = (e && e.parameter) || {};
    return respond_({ ok: false, error: safeMessage_(error) }, params.callback);
  }
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents;
    if (!raw) throw new Error('Request body kosong.');
    const body = JSON.parse(raw);
    verifyToken_(body.token);
    const result = withLock_(function () {
      ensureSheets_();
      return processAction_(body);
    });
    return respond_({ ok: true, result: result }, '');
  } catch (error) {
    return respond_({ ok: false, error: safeMessage_(error) }, '');
  }
}

function processAction_(body) {
  switch (String(body.action || '')) {
    case 'transaction.upsert': return upsertTransaction_(body.transaction || {});
    case 'transaction.delete': return deleteTransaction_(body.id);
    case 'goal.create': return createGoal_(body.goal || {});
    case 'savings.move': return moveSavings_(body);
    case 'category.add': return addCategory_(body.category || {});
    default: throw new Error('Aksi tidak dikenal.');
  }
}

function readAll_() {
  return {
    transactions: readObjects_('Transactions'),
    goals: readObjects_('SavingsGoals'),
    savingsLogs: readObjects_('SavingsLogs'),
    categories: readObjects_('Categories')
  };
}

function upsertTransaction_(input) {
  const transaction = {
    id: requiredText_(input.id, 'id', 100),
    date: validDate_(input.date, 'Tanggal'),
    type: oneOf_(input.type, ['income', 'expense'], 'Jenis transaksi'),
    category: requiredText_(input.category, 'Kategori', 60),
    account: requiredText_(input.account, 'Akun', 100),
    amount: positiveAmount_(input.amount, 'Nominal transaksi'),
    note: optionalText_(input.note, 240),
    created_at: optionalText_(input.created_at, 40) || new Date().toISOString()
  };
  const sheet = getSheet_('Transactions');
  const row = findRowById_(sheet, transaction.id);
  if (row) {
    writeObjectAtRow_(sheet, row, transaction);
  } else {
    appendObject_(sheet, transaction);
  }
  ensureCategory_(transaction.category, transaction.type);
  return { id: transaction.id, duplicate: Boolean(row) };
}

function deleteTransaction_(id) {
  const cleanId = requiredText_(id, 'id', 100);
  const sheet = getSheet_('Transactions');
  const row = findRowById_(sheet, cleanId);
  if (!row) return { id: cleanId, deleted: false };
  sheet.deleteRow(row);
  return { id: cleanId, deleted: true };
}

function createGoal_(input) {
  const goal = {
    id: requiredText_(input.id, 'id', 100),
    name: requiredText_(input.name, 'Nama target', 100),
    target_amount: positiveAmount_(input.target_amount, 'Nominal target'),
    // The server enforces a zero opening balance regardless of client input.
    current_amount: 0,
    deadline: input.deadline ? validDate_(input.deadline, 'Tenggat') : '',
    status: 'active',
    updated_at: optionalText_(input.updated_at, 40) || new Date().toISOString()
  };
  const sheet = getSheet_('SavingsGoals');
  if (findRowById_(sheet, goal.id)) return { id: goal.id, duplicate: true };
  appendObject_(sheet, goal);
  return { id: goal.id, duplicate: false };
}

function moveSavings_(body) {
  const log = {
    id: requiredText_(body.id, 'id', 100),
    goal_id: requiredText_(body.goal_id, 'goal_id', 100),
    type: oneOf_(body.type, ['deposit', 'withdraw'], 'Jenis mutasi'),
    amount: positiveAmount_(body.amount, 'Nominal mutasi'),
    account: requiredText_(body.account, 'Akun', 100),
    note: optionalText_(body.note, 240),
    created_at: optionalText_(body.created_at, 40) || new Date().toISOString()
  };
  const logsSheet = getSheet_('SavingsLogs');
  // A repeated request id must not apply the balance change twice.
  if (findRowById_(logsSheet, log.id)) return { id: log.id, duplicate: true };
  const goalsSheet = getSheet_('SavingsGoals');
  const goalRow = findRowById_(goalsSheet, log.goal_id);
  if (!goalRow) throw new Error('Target tabungan tidak ditemukan.');
  const goal = readObjectAtRow_(goalsSheet, goalRow);
  const current = nonNegativeAmount_(goal.current_amount, 'Saldo tabungan');
  const next = current + (log.type === 'deposit' ? log.amount : -log.amount);
  if (next < 0) throw new Error('Saldo tabungan tidak mencukupi.');
  if (!Number.isSafeInteger(next)) throw new Error('Saldo tabungan melewati batas angka yang didukung.');
  goal.current_amount = next;
  goal.status = next >= Number(goal.target_amount) ? 'completed' : 'active';
  goal.updated_at = log.created_at;
  writeObjectAtRow_(goalsSheet, goalRow, goal);
  appendObject_(logsSheet, log);
  return { id: log.id, duplicate: false, current_amount: next };
}

function addCategory_(input) {
  const category = {
    name: requiredText_(input.name, 'Nama kategori', 60),
    type: oneOf_(input.type, ['income', 'expense'], 'Jenis kategori')
  };
  const sheet = getSheet_('Categories');
  const found = readObjects_('Categories').some(function (item) {
    return String(item.type) === category.type && String(item.name).toLowerCase() === category.name.toLowerCase();
  });
  if (found) return { name: category.name, duplicate: true };
  appendObject_(sheet, category);
  return { name: category.name, duplicate: false };
}

function ensureCategory_(name, type) {
  const exists = readObjects_('Categories').some(function (item) {
    return String(item.type) === type && String(item.name).toLowerCase() === name.toLowerCase();
  });
  if (!exists) appendObject_(getSheet_('Categories'), { name: name, type: type });
}

function ensureSheets_() {
  const spreadsheet = getSpreadsheet_();
  Object.keys(SHEET_DEFINITIONS).forEach(function (name) {
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet) sheet = spreadsheet.insertSheet(name);
    const headers = SHEET_DEFINITIONS[name];
    const lastRow = sheet.getLastRow();
    if (lastRow === 0 || sheet.getLastColumn() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      return;
    }
    if (sheet.getRange(1, 1).isBlank()) throw new Error('Sheet ' + name + ' memiliki baris kosong sebelum data. Pastikan header ada di baris pertama.');
    const actual = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(function (value) { return String(value).trim(); });
    const matches = headers.every(function (header, index) { return actual[index] === header; });
    if (!matches && migrateLegacySheet_(sheet, name, actual)) return;
    if (!matches) throw new Error('Header sheet ' + name + ' tidak cocok. Gunakan urutan kolom yang tercantum di panduan.');
    if (lastRow > 0) sheet.setFrozenRows(1);
  });
}

function migrateLegacySheet_(sheet, name, actualHeaders) {
  const oldTransactions = ['id', 'date', 'type', 'category', 'amount', 'note'];
  if (name === 'Transactions' && sameHeaders_(actualHeaders, oldTransactions)) {
    const oldRows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, oldTransactions.length).getValues() : [];
    const migrated = oldRows.filter(function (row) { return row[0] !== '' && row[0] !== null; }).map(function (row) {
      return [row[0], dateCell_(row[1]), row[2], row[3], '', row[4], row[5] || '', ''];
    });
    sheet.clearContents();
    const headers = SHEET_DEFINITIONS.Transactions;
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    if (migrated.length) sheet.getRange(2, 1, migrated.length, headers.length).setValues(migrated);
    sheet.setFrozenRows(1);
    return true;
  }
  if (name === 'Categories' && sameHeaders_(actualHeaders, ['name'])) {
    sheet.getRange(1, 2).setValue('type');
    sheet.setFrozenRows(1);
    return true;
  }
  return false;
}

function sameHeaders_(left, right) {
  return left.length === right.length && right.every(function (header, index) { return left[index] === header; });
}

function dateCell_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(value == null ? '' : value).slice(0, 10);
}

function getSpreadsheet_() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheetId = properties.getProperty('SPREADSHEET_ID');
  if (spreadsheetId) return SpreadsheetApp.openById(spreadsheetId);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error('Spreadsheet belum disetel. Bind Apps Script ke spreadsheet atau isi Script Property SPREADSHEET_ID.');
  return active;
}

function getSheet_(name) {
  const sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('Sheet ' + name + ' belum tersedia.');
  return sheet;
}

function readObjects_(name) {
  const sheet = getSheet_(name);
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(String);
  return values.slice(1).filter(function (row) { return row.some(function (cell) { return cell !== '' && cell !== null; }); }).map(function (row) {
    const item = {};
    headers.forEach(function (header, index) { item[header] = normalizeCell_(row[index]); });
    return item;
  });
}

function normalizeCell_(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number' && !Number.isFinite(value)) return 0;
  return value;
}

function findRowById_(sheet, id) {
  if (sheet.getLastRow() < 2) return 0;
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (let index = 0; index < values.length; index++) if (String(values[index][0]) === String(id)) return index + 2;
  return 0;
}

function readObjectAtRow_(sheet, rowNumber) {
  const headers = SHEET_DEFINITIONS[sheet.getName()];
  const values = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0];
  const result = {};
  headers.forEach(function (header, index) { result[header] = normalizeCell_(values[index]); });
  return result;
}

function writeObjectAtRow_(sheet, rowNumber, object) {
  const headers = SHEET_DEFINITIONS[sheet.getName()];
  sheet.getRange(rowNumber, 1, 1, headers.length).setValues([headers.map(function (header) {
    return object[header] === undefined ? '' : object[header];
  })]);
}

function appendObject_(sheet, object) {
  const headers = SHEET_DEFINITIONS[sheet.getName()];
  sheet.appendRow(headers.map(function (header) { return object[header] === undefined ? '' : object[header]; }));
}

function verifyToken_(provided) {
  const properties = PropertiesService.getScriptProperties();
  const expected = properties.getProperty('API_TOKEN') || properties.getProperty('RAPI_ACCESS_TOKEN');
  if (!expected || expected.length < 24) throw new Error('API_TOKEN belum disetel atau terlalu pendek. Gunakan token acak minimal 24 karakter.');
  const left = String(provided || '');
  if (!constantTimeEqual_(left, expected)) throw new Error('Token tidak valid.');
}

function constantTimeEqual_(left, right) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index++) mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return mismatch === 0;
}

function withLock_(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try { return callback(); } finally { lock.releaseLock(); }
}

function requiredText_(value, label, maxLength) {
  const text = String(value == null ? '' : value).trim();
  if (!text) throw new Error(label + ' wajib diisi.');
  if (text.length > maxLength) throw new Error(label + ' terlalu panjang.');
  return text;
}

function optionalText_(value, maxLength) {
  const text = String(value == null ? '' : value).trim();
  if (text.length > maxLength) throw new Error('Teks terlalu panjang.');
  return text;
}

function positiveAmount_(value, label) {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error(label + ' harus berupa bilangan bulat lebih dari nol.');
  return amount;
}

function nonNegativeAmount_(value, label) {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(label + ' tidak valid.');
  return amount;
}

function validDate_(value, label) {
  const text = String(value == null ? '' : value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(label + ' harus memakai format YYYY-MM-DD.');
  const parsed = new Date(text + 'T00:00:00Z');
  if (isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) throw new Error(label + ' tidak valid.');
  return text;
}

function oneOf_(value, allowed, label) {
  const text = String(value || '');
  if (allowed.indexOf(text) === -1) throw new Error(label + ' tidak valid.');
  return text;
}

function respond_(payload, callback) {
  if (callback) {
    if (/^[A-Za-z_$][A-Za-z0-9_$.]{0,100}$/.test(String(callback))) {
      return ContentService.createTextOutput(String(callback) + '(' + JSON.stringify(payload) + ');').setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
  }
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}

function safeMessage_(error) {
  return error && error.message ? String(error.message) : 'Terjadi kesalahan backend.';
}
