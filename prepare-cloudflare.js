const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const output = path.join(root, 'cloudflare-upload');
const files = ['index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon.svg', 'sw.js'];

fs.mkdirSync(output, { recursive: true });
for (const file of files) {
  fs.copyFileSync(path.join(root, file), path.join(output, file));
}

console.log(`Cloudflare Pages files are ready in: ${output}`);
