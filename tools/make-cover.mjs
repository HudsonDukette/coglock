// Renders tools/cover.html to cover.png (630x500) with headless Chromium.
// Run: cd tests && npm install && npx playwright install chromium && node ../tools/make-cover.mjs
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
// Playwright is installed in tests/ (see tests/package.json).
const require = createRequire(path.join(root, 'tests', 'package.json'));
const { chromium } = require('playwright');

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 630, height: 500 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(pathToFileURL(path.join(here, 'cover.html')).href, { waitUntil: 'load' });
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(root, 'cover.png'), clip: { x: 0, y: 0, width: 630, height: 500 } });
await browser.close();
if (errors.length) { console.error('Cover errors:', errors); process.exit(1); }
console.log('Wrote cover.png (630x500)');
