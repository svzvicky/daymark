export function createTodosFeature({ state, $, escapeHtml, localDateKey, prettyDate, formatClock, put, refresh, showToast, deleteRecord }) {
  function dueAt(item) {
    if (!item.dueDate) return Number.POSITIVE_INFINITY;
    return new Date(`${item.dueDate}T${item.dueTime || '09:00'}`).getTime();
  }

  function dateLabel(item) {
    if (!item.dueDate) return 'No due date';
    const today = localDateKey();
    const dayLabel = item.dueDate === today ? 'Today' : item.dueDate < today ? `Overdue · ${prettyDate(item.dueDate, { month: 'short', day: 'numeric' })}` : prettyDate(item.dueDate, { weekday: 'short', month: 'short', day: 'numeric' });
    return `${dayLabel}${item.dueTime ? ` · ${formatClock(item.dueTime)}` : ''}`;
  }

  function updateNotificationStatus() {
    const status = $('#notification-status');
    const button = $('#enable-notifications');
    const timingNote = ' A date without a time is checked at 9:00 AM.';
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      status.textContent = `This browser cannot show notifications. To-dos will still be saved in Daymark.${timingNote}`;
      button.hidden = true;
    } else if (Notification.permission === 'granted') {
      status.textContent = `Alerts for scheduled to-dos can appear while Daymark is open. They use generic text; closed-app scheduling is not set up yet.${timingNote}`;
      button.hidden = true;
    } else if (Notification.permission === 'denied') {
      status.textContent = `Alerts are blocked in browser settings. Your to-dos remain saved and visible here.${timingNote}`;
      button.hidden = true;
    } else {
      status.textContent = `Enable alerts for to-dos that have a due date. This version checks only while Daymark is open.${timingNote}`;
      button.hidden = false;
    }
  }

  function render() {
    const container = $('#remember-list');
    if (!container) return;
    const completedView = state.todoFilter === 'completed';
    const items = state.todos
      .filter((item) => completedView ? Boolean(item.completedAt) : !item.completedAt)
      .sort((a, b) => dueAt(a) - dueAt(b) || a.createdAt - b.createdAt);
    $('#remember-list-title').textContent = completedView ? 'Completed to-dos' : 'Open to-dos';
    $('#remember-filter').textContent = completedView ? 'Show open' : 'Show completed';
    $('#remember-filter').dataset.filter = completedView ? 'completed' : 'open';
    container.innerHTML = items.length ? items.map((item) => `<article class="remember-item ${item.completedAt ? 'completed' : ''}">
      <button class="remember-check" type="button" data-complete-reminder="${escapeHtml(item.id)}" aria-label="${item.completedAt ? 'Reopen' : 'Complete'} ${escapeHtml(item.title)}">${item.completedAt ? '✓' : ''}</button>
      <div class="remember-item-main"><div class="remember-item-heading"><strong>${escapeHtml(item.title)}</strong>${item.remind ? '<span class="remember-kind reminder">Reminder set</span>' : ''}${item.important ? '<span class="remember-kind important">Important day</span>' : ''}</div>
        <p class="remember-due ${item.dueDate && item.dueDate < localDateKey() && !item.completedAt ? 'overdue' : ''}">${escapeHtml(dateLabel(item))}</p>${item.note ? `<p class="remember-note">${escapeHtml(item.note)}</p>` : ''}</div>
      <div class="remember-item-actions"><button class="icon-button quiet" type="button" data-delete-reminder="${escapeHtml(item.id)}" aria-label="Delete ${escapeHtml(item.title)}">×</button></div>
    </article>`).join('') : `<p class="empty-state">${completedView ? 'Completed to-dos will appear here.' : 'Nothing on your list yet. Add a to-do above.'}</p>`;
    updateNotificationStatus();
  }

  async function deliverDue() {
    if (!state.cryptoKey || state.todoDeliveryInProgress) return;
    state.todoDeliveryInProgress = true;
    try {
      const due = state.todos.filter((item) => item.remind && !item.completedAt && !item.notifiedAt && item.dueDate && dueAt(item) <= Date.now());
      if (!due.length) return;
      let notify = false;
      if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
        try {
          const registration = await navigator.serviceWorker.ready;
          for (const item of due) await registration.showNotification('Daymark reminder', { body: 'You have something scheduled. Open Daymark to view it.', tag: `daymark-${item.id}`, icon: '/icon.svg', badge: '/icon.svg' });
          notify = true;
        } catch { /* Keep the reminder visible in Daymark if system alerts are unavailable. */ }
      }
      for (const item of due) {
        item.notifiedAt = Date.now();
        await put('reminders', item);
      }
      state.todos = state.todos.map((item) => due.some((dueItem) => dueItem.id === item.id) ? { ...item, notifiedAt: Date.now() } : item);
      if (!notify && !document.hidden) showToast(due.length === 1 ? 'A to-do is due.' : `${due.length} to-dos are due.`);
      render();
    } finally {
      state.todoDeliveryInProgress = false;
    }
  }

  async function add(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const title = String(form.get('title') || '').trim();
    const dueDate = String(form.get('date') || '');
    const dueTime = String(form.get('time') || '');
    const remind = form.get('remind') === 'on';
    const important = form.get('important') === 'on';
    if (!title) return;
    if (remind && !dueDate) { showToast('Choose a due date to set a reminder.'); $('#remember-date').focus(); return; }
    if (important && !dueDate) { showToast('Choose a due date to mark an important day.'); $('#remember-date').focus(); return; }
    const item = { id: crypto.randomUUID(), title: title.slice(0, 100), note: String(form.get('note') || '').trim().slice(0, 300), dueDate, dueTime, remind, important, completedAt: null, notifiedAt: null, createdAt: Date.now() };
    await put('reminders', item);
    formElement.reset();
    await refresh();
    showToast(remind ? 'To-do and reminder saved privately.' : 'To-do saved privately.');
  }

  async function toggle(id) {
    const item = state.todos.find((reminder) => reminder.id === id);
    if (!item) return;
    item.completedAt = item.completedAt ? null : Date.now();
    if (!item.completedAt) item.notifiedAt = null;
    await put('reminders', item);
    await refresh();
  }

  async function remove(id) {
    const item = state.todos.find((reminder) => reminder.id === id);
    if (!item || !window.confirm(`Delete “${item.title}”?`)) return;
    await deleteRecord('reminders', id);
    await refresh();
    showToast('Item deleted.');
  }

  return { render, deliverDue, add, toggle, remove, updateNotificationStatus };
}

