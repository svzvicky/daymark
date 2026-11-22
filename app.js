const DB_NAME = 'daymark-private-v1';
const DB_VERSION = 3;
const STORE_EXPENSES = 'expenses';
const STORE_HABITS = 'habitEntries';
const STORE_SETTINGS = 'settings';
const STORE_SECURITY = 'security';
const STORE_REMINDERS = 'reminders';
const KDF_ITERATIONS = 600000;
const VAULT_CHECK = 'daymark-private-vault-v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const state = { db: null, cryptoKey: null, entries: [], expenses: [], reminders: [], settings: { habits: [], activeHabitId: '', currency: 'EUR' }, selectedHabitKind: 'urge', historyMode: 'expenses', reminderFilter: 'open', toastTimer: null, lockTimer: null, reminderInterval: null, reminderDeliveryInProgress: false };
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
      if (!db.objectStoreNames.contains(STORE_REMINDERS)) db.createObjectStore(STORE_REMINDERS, { keyPath: 'id' });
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
}

async function createVault(passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveVaultKey(passphrase, salt);
  const verifyIv = crypto.getRandomValues(new Uint8Array(12));
  const verifyCipherText = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: verifyIv }, key, encoder.encode(VAULT_CHECK));
  const metadata = { key: 'vault', salt: toBase64(salt), iterations: KDF_ITERATIONS, verifyIv: toBase64(verifyIv), verifyCipherText: toBase64(verifyCipherText) };
  const [expenses, habits, settings, reminders] = await Promise.all([rawAllFrom(STORE_EXPENSES), rawAllFrom(STORE_HABITS), rawAllFrom(STORE_SETTINGS), rawAllFrom(STORE_REMINDERS)]);
  const encrypted = {
    [STORE_EXPENSES]: await Promise.all(expenses.map((record) => encryptRecord(STORE_EXPENSES, record, key))),
    [STORE_HABITS]: await Promise.all(habits.map((record) => encryptRecord(STORE_HABITS, record, key))),
    [STORE_SETTINGS]: await Promise.all(settings.map((record) => encryptRecord(STORE_SETTINGS, record, key))),
    [STORE_REMINDERS]: await Promise.all(reminders.map((record) => encryptRecord(STORE_REMINDERS, record, key))),
    [STORE_SECURITY]: [metadata]
  };
  await rawPutMany([STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_REMINDERS, STORE_SECURITY], encrypted, [STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_REMINDERS]);
  state.cryptoKey = key;
}

async function unlockVault(passphrase, metadata) {
  const key = await deriveVaultKey(passphrase, fromBase64(metadata.salt), metadata.iterations);
  const verified = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(metadata.verifyIv) }, key, fromBase64(metadata.verifyCipherText));
  if (decoder.decode(verified) !== VAULT_CHECK) throw new Error('Incorrect passphrase.');
  state.cryptoKey = key;
  return key;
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
    await deliverDueReminders();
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
  if (!state.cryptoKey) return;
  clearTimeout(state.lockTimer);
  state.lockTimer = setTimeout(lockApp, 60_000);
}

function lockApp() {
  if (!state.cryptoKey) return;
  clearTimeout(state.lockTimer);
  if ($('#habit-dialog').open) $('#habit-dialog').close();
  $('#toast').classList.remove('show');
  state.cryptoKey = null;
  state.entries = [];
  state.expenses = [];
  state.reminders = [];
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
  if (name === 'remember') renderReminders();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function getWeekKeys() {
  const today = parseDateKey(localDateKey());
  const dayOffset = (today.getDay() + 6) % 7;
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - dayOffset);
  return Array.from({ length: 7 }, (_, index) => localDateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index)));
}

