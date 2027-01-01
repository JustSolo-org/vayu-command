// Visual + interaction QA for the VAYU atlas. Requires `npm run preview -w @vayu/web`.
// Usage: node scripts/qa.mjs [baseUrl] [outDir]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const baseUrl = process.argv[2] ?? 'http://localhost:4173';
const outDir = process.argv[3] ?? path.join(os.tmpdir(), 'vayu-shots');
fs.mkdirSync(outDir, { recursive: true });

const localAppData = process.env.LOCALAPPDATA ?? '';
const candidates = [
  path.join(localAppData, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe'),
  path.join(localAppData, 'ms-playwright', 'chromium_headless_shell-1243', 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
];
const executablePath = candidates.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No Chromium executable found in ms-playwright cache');

const args = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--enable-webgl',
];
const isShell = executablePath.includes('headless_shell');
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: isShell ? args : [...args, '--headless=new'],
});

const logs = [];
const only = process.env.QA_ONLY ?? '';

async function newPage(viewport, opts = {}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: opts.dsf ?? 1,
    isMobile: opts.isMobile ?? false,
    hasTouch: opts.hasTouch ?? false,
    reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') logs.push(`[${msg.type()}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  return { context, page };
}

async function waitReady(page, ms = 2600) {
  await page.waitForFunction(() => window.__VAYU_DEBUG__?.ready === true, null, { timeout: 60000 });
  await page.waitForTimeout(ms);
}

const dbg = (page) => page.evaluate(() => window.__VAYU_DEBUG__);
const shot = (page, name) => page.screenshot({ path: path.join(outDir, `${name}.png`) });
const report = {};

// ---------------------------------------------------------------------------
// Desktop
// ---------------------------------------------------------------------------
if (!only || only === 'desktop') {
  const { context, page } = await newPage({ width: 1440, height: 900 });
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  report.desktop = await dbg(page);
  await shot(page, 'desktop-globe');

  // Air lens: switch the pollutant and re-encode the globe.
  const demo = JSON.parse(fs.readFileSync(path.resolve('apps/web/public/data/demo.json'), 'utf8'));
  report.valueChecks = [];
  for (const [label, key, name] of [
    ['NO₂', 'no2', 'desktop-globe-no2'],
    ['CO₂', 'co2Ppm', 'desktop-globe-co2'],
    ['AOD', 'aod', 'desktop-globe-aod'],
  ]) {
    await page.locator('.pollutant-row', { hasText: label }).first().click();
    await page.waitForTimeout(900);
    const state = await dbg(page);
    report[`pollutant_${key}`] = state;
    await shot(page, name);
    const city = demo.cities.find((item) => item.id === state.selectedId);
    const expected = city ? city.series[key][state.hourIdx] : null;
    report.valueChecks.push({
      pollutant: key,
      city: state.selectedId,
      hourIdx: state.hourIdx,
      debugValue: state.pollutantValue,
      demoJsonValue: expected,
      match: expected === state.pollutantValue,
    });
  }
  await page.locator('.pollutant-row', { hasText: 'PM2.5' }).first().click();
  await page.waitForTimeout(700);

  // Picking: click a top-value label's base (a different city).
  const beforePick = await dbg(page);
  let pick = { before: beforePick.selectedId, after: beforePick.selectedId, picked: false };
  const labels = await page.locator('.globe-label:not(.is-selected)').all();
  for (const label of labels) {
    const box = await label.boundingBox();
    if (!box) continue;
    const name = (await label.innerText()).split('\n')[0].trim();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height + 2);
    await page.waitForTimeout(500);
    const after = await dbg(page);
    if (after.selectedId !== beforePick.selectedId) {
      pick = { before: beforePick.selectedId, after: after.selectedId, picked: true, label: name };
      break;
    }
  }
  report.pick = pick;
  await shot(page, 'desktop-globe-picked');

  // Hover tooltip on another top label's base.
  const hoverLabel = page.locator('.globe-label:not(.is-selected)').first();
  const hoverBox = await hoverLabel.boundingBox();
  if (hoverBox) {
    await page.mouse.move(hoverBox.x + hoverBox.width / 2, hoverBox.y + hoverBox.height + 2);
    await page.waitForTimeout(500);
    report.hoverTip = await page.locator('.globe-tip').first().innerText().catch(() => null);
    await shot(page, 'desktop-globe-hover');
    await page.mouse.move(700, 450);
  }

  // Globe is the default view; switch to the MapLibre atlas for the India tools.
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.waitForFunction(() => window.__VAYU_DEBUG__?.ready === true && window.__VAYU_DEBUG__?.view === 'map', null, { timeout: 60000 });
  await page.waitForTimeout(2600);
  report.desktopMap = await dbg(page);
  await shot(page, 'desktop-atlas');

  // hover the map centre-ish to check tooltip/cursor? skip; hover a city label instead via column picking later.
  // Origins mode
  await page.getByRole('button', { name: /Origins/ }).click();
  await page.waitForTimeout(2600);
  report.origins = await dbg(page);
  await shot(page, 'desktop-origins');

  // Forecast mode
  await page.getByRole('button', { name: /Forecast/ }).click();
  await page.waitForTimeout(1800);
  report.forecast = await dbg(page);
  await shot(page, 'desktop-forecast');

  // Back to Atlas then search
  await page.getByRole('button', { name: /Atlas/ }).click();
  await page.waitForTimeout(800);
  await page.keyboard.press('Control+KeyK');
  await page.waitForTimeout(350);
  await page.keyboard.type('delhi', { delay: 40 });
  await page.waitForTimeout(350);
  await shot(page, 'desktop-palette');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2100);
  report.afterSearch = await dbg(page);
  await shot(page, 'desktop-delhi');

  // About modal
  await page.locator('.origin-badge').click();
  await page.waitForTimeout(500);
  await shot(page, 'desktop-about');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  // Scrub timeline to now-18h and toggle a layer
  await page.evaluate(() => {
    const el = document.querySelector('.timeline__range');
    if (el) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, '30');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await page.waitForTimeout(1200);
  report.scrubbed = await dbg(page);
  await shot(page, 'desktop-scrub');

  await context.close();
}

