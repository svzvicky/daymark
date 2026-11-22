# Daymark

A small, iPhone-first personal tracker for habit check-ins and daily expenses. The first version has no account, analytics, or AI connection.

## Run locally

The app uses IndexedDB and a service worker, so serve this folder over HTTP (or HTTPS) instead of opening `index.html` directly. Node.js is already enough; from this folder run:

```powershell
node server.js
```

Then open `http://localhost:8000` in a browser. The server listens only on this laptop. For iPhone use, publish the static files to any HTTPS static host, open the site in Safari, then use **Share → Add to Home Screen**. The app shell can load offline after its first successful visit.

### Deploy from GitHub to Cloudflare Pages

Connect this repository to Cloudflare Pages using Git integration. Configure the production branch as `main`, set the build command to `node prepare-cloudflare.js`, and set the build output directory to `cloudflare-upload`. Each push to `main` will publish the latest app. The generated `cloudflare-upload` folder is ignored by Git and contains only the public app files.

## Data and privacy

- Expenses, habit check-ins, and preferences are stored in this browser's IndexedDB on this device.
- The app makes no API calls and loads no third-party fonts or scripts.
- The exported JSON backup is not encrypted. Store it somewhere private.
- Clearing browser or website data can erase the local records. Export a backup first.

## Files

- `index.html`, `styles.css`, `app.js`: interface and application logic
- `manifest.webmanifest`, `icon.svg`, `sw.js`: installable/offline web app support