function getActiveHabit() {
  return state.settings.habits.find((habit) => habit.id === state.settings.activeHabitId) || state.settings.habits[0];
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

function renderHabitSummary() {
  const activeHabit = getActiveHabit();
  if (!activeHabit) return;
  $('#habit-heading').textContent = activeHabit.name;
  const isDaily = activeHabit.mode === 'daily';
  $('#habit-goal-copy').textContent = isDaily ? 'Did you follow this habit today? Mark it and note when.' : activeHabit.goal === 'stop' ? 'Notice the moment. Each choice is part of your progress.' : 'Notice the moment. Choose what helps.';
  $('#habit-actions').setAttribute('aria-label', isDaily ? 'Record today’s habit status' : 'Log a habit check-in');
  $('#habit-actions').innerHTML = isDaily
    ? '<button class="action-button soft" data-habit="followed"><span class="action-symbol">✓</span><span>Followed</span></button><button class="action-button soft" data-habit="missed"><span class="action-symbol">·</span><span>Not today</span></button>'
    : '<button class="action-button soft" data-habit="urge"><span class="action-symbol">◌</span><span>Urge</span></button><button class="action-button soft" data-habit="handled"><span class="action-symbol">✓</span><span>Handled</span></button><button class="action-button soft" data-habit="occurrence"><span class="action-symbol">↻</span><span>Occurrence</span></button>';
  const switcher = $('#habit-switcher');
  switcher.hidden = state.settings.habits.length < 2;
  switcher.innerHTML = state.settings.habits.length < 2 ? '' : state.settings.habits.map((habit) => `<button type="button" class="habit-chip ${habit.id === activeHabit.id ? 'selected' : ''}" data-select-habit="${escapeHtml(habit.id)}" aria-pressed="${habit.id === activeHabit.id}">${escapeHtml(habit.name)}</button>`).join('');
  renderHabitManagement();
  const keys = getWeekKeys();
  const currentMonth = localDateKey().slice(0, 7);
  const habitEntries = state.entries.filter((item) => item.habitId === activeHabit.id);
  const weekEntries = habitEntries.filter((item) => keys.includes(item.date) && (isDaily ? item.kind === 'daily' && item.status === 'followed' : true));
  const monthOccurrences = isDaily
    ? habitEntries.filter((item) => item.kind === 'daily' && item.status === 'missed' && item.date.startsWith(currentMonth)).length
    : habitEntries.filter((item) => item.kind === 'occurrence' && item.date.startsWith(currentMonth)).length;
  $('#habit-week-count').textContent = weekEntries.length;
  $('#habit-week-label').textContent = isDaily ? 'days followed this week' : 'check-ins this week';
  $('#habit-month-occurrences').textContent = monthOccurrences;
  $('#habit-month-label').textContent = isDaily ? 'days not followed this month' : 'occurrences this month';
  const latest = [...habitEntries].sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!latest) { $('#habit-recent').innerHTML = '<span class="tiny-dot"></span><span>No check-ins yet. Start whenever you’re ready.</span>'; return; }
  const labels = { urge: 'Urge noted', handled: 'A moment handled', occurrence: 'Occurrence logged' };
  const suffix = latest.note ? ` · ${escapeHtml(latest.note)}` : '';
  const latestText = latest.kind === 'daily'
    ? `${latest.status === 'followed' ? `Followed at ${formatClock(latest.time)}` : 'Not followed'}${suffix}`
    : `${labels[latest.kind] || 'Check-in'}${suffix}`;
  $('#habit-recent').innerHTML = `<span class="tiny-dot"></span><span>Latest: ${latestText} · ${prettyDate(latest.date, { month: 'short', day: 'numeric' })}</span>`;
}

