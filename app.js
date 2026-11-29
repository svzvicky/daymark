import { categoryIcons, expenseRow as renderExpenseRow, renderExpenses as renderExpensesModule, renderWeekChart as renderWeekChartModule, submitExpense as submitExpenseModule } from './modules/expenses.js';
import { createCalendarFeature } from './modules/calendar.js';
import { createHabitsFeature } from './modules/habits.js';
import { createTodosFeature } from './modules/todos.js';
import { renderTodayOverview } from './modules/today-overview.js';

const DB_NAME = 'daymark-private-v1';
const DB_VERSION = 3;
const STORE_EXPENSES = 'expenses';
const STORE_HABITS = 'habitEntries';
const STORE_SETTINGS = 'settings';
const STORE_SECURITY = 'security';
const STORE_TODOS = 'reminders';
const KDF_ITERATIONS = 600000;
const LOCAL_DEVELOPMENT = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(location.hostname.toLowerCase()) || location.hostname.toLowerCase().endsWith('.localhost');
const LOCAL_DEV_PASSPHRASE = 'daymark-local-development-vault-only';
const LOCAL_DEV_KEY_RECORD = 'local-development-key';
const VAULT_CHECK = 'daymark-private-vault-v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const state = { db: null, cryptoKey: null, entries: [], expenses: [], todos: [], settings: { habits: [], activeHabitId: '', currency: 'EUR' }, selectedHabitKind: 'urge', historyMode: 'expenses', todoFilter: 'open', calendarMonth: null, calendarSelectedDate: '', toastTimer: null, lockTimer: null, todoCheckInterval: null, todoDeliveryInProgress: false, createVaultStarted: false };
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
      if (!db.objectStoreNames.contains(STORE_EXPENSES)) { const expenses = db.createObjectStore(STORE_EXPENSES, { keyPath: 'id' }); expenses.createIndex('date', 'date'); }
      if (!db.objectStoreNames.contains(STORE_HABITS)) { const habits = db.createObjectStore(STORE_HABITS, { keyPath: 'id' }); habits.createIndex('date', 'date'); }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_SECURITY)) db.createObjectStore(STORE_SECURITY, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORE_TODOS)) db.createObjectStore(STORE_TODOS, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
  });
}

