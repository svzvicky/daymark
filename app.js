const DB_NAME = 'daymark-private-v1';
const DB_VERSION = 1;
const STORE_EXPENSES = 'expenses';
const STORE_HABITS = 'habitEntries';
const STORE_SETTINGS = 'settings';

const state = { db: null, entries: [], expenses: [], settings: { habitName: '', habitGoal: 'reduce', currency: 'EUR' }, selectedHabitKind: 'urge', historyMode: 'expenses', toastTimer: null };
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseDateKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function formatMoney(amount) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: state.settings.currency || 'EUR' }).format(Number(amount) || 0); }
  catch { return `€${(Number(amount) || 0).toFixed(2)}`; }
}

function prettyDate(key, options = { weekday: 'long', month: 'long', day: 'numeric' }) {
  return new Intl.DateTimeFormat(undefined, options).format(parseDateKey(key));
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const expenses = db.createObjectStore(STORE_EXPENSES, { keyPath: 'id' });
      expenses.createIndex('date', 'date');
      const habits = db.createObjectStore(STORE_HABITS, { keyPath: 'id' });
      habits.createIndex('date', 'date');
      db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
  });
}

function allFrom(storeName) {
  return new Promise((resolve, reject) => {
    const request = state.db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function getAllSettings() {
  return new Promise((resolve, reject) => {
    const request = state.db.transaction(STORE_SETTINGS, 'readonly').objectStore(STORE_SETTINGS).getAll();
    request.onsuccess = () => resolve(Object.fromEntries((request.result || []).map(({ key, value }) => [key, value])));
    request.onerror = () => reject(request.error);
  });
}

function put(storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function saveSetting(key, value) { return put(STORE_SETTINGS, { key, value }); }

function deleteRecord(storeName, id) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function setView(name) {
  $$('.view').forEach((view) => { const active = view.id === `${name}-view`; view.hidden = !active; view.classList.toggle('active', active); });
  $$('.nav-item').forEach((button) => { const active = button.dataset.view === name; button.classList.toggle('selected', active); if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); });
  if (name === 'history') renderHistory();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function getWeekKeys() {
  const today = parseDateKey(localDateKey());
  const dayOffset = (today.getDay() + 6) % 7;
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - dayOffset);
  return Array.from({ length: 7 }, (_, index) => localDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index)));
}

function renderHeader() {
  const today = new Date();
  $('#today-date').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(today);
  $('#day-number').textContent = today.getDate();
  const hour = today.getHours();
  $('#today-title').textContent = hour < 12 ? 'A little progress, today.' : hour < 18 ? 'Make space for today.' : 'A little progress, today.';
  const name = state.settings.habitName?.trim() || 'Private habit';
  $('#habit-heading').textContent = name;
  $('#habit-name').value = state.settings.habitName || '';
  $('#habit-goal').value = state.settings.habitGoal || 'reduce';
  $('#habit-goal-copy').textContent = state.settings.habitGoal === 'stop' ? 'Notice the moment. Each choice is part of your progress.' : 'Notice the moment. Choose what helps.';
  try { $('#currency-symbol').textContent = new Intl.NumberFormat(undefined, { style: 'currency', currency: state.settings.currency || 'EUR' }).formatToParts(0).find((p) => p.type === 'currency').value; } catch { $('#currency-symbol').textContent = '€'; }
}

function renderHabitSummary() {
  const keys = getWeekKeys();
  const currentMonth = localDateKey().slice(0, 7);
  const weekEntries = state.entries.filter((item) => keys.includes(item.date));
  const monthOccurrences = state.entries.filter((item) => item.kind === 'occurrence' && item.date.startsWith(currentMonth)).length;
  $('#habit-week-count').textContent = weekEntries.length;
  $('#habit-month-occurrences').textContent = monthOccurrences;
  const latest = [...state.entries].sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!latest) { $('#habit-recent').innerHTML = '<span class="tiny-dot"></span><span>No check-ins yet. Start whenever you’re ready.</span>'; return; }
  const labels = { urge: 'Urge noted', handled: 'A moment handled', occurrence: 'Occurrence logged' };
  const suffix = latest.note ? ` · ${escapeHtml(latest.note)}` : '';
  $('#habit-recent').innerHTML = `<span class="tiny-dot"></span><span>Latest: ${labels[latest.kind]}${suffix} · ${prettyDate(latest.date, { month: 'short', day: 'numeric' })}</span>`;
}

function renderExpenses() {
  const today = localDateKey();
  const month = today.slice(0, 7);
  const thisWeek = getWeekKeys();
  const totalFor = (records) => records.reduce((sum, item) => sum + Number(item.amount), 0);
  $('#today-total').textContent = formatMoney(totalFor(state.expenses.filter((item) => item.date === today)));
  $('#month-total').textContent = formatMoney(totalFor(state.expenses.filter((item) => item.date.startsWith(month))));
  $('#week-total').textContent = formatMoney(totalFor(state.expenses.filter((item) => thisWeek.includes(item.date))));
  renderWeekChart();
  const latest = [...state.expenses].sort((a, b) => b.createdAt - a.createdAt).slice(0, 3);
  $('#recent-expenses').innerHTML = latest.length ? latest.map(expenseRow).join('') : '<p class="empty-state">Your saved expenses will show up here.</p>';
}

