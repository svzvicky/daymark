export const categoryIcons = { 'Food & drink': '⌁', Transport: '↗', Home: '⌂', Health: '+', Personal: '◌', Shopping: '◇', Other: '·' };

export function expenseRow(item, { escapeHtml, localDateKey, prettyDate, formatMoney }) {
  const description = item.note?.trim() || item.category;
  const when = item.date === localDateKey() ? 'Today' : prettyDate(item.date, { month: 'short', day: 'numeric' });
  return `<div class="expense-row"><span class="expense-category-icon" aria-hidden="true">${categoryIcons[item.category] || '·'}</span><div class="expense-desc"><strong>${escapeHtml(description)}</strong><span>${escapeHtml(item.category)} · ${when}</span></div><span class="expense-value">${formatMoney(item.amount)}</span></div>`;
}

export function renderExpenses({ state, $, formatMoney, getWeekKeys, renderWeekChart, localDateKey, expenseRow: renderExpenseRow }) {
  const today = localDateKey();
  const month = today.slice(0, 7);
  const thisWeek = getWeekKeys();
  const totalFor = (records) => records.reduce((sum, item) => sum + Number(item.amount), 0);
  $('#overview-today-total').textContent = formatMoney(totalFor(state.expenses.filter((item) => item.date === today)));
  $('#month-total').textContent = formatMoney(totalFor(state.expenses.filter((item) => item.date.startsWith(month))));
  $('#week-total').textContent = formatMoney(totalFor(state.expenses.filter((item) => thisWeek.includes(item.date))));
  renderWeekChart();
  const latest = [...state.expenses].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  $('#recent-expenses').innerHTML = latest.length ? latest.map((item) => renderExpenseRow(item)).join('') : '<p class="empty-state">Your saved expenses will show up here.</p>';
}

export function renderWeekChart({ state, $, getWeekKeys, parseDateKey, localDateKey, formatMoney, prettyDate }) {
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

export async function submitExpense(event, { $, put, refresh, showToast, localDateKey }) {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const amount = Math.round(Number(form.get('amount')) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) { showToast('Enter an amount greater than zero.'); return; }
  await put('expenses', { id: crypto.randomUUID(), amount, category: String(form.get('category')), note: String(form.get('note') || '').trim(), date: localDateKey(), createdAt: Date.now() });
  formElement.reset();
  await refresh();
  showToast('Expense saved on this device.');
}