function rawAllFrom(storeName) {
  return new Promise((resolve, reject) => {
    const request = state.db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function rawGet(storeName, key) {
  return new Promise((resolve, reject) => {
    const request = state.db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

function toBase64(bytes) {
  const input = new Uint8Array(bytes);
  let binary = '';
  for (let offset = 0; offset < input.length; offset += 0x8000) binary += String.fromCharCode(...input.subarray(offset, offset + 0x8000));
  return btoa(binary);
}
function fromBase64(value) { return Uint8Array.from(atob(value), (char) => char.charCodeAt(0)); }

async function deriveVaultKey(passphrase, salt, iterations = KDF_ITERATIONS) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptRecord(storeName, record, key = state.cryptoKey) {
  if (!key) throw new Error('Unlock Daymark before saving.');
  const identifier = storeName === STORE_SETTINGS ? record.key : record.id;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherText = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(`${storeName}:${identifier}`) }, key, encoder.encode(JSON.stringify(record)));
  return storeName === STORE_SETTINGS
    ? { key: identifier, encrypted: true, iv: toBase64(iv), cipherText: toBase64(cipherText) }
    : { id: identifier, encrypted: true, iv: toBase64(iv), cipherText: toBase64(cipherText) };
}

async function decryptRecord(storeName, record, key = state.cryptoKey) {
  if (!record?.encrypted) return record;
  if (!key) throw new Error('Unlock Daymark to read encrypted records.');
  const identifier = storeName === STORE_SETTINGS ? record.key : record.id;
  const plainText = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(record.iv), additionalData: encoder.encode(`${storeName}:${identifier}`) }, key, fromBase64(record.cipherText));
  return JSON.parse(decoder.decode(plainText));
}

function rawPutMany(storeNames, recordsByStore, clearStores = []) {
  return new Promise((resolve, reject) => {
    const tx = state.db.transaction(storeNames, 'readwrite');
    clearStores.forEach((name) => tx.objectStore(name).clear());
    Object.entries(recordsByStore).forEach(([name, records]) => records.forEach((record) => tx.objectStore(name).put(record)));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error('Could not update encrypted storage.'));
    tx.onabort = () => reject(tx.error || new Error('Storage update was cancelled.'));
  });
}

function saveLocalDevelopmentKey(key) {
  if (!LOCAL_DEVELOPMENT) return Promise.resolve();
  return rawPutMany([STORE_SECURITY], { [STORE_SECURITY]: [{ key: LOCAL_DEV_KEY_RECORD, cryptoKey: key }] });
}

async function allFrom(storeName) {
  return Promise.all((await rawAllFrom(storeName)).map((record) => decryptRecord(storeName, record)));
}

async function getAllSettings() {
  const records = await rawAllFrom(STORE_SETTINGS);
  const decoded = await Promise.all(records.map((record) => decryptRecord(STORE_SETTINGS, record)));
  return Object.fromEntries(decoded.map(({ key, value }) => [key, value]));
}

function put(storeName, value) {
  return new Promise((resolve, reject) => {
    encryptRecord(storeName, value).then((encrypted) => {
      const tx = state.db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(encrypted);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }).catch(reject);
  });
}

function saveSetting(key, value) { return put(STORE_SETTINGS, { key, value }); }

function getVaultMetadata() { return rawGet(STORE_SECURITY, 'vault'); }

function setLockScreen(setup) {
  $('#lock-screen').hidden = false;
  $('.app-shell').hidden = true;
  const showWelcome = setup && !state.createVaultStarted;
  $('#lock-screen').classList.toggle('first-run', showWelcome);
  $('#first-run-welcome').hidden = !showWelcome;
  $('#lock-form').hidden = showWelcome;
  $('#lock-eyebrow').hidden = showWelcome;
  $('#lock-title').hidden = showWelcome;
  $('#lock-copy').hidden = showWelcome;
  $('#lock-footnote').hidden = showWelcome;
  $('#lock-confirm-wrap').hidden = !setup;
  $('#lock-confirm').required = setup;
  $('#lock-warning').hidden = !setup;
  $('#lock-error').hidden = true;
  $('#lock-password').value = '';
  $('#lock-confirm').value = '';
  $('#lock-title').textContent = setup ? 'Create your private vault' : 'Unlock Daymark';
  $('#lock-copy').textContent = setup
    ? 'Choose a passphrase to encrypt your records on this device. This also protects records already saved here.'
    : 'Enter your passphrase to decrypt and open your private records.';
  $('#lock-submit').textContent = setup ? 'Create encrypted vault' : 'Unlock';
  $('#lock-password').autocomplete = setup ? 'new-password' : 'current-password';
  $('#back-to-welcome').hidden = !setup;
}

async function createVault(passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveVaultKey(passphrase, salt);
  const verifyIv = crypto.getRandomValues(new Uint8Array(12));
  const verifyCipherText = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: verifyIv }, key, encoder.encode(VAULT_CHECK));
  const metadata = { key: 'vault', salt: toBase64(salt), iterations: KDF_ITERATIONS, verifyIv: toBase64(verifyIv), verifyCipherText: toBase64(verifyCipherText) };
  const [expenses, habits, settings, reminders] = await Promise.all([rawAllFrom(STORE_EXPENSES), rawAllFrom(STORE_HABITS), rawAllFrom(STORE_SETTINGS), rawAllFrom(STORE_TODOS)]);
  const securityRecords = [metadata];
  if (LOCAL_DEVELOPMENT) securityRecords.push({ key: LOCAL_DEV_KEY_RECORD, cryptoKey: key });
  const encrypted = {
    [STORE_EXPENSES]: await Promise.all(expenses.map((record) => encryptRecord(STORE_EXPENSES, record, key))),
    [STORE_HABITS]: await Promise.all(habits.map((record) => encryptRecord(STORE_HABITS, record, key))),
    [STORE_SETTINGS]: await Promise.all(settings.map((record) => encryptRecord(STORE_SETTINGS, record, key))),
    [STORE_TODOS]: await Promise.all(reminders.map((record) => encryptRecord(STORE_TODOS, record, key))),
    [STORE_SECURITY]: securityRecords
  };
  await rawPutMany([STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_TODOS, STORE_SECURITY], encrypted, [STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_TODOS]);
  state.cryptoKey = key;
}

