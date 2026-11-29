export function createCalendarFeature({ state, $, escapeHtml, prettyDate, onSelectionChange }) {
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
    onSelectionChange();
  }

  function selectDay(key) {
    state.calendarSelectedDate = key;
    const selected = parseKey(key);
    state.calendarMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
    render();
    onSelectionChange();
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

  function render() {
    if (!state.calendarMonth) state.calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    if (!state.calendarSelectedDate) state.calendarSelectedDate = dateKey(new Date());
    renderGrid();
  }

  function handleClick(event) {
    const day = event.target.closest('[data-calendar-date]');
    if (day) { selectDay(day.dataset.calendarDate); return; }
  }

  return { render, shiftMonth, selectDay, handleClick };
}
