export function renderTodayOverview({ state, $, escapeHtml, localDateKey, prettyDate, formatClock, formatMoney, selectedDate }) {
  const today = localDateKey();
  const date = selectedDate || today;
  const viewingToday = date === today;
  const items = state.todos
    .filter((item) => !item.completedAt && (item.dueDate === date || (viewingToday && (!item.dueDate || item.dueDate < today))))
    .sort((a, b) => `${a.dueDate || '9999-12-31'}T${a.dueTime || '09:00'}`.localeCompare(`${b.dueDate || '9999-12-31'}T${b.dueTime || '09:00'}`) || a.createdAt - b.createdAt)

  $('#today-selected-date').textContent = viewingToday ? `Today · ${prettyDate(date)}` : prettyDate(date);
  const todoRows = items.length ? items.map((item) => {
    const dateLabel = !item.dueDate ? 'No due date' : item.dueDate < today && viewingToday ? `Overdue · ${prettyDate(item.dueDate, { month: 'short', day: 'numeric' })}` : item.dueTime ? formatClock(item.dueTime) : viewingToday ? 'Due today' : 'Due this day';
    const reminderLabel = `${item.remind ? ' · Reminder set' : ''}${item.important ? ' · Important day' : ''}`;
    return `<div class="today-summary-row"><button class="today-check" type="button" data-complete-reminder="${escapeHtml(item.id)}" aria-label="Complete ${escapeHtml(item.title)}">○</button><div class="today-summary-copy"><strong>${escapeHtml(item.title)}</strong><small>${dateLabel}${reminderLabel}</small></div></div>`;
  }).join('') : `<p class="empty-state">${viewingToday ? 'No to-dos for today. Add one whenever you need to.' : 'No to-dos for this day.'}</p>`;

  const habitRows = state.entries.filter((entry) => entry.date === date).map((entry) => {
    const name = entry.habitName || state.settings.habits.find((habit) => habit.id === entry.habitId)?.name || 'Habit';
    const detail = entry.kind === 'daily' ? (entry.status === 'followed' ? `Followed${entry.time ? ` at ${formatClock(entry.time)}` : ''}` : 'Not followed') : ({ urge: 'Urge noted', handled: 'Moment handled', occurrence: 'Occurrence logged' }[entry.kind] || 'Check-in');
    const context = [detail, entry.note].filter(Boolean).join(' · ');
    return `<div class="selected-activity-row"><span class="selected-activity-mark habit-mark" aria-hidden="true">✳</span><div><strong>${escapeHtml(name)}</strong><small>${escapeHtml(context)}</small></div></div>`;
  });
  const expenses = state.expenses.filter((expense) => expense.date === date);
  const expenseRows = expenses.map((expense) => `<div class="selected-activity-row"><span class="selected-activity-mark expense-mark" aria-hidden="true">€</span><div><strong>${escapeHtml(expense.note?.trim() || expense.category)}</strong><small>${escapeHtml(expense.category)}</small></div><strong class="selected-activity-amount">${escapeHtml(formatMoney(expense.amount))}</strong></div>`);
  const activityRows = [...habitRows, ...expenseRows];
  const activityTotal = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const activity = activityRows.length ? `<div class="selected-day-activity"><div class="selected-activity-heading"><p class="eyebrow">ALSO RECORDED</p>${expenses.length ? `<strong>${escapeHtml(formatMoney(activityTotal))} spent</strong>` : ''}</div>${activityRows.join('')}</div>` : '';
  $('#today-todos').innerHTML = todoRows + activity;
}
