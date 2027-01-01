#!/usr/bin/env node
// Loads the game in headless Chrome over CDP: fails on any page error, takes
// screenshots of each floor, and plays one way down per floor in the real page.
// Usage: node test/browser.mjs [--headed] [--screenshots <dir>]
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';

const ROOT = resolve(process.cwd());
const HEADED = process.argv.includes('--headed');
const AUDIO = process.argv.includes('--audio');
const ssIdx = process.argv.indexOf('--screenshots');
const SCREENSHOT_DIR = ssIdx >= 0 ? resolve(process.argv[ssIdx + 1] || 'screenshots') : null;
const LOAD_MS = Number(process.env.BROWSER_LOAD_MS) || 120000;
const fromIdx = process.argv.indexOf('--from');
const FROM = fromIdx >= 0 ? Number(process.argv[fromIdx + 1]) : 1;
const routeIdx = process.argv.indexOf('--route');
const ROUTE_IX = routeIdx >= 0 ? Number(process.argv[routeIdx + 1]) : 0;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const p of candidates) if (existsSync(p)) return p;
  throw new Error('Could not find Chrome/Chromium. Set CHROME_PATH=/path/to/chrome and re-run.');
}

function startServer() {
  const srv = http.createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
    let st;
    try { st = statSync(file); } catch { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-store',
    });
    createReadStream(file).pipe(res);
  });
  return new Promise((res) => srv.listen(0, '127.0.0.1', () => res({ srv, port: srv.address().port })));
}

function connectCDP(wsUrl) {
  return new Promise((resolveConn, rejectConn) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    const listeners = new Map();

    ws.addEventListener('open', () => {
      resolveConn({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const id = ++nextId;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        on(event, fn) {
          if (!listeners.has(event)) listeners.set(event, []);
          listeners.get(event).push(fn);
        },
        close() {
          try { ws.close(); } catch { /* ignore */ }
        },
      });
    });
    ws.addEventListener('error', (err) => rejectConn(err));
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method && listeners.has(msg.method)) {
        for (const fn of listeners.get(msg.method)) fn(msg.params);
      }
    });
  });
}


