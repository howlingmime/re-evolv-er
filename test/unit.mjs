#!/usr/bin/env node
// Unit tests for the simulation: geometry, every stage's layout, perception,
// fighting, growing, dying, and the Lineage.
import assert from 'node:assert/strict';
import { NavGrid, dist, inShape, pushOut, sdf, yawTo, fwd } from '../src/geom.js';
import { Game } from '../src/game.js';
import { Lineage, temperament, TOTAL_ROUTES } from '../src/lineage.js';
import { Progress } from '../src/saves.js';
import { STAGE_LIST, STAGES } from '../src/stages/index.js';
import { CRITTERS, FORMS, FORM_ORDER } from '../src/data.js';
import { Audio } from '../src/audio.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.stack.split('\n').slice(0, 3).join('\n     ')}`); }
};
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const run = (g, secs, inp = {}) => { for (let i = 0; i < secs * 30; i++) { g.update(1 / 30, typeof inp === 'function' ? inp(g) : inp); g.events.length = 0; } };

test('audio: a noise sound longer than the noise buffer loops until it is stopped', () => {
  // just enough of Web Audio to see how the source is set up
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const node = (o = {}) => ({ connect: (to) => to, ...o });
  let src, stopAt;
  const audio = new Audio();
  audio.ctx = {
    currentTime: 0,
    createBufferSource: () => (src = node({ loop: false, playbackRate: param(), start() {}, stop: (t) => { stopAt = t; } })),
    createBiquadFilter: () => node({ frequency: param(), Q: param() }),
    createGain: () => node({ gain: param() }),
  };
  audio.master = node();
  audio.noise(3, { wet: 0 });
  assert.equal(src.loop, true);
  assert.ok(Math.abs(stopAt - 3.05) < 1e-9, `stops after the envelope, at ${stopAt}`);
});

test('geom: yaw and forward agree', () => {
  for (const [dx, dz] of [[0, -1], [1, 0], [0, 1], [-1, 1]]) {
    const f = fwd(yawTo(0, 0, dx, dz)), l = Math.hypot(dx, dz);
    assert.ok(Math.abs(f.x - dx / l) < 1e-9 && Math.abs(f.z - dz / l) < 1e-9);
  }
});

test('geom: shapes, pushing out and signed distance', () => {
  assert.ok(sdf({ x: 0, z: 0, r: 2 }, 0, 0) < 0);
  assert.ok(Math.abs(sdf({ x: 0, z: 0, w: 4, d: 2 }, 3, 0) - 1) < 1e-9);
  assert.ok(inShape({ a: [0, 0], b: [10, 0], w: 2 }, 5, 0.9));
  assert.ok(!inShape({ a: [0, 0], b: [10, 0], w: 2 }, 5, 1.1));
  const p = pushOut({ x: 0, z: 0, r: 1 }, 1.2, 0, 0.5);
  assert.ok(p && Math.abs(p.x - 1.5) < 0.01);
  assert.equal(pushOut({ x: 0, z: 0, r: 1 }, 3, 0, 0.5), null);
});

test('geom: A* goes round a wall', () => {
  const wall = { x: 0, z: 0, w: 2, d: 16 };
  const n = new NavGrid({ x0: -10, x1: 10, z0: -10, z1: 10 }, (x, z) => sdf(wall, x, z) < 0.5);
  const path = n.path(-6, 0, 6, 0);
  assert.ok(path && path.length >= 2);
  assert.ok(path.some((pt) => Math.abs(pt.z) > 7), 'it must go round the end of the wall');
});

test('data: forms and critters are complete', () => {
  for (const s of STAGE_LIST) assert.ok(FORMS[s.form], s.form);
  assert.deepEqual(STAGE_LIST.map((s) => s.form), FORM_ORDER);
  // the lineage files routes by id alone, so no two ages may share one
  const ids = STAGE_LIST.flatMap((s) => Object.keys(s.routes));
  assert.equal(new Set(ids).size, ids.length, 'route ids are unique');
  assert.ok(STAGE_LIST.at(-1).becomes, 'the last age says what you become');
  for (const [k, c] of Object.entries(CRITTERS)) {
    assert.ok(c.name && c.behaviour && c.r > 0, k);
    if (['hunter', 'rival', 'sleeper'].includes(c.behaviour)) assert.ok(c.dmg && c.sight && c.windup && c.cooldown, k);
  }
});

