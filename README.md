# Daymark

[![Netlify Status](https://api.netlify.com/api/v1/badges/0ac4eeb2-2642-42de-87f4-bef297ab535f/deploy-status)](https://app.netlify.com/projects/daymark-thebillionbrain/deploys)

A small, iPhone-first personal tracker for habits, expenses, and to-dos. The first version has no account, analytics, or AI connection.

## Run locally

The app uses IndexedDB and a service worker, so serve this folder over HTTP (or HTTPS) instead of opening `index.html` directly. From this folder run:

```powershell
node server.js
```

Then open `http://localhost:8000` in a browser. The server listens only on this laptop. For iPhone use, publish the static files to an HTTPS host, open the site in Safari, then use **Share → Add to Home Screen**. The app shell can load offline after its first successful visit.

On `localhost`, Daymark opens without a passphrase for development. Records remain encrypted in IndexedDB. If an existing local vault has a different passphrase, unlock it once; Daymark then stores a local CryptoKey for later localhost sessions. This bypass does not apply to the production domain. Anyone with access to this local browser profile can open its localhost data, so use this mode for development data only.

## Deploy from GitHub to Netlify

Connect this repository to a Netlify site. Use the repository root as the base directory, leave the build command blank, and set the publish directory to `.`. Daymark is a static app and needs no build step. Netlify will publish new commits from the connected production branch automatically.

## Data and privacy

- Expenses, habit check-ins, to-dos, and preferences are stored in this browser's IndexedDB on this device.
- Records are encrypted locally with your Daymark passphrase. Backups are encrypted too.
- The app makes no API calls and loads no third-party fonts or scripts.
- Clearing browser or website data can erase the local records. Download a backup first.

## Files

- `index.html`, `styles.css`, `app.js`: interface and application logic
- `modules/`, `styles/`: feature modules and styles
- `manifest.webmanifest`, `icon.svg`, `sw.js`: installable/offline web app support
