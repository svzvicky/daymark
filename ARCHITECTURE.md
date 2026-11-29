# Daymark architecture

Daymark is one static PWA with feature modules inside one deployable application. It does not need a server or a separate service for each feature.

## Boundaries

- `app.js` is the composition root. It owns the encrypted local database, vault lifecycle, navigation, shared formatting, and backup flow. It wires feature modules together.
- `modules/habits.js` owns habit rendering and habit actions.
- `modules/expenses.js` owns expense entry, totals, recent expense rows, and the weekly chart.
- `modules/todos.js` owns to-do items and their optional reminder alerts, and completion.
- `modules/calendar.js` combines to-dos, habit check-ins, and expenses into a month view. Important dates come from explicitly marked to-dos.
- `modules/today-overview.js` builds the Today read-only summary from habit, to-do, and expense state.
- `styles/tokens.css` and `styles/layout.css` contain shared design rules. `styles/features/` contains feature-specific styles; `styles/responsive.css` contains shared breakpoints.

Feature modules receive the shared encrypted-storage and UI operations they need from `app.js`. They should not open the database directly or bypass the encryption wrappers. Keep cross-feature summaries read-only, and keep feature-specific actions in the module that owns that data.

The local database store and backup property are still named `reminders` for compatibility with existing encrypted records and backups. At runtime, Daymark treats them as to-dos with an optional `remind` flag and migrates older `kind` values on read.

The app remains dependency-free and runs directly from the static site. Add new feature behavior under `modules/` and its styling under `styles/features/`, then connect it from `app.js` and list new static assets in `sw.js` so the PWA caches them offline.

