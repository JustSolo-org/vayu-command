import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const baseUrl = process.argv[2] ?? 'http://localhost:4173';
const executablePath = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--headless=new', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('requestfailed', (r) => logs.push(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__VAYU_DEBUG__?.ready === true, null, { timeout: 60000 });
await page.waitForTimeout(2500);
const info = await page.evaluate(() => {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { tag: el.tagName, cls: el.className?.toString?.().slice(0, 80), x: r.x, y: r.y, w: r.width, h: r.height, pos: cs.position, z: cs.zIndex, disp: cs.display, vis: cs.visibility, op: cs.opacity };
  };
  const scene = document.querySelector('.map-scene');
  const canvases = [...document.querySelectorAll('canvas')].map((c) => ({ ...rect(c), cw: c.width, ch: c.height, ctx: (() => { try { const gl = c.getContext('webgl2') || c.getContext('webgl'); return gl ? 'webgl' : 'other'; } catch { return 'err'; } })() }));
  return {
    scene: rect(scene),
    children: scene ? [...scene.children].map((c) => rect(c)) : [],
    canvases,
    mapCanvasWrap: rect(document.querySelector('.map-canvas')),
    controls: [...document.querySelectorAll('.maplibregl-control-container > *')].map((c) => rect(c)),
    html: document.querySelector('.map-canvas')?.innerHTML?.slice(0, 600),
    dpr: window.devicePixelRatio,
  };
});
console.log(JSON.stringify(info, null, 2));
console.log('--- logs ---');
console.log(logs.join('\n') || '(none)');
await browser.close();
