export function createCalendarFeature({ state, $, escapeHtml, prettyDate, formatMoney, formatClock, completeTodo }) {
  const dateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const parseKey = (key) => {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year, month - 1, day);
  };
  const monthLabel = (date) => new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(date);

  function shiftMonth(offset) {
    state.calendarMonth = new Date(state.calendarMonth.getFullYear(), state.calendarMonth.getMonth() + offset, 1);
    state.calendarSelectedDate = dateKey(state.calendarMonth);
    render();
  }

  function selectDay(key) {
    state.calendarSelectedDate = key;
    const selected = parseKey(key);
    state.calendarMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
    render();
  }

  function recordsForDay(key) {
    return {
      todos: state.todos.filter((item) => item.dueDate === key),
      habits: state.entries.filter((item) => item.date === key),
      expenses: state.expenses.filter((item) => item.date === key)
    };
  }

  function renderGrid() {
    const month = state.calendarMonth;
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
    $('#calendar-month-label').textContent = monthLabel(month);
    const todayKey = dateKey(new Date());
    const cells = Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const key = dateKey(date);
      const records = recordsForDay(key);
      const inMonth = date.getMonth() === month.getMonth();
      const important = records.todos.some((item) => item.important);
      const types = [records.todos.length && 'has-todos', records.habits.length && 'has-habits', records.expenses.length && 'has-expenses', important && 'important-day', !inMonth && 'outside-month', key === todayKey && 'is-today', key === state.calendarSelectedDate && 'selected'].filter(Boolean).join(' ');
      const count = records.todos.length + records.habits.length + records.expenses.length;
      return `<button class="calendar-day ${types}" type="button" role="gridcell" data-calendar-date="${key}" aria-label="${escapeHtml(prettyDate(key))}${important ? ', important day' : ''}${count ? `, ${count} records` : ''}" aria-pressed="${key === state.calendarSelectedDate}"><span class="calendar-day-number">${date.getDate()}</span><span class="calendar-markers" aria-hidden="true">${records.todos.length ? '<i class="todo-dot"></i>' : ''}${records.habits.length ? '<i class="habit-dot"></i>' : ''}${records.expenses.length ? '<i class="expense-dot"></i>' : ''}</span>${important ? '<span class="calendar-important-mark" aria-hidden="true">★</span>' : ''}</button>`;
    });
    $('#calendar-grid').innerHTML = cells.join('');
  }

  function renderDay() {
    const key = state.calendarSelectedDate;
    const records = recordsForDay(key);
    $('#calendar-day-title').textContent = prettyDate(key);
    const sections = [];
    if (records.todos.length) {
      sections.push(`<section class="calendar-detail-group"><h3>To-dos</h3>${records.todos.map((item) => `<article class="calendar-detail-row ${item.completedAt ? 'completed' : ''}"><button class="remember-check" type="button" data-calendar-complete="${escapeHtml(item.id)}" aria-label="${item.completedAt ? 'Reopen' : 'Complete'} ${escapeHtml(item.title)}">${item.completedAt ? '✓' : ''}</button><div class="calendar-detail-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.dueTime ? formatClock(item.dueTime) : (item.remind ? 'Reminder set' : 'Due this day'))}${item.important ? ' · Important day' : ''}${item.remind && item.dueTime ? ' · Reminder set' : ''}</small>${item.note ? `<p>${escapeHtml(item.note)}</p>` : ''}</div></article>`).join('')}</section>`);
    }
    if (records.habits.length) {
      sections.push(`<section class="calendar-detail-group"><h3>Habit check-ins</h3>${records.habits.map((item) => {
        const name = item.habitName || state.settings.habits.find((habit) => habit.id === item.habitId)?.name || 'Habit';
        const detail = item.kind === 'daily' ? (item.status === 'followed' ? `Followed${item.time ? ` at ${item.time}` : ''}` : 'Not followed') : ({ urge: 'Urge noted', handled: 'Moment handled', occurrence: 'Occurrence logged' }[item.kind] || 'Check-in');
        return `<article class="calendar-detail-row"><span class="calendar-record-icon habit-dot" aria-hidden="true"></span><div class="calendar-detail-copy"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(detail)}</small>${item.note ? `<p>${escapeHtml(item.note)}</p>` : ''}</div></article>`;
      }).join('')}</section>`);
    }
    if (records.expenses.length) {
      const total = records.expenses.reduce((sum, item) => sum + Number(item.amount), 0);
      sections.push(`<section class="calendar-detail-group"><h3>Expenses <span>${escapeHtml(formatMoney(total))}</span></h3>${records.expenses.map((item) => `<article class="calendar-detail-row"><span class="calendar-record-icon expense-dot" aria-hidden="true"></span><div class="calendar-detail-copy"><strong>${escapeHtml(item.note?.trim() || item.category)}</strong><small>${escapeHtml(item.category)}</small></div><strong class="calendar-detail-amount">${escapeHtml(formatMoney(item.amount))}</strong></article>`).join('')}</section>`);
    }
    $('#calendar-day-details').innerHTML = sections.length ? sections.join('') : '<p class="empty-state">Nothing recorded for this day yet.</p>';
  }

  function render() {
    if (!state.calendarMonth) state.calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    if (!state.calendarSelectedDate) state.calendarSelectedDate = dateKey(new Date());
    renderGrid();
    renderDay();
  }

  function handleClick(event) {
    const day = event.target.closest('[data-calendar-date]');
    if (day) { selectDay(day.dataset.calendarDate); return; }
    const complete = event.target.closest('[data-calendar-complete]');
    if (complete) completeTodo(complete.dataset.calendarComplete);
  }

  return { render, shiftMonth, selectDay, handleClick };
}