for (const S of STAGE_LIST) {
  test(`stage ${S.n} (${S.id}): routes, styles, things and critters`, () => {
    const g = new Game({ stage: S });
    assert.equal(Object.keys(S.routes).length, 3);
    assert.deepEqual(Object.values(S.routes).map((r) => r.style).sort(), ['shadow', 'spark', 'tooth']);
    for (const [id, r] of Object.entries(S.routes)) {
      assert.ok(r.name && r.hint && r.blurb, id);
      assert.ok(S.bot?.[id], `bot script for ${id}`);
    }
    for (const th of g.things) if (th.kind === 'goal') assert.ok(S.routes[th.route], th.route);
    const ids = new Set();
    for (const c of g.critters) { assert.ok(!ids.has(c.id), `duplicate ${c.id}`); ids.add(c.id); }
    assert.ok(g.critters.length > 0 && g.things.length > 0);
    // you don't start inside anything
    assert.ok(!g.solidAt(g.player.x, g.player.z, g.player.layer, g.pr * 0.5, true), 'start is clear');
    if (g.player.layer === 'canopy') assert.ok(g.onPlatform(g.player.x, g.player.z));
  });

  test(`stage ${S.n} (${S.id}): everything you need can be reached`, () => {
    const g = new Game({ stage: S });
    // let every passable thing be passable, then flood from the start on each layer
    g.flags.bladder = true; g.vars.tide = 1; g.navV++;
    for (const th of g.things) {
      if (th.kind === 'food') continue;
      const layer = th.layer === 'all' ? 'ground' : th.layer;
      const n = g.nav(layer, g.pr, null, true);
      const from = layer === g.player.layer ? g.player : (g.things.find((t) => t.layer === layer && t.kind === 'use') || th);
      const c = n.cellOf(th.x, th.z), near = n.nearestOpen(c.i, c.j, 4);
      assert.ok(near, `${th.id} is buried in something`);
      const path = n.path(from.x, from.z, th.x, th.z, 80000);
      assert.ok(path, `${th.id} (${th.kind}) at ${th.x},${th.z} cannot be reached on the ${layer}`);
    }
  });
}

test('perception: crouching in cover hides you; standing in the open does not', () => {
  const S = STAGES[2];
  const g = new Game({ stage: S });
  const raker = g.critter('raker');
  const kelp = g.zones.find((z) => z.look === 'kelp');
  Object.assign(g.player, { x: kelp.x, z: kelp.z });
  Object.assign(raker, { x: kelp.x, z: kelp.z + 5, yaw: yawTo(kelp.x, kelp.z + 5, kelp.x, kelp.z), state: 'patrol', frozen: false });
  g.update(1 / 30, { crouch: true });
  assert.ok(g.player.hidden);
  assert.equal(g.canSee(raker), false);
  g.update(1 / 30, { crouch: false });
  assert.equal(g.player.hidden, false);
  assert.equal(g.canSee(raker), true);
});

test('hunters notice, chase and bite; you die and come back', () => {
  const g = new Game({ stage: STAGES[4] });
  const s1 = g.critter('s1');
  Object.assign(g.player, { x: s1.x, z: s1.z - 3 });
  s1.yaw = yawTo(s1.x, s1.z, g.player.x, g.player.z);
  let died = false;
  for (let i = 0; i < 30 * 20 && !died; i++) { g.update(1 / 30, {}); died ||= g.events.some((e) => e.type === 'death'); g.events.length = 0; }
  assert.ok(died, 'the snapper should kill a shrew that stands still in front of it');
  run(g, 3);
  assert.equal(g.dead, false);
  assert.equal(g.player.x, STAGES[4].start[0]);
  assert.equal(g.deaths, 1);
});

test('eating grows you, and a grown body can take what a small one cannot', () => {
  const g = new Game({ stage: STAGES[1] });
  const great = g.critter('great');
  assert.ok(g.stage.tough(g, great));
  for (const th of g.things.filter((t) => t.kind === 'food').slice(0, 12)) g.eat(th);
  assert.equal(g.growth, 1);
  assert.equal(g.stage.tough(g, great), null);
  assert.ok(g.pr > FORMS.cell.r);
});

test('a sneak bite does triple damage', () => {
  const g = new Game({ stage: STAGES[2] });
  g.setFlag('jaws');
  const r = g.critter('raker');
  Object.assign(g.player, { x: r.x, z: r.z + r.def.r + 0.5, yaw: yawTo(r.x, r.z + r.def.r + 0.5, r.x, r.z) });
  r.yaw = 0; r.frozen = true;
  const hp = r.hp;
  g.act();
  assert.ok(hp - r.hp >= 3 - 1e-9, `took ${hp - r.hp}`);
});