function renderHabitManagement() {
  const container = $('#habit-management-list');
  if (!container) return;
  container.innerHTML = state.settings.habits.map((habit) => `<form class="habit-setting-row" data-habit-id="${escapeHtml(habit.id)}">
    <div class="habit-setting-fields ${habit.mode === 'daily' ? 'daily' : 'urge'}">
      <label class="sr-only" for="habit-name-${escapeHtml(habit.id)}">Habit name</label>
      <input id="habit-name-${escapeHtml(habit.id)}" name="name" type="text" maxlength="28" value="${escapeHtml(habit.name)}" required />
      <label class="sr-only" for="habit-mode-${escapeHtml(habit.id)}">Tracking type for ${escapeHtml(habit.name)}</label>
      <select id="habit-mode-${escapeHtml(habit.id)}" class="habit-mode-select" name="mode"><option value="daily" ${habit.mode === 'daily' ? 'selected' : ''}>Daily tracker</option><option value="urge" ${habit.mode !== 'daily' ? 'selected' : ''}>Urge-based</option></select>
      <div class="habit-goal-control" ${habit.mode === 'daily' ? 'hidden' : ''}><label class="sr-only" for="habit-goal-${escapeHtml(habit.id)}">Goal for ${escapeHtml(habit.name)}</label><select id="habit-goal-${escapeHtml(habit.id)}" name="goal"><option value="reduce" ${habit.goal !== 'stop' ? 'selected' : ''}>Reduce or change</option><option value="stop" ${habit.goal === 'stop' ? 'selected' : ''}>Work toward stopping</option></select></div>
    </div>
    <div class="habit-setting-actions"><button class="secondary-button" type="submit">Save</button><button class="icon-button quiet delete-habit" type="button" data-delete-habit="${escapeHtml(habit.id)}" aria-label="Delete ${escapeHtml(habit.name)}" title="Delete habit">×</button></div>
  </form>`).join('');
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

function reminderDueAt(item) {
  if (!item.dueDate) return Number.POSITIVE_INFINITY;
  return new Date(`${item.dueDate}T${item.dueTime || '09:00'}`).getTime();
}

function reminderDateLabel(item) {
  if (!item.dueDate) return 'No due date';
  const today = localDateKey();
  const dayLabel = item.dueDate === today ? 'Today' : item.dueDate < today ? `Overdue · ${prettyDate(item.dueDate, { month: 'short', day: 'numeric' })}` : prettyDate(item.dueDate, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${dayLabel}${item.dueTime ? ` · ${formatClock(item.dueTime)}` : ''}`;
}

function renderReminders() {
  const container = $('#remember-list');
  if (!container) return;
  const completedView = state.reminderFilter === 'completed';
  const items = state.reminders
    .filter((item) => completedView ? Boolean(item.completedAt) : !item.completedAt)
    .sort((a, b) => reminderDueAt(a) - reminderDueAt(b) || a.createdAt - b.createdAt);
  $('#remember-list-title').textContent = completedView ? 'Completed items' : 'Open items';
  $('#remember-filter').textContent = completedView ? 'Show open' : 'Show completed';
  $('#remember-filter').dataset.filter = completedView ? 'completed' : 'open';
  container.innerHTML = items.length ? items.map((item) => `<article class="remember-item ${item.completedAt ? 'completed' : ''}">
    <button class="remember-check" type="button" data-complete-reminder="${escapeHtml(item.id)}" aria-label="${item.completedAt ? 'Reopen' : 'Complete'} ${escapeHtml(item.title)}">${item.completedAt ? '✓' : ''}</button>
    <div class="remember-item-main"><div class="remember-item-heading"><strong>${escapeHtml(item.title)}</strong><span class="remember-kind ${item.kind === 'reminder' ? 'reminder' : ''}">${item.kind === 'reminder' ? 'Reminder' : 'To-do'}</span></div>
      <p class="remember-due ${item.dueDate && item.dueDate < localDateKey() && !item.completedAt ? 'overdue' : ''}">${escapeHtml(reminderDateLabel(item))}</p>${item.note ? `<p class="remember-note">${escapeHtml(item.note)}</p>` : ''}</div>
    <div class="remember-item-actions"><button class="text-button" type="button" data-convert-reminder="${escapeHtml(item.id)}">${item.kind === 'reminder' ? 'Make to-do' : 'Add reminder'}</button><button class="icon-button quiet" type="button" data-delete-reminder="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.title)}">×</button></div>
  </article>`).join('') : `<p class="empty-state">${completedView ? 'Completed items will appear here.' : 'Nothing on your list yet. Add a reminder or a to-do above.'}</p>`;
  updateNotificationStatus();
}

function updateNotificationStatus() {
  const status = $('#notification-status');
  const button = $('#enable-notifications');
  const timingNote = ' A date without a time is checked at 9:00 AM.';
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    status.textContent = `This browser cannot show notifications. Your items will still be saved in Daymark.${timingNote}`;
    button.hidden = true;
  } else if (Notification.permission === 'granted') {
    status.textContent = `Alerts can appear while Daymark is open. They use generic text to keep your reminder details private; closed-app scheduling is not set up yet.${timingNote}`;
    button.hidden = true;
  } else if (Notification.permission === 'denied') {
    status.textContent = `Alerts are blocked in browser settings. Your items remain saved and visible here when Daymark is open.${timingNote}`;
    button.hidden = true;
  } else {
    status.textContent = `This version checks reminders while Daymark is open. It does not schedule alerts while the app is closed or in the background.${timingNote}`;
    button.hidden = false;
  }
}

async function deliverDueReminders() {
  if (!state.cryptoKey || state.reminderDeliveryInProgress) return;
  state.reminderDeliveryInProgress = true;
  try {
    const due = state.reminders.filter((item) => item.kind === 'reminder' && !item.completedAt && !item.notifiedAt && item.dueDate && reminderDueAt(item) <= Date.now());
    if (!due.length) return;
    let notify = false;
    if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
      try {
        const registration = await navigator.serviceWorker.ready;
        for (const item of due) await registration.showNotification('Daymark reminder', { body: 'You have something scheduled. Open Daymark to view it.', tag: `daymark-${item.id}`, icon: '/icon.svg', badge: '/icon.svg' });
        notify = true;
      } catch { /* In-app reminder remains available if the browser cannot display a notification. */ }
    }
    for (const item of due) {
      item.notifiedAt = Date.now();
      await put(STORE_REMINDERS, item);
    }
    state.reminders = state.reminders.map((item) => due.some((dueItem) => dueItem.id === item.id) ? { ...item, notifiedAt: Date.now() } : item);
    if (!notify && !document.hidden) showToast(due.length === 1 ? 'A reminder is due.' : `${due.length} reminders are due.`);
    renderReminders();
  } finally {
    state.reminderDeliveryInProgress = false;
  }
}

async function addRememberItem(event) {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const title = String(form.get('title') || '').trim();
  const kind = form.get('kind') === 'reminder' ? 'reminder' : 'task';
  const dueDate = String(form.get('date') || '');
  const dueTime = String(form.get('time') || '');
  if (!title) return;
  if (kind === 'reminder' && !dueDate) { showToast('Choose a date for this reminder.'); $('#remember-date').focus(); return; }
  const item = { id: crypto.randomUUID(), title: title.slice(0, 100), note: String(form.get('note') || '').trim().slice(0, 300), kind, dueDate, dueTime, completedAt: null, notifiedAt: null, createdAt: Date.now() };
  await put(STORE_REMINDERS, item);
  formElement.reset();
  await refresh();
  showToast(kind === 'reminder' ? 'Reminder saved privately.' : 'To-do saved privately.');
}

async function toggleRememberItem(id) {
  const item = state.reminders.find((reminder) => reminder.id === id);
  if (!item) return;
  item.completedAt = item.completedAt ? null : Date.now();
  if (!item.completedAt) item.notifiedAt = null;
  await put(STORE_REMINDERS, item);
  await refresh();
}

async function convertRememberItem(id) {
  const item = state.reminders.find((reminder) => reminder.id === id);
  if (!item) return;
  if (item.kind === 'task' && !item.dueDate) { showToast('Add a date before turning this into a reminder.'); return; }
  item.kind = item.kind === 'reminder' ? 'task' : 'reminder';
  item.notifiedAt = null;
  await put(STORE_REMINDERS, item);
  await refresh();
  showToast(item.kind === 'reminder' ? 'Reminder enabled.' : 'Changed to a to-do.');
  if (item.kind === 'reminder') await deliverDueReminders();
}

async function deleteRememberItem(id) {
  const item = state.reminders.find((reminder) => reminder.id === id);
  if (!item || !window.confirm(`Delete “${item.title}”?`)) return;
  await deleteRecord(STORE_REMINDERS, id);
  await refresh();
  showToast('Item deleted.');
}

async function refresh() {
  const [expenses, entries, savedSettings, reminders] = await Promise.all([allFrom(STORE_EXPENSES), allFrom(STORE_HABITS), getAllSettings(), allFrom(STORE_REMINDERS)]);
  state.expenses = expenses;
  state.reminders = reminders;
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
  renderHabitSummary();
  renderExpenses();
  renderReminders();
  if ($('#history-view').classList.contains('active')) renderHistory();
}

function openHabitDialog(kind) {
  state.selectedHabitKind = kind;
  const dailyStatus = kind === 'followed' || kind === 'missed';
  const titles = { urge: 'Notice an urge', handled: 'Mark a moment handled', occurrence: 'Log an occurrence', followed: 'Mark this habit followed', missed: 'Mark not followed today' };
  $('#habit-dialog-title').textContent = titles[kind];
  $('#habit-dialog-copy').textContent = dailyStatus ? (kind === 'followed' ? 'Record when you did it. You can update today’s status later.' : 'You can add an optional note. You can update today’s status later.') : 'This is just for you. A short note is optional.';
  $('#habit-time-field').hidden = kind !== 'followed';
  const now = new Date();
  $('#habit-time').value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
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
  const habit = getActiveHabit();
  if (!habit) return;
  const date = localDateKey();
  const note = $('#habit-context').value.trim();
  if (habit.mode === 'daily') {
    const followed = state.selectedHabitKind === 'followed';
    const time = followed ? $('#habit-time').value : '';
    if (followed && !time) { showToast('Choose the time you followed this habit.'); return; }
    const existing = state.entries.find((entry) => entry.habitId === habit.id && entry.kind === 'daily' && entry.date === date);
    await put(STORE_HABITS, { id: existing?.id || crypto.randomUUID(), habitId: habit.id, habitName: habit.name, mode: 'daily', kind: 'daily', status: followed ? 'followed' : 'missed', time, note, date, createdAt: Date.now() });
  } else {
    await put(STORE_HABITS, { id: crypto.randomUUID(), habitId: habit.id, habitName: habit.name, mode: 'urge', kind: state.selectedHabitKind, note, date, createdAt: Date.now() });
  }
  $('#habit-dialog').close();
  await refresh();
  showToast('Check-in saved.');
}

async function addHabit(event) {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const name = String(form.get('name') || '').trim();
  if (!name) return;
  if (state.settings.habits.some((habit) => habit.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { showToast('That habit is already on your list.'); return; }
  const habit = { id: crypto.randomUUID(), name: name.slice(0, 28), goal: 'reduce', mode: form.get('mode') === 'urge' ? 'urge' : 'daily' };
  state.settings.habits = [...state.settings.habits, habit];
  state.settings.activeHabitId = habit.id;
  await saveSetting('habits', state.settings.habits);
  await saveSetting('activeHabitId', habit.id);
  formElement.reset();
  await refresh();
  showToast('Habit added.');
}

async function saveHabitDetails(event) {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const id = formElement.dataset.habitId;
  const name = String(form.get('name') || '').trim();
  if (!name) return;
  if (state.settings.habits.some((habit) => habit.id !== id && habit.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { showToast('That habit name is already in use.'); return; }
  state.settings.habits = state.settings.habits.map((habit) => habit.id === id ? { ...habit, name: name.slice(0, 28), mode: form.get('mode') === 'urge' ? 'urge' : 'daily', goal: String(form.get('goal')) === 'stop' ? 'stop' : 'reduce' } : habit);
  await saveSetting('habits', state.settings.habits);
  await refresh();
  showToast('Habit updated.');
}

async function removeHabit(id) {
  if (state.settings.habits.length < 2) { showToast('Keep at least one habit in Daymark.'); return; }
  const habit = state.settings.habits.find((item) => item.id === id);
  if (!habit || !window.confirm(`Remove “${habit.name}” from your habits? Its saved check-in history will remain in History.`)) return;
  state.settings.habits = state.settings.habits.filter((item) => item.id !== id);
  if (state.settings.activeHabitId === id) state.settings.activeHabitId = state.settings.habits[0].id;
  await saveSetting('habits', state.settings.habits);
  await saveSetting('activeHabitId', state.settings.activeHabitId);
  await refresh();
  showToast('Habit removed. Its history was kept.');
}

function renderHistoryTabs() {
  $$('.history-tab').forEach((button) => { const selected = button.dataset.history === state.historyMode; button.classList.toggle('selected', selected); button.setAttribute('aria-selected', String(selected)); });
}

async function exportBackup() {
  const metadata = await getVaultMetadata();
  const backup = { format: 'daymark-backup', version: 1, exportedAt: new Date().toISOString(), expenses: state.expenses, habitEntries: state.entries, reminders: state.reminders, settings: state.settings };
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
    [STORE_REMINDERS]: await Promise.all((parsed.reminders || []).map((record) => encryptRecord(STORE_REMINDERS, record))),
    [STORE_SETTINGS]: await Promise.all(Object.entries(parsed.settings).map(([key, value]) => encryptRecord(STORE_SETTINGS, { key, value })))
  };
  await rawPutMany([STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_REMINDERS], records, [STORE_EXPENSES, STORE_HABITS, STORE_SETTINGS, STORE_REMINDERS]);
  await refresh();
  showToast('Backup restored.');
}

function bindEvents() {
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
    if (actionButton) openHabitDialog(actionButton.dataset.habit);
  });
  $('#expense-form').addEventListener('submit', (event) => submitExpense(event).catch(() => showToast('Could not save this expense.')));
  $('#confirm-habit-log').addEventListener('click', (event) => { event.preventDefault(); saveHabitEntry().catch(() => showToast('Could not save this check-in.')); });
  $$('.history-tab').forEach((button) => button.addEventListener('click', () => { state.historyMode = button.dataset.history; renderHistoryTabs(); renderHistory(); }));
  $('#add-habit-form').addEventListener('submit', (event) => addHabit(event).catch(() => showToast('Could not add this habit.')));
  $('#habit-management-list').addEventListener('submit', (event) => { if (event.target.matches('.habit-setting-row')) saveHabitDetails(event).catch(() => showToast('Could not save this habit.')); });
  $('#habit-management-list').addEventListener('change', (event) => { if (!event.target.matches('.habit-mode-select')) return; const goal = event.target.closest('.habit-setting-row').querySelector('.habit-goal-control'); goal.hidden = event.target.value !== 'urge'; });
  $('#habit-management-list').addEventListener('click', (event) => { const button = event.target.closest('[data-delete-habit]'); if (button) removeHabit(button.dataset.deleteHabit).catch(() => showToast('Could not remove this habit.')); });
  $('#export-data').addEventListener('click', exportBackup);
  $('#import-file').addEventListener('change', async (event) => { const file = event.target.files?.[0]; if (!file) return; try { await restoreBackup(file); } catch (error) { showToast(error.message || 'Could not read this backup.'); } finally { event.target.value = ''; } });
  $('#remember-form').addEventListener('submit', (event) => addRememberItem(event).catch(() => showToast('Could not save this item.')));
  $('#remember-filter').addEventListener('click', () => { state.reminderFilter = state.reminderFilter === 'open' ? 'completed' : 'open'; renderReminders(); });
  $('#remember-list').addEventListener('click', (event) => {
    const complete = event.target.closest('[data-complete-reminder]');
    const convert = event.target.closest('[data-convert-reminder]');
    const remove = event.target.closest('[data-delete-reminder]');
    if (complete) toggleRememberItem(complete.dataset.completeReminder).catch(() => showToast('Could not update this item.'));
    else if (convert) convertRememberItem(convert.dataset.convertReminder).catch(() => showToast('Could not change this item.'));
    else if (remove) deleteRememberItem(remove.dataset.deleteReminder).catch(() => showToast('Could not delete this item.'));
  });
  $('#enable-notifications').addEventListener('click', async () => {
    if (!('Notification' in window)) { updateNotificationStatus(); return; }
    try {
      const permission = await Notification.requestPermission();
      updateNotificationStatus();
      if (permission === 'granted') { await navigator.serviceWorker.ready; await deliverDueReminders(); showToast('Notifications enabled.'); }
    } catch { showToast('Could not enable notifications in this browser.'); }
  });
  $('#history-content').addEventListener('click', async (event) => { const button = event.target.closest('.delete-entry'); if (!button) return; if (!window.confirm('Delete this record? This cannot be undone.')) return; const store = button.dataset.store === 'expense' ? STORE_EXPENSES : STORE_HABITS; await deleteRecord(store, button.dataset.id); await refresh(); showToast('Record deleted.'); });
  $('#habit-dialog').addEventListener('click', (event) => { if (event.target === $('#habit-dialog')) $('#habit-dialog').close(); });
}

async function init() {
  if (!('indexedDB' in window) || !window.crypto?.subtle) { document.body.innerHTML = '<main style="max-width:34rem;margin:10vh auto;padding:2rem;font:16px sans-serif"><h1>Daymark needs secure local storage</h1><p>Please open this app over HTTPS in a current version of Safari, Chrome, or Edge.</p></main>'; return; }
  state.db = await openDatabase();
  bindEvents();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(() => {});
  const metadata = await getVaultMetadata();
  setLockScreen(!metadata);
  state.reminderInterval = setInterval(() => deliverDueReminders().catch(() => {}), 15_000);
  setTimeout(() => $('#lock-password').focus(), 50);
}

init().catch((error) => { console.error(error); document.body.innerHTML = '<main style="max-width:34rem;margin:10vh auto;padding:2rem;font:16px sans-serif"><h1>Could not open Daymark</h1><p>Your browser could not open its local database. Please reload the page.</p></main>'; });