async function unlockVault(passphrase, metadata) {
  const key = await deriveVaultKey(passphrase, fromBase64(metadata.salt), metadata.iterations);
  const verified = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(metadata.verifyIv) }, key, fromBase64(metadata.verifyCipherText));
  if (decoder.decode(verified) !== VAULT_CHECK) throw new Error('Incorrect passphrase.');
  state.cryptoKey = key;
  if (LOCAL_DEVELOPMENT) await saveLocalDevelopmentKey(key).catch(() => {});
  return key;
}

async function tryLocalDevelopmentUnlock(metadata) {
  if (!LOCAL_DEVELOPMENT) return false;
  if (!metadata) {
    await createVault(LOCAL_DEV_PASSPHRASE);
    return true;
  }

  const savedKey = await rawGet(STORE_SECURITY, LOCAL_DEV_KEY_RECORD);
  if (savedKey?.cryptoKey) {
    try {
      const verified = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(metadata.verifyIv) }, savedKey.cryptoKey, fromBase64(metadata.verifyCipherText));
      if (decoder.decode(verified) === VAULT_CHECK) {
        state.cryptoKey = savedKey.cryptoKey;
        return true;
      }
    } catch { /* A stale local development key falls through to the development vault key. */ }
  }

  try {
    await unlockVault(LOCAL_DEV_PASSPHRASE, metadata);
    return true;
  } catch {
    state.cryptoKey = null;
    return false;
  }
}

async function handleLockSubmit(event) {
  event.preventDefault();
  const submit = $('#lock-submit');
  const passphrase = $('#lock-password').value;
  const error = $('#lock-error');
  error.hidden = true;
  submit.disabled = true;
  let setup = false;
  let keyAccepted = false;
  try {
    const metadata = await getVaultMetadata();
    setup = !metadata;
    if (setup) {
      if (passphrase.length < 12) throw new Error('Use a passphrase with at least 12 characters.');
      if (passphrase !== $('#lock-confirm').value) throw new Error('The passphrases do not match.');
      await createVault(passphrase);
      keyAccepted = true;
    } else {
      await unlockVault(passphrase, metadata);
      keyAccepted = true;
    }
    $('#lock-screen').hidden = true;
    $('.app-shell').hidden = false;
    $('#lock-password').value = '';
    $('#lock-confirm').value = '';
    await refresh();
    await todosFeature.deliverDue();
    resetLockTimer();
  } catch (reason) {
    state.cryptoKey = null;
    const metadata = await getVaultMetadata().catch(() => null);
    setLockScreen(!metadata);
    error.textContent = keyAccepted ? 'The vault unlocked, but its records could not be read. Use a backup or contact support before trying again.' : setup ? (reason.message || 'Could not create the encrypted vault.') : 'That passphrase did not unlock Daymark.';
    error.hidden = false;
  } finally {
    submit.disabled = false;
  }
}

function resetLockTimer() {
  if (LOCAL_DEVELOPMENT) return;
  if (!state.cryptoKey) return;
  clearTimeout(state.lockTimer);
  state.lockTimer = setTimeout(lockApp, 60_000);
}

function lockApp() {
  if (LOCAL_DEVELOPMENT) return;
  if (!state.cryptoKey) return;
  clearTimeout(state.lockTimer);
  if ($('#habit-dialog').open) $('#habit-dialog').close();
  $('#toast').classList.remove('show');
  state.cryptoKey = null;
  state.entries = [];
  state.expenses = [];
  state.todos = [];
  state.settings = { habits: [], activeHabitId: '', currency: 'EUR' };
  setLockScreen(false);
}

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
  if (name === 'remember') todosFeature.render();
  if (name === 'expenses') renderExpenses();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function getWeekKeys() {
  const today = parseDateKey(localDateKey());
  const dayOffset = (today.getDay() + 6) % 7;
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - dayOffset);
  return Array.from({ length: 7 }, (_, index) => localDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index)));
}

function formatClock(time) {
  if (!time) return '';
  const [hour, minute] = time.split(':').map(Number);
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, hour, minute));
}

