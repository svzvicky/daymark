const DB_NAME = 'daymark-private-v1';
const DB_VERSION = 1;
const STORE_EXPENSES = 'expenses';
const STORE_HABITS = 'habitEntries';
const STORE_SETTINGS = 'settings';

const state = { db: null, entries: [], expenses: [], settings: { habits: [], activeHabitId: '', currency: 'EUR' }, selectedHabitKind: 'urge', historyMode: 'expenses', toastTimer: null };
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

async function refresh() {
  const [expenses, entries, savedSettings] = await Promise.all([allFrom(STORE_EXPENSES), allFrom(STORE_HABITS), getAllSettings()]);
  state.expenses = expenses;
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