test('the shore: the channel is mud at low tide and water at high tide', () => {
  const g = new Game({ stage: STAGES[3] });
  g.update(1 / 30, {});
  assert.equal(g.waterAt(4.5, -10), false);
  run(g, 24);
  assert.ok(g.vars.tide > 0.9);
  assert.equal(g.waterAt(4.5, -10), true);
});

test('the shore: walking up the dry channel suffocates you', () => {
  const g = new Game({ stage: STAGES[3] });
  Object.assign(g.player, { x: 4.5, z: 4 });
  let died = false;
  for (let i = 0; i < 30 * 30 && !died && !g.result; i++) { g.update(1 / 30, { mx: 0, mz: -1 }); died = g.dead; g.events.length = 0; }
  assert.ok(died && !g.result);
});

test('the pool: the bloom burns unless you carry a guest', () => {
  const g = new Game({ stage: STAGES[1] });
  Object.assign(g.player, { x: 21, z: 4 });
  g.update(1 / 30, {});
  assert.ok(g.player.hp < 100);
  g.setFlag('guest');
  const hp = g.player.hp;
  run(g, 1);
  assert.ok(g.player.hp >= hp);
});

test('the canopy: you cannot step off a branch, and the cat smells you downwind', () => {
  const S = STAGES[5];
  const g = new Game({ stage: S });
  const p = g.player;
  run(g, 3, { mx: 1, mz: 0 });
  assert.ok(g.onPlatform(p.x, p.z), 'still on the branches');
  const cat = g.critter('cat');
  g.vars.wind = 0; // blowing north (-z)
  Object.assign(p, { layer: 'ground', x: 0, z: 0 });
  Object.assign(cat, { x: 0, z: -10 });
  assert.ok(S.smell(g, cat) > 0, 'downwind: smelled');
  Object.assign(cat, { x: 0, z: 10 });
  assert.equal(S.smell(g, cat), 0, 'upwind: not smelled');
});

test('the savanna: a burning branch comes off the tree from any side, and burns down', () => {
  for (const [dx, dz] of [[0, 2.2], [2.2, 0], [0, -2.2], [-2.2, 0]]) {
    const g = new Game({ stage: STAGES[6] });
    const tree = g.thing('branch');
    Object.assign(g.player, { x: tree.x + dx, z: tree.z + dz, yaw: yawTo(tree.x + dx, tree.z + dz, tree.x, tree.z) });
    g.updateFocus();
    assert.equal(g.focus?.thing, tree, `from ${dx},${dz}`);
    g.use();
    assert.ok(g.carrying('ember'), `from ${dx},${dz}`);
  }
  // even with a stick in your hand: the stick goes down, the branch comes up
  const g = new Game({ stage: STAGES[6] });
  const stick = g.thing('stick'), tree = g.thing('branch');
  Object.assign(g.player, { x: tree.x - 2.2, z: tree.z, yaw: yawTo(tree.x - 2.2, tree.z, tree.x, tree.z) });
  stick.carried = true; g.player.carrying = stick;
  g.updateFocus(); g.use();
  assert.ok(g.carrying('ember') && !stick.carried);
  run(g, 80);
  assert.ok(!g.carrying('ember'));
  assert.ok(g.thing('ember').gone, 'burnt out');
});

test('the city: in a brownout the drones see half as far', () => {
  const S = STAGES[7];
  const g = new Game({ stage: S });
  const d = g.critter('d1');
  Object.assign(g.player, { x: 0, z: 0 });
  Object.assign(d, { x: 0, z: 7, yaw: yawTo(0, 7, 0, 0) });
  g.vars.dark = 0;
  assert.ok(g.canSee(d), 'lit: seen');
  g.vars.dark = 1;
  assert.ok(!g.canSee(d), 'dark: not seen');
  // and the brownouts do come round, and pass
  const seen = [];
  const g2 = new Game({ stage: S });
  for (let i = 0; i < 30 * 40; i++) { g2.update(1 / 30, {}); seen.push(...g2.events.map((e) => e.type)); g2.events.length = 0; }
  assert.ok(seen.includes('brownout') && seen.includes('lightsOn'));
});

