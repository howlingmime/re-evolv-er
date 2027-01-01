#!/usr/bin/env node
// Tests the dev server: starts serve.js over a throwaway directory and checks
// what it serves, what it refuses and where it listens.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../serve.js', import.meta.url));

const base = mkdtempSync(join(tmpdir(), 'evo-serve-'));
const root = join(base, 'game');
mkdirSync(join(root, 'src'), { recursive: true });
mkdirSync(join(base, 'game-other'));
writeFileSync(join(root, 'index.html'), '<title>game</title>');
writeFileSync(join(root, 'src', 'main.js'), 'export {};');
writeFileSync(join(base, 'game-other', 'secret.txt'), 'secret');

const freePort = async () => {
  const s = net.createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  s.close();
  await once(s, 'close');
  return port;
};

// http.get sends the path as written; fetch would tidy it first.
const get = (port, path, host = '127.0.0.1') => new Promise((res, rej) => {
  http.get({ host, port, path, agent: false, signal: AbortSignal.timeout(2000) }, (r) => {
    let body = '';
    r.setEncoding('utf8');
    r.on('data', (d) => { body += d; });
    r.on('end', () => res({ status: r.statusCode, headers: r.headers, body }));
  }).on('error', rej);
});

const start = async (host) => {
  const port = await freePort();
  // spawn leaves out undefined values, so no HOST is inherited
  const env = { ...process.env, PORT: String(port), HOST: host };
  const proc = spawn(process.execPath, [SERVER], { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const [banner] = await Promise.race([
    once(proc.stdout, 'data'),
    once(proc, 'exit').then(([code]) => { throw new Error(`serve.js exited with ${code}`); }),
  ]);
  return { proc, port, banner: String(banner) };
};

// IPv4-only machines have no ::1 to listen on or to be refused by
const ipv6 = await new Promise((res) => {
  const s = net.createServer().on('error', () => res(false)).listen(0, '::1', () => s.close(() => res(true)));
});
// ::1 catches a bind to every address; only a LAN address catches 0.0.0.0
const lan = Object.values(networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;
const outside = [ipv6 && '::1', lan].filter(Boolean);
const canRead = (file) => { try { readFileSync(file); return true; } catch { return false; } };

let failed = 0;
const skip = (name, why) => console.log(`skip ${name} (${why})`);
const test = async (name, fn) => {
  try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 3).join('\n     ')}`); }
};

const { proc, port, banner } = await start();

await test('serve: serves files and redirects directories', async () => {
  const index = await get(port, '/');
  assert.equal(index.status, 200);
  assert.equal(index.body, '<title>game</title>');
  const js = await get(port, '/src/main.js?v=1');
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /^text\/javascript/);
  const dir = await get(port, '/src');
  assert.equal(dir.status, 302);
  assert.equal(dir.headers.location, '/src/');
  assert.equal((await get(port, '/nothing')).status, 404);
});

await test('serve: refuses paths outside the root, siblings with its prefix too', async () => {
  for (const path of ['/..%2fgame-other/secret.txt', '/%2e%2e%2fgame-other%2fsecret.txt', '/..%2f..%2fetc/hosts']) {
    const res = await get(port, path);
    assert.equal(res.status, 403, path);
    assert.ok(!res.body.includes('secret'), path);
  }
});

await test('serve: malformed requests get 400 and it stays up', async () => {
  for (const path of ['/%c0', '/%', '/%zz', '//']) assert.equal((await get(port, path)).status, 400, path);
  assert.equal((await get(port, '/')).status, 200);
});

const locked = join(root, 'locked.txt');
writeFileSync(locked, 'x');
chmodSync(locked, 0);
const unreadable = 'serve: a file it cannot read does not stop it';
if (canRead(locked)) skip(unreadable, 'permissions are not enforced here');
else await test(unreadable, async () => {
  await assert.rejects(get(port, '/locked.txt'));
  assert.equal((await get(port, '/')).status, 200);
});

await test('serve: a directory redirect is safe to put in a header', async () => {
  const odd = await get(port, '/%c4%80%2f..%2fsrc');
  assert.equal(odd.status, 302);
  assert.equal(odd.headers.location, '/%c4%80%2f..%2fsrc/');
  const slashes = await get(port, '/.//elsewhere%2f..%2fsrc');
  assert.equal(slashes.headers.location, '/elsewhere%2f..%2fsrc/');
});

await test('serve: prints a localhost address by default', () => {
  assert.ok(banner.includes(`http://localhost:${port}/`), banner);
});

const loopbackOnly = 'serve: listens on 127.0.0.1 only by default';
if (!outside.length) skip(loopbackOnly, 'no other address to try');
else await test(loopbackOnly, async () => {
  assert.equal((await get(port, '/')).status, 200);
  // refused, or dropped by a firewall: either way nothing may answer
  for (const host of outside) await assert.rejects(get(port, '/', host));
});

proc.kill();

const chosen = 'serve: HOST chooses where it listens';
if (!ipv6) skip(chosen, 'no IPv6 loopback');
else await test(chosen, async () => {
  const other = await start('::1');
  try {
    assert.ok(other.banner.includes(`http://[::1]:${other.port}/`), other.banner);
    assert.equal((await get(other.port, '/', '::1')).status, 200);
    await assert.rejects(get(other.port, '/'));
  } finally { other.proc.kill(); }
});

rmSync(base, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