function renderHeader() {
  const today = new Date();
  $('#today-date').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(today);
  $('#day-number').textContent = today.getDate();
  const hour = today.getHours();
  $('#today-title').textContent = hour < 12 ? 'A little progress, today.' : hour < 18 ? 'Make space for today.' : 'A little progress, today.';
  try { $('#currency-symbol').textContent = new Intl.NumberFormat(undefined, { style: 'currency', currency: state.settings.currency || 'EUR' }).formatToParts(0).find((p) => p.type === 'currency').value; } catch { $('#currency-symbol').textContent = '€'; }
}

function expenseModuleContext() { return { state, $, formatMoney, getWeekKeys, parseDateKey, localDateKey, prettyDate, escapeHtml, put, refresh, showToast }; }
function expenseRow(item) { return renderExpenseRow(item, expenseModuleContext()); }
function renderWeekChart() { return renderWeekChartModule(expenseModuleContext()); }
function renderExpenses() { return renderExpensesModule({ ...expenseModuleContext(), expenseRow, renderWeekChart }); }
function submitExpense(event) { return submitExpenseModule(event, expenseModuleContext()); }
function renderSelectedDayTodos() { renderTodayOverview({ state, $, escapeHtml, localDateKey, prettyDate, formatClock, formatMoney, selectedDate: state.calendarSelectedDate }); }