test('the city: the chair wants power and a lace, in either order', () => {
  const sit = (g) => { const c = g.thing('chair'); Object.assign(g.player, { x: c.x, z: c.z + 1.8, yaw: 0 }); g.updateFocus(); assert.equal(g.focus?.thing, c); g.use(); };
  const hold = (g) => { const l = g.thing('lace'); l.carried = true; g.player.carrying = l; };
  const g = new Game({ stage: STAGES[7] });
  sit(g); assert.equal(g.result, null, 'neither');
  hold(g); sit(g); assert.equal(g.result, null, 'no power');
  assert.ok(g.carrying('lace'), 'and you keep the lace');
  g.setFlag('power'); sit(g);
  assert.equal(g.result?.route, 'lace');
  const g2 = new Game({ stage: STAGES[7] });
  g2.setFlag('power'); sit(g2); assert.equal(g2.result, null, 'no lace');
});

test('the lattice: the gates take turns, one in each firewall is always open, and nothing else can use them', () => {
  const g = new Game({ stage: STAGES[8] });
  const gates = g.obstacles.filter((o) => o.kind === 'firewall');
  assert.equal(gates.length, 4);
  const states = new Set();
  for (let t = 0; t < 20; t++) {
    const now = gates.map((o) => !g.solidAt(o.x, o.z, 'ground', 0, true));
    for (const z of new Set(gates.map((o) => o.z))) assert.equal(gates.filter((o, i) => o.z === z && now[i]).length, 1, `t=${t} z=${z}`);
    for (const o of gates) assert.ok(g.solidAt(o.x, o.z, 'ground', 0, false), 'shut to Sentinels');
    states.add(now.join());
    run(g, 1);
  }
  assert.equal(states.size, 2, 'both ways round were seen');
});

test('the lattice: a gate that shuts on you puts you out one side, not inside the wall', () => {
  const g = new Game({ stage: STAGES[8] });
  const o = g.obstacles.find((k) => k.id === 'gateW0');
  Object.assign(g.player, { x: o.x, z: o.z + 0.1 });
  run(g, 8);
  assert.ok(!g.solidAt(g.player.x, g.player.z, 'ground', g.pr * 0.9, true), `at ${g.player.x},${g.player.z}`);
});

test('the lattice: one of you cannot hold both locks, and a copy kept too long walks off', () => {
  const at = (g, id) => { const c = g.thing(id); Object.assign(g.player, { x: c.x, z: c.z + 1.8, yaw: 0, hp: 100 }); g.updateFocus(); assert.equal(g.focus?.thing, c, id); g.use(); };
  const g = new Game({ stage: STAGES[8] });
  at(g, 'lockW'); at(g, 'lockE');
  assert.equal(g.result, null);
  at(g, 'mirror');
  assert.ok(g.carrying('copy'));
  for (const c of g.critters) c.frozen = true;
  run(g, 75);
  assert.ok(!g.carrying('copy') && g.thing('copy').gone, 'it left');
  at(g, 'mirror'); at(g, 'lockW');
  assert.ok(g.flags.copied && !g.player.carrying);
  at(g, 'lockE');
  assert.equal(g.result?.route, 'fork');
});

test('the chorus: the dust goes round, and hides you while you keep up with it', () => {
  const g = new Game({ stage: STAGES[9] });
  for (const c of g.critters) c.frozen = true;
  const zn = g.zones.find((z) => z.orbit), from = { x: zn.x, z: zn.z };
  Object.assign(g.player, from);
  run(g, 8, (k) => { const d = dist(k.player.x, k.player.z, zn.x, zn.z) || 1; return { crouch: true, mx: (zn.x - k.player.x) / d, mz: (zn.z - k.player.z) / d }; });
  assert.ok(dist(from.x, from.z, zn.x, zn.z) > 6, 'it moved');
  assert.ok(g.player.hidden, 'riding it: hidden');
  run(g, 8, { crouch: true });
  assert.ok(!g.player.hidden, 'left behind: not hidden');
  // each game has its own dust
  assert.equal(new Game({ stage: STAGES[9] }).zones.find((z) => z.id === zn.id).x, from.x);
});

test('the chorus: walking through the heart is not joining; drifting in is', () => {
  const g = new Game({ stage: STAGES[9] });
  for (const c of g.critters) c.frozen = true;
  Object.assign(g.player, { x: 0, z: 1 });
  g.update(1 / 30, {});
  assert.equal(g.result, null);
  g.update(1 / 30, { crouch: true });
  assert.equal(g.result?.route, 'dissolve');
});

