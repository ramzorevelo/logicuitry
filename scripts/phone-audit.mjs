// Opens fixed scenes at phone sizes and fails on any layout finding the baseline lacks.
// node scripts/phone-audit.mjs [--update] [--only <scene>] [--sizes 320x579,844x390]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const CDP = path.join(ROOT, '.claude/skills/verify-ui/scripts/cdp.mjs');
const AUDIT = readFileSync(path.join(ROOT, '.claude/skills/verify-ui/scripts/audit.js'), 'utf8');
/** audit.js skips anything inside a sideways scroller, so a row that grew too wide just scrolls
 *  unseen. Every scroller that overflows is listed; the ones meant to scroll sit in the baseline. */
function overflowingScrollers() {
  const lines = [];
  for (const e of document.querySelectorAll('body *')) {
    const s = getComputedStyle(e);
    if (!/(auto|scroll)/.test(s.overflowX) || s.visibility === 'hidden') continue;
    if (e.offsetParent === null || e.clientWidth === 0 || e.scrollWidth <= e.clientWidth + 2)
      continue;
    const name = (e.className && e.className.toString().split(' ')[0]) || e.tagName;
    lines.push(`SCROLLS ${name} "${(e.getAttribute('aria-label') ?? '').slice(0, 36)}"`);
  }
  return lines.join('\n') || 'clean';
}
const SCROLLERS = `(${overflowingScrollers.toString()})()`;
const BASELINE = path.join(ROOT, 'scripts/phone-audit-baseline.json');
const APP = 'http://localhost:5173';
/** One headless browser per size, side by side, each on its own port and profile. */
const FIRST_PORT = 9231;
const VERSION = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
/** Chrome's own extension plumbing, not the app. */
const BROWSER_NOISE =
  /message channel closed before a response was received|Receiving end does not exist/;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
};
const UPDATE = args.includes('--update');
const ONLY = flag('--only');
const SIZES = (flag('--sizes') ?? '320x579,360x640,390x844,844x390').split(',');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const up = async (url) => {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
};
async function waitFor(check, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await check()) return;
  throw new Error(`timed out waiting for ${what}`);
}

const byText = (sel, text) =>
  `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.offsetParent !== null && e.textContent.trim().startsWith(${JSON.stringify(text)}))`;
const bySel = (sel) =>
  `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.offsetParent !== null)`;
const menuItem = (text) =>
  byText('[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio]', text);
const MENUBAR = '.menubar button, [role=menubar] button';
const EXAMPLES_BUTTON = bySel('[title^="Open a bundled example"]');