const categoryIcons = { 'Food & drink': '⌁', Transport: '↗', Home: '⌂', Health: '+', Personal: '◌', Shopping: '◇', Other: '·' };
function expenseRow(item) {
  const description = item.note?.trim() || item.category;
  const when = item.date === localDateKey() ? 'Today' : prettyDate(item.date, { month: 'short', day: 'numeric' });
  return `<div class="expense-row"><span class="expense-category-icon" aria-hidden="true">${categoryIcons[item.category] || '·'}</span><div class="expense-desc"><strong>${escapeHtml(description)}</strong><span>${escapeHtml(item.category)} · ${when}</span></div><span class="expense-value">${formatMoney(item.amount)}</span></div>`;
}

function renderWeekChart() {
  const keys = getWeekKeys();
  const values = keys.map((key) => state.expenses.filter((item) => item.date === key).reduce((sum, item) => sum + Number(item.amount), 0));
  const max = Math.max(...values, 1);
  const today = localDateKey();
  $('#week-chart').innerHTML = keys.map((key, index) => {
    const height = values[index] > 0 ? Math.max(8, values[index] / max * 100) : 4;
    const label = new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(parseDateKey(key)).slice(0, 2);
    return `<div class="chart-day ${key === today ? 'today' : ''}" title="${prettyDate(key, { weekday: 'long', month: 'short', day: 'numeric' })}: ${formatMoney(values[index])}"><div class="chart-track"><div class="chart-bar" style="height:${height}%"></div></div><span>${label}</span></div>`;
  }).join('');
}

function renderHistory() {
  const container = $('#history-content');
  if (state.historyMode === 'expenses') {
    const sorted = [...state.expenses].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    if (!sorted.length) { container.innerHTML = '<p class="empty-state">No expenses yet. Add one from Today when you’re ready.</p>'; return; }
    const groups = Object.groupBy ? Object.groupBy(sorted, (item) => item.date) : sorted.reduce((acc, item) => ((acc[item.date] ||= []).push(item), acc), {});
    container.innerHTML = Object.entries(groups).map(([date, items]) => `<section class="history-day"><h3>${date === localDateKey() ? 'Today' : escapeHtml(prettyDate(date))}</h3>${items.map((item) => `<div class="history-entry"><span class="expense-category-icon" aria-hidden="true">${categoryIcons[item.category] || '·'}</span><div class="entry-main"><strong>${escapeHtml(item.note?.trim() || item.category)}</strong><p>${escapeHtml(item.category)}${item.note?.trim() ? ` · ${escapeHtml(item.note)}` : ''}</p></div><time>${formatMoney(item.amount)}</time><button class="icon-button quiet delete-entry" data-store="expense" data-id="${escapeHtml(item.id)}" aria-label="Delete expense">×</button></div>`).join('')}</section>`).join('');
  } else {
    const sorted = [...state.entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    if (!sorted.length) { container.innerHTML = '<p class="empty-state">No check-ins yet. Start whenever you’re ready.</p>'; return; }
    const labels = { urge: 'Urge noted', handled: 'A moment handled', occurrence: 'Occurrence logged' };
    const groups = sorted.reduce((acc, item) => ((acc[item.date] ||= []).push(item), acc), {});
    container.innerHTML = Object.entries(groups).map(([date, items]) => `<section class="history-day"><h3>${date === localDateKey() ? 'Today' : escapeHtml(prettyDate(date))}</h3>${items.map((item) => `<div class="history-entry"><span class="expense-category-icon" aria-hidden="true">✳</span><div class="entry-main"><strong>${labels[item.kind] || 'Check-in'}</strong>${item.note ? `<p>${escapeHtml(item.note)}</p>` : ''}</div><time>${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(item.createdAt))}</time><button class="icon-button quiet delete-entry" data-store="habit" data-id="${escapeHtml(item.id)}" aria-label="Delete check-in">×</button></div>`).join('')}</section>`).join('');
  }
}

async function refresh() {
  [state.expenses, state.entries, state.settings] = await Promise.all([allFrom(STORE_EXPENSES), allFrom(STORE_HABITS), getAllSettings()]);
  renderHeader();
  renderHabitSummary();
  renderExpenses();
  if ($('#history-view').classList.contains('active')) renderHistory();
}

function openHabitDialog(kind) {
  state.selectedHabitKind = kind;
  const titles = { urge: 'Notice an urge', handled: 'Mark a moment handled', occurrence: 'Log an occurrence' };
  $('#habit-dialog-title').textContent = titles[kind];
  $('#habit-context').value = '';
  $('#habit-dialog').showModal();
  setTimeout(() => $('#habit-context').focus(), 50);
}

