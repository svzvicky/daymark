export function createHabitsFeature({ state, $, $$, escapeHtml, getWeekKeys, localDateKey, formatClock, prettyDate, put, saveSetting, refresh, showToast }) {
  function getActiveHabit() {
    return state.settings.habits.find((habit) => habit.id === state.settings.activeHabitId) || state.settings.habits[0];
  }

  function renderManagement() {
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

  function render() {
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
    renderManagement();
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

  function openDialog(kind) {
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

  async function saveEntry() {
    const habit = getActiveHabit();
    if (!habit) return;
    const date = localDateKey();
    const note = $('#habit-context').value.trim();
    if (habit.mode === 'daily') {
      const followed = state.selectedHabitKind === 'followed';
      const time = followed ? $('#habit-time').value : '';
      if (followed && !time) { showToast('Choose the time you followed this habit.'); return; }
      const existing = state.entries.find((entry) => entry.habitId === habit.id && entry.kind === 'daily' && entry.date === date);
      await put('habitEntries', { id: existing?.id || crypto.randomUUID(), habitId: habit.id, habitName: habit.name, mode: 'daily', kind: 'daily', status: followed ? 'followed' : 'missed', time, note, date, createdAt: Date.now() });
    } else {
      await put('habitEntries', { id: crypto.randomUUID(), habitId: habit.id, habitName: habit.name, mode: 'urge', kind: state.selectedHabitKind, note, date, createdAt: Date.now() });
    }
    $('#habit-dialog').close();
    await refresh();
    showToast('Check-in saved.');
  }

  async function add(event) {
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

  async function saveDetails(event) {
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

  async function remove(id) {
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

  function updateModeControl(event) {
    if (!event.target.matches('.habit-mode-select')) return;
    const goal = event.target.closest('.habit-setting-row').querySelector('.habit-goal-control');
    goal.hidden = event.target.value !== 'urge';
  }

  return { render, openDialog, saveEntry, add, saveDetails, remove, updateModeControl };
}