async function main() {
  const chromeBin = findChrome();
  const { srv, port } = await startServer();
  const profileDir = mkdtempSync(join(tmpdir(), 'reevolver-browser-'));
  const url = `http://127.0.0.1:${port}/?debug=1${HEADED ? '' : '&nomsaa=1&renderscale=0.5'}`;
  const args = [
    ...(HEADED ? ['--window-size=1280,800'] : ['--headless=new', '--window-size=1280,800']),
    '--remote-debugging-port=0', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required', ...(AUDIO ? [] : ['--mute-audio']),
    '--no-first-run', '--no-default-browser-check',
    ...(process.env.CI || process.getuid?.() === 0 ? ['--no-sandbox'] : []),
    `--user-data-dir=${profileDir}`, url,
  ];
  const chrome = spawn(chromeBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const chromeExited = new Promise((res) => chrome.once('exit', res));
  let cdp = null;
  const cleanup = async () => {
    if (cdp) cdp.close();
    if (chrome.exitCode === null) {
      chrome.kill('SIGTERM');
      await Promise.race([chromeExited, new Promise((r) => setTimeout(r, 2000))]);
      if (chrome.exitCode === null) chrome.kill('SIGKILL');
    }
    srv.close();
    try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* ignore */ }
  };
  try {
    const devToolsWs = await new Promise((res, rej) => {
      let buf = '';
      const timer = setTimeout(() => rej(new Error(`Chrome DevTools did not start.\n${buf}`)), 30000);
      chrome.stderr.on('data', (chunk) => {
        buf += chunk;
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) { clearTimeout(timer); res(m[1]); }
      });
      chrome.once('exit', (code) => { clearTimeout(timer); rej(new Error(`Chrome exited early (${code}).\n${buf}`)); });
    });
    const dbgPort = new URL(devToolsWs).port;
    let pageTarget = null;
    for (let i = 0; i < 50 && !pageTarget; i++) {
      const list = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
      pageTarget = list.find((t) => t.type === 'page' && t.url.startsWith(`http://127.0.0.1:${port}`));
      if (!pageTarget) await new Promise((r) => setTimeout(r, 100));
    }
    if (!pageTarget) throw new Error('Could not find the game page in Chrome');
    cdp = await connectCDP(pageTarget.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (p) => pageErrors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error' || p.type === 'warning') pageErrors.push(`console.${p.type}: ${(p.args || []).map((a) => a.value ?? a.description ?? '').join(' ')}`);
    });
    const evaluate = async (expr) => {
      const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${expr.slice(0, 120)}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    };
    const waitFrames = (n = 3) => evaluate(`new Promise((r) => { let k = ${n}; const f = () => (--k <= 0 ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);
    // an evolution takes a few seconds of game time, however fast the frames come;
    // false if it never got there, even with the frame loop stopped
    const waitEvolved = () => evaluate(`new Promise((r) => { const done = () => { clearInterval(poll); clearTimeout(giveUp); r(__evo.mode === 'evolved'); }; const poll = setInterval(() => { if (__evo.mode === 'evolved') done(); }, 100); const giveUp = setTimeout(done, 60000); })`);
    const shot = async (name) => {
      if (!SCREENSHOT_DIR) return;
      await waitFrames(4);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(SCREENSHOT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
    };
    if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const t0 = Date.now();
    while (Date.now() - t0 < LOAD_MS) {
      if (await evaluate('!!window.__evo && window.__evo.ready').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!(await evaluate('!!window.__evo && window.__evo.ready'))) throw new Error('the scene never finished loading');
    await shot('00-title');

    const checks = [];
    const check = (name, ok, detail = '') => { checks.push([name, ok, detail]); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
    const stages = await evaluate(`import('./src/stages/index.js').then((m) => m.STAGE_LIST.map((S) => ({ n: S.n, id: S.id, routes: Object.keys(S.routes) })))`);
    for (const S of stages) {
      if (S.n < FROM) continue;
      await evaluate(`__evo.start(${S.n})`);
      await waitFrames(6);
      check(`age ${S.n} loads (${S.id})`, await evaluate(`__evo.stage.id === '${S.id}' && __evo.mode === 'play'`));
      check(`age ${S.n}: hud shows the three ways`, await evaluate(`document.querySelectorAll('#ways .way').length === 3`));
      await shot(`A${S.n}-00-start`);
      // walk a little, with the HUD and the dialog up
      await evaluate(`(() => { document.getElementById('dialog').hidden = true; __evo.step(40, { mx: 0, mz: -1 }); })()`);
      await shot(`A${S.n}-01-moving`);
      // a wide look from higher up
      await evaluate(`(() => { __evo.view.pitch = 0.95; __evo.view.zoom = 1.8; })()`);
      await new Promise((res) => setTimeout(res, 900));
      await shot(`A${S.n}-02-wide`);
      // face the biggest thing in the age, from a safe distance
      await evaluate(`(() => {
        __evo.view.pitch = 0.3; __evo.view.zoom = 1;
        const g = __evo.game, b = g.critters.find((c) => c.def.boss && c.alive) || g.critters[0];
        b.frozen = true;
        const p = g.player; p.layer = b.layer;
        const a = Math.atan2(b.x, b.z);
        p.x = b.x - Math.sin(a) * (b.def.r * 3 + 3); p.z = b.z - Math.cos(a) * (b.def.r * 3 + 3);
        if (!g.onPlatform(p.x, p.z) && p.layer === 'canopy') { p.x = b.x + 3; p.z = b.z; }
        p.yaw = Math.atan2(-(b.x - p.x), -(b.z - p.z)); __evo.view.yaw = p.yaw;
        __evo.world.player.position.copy(__evo.world.playerPos());
      })()`);
      await new Promise((res) => setTimeout(res, 900));
      await shot(`A${S.n}-03-boss`);
      const route = S.routes[ROUTE_IX % 3];
      await evaluate(`(() => { __evo.start(${S.n}); window.__bot = new __evo.Bot(__evo.game, '${route}'); })()`);
      // play most of it headlessly, then hand the last seconds to the real loop so we see it
      const r = await evaluate(`(() => { const g = __evo.game; for (let i = 0; i < 60 * 600 && !g.result; i++) { g.update(1/60, __bot.input(1/60)); g.events = g.events.filter((e) => e.type === 'evolve'); if (g.events.length) break; g.events.length = 0; } return { route: g.result?.route, step: __bot.i, deaths: g.deaths, t: Math.round(g.t) }; })()`);
      check(`age ${S.n}: ${route} evolves in the browser`, r.route === route, JSON.stringify(r));
      await evaluate(`__evo.step(1)`);
      // the evolution plays out in frame time; software rendering can be slow
      check(`age ${S.n}: the evolved screen shows`, await waitEvolved() && await evaluate(`!document.getElementById('evolved').hidden`));
      await shot(`A${S.n}-04-evolved`);
    }
    // the reef: swim up and the Skimmer comes for you
    {
      await evaluate(`__evo.start(2); document.getElementById('dialog').hidden = true; __evo.game.player.alt = 2.4; __evo.step(150)`);
      const st = await evaluate(`__evo.game.bird.state`);
      check('age 2: near the surface, the Skimmer comes', ['circling', 'diving', 'rising'].includes(st), st);
      await evaluate(`Object.assign(__evo.game.bird, { state: 'circling', t: 0 }); __evo.view.pitch = 0.05; __evo.view.zoom = 1.6`);
      await new Promise((res) => setTimeout(res, 900));
      await waitFrames(2);
      check('age 2: the Skimmer is drawn', await evaluate(`__evo.world.birdView.visible`));
      await shot('B2-skimmer-circling');
      await evaluate(`Object.assign(__evo.game.bird, { state: 'diving', t: 0.75, sx: __evo.game.bird.x, sz: __evo.game.bird.z, tx: __evo.game.player.x + 1.5, tz: __evo.game.player.z - 1 })`);
      await new Promise((res) => setTimeout(res, 120));
      await shot('B2-skimmer-diving');
    }

    // the Natural look: every age builds, renders and switches back
    for (const { n } of stages) {
      if (n < FROM) continue;
      await evaluate(`__evo.start(${n}); document.getElementById('dialog').hidden = true; __evo.setSkin('natural')`);
      await evaluate(`__evo.view.yaw = __evo.game.player.yaw; __evo.view.pitch = 0.42; __evo.view.zoom = 1.25`);
      await new Promise((res) => setTimeout(res, 1500));
      const ok = await evaluate(`__evo.skin === 'natural' && __evo.world.natural && __evo.world.sun.castShadow`);
      check(`age ${n}: the Natural look builds`, ok);
      await shot(`N${n}-natural`);
      await evaluate(`__evo.setSkin('toon')`);
    }
    check('the toon look comes back', await evaluate(`__evo.skin === 'toon' && !__evo.world.natural`));

    // the city: upgrades show on the body, and a brownout takes the signs down
    {
      await evaluate(`__evo.start(7); document.getElementById('dialog').hidden = true; __evo.view.pitch = 0.25; __evo.view.zoom = 0.7; __evo.view.yaw = 2.6`);
      const parts = () => evaluate(`(() => { __evo.world.update(1 / 60, 1); let n = 0; __evo.world.player.traverseVisible((o) => { if (o.isMesh) n++; }); return n; })()`);
      const before = await parts();
      await evaluate(`__evo.game.player.growth = 1`);
      const after = await parts();
      check('age 7: a full set of upgrades shows', after > before + 10, `${before} parts, then ${after}`);
      await waitFrames(2);
      check('age 7: the growth bar says UPGRADES', await evaluate(`document.getElementById('growthLabel').textContent === 'UPGRADES'`));
      await shot('C7-upgraded');
      const glow = () => evaluate(`(() => { __evo.world.update(1 / 60, 1); return __evo.world.neon(0).emissiveIntensity; })()`);
      const lit = await glow();
      await evaluate(`__evo.game.t = 24; __evo.step(150)`);
      check('age 7: a brownout dims the signs', (await glow()) < lit * 0.5);
      await shot('C7-brownout');
    }
    // the lattice: what is drawn agrees with what is solid
    {
      await evaluate(`__evo.start(8); document.getElementById('dialog').hidden = true`);
      const agree = () => evaluate(`(() => { for (let i = 0; i < 90; i++) __evo.world.update(1 / 60, 1); return __evo.world.gates.length === 4 && __evo.world.gates.every((k) => k.G.visible === !k.o.pass(__evo.game)); })()`);
      const first = await agree();
      await evaluate(`__evo.step(60 * 7 + 30)`);
      check('age 8: the gates are drawn as they stand', first && await agree());
    }

    // things held in the hand: each one ends up at the hand, not floating in front
    for (const [n, items] of [[6, ['stick', 'ember', 'ochre', 'spear']], [5, ['nut']], [7, ['lace']], [8, ['copy']]]) {
      await evaluate(`__evo.start(${n})`);
      for (const id of items) {
        const d = await evaluate(`(() => {
          const g = __evo.game, p = g.player;
          document.getElementById('dialog').hidden = true;
          if (p.carrying) { p.carrying.carried = false; p.carrying = null; }
          let th = g.thing('${id}');
          if (!th) th = g.addThing({ id: '${id}', kind: 'item', item: '${id}', name: '${id}', look: '${id}', x: p.x, z: p.z, weapon: { reach: 2.4, dmg: 2.6 } });
          th.layer = p.layer; th.gone = false; th.carried = true; p.carrying = th; th.lifeT = th.life;
          __evo.view.yaw = p.yaw + 2.2; __evo.view.pitch = 0.25; __evo.view.zoom = 0.6;
          __evo.world.update(1 / 60, 1);
          const v = __evo.world.thingViews.get(th); if (!v) return 99; const h = __evo.world.player.userData.hand;
          const hp = h.getWorldPosition(v.position.clone());
          return v.position.distanceTo(hp);
        })()`);
        check(`age ${n}: ${id} is held in the hand`, d < 1.0, `centre ${d.toFixed(2)} from the palm`);
        await new Promise((res) => setTimeout(res, 700));
        await shot(`zc-carry-${n}-${id}`);
      }
    }
    // nothing from one screen or life follows you into the next
    {
      const press = (code) => evaluate(`for (const type of ['keydown', 'keyup']) dispatchEvent(new KeyboardEvent(type, { code: '${code}' }))`);
      const fx = () => evaluate(`['hideFx', 'hurtFx'].map((id) => document.getElementById(id).style.opacity).join()`);
      // hidden in the kelp and badly hurt, so both vignettes are up
      const hideAndHurt = async () => {
        await evaluate(`(() => { __evo.start(2); const g = __evo.game, z = g.zones.find((k) => k.kind === 'cover' && k.x !== undefined); Object.assign(g.player, { x: z.x, z: z.z, hp: g.player.maxHp * 0.2 }); g.critters.forEach((c) => { c.frozen = true; }); })()`);
        await press('KeyC');
        await waitFrames(6);
        return await fx();
      };

      const shown = await hideAndHurt();
      await evaluate(`__evo.setMode('pause')`);
      const paused = await fx();
      check('pausing clears the hide and hurt vignettes', shown.split(',').every((v) => Number(v) > 0) && paused === '0,0', `${shown}, then ${paused}`);

      await evaluate(`__evo.setMode('play')`);
      await waitFrames(3);
      // an evolution can start from a choice, so that box has to go as well
      await evaluate(`document.getElementById('choice').hidden = false; __evo.game.evolve(Object.keys(__evo.stage.routes)[0])`);
      await waitFrames(3);
      const evolving = await fx();
      check('evolving clears them too', evolving === '0,0' && await evaluate(`__evo.mode === 'evolving' && document.getElementById('choice').hidden`), evolving);

      await evaluate(`__evo.start(1)`);
      await press('KeyC');
      await evaluate(`__evo.game.events.push({ type: 'grown' })`);
      await waitFrames(4);
      const before = await evaluate(`__evo.game.player.crouch && !document.getElementById('banner').hidden`);
      await evaluate(`__evo.start(1)`);
      await waitFrames(4);
      check('a fresh age starts standing, with no banner', before && await evaluate(`!__evo.game.player.crouch && document.getElementById('banner').hidden`));

      const touch = (type) => evaluate(`(() => { const c = document.getElementById('scene'); const t = new Touch({ identifier: 1, target: c, clientX: 20, clientY: 200 }); c.dispatchEvent(new TouchEvent('${type}', { changedTouches: [t] })); })()`);
      for (const [name, stop] of [['touchcancel', () => touch('touchcancel')], ['blur', () => evaluate(`dispatchEvent(new Event('blur'))`)]]) {
        await evaluate(`__evo.start(1)`);
        await touch('touchstart');
        await waitFrames(20);
        const walking = await evaluate(`__evo.game.player.moving`);
        await stop();
        await waitFrames(20);
        check(`${name} stops a touch walk`, walking && !(await evaluate(`__evo.game.player.moving`)));
      }

      await evaluate(`__evo.start(1); __evo.setMode('pause')`);
      await touch('touchstart');
      await evaluate(`__evo.setMode('play')`);
      await waitFrames(20);
      check('a touch begun outside play does not walk', !(await evaluate(`__evo.game.player.moving`)));
      await touch('touchend');
    }

    const last = stages.at(-1);
    await evaluate(`__evo.start(${last.n}); __evo.game.evolve('${last.routes[0]}'); __evo.step(1)`);
    const evolvedLast = await waitEvolved();
    await evaluate(`document.getElementById('nextBtn').click()`);
    await waitFrames(3);
    check('the last age leads to the ending', evolvedLast && await evaluate(`__evo.mode === 'ending' && document.getElementById('endTitle').textContent.length > 0`));
    await shot('zz-ending');
    await evaluate(`__evo.setMode('lineage')`);
    await waitFrames(2);
    check('the lineage lists every age', await evaluate(`document.querySelectorAll('#lineageTree .tree-row').length === ${stages.length} && document.querySelectorAll('#lineageTree .node.path').length >= 1`));
    await shot('zz-lineage');
    await evaluate(`__evo.setMode('ending'); __evo.post.uniforms.uFade.value = 0.6; document.getElementById('endTitleBtn').click()`);
    await waitFrames(2);
    check('back from the ending, the title is not faded', await evaluate(`__evo.mode === 'title' && __evo.post.uniforms.uFade.value === 0`));
    check('title shows every age', await evaluate(`document.querySelectorAll('#stagePick .stage-card').length === ${stages.length}`));
    const real = pageErrors.filter((e) => !/GPU stall|swiftshader|WebGL|GL_CLOSE_PATH|Automatic fallback|pointer ?lock/i.test(e));
    check('no page errors', real.length === 0, real.slice(0, 5).join(' | '));
    if (checks.some((c) => !c[1])) process.exitCode = 1;
  } catch (e) {
    console.error(e.stack || e);
    process.exitCode = 1;
  } finally {
    await cleanup();
  }
}

main();