function renderHistory() {
  const container = $('#history-content');
  if (state.historyMode === 'expenses') {
    const sorted = [...state.expenses].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    if (!sorted.length) { container.innerHTML = '<p class="empty-state">No expenses yet. Add one from Expenses when you’re ready.</p>'; return; }
    const groups = Object.groupBy ? Object.groupBy(sorted, (item) => item.date) : sorted.reduce((acc, item) => ((acc[item.date] ||= []).push(item), acc), {});
    container.innerHTML = Object.entries(groups).map(([date, items]) => `<section class="history-day"><h3>${date === localDateKey() ? 'Today' : escapeHtml(prettyDate(date))}</h3>${items.map((item) => `<div class="history-entry"><span class="expense-category-icon" aria-hidden="true">${categoryIcons[item.category] || '·'}</span><div class="entry-main"><strong>${escapeHtml(item.note?.trim() || item.category)}</strong><p>${escapeHtml(item.category)}${item.note?.trim() ? ` · ${escapeHtml(item.note)}` : ''}</p></div><time>${formatMoney(item.amount)}</time><button class="icon-button quiet delete-entry" data-store="expense" data-id="${escapeHtml(item.id)}" aria-label="Delete expense">×</button></div>`).join('')}</section>`).join('');
  } else {
    const sorted = [...state.entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    if (!sorted.length) { container.innerHTML = '<p class="empty-state">No check-ins yet. Start whenever you’re ready.</p>'; return; }
    const labels = { urge: 'Urge noted', handled: 'A moment handled', occurrence: 'Occurrence logged' };
    const groups = sorted.reduce((acc, item) => ((acc[item.date] ||= []).push(item), acc), {});
    container.innerHTML = Object.entries(groups).map(([date, items]) => `<section class="history-day"><h3>${date === localDateKey() ? 'Today' : escapeHtml(prettyDate(date))}</h3>${items.map((item) => {
      const habitName = item.habitName || state.settings.habits.find((habit) => habit.id === item.habitId)?.name || 'Archived habit';
      const daily = item.kind === 'daily';
      const label = daily ? (item.status === 'followed' ? 'Followed' : 'Not followed') : labels[item.kind] || 'Check-in';
      const detail = daily ? [item.time ? `At ${formatClock(item.time)}` : '', item.note || ''].filter(Boolean).join(' · ') : item.note || '';
      const timestamp = daily && item.time ? formatClock(item.time) : new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(item.createdAt));
      return `<div class="history-entry"><span class="expense-category-icon" aria-hidden="true">✳</span><div class="entry-main"><strong>${escapeHtml(habitName)} · ${label}</strong>${detail ? `<p>${escapeHtml(detail)}</p>` : ''}</div><time>${timestamp}</time><button class="icon-button quiet delete-entry" data-store="habit" data-id="${escapeHtml(item.id)}" aria-label="Delete check-in">×</button></div>`;
    }).join('')}</section>`).join('');
  }
}

async function refresh() {
  const [expenses, entries, savedSettings, reminders] = await Promise.all([allFrom(STORE_EXPENSES), allFrom(STORE_HABITS), getAllSettings(), allFrom(STORE_TODOS)]);
  state.expenses = expenses;
  const migratedTodos = [];
  state.todos = reminders.map((item) => {
    const hadLegacyKind = Object.prototype.hasOwnProperty.call(item, 'kind');
    if (hadLegacyKind) {
      const { kind, ...rest } = item;
      const migrated = { ...rest, remind: typeof item.remind === 'boolean' ? item.remind : kind === 'reminder' };
      migratedTodos.push(migrated);
      return migrated;
    }
    if (typeof item.remind !== 'boolean') {
      const migrated = { ...item, remind: false };
      migratedTodos.push(migrated);
      return migrated;
    }
    return item;
  });
  if (migratedTodos.length) await Promise.all(migratedTodos.map((item) => put(STORE_TODOS, item)));
  state.settings = { currency: 'EUR', ...savedSettings };
  let saveHabits = false;
  if (!Array.isArray(state.settings.habits) || !state.settings.habits.length) {
    const legacyHabit = { id: 'legacy-default', name: String(state.settings.habitName || '').trim() || 'Private habit', goal: state.settings.habitGoal === 'stop' ? 'stop' : 'reduce' };
    state.settings.habits = [legacyHabit];
    saveHabits = true;
  }
  state.settings.habits = state.settings.habits.filter((habit) => habit && habit.id && String(habit.name || '').trim()).map((habit) => ({ id: String(habit.id), name: String(habit.name).trim().slice(0, 28), goal: habit.goal === 'stop' ? 'stop' : 'reduce', mode: habit.mode === 'daily' ? 'daily' : 'urge' }));
  if (!state.settings.habits.length) state.settings.habits = [{ id: 'legacy-default', name: 'Private habit', goal: 'reduce' }];
  const defaultHabit = state.settings.habits[0];
  state.entries = entries.map((entry) => entry.habitId ? entry : ({ ...entry, habitId: defaultHabit.id, habitName: entry.habitName || defaultHabit.name }));
  if (state.entries.some((entry, index) => entry !== entries[index])) {
    await Promise.all(state.entries.filter((entry, index) => entry !== entries[index]).map((entry) => put(STORE_HABITS, entry)));
  }
  if (saveHabits) await saveSetting('habits', state.settings.habits);
  if (!state.settings.habits.some((habit) => habit.id === state.settings.activeHabitId)) {
    state.settings.activeHabitId = defaultHabit.id;
    await saveSetting('activeHabitId', defaultHabit.id);
  }
  renderHeader();
  habitsFeature.render();
  calendarFeature.render();
  renderSelectedDayTodos();
  renderExpenses();
  todosFeature.render();
  if ($('#history-view').classList.contains('active')) renderHistory();
}

function renderHistoryTabs() {
  $$('.history-tab').forEach((button) => { const selected = button.dataset.history === state.historyMode; button.classList.toggle('selected', selected); button.setAttribute('aria-selected', String(selected)); });
}

async function exportBackup() {
  const metadata = await getVaultMetadata();
  const backup = { format: 'daymark-backup', version: 1, exportedAt: new Date().toISOString(), expenses: state.expenses, habitEntries: state.entries, reminders: state.todos, settings: state.settings };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherText = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode('daymark-backup-v1') }, state.cryptoKey, encoder.encode(JSON.stringify(backup)));
  const encryptedBackup = { format: 'daymark-encrypted-backup', version: 1, salt: metadata.salt, iterations: metadata.iterations, iv: toBase64(iv), cipherText: toBase64(cipherText) };
  const blob = new Blob([JSON.stringify(encryptedBackup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = `daymark-backup-${localDateKey()}.json`; link.click();
  URL.revokeObjectURL(url);
  showToast('Encrypted backup downloaded. Keep your passphrase safe.');
}

async function restoreBackup(file) {
  let parsed = JSON.parse(await file.text());
  if (parsed.format === 'daymark-encrypted-backup' && parsed.version === 1) {
    if (parsed.iterations !== KDF_ITERATIONS || typeof parsed.salt !== 'string' || typeof parsed.iv !== 'string' || typeof parsed.cipherText !== 'string') throw new Error('This encrypted backup has invalid security settings.');
    const passphrase = window.prompt('Enter the passphrase used when this backup was created.');
    if (!passphrase) return;
    const key = await deriveVaultKey(passphrase, fromBase64(parsed.salt), parsed.iterations);
    try {
      const plainText = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(parsed.iv), additionalData: encoder.encode('daymark-backup-v1') }, key, fromBase64(parsed.cipherText));
      parsed = JSON.parse(decoder.decode(plainText));
    } catch { throw new Error('That passphrase did not unlock the backup.'); }
  } else if (parsed.format === 'daymark-backup' && parsed.version === 1) {
    if (!window.confirm('This is an unencrypted legacy backup. Its contents may be visible to anyone who can open the file. Restore it anyway?')) return;
  }
  if (parsed.format !== 'daymark-backup' || parsed.version !== 1 || !Array.isArray(parsed.expenses) || !Array.isArray(parsed.habitEntries) || !Array.isArray(parsed.reminders || []) || !parsed.settings || typeof parsed.settings !== 'object') throw new Error('This file does not look like a Daymark backup.');
  if (!window.confirm('Restore this backup? It will replace the records currently saved in this browser.')) return;
  const records = {
    [STORE_EXPENSES]: await Promise.all(parsed.expenses.map((record) => encryptRecord(STORE_EXPENSES, record))),
    [STORE_HABITS]: await Promise.all(parsed.habitEntries.map((record) => encryptRecord(STORE_HABITS, record))),
    [STORE_TODOS]: await Promise.all((parsed.reminders || []).map((record) => encryptRecord(STORE_TODOS, record))),
    [STORE_SETTINGS]: await Promise.all(Object.entries(parsed.settings).map(([key, value]) => encryptRecord(STORE_SETTINGS, { key, value })))
  };
  await rawPutMany([STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_TODOS], records, [STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_TODOS]);
  await refresh();
  showToast('Backup restored.');
}

