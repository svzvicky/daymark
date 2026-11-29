export function renderTodayOverview({ state, $, escapeHtml, localDateKey, prettyDate, formatClock }) {
  const today = localDateKey();
  const items = state.todos
    .filter((item) => !item.completedAt && (!item.dueDate || item.dueDate <= today))
    .sort((a, b) => `${a.dueDate || '9999-12-31'}T${a.dueTime || '09:00'}`.localeCompare(`${b.dueDate || '9999-12-31'}T${b.dueTime || '09:00'}`) || a.createdAt - b.createdAt)
    .slice(0, 5);

  $('#today-todos').innerHTML = items.length ? items.map((item) => {
    const dateLabel = !item.dueDate ? 'No due date' : item.dueDate < today ? `Overdue · ${prettyDate(item.dueDate, { month: 'short', day: 'numeric' })}` : item.dueTime ? formatClock(item.dueTime) : 'Due today';
    const reminderLabel = `${item.remind ? ' · Reminder set' : ''}${item.important ? ' · Important day' : ''}`;
    return `<div class="today-summary-row"><button class="today-check" type="button" data-complete-reminder="${escapeHtml(item.id)}" aria-label="Complete ${escapeHtml(item.title)}">○</button><div class="today-summary-copy"><strong>${escapeHtml(item.title)}</strong><small>${dateLabel}${reminderLabel}</small></div></div>`;
  }).join('') : '<p class="empty-state">No to-dos due today. Add one whenever you need to.</p>';
}