/** The page's own DevTools socket, beside the one `cdp.mjs launch` holds for its overrides. */
async function attach(devtools) {
  const targets = await (await fetch(`${devtools}/json`)).json();
  const target = targets.find((t) => t.type === 'page');
  if (!target) throw new Error('no page in the headless browser');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('DevTools websocket failed'));
  });
  let nextId = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    const waiter = msg.id && pending.get(msg.id);
    if (waiter) {
      pending.delete(msg.id);
      if (msg.error) waiter.rej(new Error(msg.error.message));
      else waiter.res(msg.result);
    } else if (msg.method) events.push(msg);
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      nextId += 1;
      pending.set(nextId, { res, rej });
      ws.send(JSON.stringify({ id: nextId, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed');
    return r.result.value;
  };
  const touch = (type, x, y) =>
    send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const press = async (x, y, holdMs = 60) => {
    await touch('touchStart', x, y);
    await sleep(holdMs);
    await touch('touchEnd', x, y);
  };
  const page = {
    send,
    evaluate,
    press,
    close: () => ws.close(),
    /** Taps the centre of the element `find` (a JS expression) returns; fails the scene if none. */
    async tapEl(find, holdMs) {
      const locate = () =>
        evaluate(`(() => { const e = ${find}; if (!e) return null;
          e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      // Four browsers share the CPU, so a dialog the last tap opened can take a moment to appear.
      let r = await locate();
      for (const end = Date.now() + 3000; !r && Date.now() < end; r = await locate())
        await sleep(100);
      if (!r) throw new Error(`nothing to tap: ${find}`);
      await press(r.x, r.y, holdMs);
      await sleep(250);
    },
    async freshLoad(query = 'wb=circuit') {
      await send('Page.navigate', { url: `${APP}/?${query}` });
      await waitFor(
        () =>
          evaluate(
            "document.readyState === 'complete' && !!document.querySelector('.app-shell')",
          ).catch(() => false),
        // Four browsers and a cold dev server share the machine.
        45000,
        'the app',
      );
      // Every bundled face, not just those already asked for: text measured in a fallback face
      // overflowed or not depending on which font won the race.
      await evaluate(
        'Promise.race([Promise.allSettled([...document.fonts].map((f) => f.load())), new Promise((r) => setTimeout(r, 5000))]).then(() => true)',
      );
      await sleep(300);
    },
    consoleErrors() {
      return events
        .splice(0)
        .map((m) =>
          m.method === 'Runtime.exceptionThrown'
            ? (
                m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text
              ).split('\n')[0]
            : m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error'
              ? m.params.args
                  .map((a) => a.value ?? a.description ?? '')
                  .join(' ')
                  .split('\n')[0]
              : null,
        )
        .filter((text) => text && !BROWSER_NOISE.test(text));
    },
  };
  await send('Runtime.enable');
  return page;
}

/** Each from a fresh load at `?wb=circuit`: a short list of real taps. */
const SCENES = {
  idle: async () => {},
  'dock open': async (p) => p.tapEl(bySel('[title="Show waveforms"]')),
  'quick panel powered': async (p) => p.tapEl(bySel('.circuit-quick [data-tool=power]')),
  'drawer tab': async (p) => p.tapEl(byText('.palette-tab', 'Inputs')),
  'selection bar': async (p) => {
    // The starter board's AND gate sits where a fit centres the board.
    const c = await p.evaluate(`(() => {
      const b = document.querySelector('.circuit-canvas-wrap canvas').getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    await p.press(c.x, c.y);
    await sleep(300);
  },
  'report dialog': async (p) => {
    await p.tapEl(byText(MENUBAR, 'Help'));
    await p.tapEl(menuItem('Report a problem'));
  },
  'lasso menu': async (p) => p.tapEl(bySel('.circuit-toolbar button[aria-haspopup=menu]')),
  'hold tip': async (p) => p.tapEl(bySel('[data-tool=wire]'), 700),
  'menu flyout': async (p) => {
    // The first top menu that has a submenu, opened with it.
    const menus = await p.evaluate(
      "[...document.querySelectorAll('.menubar > * > button, [role=menubar] > * > button')].map((b) => b.textContent.trim())",
    );
    for (const name of menus) {
      await p.tapEl(byText(MENUBAR, name));
      if (await p.evaluate(`!!${bySel('[role=menuitem][aria-haspopup]')}`))
        return p.tapEl(bySel('[role=menuitem][aria-haspopup]'));
      await p.tapEl(byText(MENUBAR, name));
    }
    throw new Error('no menu has a submenu');
  },
  'examples dialog': async (p) => p.tapEl(EXAMPLES_BUTTON),
  'lesson playing': async (p) => {
    await p.tapEl(EXAMPLES_BUTTON);
    await p.tapEl(
      `[...document.querySelectorAll('.examples-item')].find((e) => e.querySelector('.examples-tag'))`,
    );
    await sleep(1200);
  },
  'challenge tab': async (p) => {
    await p.tapEl(EXAMPLES_BUTTON);
    await p.tapEl(
      `[...document.querySelectorAll('.examples-item')].find((e) => e.querySelector('.examples-tag--challenge'))`,
    );
    await sleep(1200);
  },
  'states workbench': async (p) => p.freshLoad('wb=states'),
};

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Strips everything that moves between runs: coordinates, sizes, counts, clock digits. */
const unNumber = (s) => s.replace(/\d+/g, '#');

function keysOf(scene, size, report) {
  if (report === 'clean') return [];
  return report.split('\n').map((line) => {
    const m = /^(\S+) (\S+) "(.*?)"(?: \S+)*(?: by (\S+) "(.*?)")?/.exec(line);
    if (!m) return `${scene} @${size} ${unNumber(line)}`;
    const [, kind, name, label, byName, byLabel] = m;
    const covered = kind === 'COVERED' && byName ? ` by ${byName} "${unNumber(byLabel)}"` : '';
    return `${scene} @${size} ${kind} ${name} "${unNumber(label)}"${covered}`;
  });
}

async function runSize(size, port) {
  const devtools = `http://localhost:${port}`;
  const env = { ...process.env, CDP_URL: devtools, CDP_PROFILE: `logicuitry-audit-${port}` };
  // A browser a stopped run left behind still holds the port and the profile.
  if (await up(`${devtools}/json/version`)) {
    spawnSync(process.execPath, [CDP, 'quit'], { env });
    await waitFor(
      async () => !(await up(`${devtools}/json/version`)),
      10000,
      'the old browser to close',
    );
  }
  const holder = spawn(process.execPath, [CDP, 'launch', size, '/?wb=circuit'], {
    env,
    stdio: 'ignore',
  });
  let page = null;
  try {
    await waitFor(() => up(`${devtools}/json/version`), 20000, 'the headless browser');
    await sleep(500);
    page = await attach(devtools);
    // Every size starts from nothing saved, so a restored board or a welcome card never differs.
    await page.send('Storage.clearDataForOrigin', { origin: APP, storageTypes: 'all' });
    await page.freshLoad();
    await page.evaluate(`localStorage.setItem('lcir.lastSeenVersion', ${JSON.stringify(VERSION)})`);
    const keys = [];
    for (const [scene, steps] of Object.entries(SCENES)) {
      if (ONLY && scene !== ONLY) continue;
      try {
        await page.freshLoad();
        page.consoleErrors();
        await steps(page);
        await sleep(250);
        // Twice, apart: a box measured mid-transition is not a layout bug.
        const audit = async () => [
          ...keysOf(scene, size, await page.evaluate(AUDIT)),
          ...keysOf(scene, size, await page.evaluate(SCROLLERS)),
        ];
        const first = new Set(await audit());
        await sleep(300);
        keys.push(...(await audit()).filter((k) => first.has(k)));
      } catch (e) {
        keys.push(`${scene} @${size} SCENE-FAILED ${unNumber(e.message.split('\n')[0])}`);
      }
      for (const err of page.consoleErrors())
        keys.push(`${scene} @${size} CONSOLE ${unNumber(err)}`);
    }
    return keys;
  } finally {
    page?.close();
    spawnSync(process.execPath, [CDP, 'quit'], { env });
    holder.kill();
  }
}

async function ensureDevServer() {
  if (await up(APP)) return null;
  const server = spawn('npm run dev -- --host 127.0.0.1 --port 5173 --strictPort', {
    cwd: ROOT,
    stdio: 'ignore',
    shell: true,
  });
  await waitFor(() => up(APP), 60000, 'the dev server');
  return server;
}

const started = Date.now();
const server = await ensureDevServer();
const found = new Set();
try {
  const runs = await Promise.all(SIZES.map((size, i) => runSize(size, FIRST_PORT + i)));
  for (const k of runs.flat()) found.add(k);
} finally {
  // Killing the shell leaves Vite's node child serving on Windows; the whole tree has to go.
  if (server && process.platform === 'win32')
    spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else server?.kill();
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
const known = baseline.entries ?? {};
// A `*` in a baseline key stands for any text: one entry can accept a finding in every scene.
const patterns = Object.keys(known).map((k) => ({
  key: k,
  re: new RegExp(`^${k.split('*').map(escapeRegExp).join('.*')}$`),
}));
const accepted = (k) => patterns.some((p) => p.re.test(k));
const fresh = [...found].filter((k) => !accepted(k)).sort();
const gone = Object.keys(known).filter(
  (k) =>
    !k.includes('*') &&
    !found.has(k) &&
    (!ONLY || k.startsWith(`${ONLY} @`)) &&
    SIZES.some((s) => k.includes(`@${s} `)),
);
const secs = Math.round((Date.now() - started) / 1000);

if (UPDATE || !existsSync(BASELINE)) {
  const wild = Object.entries(known).filter(([k]) => k.includes('*'));
  const plain = [...found].filter(
    (k) => !wild.some(([w]) => patterns.find((p) => p.key === w).re.test(k)),
  );
  const entries = Object.fromEntries([...wild, ...plain.sort().map((k) => [k, known[k] ?? ''])]);
  const note = 'Each entry: a real bug or an accepted one, with a one-word reason.';
  writeFileSync(BASELINE, `${JSON.stringify({ note, entries }, null, 2)}\n`);
  console.log(
    `wrote ${Object.keys(entries).length} entries to ${path.relative(ROOT, BASELINE)} in ${secs} s`,
  );
  process.exit(0);
}
for (const k of gone) console.log(`gone (remove from the baseline): ${k}`);
for (const k of fresh) console.log(`NEW ${k}`);
console.log(`${found.size} findings, ${fresh.length} new, ${gone.length} gone, ${secs} s`);
process.exit(fresh.length > 0 ? 1 : 0);