// ---------------------------------------------------------------------------
// Mobile
// ---------------------------------------------------------------------------
if (!only || only === 'mobile') {
  const { context, page } = await newPage({ width: 390, height: 844 }, { dsf: 2, isMobile: true, hasTouch: true });
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  report.mobile = await dbg(page);
  await shot(page, 'mobile-globe');

  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await page.waitForFunction(() => window.__VAYU_DEBUG__?.ready === true && window.__VAYU_DEBUG__?.view === 'map', null, { timeout: 60000 });
  await page.waitForTimeout(2600);
  report.mobileMap = await dbg(page);
  await shot(page, 'mobile-atlas');

  await page.locator('.field-card__handle').click();
  await page.waitForTimeout(700);
  await shot(page, 'mobile-sheet');

  await page.locator('.field-card__handle').click();
  await page.waitForTimeout(500);
  await page.locator('.topbar__cities').click();
  await page.waitForTimeout(700);
  await shot(page, 'mobile-drawer');

  await context.close();
}

// ---------------------------------------------------------------------------
// Reduced motion globe (static plumes, no idle spin)
// ---------------------------------------------------------------------------
if (!only || only === 'reduced') {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') logs.push(`[${msg.type()}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  report.reduced = await dbg(page);
  await shot(page, 'desktop-globe-reduced');
  await context.close();
}

// ---------------------------------------------------------------------------
// Globe fallback (geo fetch blocked -> error boundary -> Map view)
// ---------------------------------------------------------------------------
if (!only || only === 'fallback') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const expectedErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') expectedErrors.push(msg.text());
  });
  await page.route('**/geo/world-countries.geojson', (route) => route.abort());
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__VAYU_DEBUG__?.view === 'map' && window.__VAYU_DEBUG__?.ready === true,
    null,
    { timeout: 60000 },
  );
  await page.waitForTimeout(2600);
  report.fallback = await dbg(page);
  await shot(page, 'desktop-globe-fallback');
  console.log('fallback expected console errors (blocked geo fetch):', expectedErrors.length);
  await context.close();
}

await browser.close();
console.log(JSON.stringify(report, null, 2));
console.log('--- console ---');
console.log(logs.length ? logs.join('\n') : '(clean)');
console.log('shots:', outDir);