test('the chorus: the chord goes deepest first, and a wrong note starts it again', () => {
  const g = new Game({ stage: STAGES[9] });
  const lit = () => ['deep', 'middle', 'high'].filter((id) => g.thing(id).lit).join();
  const touch = (id) => g.thing(id).use(g, g.thing(id));
  touch('middle'); assert.equal(lit(), '');
  touch('deep'); touch('high'); assert.equal(lit(), '', 'skipping one loses the lot');
  touch('deep'); touch('middle'); assert.equal(lit(), 'deep,middle');
  assert.equal(g.result, null);
  touch('high');
  assert.equal(g.result?.route, 'chord');
});

test('an age can speak in its own voice', () => {
  const g = new Game({ stage: STAGES[8] });
  assert.equal(g.voice, 'KERNEL');
  assert.equal(new Game({ stage: STAGES[1] }).voice, 'INSTINCT');
});

test('lineage: a line that stopped at the first fire can go on from there', () => {
  const lin = new Lineage(memory());
  const old = STAGE_LIST.slice(0, 6);
  for (const S of old) lin.record(S, Object.keys(S.routes)[0], { t: 60, deaths: 0 });
  assert.equal(lin.data.runs, 0, 'being human is no longer the end');
  for (const S of STAGE_LIST.slice(6)) lin.record(S, Object.keys(S.routes)[0], { t: 60, deaths: 0 });
  assert.equal(lin.data.path.length, STAGE_LIST.length);
  assert.equal(lin.data.runs, 1);
});

test('lineage: records routes, keeps one path, and reads a temperament', () => {
  const lin = new Lineage(memory());
  for (const S of STAGE_LIST) {
    const route = Object.keys(S.routes)[0];
    lin.record(S, route, { t: 60, deaths: 1 });
  }
  assert.equal(lin.data.path.length, 9);
  assert.equal(lin.data.runs, 1);
  assert.equal(lin.temperament.title, 'The Hunter');
  // going back and choosing again rewrites the path from there
  lin.record(STAGES[3], 'tide', { t: 30, deaths: 0 });
  assert.equal(lin.data.path.length, 3);
  assert.equal(lin.data.path[2].route, 'tide');
  const again = new Lineage(lin.storage);
  assert.equal(again.found, 10);
  assert.equal(TOTAL_ROUTES, 27);
  assert.equal(temperament([{ style: 'tooth' }, { style: 'shadow' }]).title, 'The Ambusher');
  assert.equal(temperament([{ style: 'tooth' }, { style: 'shadow' }, { style: 'spark' }]).title, 'The Balanced');
});

test('progress: remembers the stage you reached', () => {
  const pr = new Progress(memory());
  assert.equal(pr.get(), null);
  pr.set(4);
  assert.equal(pr.get().stage, 4);
  pr.clear();
  assert.equal(pr.get(), null);
});

process.exit(failed ? 1 : 0);

test('the reef: swim near the surface and the Skimmer dives on you; get down and it misses, stay down and it leaves', () => {
  const evs = (g, secs, inp) => { const seen = []; for (let i = 0; i < secs * 30; i++) { g.update(1 / 30, inp); seen.push(...g.events.map((e) => e.type)); g.events.length = 0; } return seen; };
  // stay high: seen, circled, struck
  let g = new Game({ stage: STAGES[2] });
  let seen = evs(g, 2, { up: true });
  assert.ok(g.player.alt <= STAGES[2].sky.max + 1e-9 && g.highUp, 'swims up, but only so far');
  seen.push(...evs(g, 8, {}));
  assert.ok(seen.includes('birdSpot'), 'seen from above');
  assert.ok(seen.includes('birdDive') && seen.includes('birdHit'), `struck: ${seen.filter((e) => e.startsWith('bird'))}`);
  assert.ok(g.player.hp < g.player.maxHp);
  // dive away when it folds its wings: it misses
  g = new Game({ stage: STAGES[2] });
  seen = evs(g, 2, { up: true });
  for (let i = 0; i < 300 && g.bird.state !== 'diving'; i++) { g.update(1 / 30, {}); seen.push(...g.events.map((e) => e.type)); g.events.length = 0; }
  assert.equal(g.bird.state, 'diving');
  seen.push(...evs(g, 1.5, { down: true }));
  assert.ok(seen.includes('birdMiss') && !seen.includes('birdHit'), `missed: ${seen.filter((e) => e.startsWith('bird'))}`);
  assert.equal(g.player.hp, g.player.maxHp);
  seen = evs(g, 10, { down: true });
  assert.equal(g.bird.state, 'away', 'gives up and goes');
  // swimming at the usual depth never draws it
  g = new Game({ stage: STAGES[2] });
  seen = evs(g, 20, {});
  assert.ok(!seen.includes('birdSpot'));
});