function bindEvents() {
  $('#begin-vault-setup').addEventListener('click', () => {
    state.createVaultStarted = true;
    setLockScreen(true);
    setTimeout(() => $('#lock-password').focus(), 50);
  });
  $('#back-to-welcome').addEventListener('click', () => {
    state.createVaultStarted = false;
    $('#lock-form').reset();
    setLockScreen(true);
  });
  $('#lock-form').addEventListener('submit', (event) => handleLockSubmit(event));
  ['pointerdown', 'keydown', 'touchstart'].forEach((eventName) => document.addEventListener(eventName, resetLockTimer, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { if (document.hidden) lockApp(); else resetLockTimer(); });
  window.addEventListener('pagehide', lockApp);
  $$('.nav-item').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
  $$('[data-go]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.go)));
  $('#habit-card').addEventListener('click', async (event) => {
    const switchButton = event.target.closest('[data-select-habit]');
    if (switchButton) { state.settings.activeHabitId = switchButton.dataset.selectHabit; await saveSetting('activeHabitId', state.settings.activeHabitId); await refresh(); return; }
    const actionButton = event.target.closest('[data-habit]');
    if (actionButton) habitsFeature.openDialog(actionButton.dataset.habit);
  });
  $('#expense-form').addEventListener('submit', (event) => submitExpense(event).catch(() => showToast('Could not save this expense.')));
  $('#today-todos').addEventListener('click', (event) => {
    const button = event.target.closest('[data-complete-reminder]');
    if (button) todosFeature.toggle(button.dataset.completeReminder).catch(() => showToast('Could not update this item.'));
  });
  $('#confirm-habit-log').addEventListener('click', (event) => { event.preventDefault(); habitsFeature.saveEntry().catch(() => showToast('Could not save this check-in.')); });
  $$('.history-tab').forEach((button) => button.addEventListener('click', () => { state.historyMode = button.dataset.history; renderHistoryTabs(); renderHistory(); }));
  $('#add-habit-form').addEventListener('submit', (event) => habitsFeature.add(event).catch(() => showToast('Could not add this habit.')));
  $('#habit-management-list').addEventListener('submit', (event) => { if (event.target.matches('.habit-setting-row')) habitsFeature.saveDetails(event).catch(() => showToast('Could not save this habit.')); });
  $('#habit-management-list').addEventListener('change', (event) => habitsFeature.updateModeControl(event));
  $('#habit-management-list').addEventListener('click', (event) => { const button = event.target.closest('[data-delete-habit]'); if (button) habitsFeature.remove(button.dataset.deleteHabit).catch(() => showToast('Could not remove this habit.')); });
  $('#export-data').addEventListener('click', exportBackup);
  $('#import-file').addEventListener('change', async (event) => { const file = event.target.files?.[0]; if (!file) return; try { await restoreBackup(file); } catch (error) { showToast(error.message || 'Could not read this backup.'); } finally { event.target.value = ''; } });
  $('#remember-form').addEventListener('submit', (event) => todosFeature.add(event).catch(() => showToast('Could not save this item.')));
  $('#calendar-previous').addEventListener('click', () => calendarFeature.shiftMonth(-1));
  $('#calendar-next').addEventListener('click', () => calendarFeature.shiftMonth(1));
  $('#calendar-today').addEventListener('click', () => calendarFeature.selectDay(localDateKey()));
  $('#calendar-grid').addEventListener('click', (event) => calendarFeature.handleClick(event));
  $('#remember-filter').addEventListener('click', () => { state.todoFilter = state.todoFilter === 'open' ? 'completed' : 'open'; todosFeature.render(); });
  $('#remember-list').addEventListener('click', (event) => {
    const complete = event.target.closest('[data-complete-reminder]');
    const remove = event.target.closest('[data-delete-reminder]');
    if (complete) todosFeature.toggle(complete.dataset.completeReminder).catch(() => showToast('Could not update this item.'));
    else if (remove) todosFeature.remove(remove.dataset.deleteReminder).catch(() => showToast('Could not delete this item.'));
  });
  $('#enable-notifications').addEventListener('click', async () => {
    if (!('Notification' in window)) { todosFeature.updateNotificationStatus(); return; }
    try {
      const permission = await Notification.requestPermission();
      todosFeature.updateNotificationStatus();
      if (permission === 'granted') { await navigator.serviceWorker.ready; await todosFeature.deliverDue(); showToast('Notifications enabled.'); }
    } catch { showToast('Could not enable notifications in this browser.'); }
  });
  $('#history-content').addEventListener('click', async (event) => { const button = event.target.closest('.delete-entry'); if (!button) return; if (!window.confirm('Delete this record? This cannot be undone.')) return; const store = button.dataset.store === 'expense' ? STORE_EXPENSES : STORE_HABITS; await deleteRecord(store, button.dataset.id); await refresh(); showToast('Record deleted.'); });
  $('#habit-dialog').addEventListener('click', (event) => { if (event.target === $('#habit-dialog')) $('#habit-dialog').close(); });
}

const habitsFeature = createHabitsFeature({ state, $, $$, escapeHtml, getWeekKeys, localDateKey, formatClock, prettyDate, put, saveSetting, refresh, showToast });
const todosFeature = createTodosFeature({ state, $, escapeHtml, localDateKey, prettyDate, formatClock, put, refresh, showToast, deleteRecord });
const calendarFeature = createCalendarFeature({ state, $, escapeHtml, prettyDate, onSelectionChange: renderSelectedDayTodos });

async function init() {
  if (!('indexedDB' in window) || !window.crypto?.subtle) { document.body.innerHTML = '<main style="max-width:34rem;margin:10vh auto;padding:2rem;font:16px sans-serif"><h1>Daymark needs secure local storage</h1><p>Please open this app over HTTPS in a current version of Safari, Chrome, or Edge.</p></main>'; return; }
  state.db = await openDatabase();
  bindEvents();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => registration.update())
      .catch(() => {});
  }
  const metadata = await getVaultMetadata();
  const localDevUnlocked = LOCAL_DEVELOPMENT && await tryLocalDevelopmentUnlock(metadata);
  if (localDevUnlocked) {
    $('#lock-screen').hidden = true;
    $('.app-shell').hidden = false;
    await refresh();
    await todosFeature.deliverDue();
  } else {
    setLockScreen(!metadata);
  }
  state.todoCheckInterval = setInterval(() => todosFeature.deliverDue().catch(() => {}), 15_000);
  setTimeout(() => $('#lock-password').focus(), 50);
}

init().catch((error) => { console.error(error); document.body.innerHTML = '<main style="max-width:34rem;margin:10vh auto;padding:2rem;font:16px sans-serif"><h1>Could not open Daymark</h1><p>Your browser could not open its local database. Please reload the page.</p></main>'; });