async function submitExpense(event) {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const amount = Math.round(Number(form.get('amount')) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) { showToast('Enter an amount greater than zero.'); return; }
  await put(STORE_EXPENSES, { id: crypto.randomUUID(), amount, category: String(form.get('category')), note: String(form.get('note') || '').trim(), date: localDateKey(), createdAt: Date.now() });
  formElement.reset();
  await refresh();
  showToast('Expense saved on this device.');
}

async function saveHabitEntry() {
  await put(STORE_HABITS, { id: crypto.randomUUID(), kind: state.selectedHabitKind, note: $('#habit-context').value.trim(), date: localDateKey(), createdAt: Date.now() });
  $('#habit-dialog').close();
  await refresh();
  showToast('Check-in saved.');
}

function renderHistoryTabs() {
  $$('.history-tab').forEach((button) => { const selected = button.dataset.history === state.historyMode; button.classList.toggle('selected', selected); button.setAttribute('aria-selected', String(selected)); });
}

async function exportBackup() {
  const backup = { format: 'daymark-backup', version: 1, exportedAt: new Date().toISOString(), expenses: state.expenses, habitEntries: state.entries, settings: state.settings };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = `daymark-backup-${localDateKey()}.json`; link.click();
  URL.revokeObjectURL(url);
  showToast('Backup downloaded. Keep it somewhere private.');
}

async function restoreBackup(file) {
  const parsed = JSON.parse(await file.text());
  if (parsed.format !== 'daymark-backup' || parsed.version !== 1 || !Array.isArray(parsed.expenses) || !Array.isArray(parsed.habitEntries) || typeof parsed.settings !== 'object') throw new Error('This file does not look like a Daymark backup.');
  if (!window.confirm('Restore this backup? It will replace the records currently saved in this browser.')) return;
  await new Promise((resolve, reject) => {
    const tx = state.db.transaction([STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS], 'readwrite');
    const expenses = tx.objectStore(STORE_EXPENSES); expenses.clear(); parsed.expenses.forEach((record) => expenses.put(record));
    const habits = tx.objectStore(STORE_HABITS); habits.clear(); parsed.habitEntries.forEach((record) => habits.put(record));
    const settings = tx.objectStore(STORE_SETTINGS); settings.clear(); Object.entries(parsed.settings).forEach(([key, value]) => settings.put({ key, value }));
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  await refresh();
  showToast('Backup restored.');
}

function bindEvents() {
  $$('.nav-item').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
  $$('[data-go]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.go)));
  $$('[data-habit]').forEach((button) => button.addEventListener('click', () => openHabitDialog(button.dataset.habit)));
  $('#expense-form').addEventListener('submit', (event) => submitExpense(event).catch(() => showToast('Could not save this expense.')));
  $('#confirm-habit-log').addEventListener('click', (event) => { event.preventDefault(); saveHabitEntry().catch(() => showToast('Could not save this check-in.')); });
  $$('.history-tab').forEach((button) => button.addEventListener('click', () => { state.historyMode = button.dataset.history; renderHistoryTabs(); renderHistory(); }));
  $('#save-habit-settings').addEventListener('click', async () => { await saveSetting('habitName', $('#habit-name').value.trim()); await saveSetting('habitGoal', $('#habit-goal').value); await refresh(); showToast('Habit settings saved.'); });
  $('#export-data').addEventListener('click', exportBackup);
  $('#import-file').addEventListener('change', async (event) => { const file = event.target.files?.[0]; if (!file) return; try { await restoreBackup(file); } catch (error) { showToast(error.message || 'Could not read this backup.'); } finally { event.target.value = ''; } });
  $('#history-content').addEventListener('click', async (event) => { const button = event.target.closest('.delete-entry'); if (!button) return; if (!window.confirm('Delete this record? This cannot be undone.')) return; const store = button.dataset.store === 'expense' ? STORE_EXPENSES : STORE_HABITS; await deleteRecord(store, button.dataset.id); await refresh(); showToast('Record deleted.'); });
  $('#habit-dialog').addEventListener('click', (event) => { if (event.target === $('#habit-dialog')) $('#habit-dialog').close(); });
}

async function init() {
  if (!('indexedDB' in window)) { document.body.innerHTML = '<main style="max-width:34rem;margin:10vh auto;padding:2rem;font:16px sans-serif"><h1>Daymark needs local browser storage</h1><p>Please open this app in a current version of Safari, Chrome, or Edge.</p></main>'; return; }
  state.db = await openDatabase();
  bindEvents();
  await refresh();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(() => {});
}

init().catch((error) => { console.error(error); document.body.innerHTML = '<main style="max-width:34rem;margin:10vh auto;padding:2rem;font:16px sans-serif"><h1>Could not open Daymark</h1><p>Your browser could not open its local database. Please reload the page.</p></main>'; });
