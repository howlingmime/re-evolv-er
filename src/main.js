// Re-Evolver: bootstraps the renderer, wires input, the HUD, sound and the
// simulation together, and runs the loop.

import * as THREE from 'three';
import { Toon } from './builder.js';
import { SKINS, TOON_GRADE, SKIN_KEY } from './skins.js';
import { ToonPost } from './post.js';
import { Models } from './models.js';
import { World, PALETTES } from './world.js';
import { Game } from './game.js';
import { Bot } from './bot.js';
import { Lineage, temperament, TOTAL_ROUTES } from './lineage.js';
import { Progress } from './saves.js';
import { Audio } from './audio.js';
import { FORMS, STYLES } from './data.js';
import { STAGES, STAGE_LIST, FINAL_STAGE } from './stages/index.js';
import { dist, fwd, sdf } from './geom.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const AUTOPLAY = params.get('autoplay');
const $ = (id) => document.getElementById(id);
const a = (noun) => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun.toLowerCase()}`;
// What an age may call things in its own words (stage.words), and what they are otherwise.
const WORDS = { growth: 'GROWTH', grown: 'FULLY GROWN', death: 'EATEN BY', again: 'Your line goes on: a brother or sister takes your place' };
const word = (k) => stage.words?.[k] ?? WORDS[k];
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ------------------------------------------------------------------ renderer

const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * (Number(params.get('renderscale')) || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false; // ToonPost asks for shadows once a frame

let scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 400);
camera.layers.enable(1);
camera.layers.enable(2);

const toon = new Toon();
toon.uniforms.uHalftone.value = 0.28;
const post = new ToonPost(renderer, scene, camera, { samples: params.has('nomsaa') ? 0 : 4 });
post.uniforms.uFadeColor.value.set(0xffffff);
post.uniforms.uVignette.value = 0.32;
post.uniforms.uGrain.value = 0.016;
post.uniforms.uBloom.value = 0.9;
const models = new Models(toon);

const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const lineage = new Lineage(storage);
const progress = new Progress(storage);
const audio = new Audio();

let stageN = STAGES[params.get('stage')] ? Number(params.get('stage')) : 1;
let stage = null, game = null, world = null, bot = null;
const view = { yaw: 0, pitch: 0.42, zoom: 1 };

// The look: 'toon' (ink and halftone) or 'natural' (lit, textured, shadowed,
// a skin of its own for each age). Kept between visits.
let skin = params.get('skin') || storage?.getItem(SKIN_KEY) || 'toon';
if (skin !== 'natural') skin = 'toon';

// Build the scene for the current game in the current look. Switching the
// look rebuilds this without touching the game.
function buildScene() {
  if (world) world.dispose();
  models.reset();
  toon.skin = skin;
  renderer.shadowMap.enabled = skin === 'natural';
  scene = new THREE.Scene();
  scene.add(camera);
  world = new World(scene, toon, models, game, { skin });
  const pal = world.pal;
  scene.background = new THREE.Color(pal.sky);
  scene.fog = new THREE.Fog(pal.fog, pal.near, pal.far);
  post.scene = scene;
  post.clearScene = new THREE.Color(pal.sky);
  post.uniforms.uInk.value.set(pal.ink);
  const gr = skin === 'natural' ? { ...TOON_GRADE, grain: 0.01, ...SKINS[stage.id].grade } : TOON_GRADE;
  const u = post.uniforms;
  u.uSat.value = gr.sat; u.uContrast.value = gr.contrast; u.uTint.value.set(...gr.tint);
  u.uOutline.value = gr.outline; u.uBloom.value = gr.bloom; u.uExposure.value = gr.exposure;
  u.uVignette.value = gr.vignette; u.uGrain.value = gr.grain;
  const lb = $('lookBtn'), tb = $('titleLookBtn');
  if (lb) lb.innerHTML = `LOOK: ${skin === 'natural' ? 'NATURAL' : 'TOON'} <kbd>V</kbd>`;
  if (tb) tb.textContent = `Look: ${skin === 'natural' ? 'Natural' : 'Toon'}`;
}

function setSkin(s) {
  skin = s;
  storage?.setItem(SKIN_KEY, s);
  buildScene();
  if (mode !== 'title') toast(s === 'natural' ? `Natural look: ${SKINS[stage.id].name}` : 'Toon look');
}
const toggleSkin = () => setSkin(skin === 'natural' ? 'toon' : 'natural');

function loadStage(n) {
  if (world) world.dispose();
  world = null;
  stageN = n;
  stage = STAGES[n];
  game = new Game({ stage, lineage });
  buildScene();
  view.yaw = game.player.yaw;
  view.pitch = 0.42;
  camPos = null;
  audio.setStage(stage.id);
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  const pr = renderer.getPixelRatio();
  post.setSize(Math.floor(w * pr), Math.floor(h * pr));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// ------------------------------------------------------------------ modes

let mode = 'title'; // title | play | pause | lineage | evolving | evolved | ending
let lineageBack = 'title';
const OVERLAYS = { title: 'title', pause: 'pause', lineage: 'lineage', evolved: 'evolved', ending: 'ending' };

function setMode(m) {
  mode = m;
  for (const id of Object.values(OVERLAYS)) $(id).hidden = id !== OVERLAYS[m];
  $('hud').hidden = m === 'title' || m === 'ending' || m === 'evolved';
  if (m === 'play') lock();
  else {
    unlock();
    // what was on screen or held down in play doesn't follow you out of it
    $('hideFx').style.opacity = $('hurtFx').style.opacity = 0;
    releaseInput();
  }
  if (m === 'title') { post.uniforms.uFade.value = 0; renderTitle(); }
  if (m === 'lineage') renderLineage();
  if (m === 'pause') $('pauseNote').textContent = `${stage.name}, ${stage.era}. ${fmt(game.t)} in this age.`;
}

const lock = () => { if (!AUTOPLAY && !game?.choice && document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {}); };
const unlock = () => { if (document.pointerLockElement) document.exitPointerLock(); };

function startStage(n = stageN, { fresh = false } = {}) {
  audio.start();
  if (n === 1 && fresh) lineage.beginRun();
  loadStage(n);
  progress.set(n);
  bot = AUTOPLAY && stage.bot?.[AUTOPLAY] ? new Bot(game, AUTOPLAY) : null;
  $('dialog').hidden = true;
  $('choice').hidden = true;
  $('fade').style.opacity = 0;
  post.uniforms.uFade.value = 0;
  // nor does anything left over from the last life
  crouchToggle = false;
  releaseInput();
  bannerT = dialogT = 0;
  $('banner').hidden = true;
  renderWays();
  setMode('play');
  showDialog(stage.intro, `AGE ${n} · ${stage.name.toUpperCase()} · ${stage.era.toUpperCase()}`, 12);
}

// ------------------------------------------------------------------ input

const keys = new Set();
let crouchToggle = false;
const pressed = { use: false, act: false, sense: false };
let mouseHeld = false;
// Drop what is held down or waiting for the next step (not the toggle, or the keys).
function releaseInput() {
  touch = null;
  mouseHeld = false;
  pressed.use = pressed.act = pressed.sense = false;
}

addEventListener('keydown', (e) => {
  if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  if (e.code === 'KeyV') { toggleSkin(); return; }
  if (mode === 'title') { if (e.code === 'Enter') startStage(stageN, { fresh: true }); return; }
  if (e.code === 'KeyN') { audio.setMuted(!audio.muted); toast(audio.muted ? 'Sound off' : 'Sound on'); return; }
  if (e.code === 'Tab') {
    if (mode === 'lineage') return setMode(lineageBack);
    if (mode === 'play' || mode === 'pause') { lineageBack = mode; return setMode('lineage'); }
    return;
  }
  if (e.code === 'Escape') {
    if (mode === 'lineage') return setMode(lineageBack);
    if (game?.choice) { game.choice = null; return; }
    if (mode === 'pause') return setMode('play');
    return;
  }
  if (mode !== 'play') return;
  if (game.choice && /^Digit[1-9]$/.test(e.code)) { game.choose(Number(e.code.slice(5)) - 1); lock(); return; }
  if (e.code === 'KeyE') pressed.use = true;
  if (e.code === 'KeyQ') pressed.sense = true;
  if (e.code === 'Space') pressed.act = true;
  if (e.code === 'KeyC') crouchToggle = !crouchToggle;
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); releaseInput(); });

document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && mode === 'play' && !AUTOPLAY && !game.choice) setMode('pause');
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  audio.start();
  if (mode !== 'play') return;
  if (document.pointerLockElement !== canvas && !game.choice) { lock(); return; }
  if (e.button === 0) { mouseHeld = true; pressed.act = true; }
});
addEventListener('mouseup', (e) => { if (e.button === 0) mouseHeld = false; });
addEventListener('mousemove', (e) => {
  if (mode !== 'play' || document.pointerLockElement !== canvas) return;
  view.yaw -= e.movementX * 0.0024;
  view.pitch = Math.max(-0.15, Math.min(1.25, view.pitch + e.movementY * 0.0024));
});
addEventListener('wheel', (e) => { if (mode === 'play') view.zoom = Math.max(0.55, Math.min(1.8, view.zoom * (e.deltaY > 0 ? 1.08 : 0.93))); }, { passive: true });
// touch: drag the right of the screen to look, hold the left half to move forward, tap to bite
let touch = null;
canvas.addEventListener('touchstart', (e) => { audio.start(); if (mode !== 'play') return; const t = e.changedTouches[0]; touch = { x: t.clientX, y: t.clientY, walk: t.clientX < innerWidth / 2, moved: 0 }; }, { passive: true });
canvas.addEventListener('touchmove', (e) => {
  if (mode !== 'play') return;
  const t = e.changedTouches[0]; if (!touch) return;
  if (!touch.walk) { view.yaw -= (t.clientX - touch.x) * 0.006; view.pitch = Math.max(-0.15, Math.min(1.25, view.pitch + (t.clientY - touch.y) * 0.005)); }
  touch.moved += Math.abs(t.clientX - touch.x) + Math.abs(t.clientY - touch.y);
  touch.x = t.clientX; touch.y = t.clientY;
}, { passive: true });
canvas.addEventListener('touchend', () => { if (touch && touch.moved < 8 && mode === 'play') { if (game.focus) pressed.use = true; else pressed.act = true; } touch = null; });
canvas.addEventListener('touchcancel', () => { touch = null; });

function readInput() {
  const k = (...c) => c.some((x) => keys.has(x));
  const fw = (k('KeyW', 'ArrowUp') ? 1 : 0) - (k('KeyS', 'ArrowDown') ? 1 : 0) + (touch?.walk ? 1 : 0);
  const st = (k('KeyD', 'ArrowRight') ? 1 : 0) - (k('KeyA', 'ArrowLeft') ? 1 : 0);
  // movement is relative to where the camera looks
  const f = fwd(view.yaw), r = { x: -f.z, z: f.x };
  const inp = {
    mx: f.x * fw + r.x * st, mz: f.z * fw + r.z * st,
    sprint: k('ShiftLeft', 'ShiftRight'),
    crouch: crouchToggle || k('ControlLeft', 'ControlRight'),
    act: pressed.act || (mouseHeld && document.pointerLockElement === canvas),
    use: pressed.use, useHeld: k('KeyE'), sense: pressed.sense,
    up: k('KeyR'), down: k('KeyF'),
  };
  pressed.use = pressed.act = pressed.sense = false;
  return inp;
}

// ------------------------------------------------------------------ camera

let camPos = null;
const camTarget = new THREE.Vector3();
function updateCamera(dt) {
  const f = game.form.cam, p = world.player.position;
  const grow = game.pr / game.form.r;
  const d = f.dist * view.zoom * (0.85 + grow * 0.2);
  camTarget.set(p.x, p.y + 0.6 * grow + (f.eye ?? 0.3), p.z);
  const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const want = new THREE.Vector3(
    camTarget.x + Math.sin(view.yaw) * cp * d,
    camTarget.y + sp * d + f.height * 0.25,
    camTarget.z + Math.cos(view.yaw) * cp * d,
  );
  // keep above the ground (and under the sea surface)
  const gy = world.groundY(want.x, want.z) + 0.6;
  if (want.y < gy) want.y = gy;
  const pal = PALETTES[stage.id];
  if (pal.surface && want.y > pal.surface - 0.6) want.y = pal.surface - 0.6;
  if (!camPos) camPos = want.clone();
  camPos.lerp(want, 1 - Math.exp(-10 * dt));
  camera.position.copy(camPos);
  camera.lookAt(camTarget);
}

// ------------------------------------------------------------------ HUD

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  $('toasts').appendChild(el);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => el.remove(), 3500);
}

let dialogT = 0;
function showDialog(text, who = '', secs = null) {
  $('dialogWho').textContent = who;
  $('dialogText').textContent = text;
  $('dialog').hidden = false;
  dialogT = secs ?? Math.max(4, text.length / 16);
}

let bannerT = 0;
function banner(text, good = false, secs = 2.5) {
  const b = $('banner');
  b.textContent = text;
  b.className = `banner${good ? ' good' : ''}`;
  b.hidden = false;
  bannerT = secs;
}

function renderWays() {
  const box = $('ways');
  box.innerHTML = '';
  for (const [id, r] of Object.entries(stage.routes)) {
    const el = document.createElement('div');
    el.className = `way ${r.style}${lineage.taken(id) ? ' done' : ''}`;
    el.innerHTML = `<span class="g s-${r.style}">${STYLES[r.style].glyph}</span>${r.name}`;
    el.title = r.hint;
    box.appendChild(el);
  }
}

function renderChoice() {
  const ch = game.choice;
  $('choice').hidden = !ch;
  if (!ch || $('choice').dataset.text === ch.text) return;
  $('choice').dataset.text = ch.text;
  $('choiceWho').textContent = ch.who;
  $('choiceText').textContent = ch.text;
  const opts = $('choiceOpts');
  opts.innerHTML = '';
  ch.opts.forEach((o, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<kbd>${i + 1}</kbd> ${o.label}`;
    b.onclick = () => { game.choose(i); lock(); };
    opts.appendChild(b);
  });
  unlock();
}

const markerEls = new Map();
const _v = new THREE.Vector3();
function renderMarkers() {
  const box = $('markers'), seen = new Set();
  const p = game.player;
  for (const c of game.critters) {
    if (!c.alive || c.gone || c.layer !== p.layer && c.def.behaviour !== 'npc') continue;
    const d = dist(c.x, c.z, p.x, p.z);
    let text = '', cls = '';
    const b = c.def.behaviour;
    if (b === 'npc') { if (d < 9) { text = c.def.name; cls = 'name'; } }
    else if (b === 'prey' || b === 'drifter') continue;
    else if (c.state === 'sleep') { if (d < 22) { text = 'z z z'; cls = 'sleep'; } }
    else if (c.state === 'chase') { text = '!'; cls = 'chase'; }
    else if (c.aware > 0.15 && d < 30) { text = '?'; cls = ''; }
    else if (c.def.boss && d < 14) { text = c.def.name; cls = 'name'; }
    else if (game.senseT > 0 && d < 30) { text = '•'; cls = ''; }
    if (!text) continue;
    const v = world.critterViews.get(c);
    _v.copy(v.m.position); _v.y += c.def.r * 2 + 0.6;
    _v.project(camera);
    if (_v.z > 1) continue;
    let el = markerEls.get(c);
    if (!el) { el = document.createElement('div'); box.appendChild(el); markerEls.set(c, el); }
    el.className = `marker ${cls}`;
    const meter = cls === '' && text === '?' ? `<span class="meter"><i style="width:${Math.min(100, c.aware * 100)}%"></i></span>` : '';
    if (el.dataset.k !== text + meter) { el.innerHTML = text + meter; el.dataset.k = text + meter; }
    el.style.left = `${(_v.x * 0.5 + 0.5) * innerWidth}px`;
    el.style.top = `${(-_v.y * 0.5 + 0.5) * innerHeight}px`;
    seen.add(c);
  }
  for (const [c, el] of markerEls) if (!seen.has(c)) { el.remove(); markerEls.delete(c); }
}

function renderHud(dt) {
  const p = game.player;
  $('stageNum').textContent = `AGE ${stageN}`;
  $('stageName').textContent = stage.name;
  $('stageEra').textContent = `${stage.era} · ${stage.place}`;
  $('formName').textContent = `YOU ARE: ${game.form.name.toUpperCase()}${game.flags.jaws ? ' (WITH JAWS)' : ''}${game.flags.guest ? ' (WITH A GUEST)' : ''}${game.flags.bladder ? ' (BUOYANT)' : ''}`;
  $('growthLabel').textContent = word('growth');
  $('hpBar').style.width = `${Math.max(0, (p.hp / p.maxHp) * 100)}%`;
  $('growthBar').style.width = `${p.growth * 100}%`;
  $('growthBar').parentElement.classList.toggle('full', p.growth >= 1);
  $('stamBar').style.width = `${p.stamina * 100}%`;
  $('breathRow').hidden = !stage.breathSecs;
  $('breathBar').style.width = `${p.breath * 100}%`;
  $('itemRow').hidden = !p.carrying;
  if (p.carrying) $('itemName').textContent = p.carrying.name + (p.carrying.lifeT !== undefined ? ` (${Math.ceil(p.carrying.lifeT)}s)` : '');
  const chased = game.critters.some((c) => c.alive && c.state === 'chase' && c.layer === p.layer);
  const bird = game.bird && ['circling', 'diving'].includes(game.bird.state);
  const posture = game.dead ? 'GONE' : chased ? 'HUNTED!' : bird ? (game.bird.state === 'diving' ? 'DIVE!' : 'HUNTED FROM ABOVE') : game.highUp ? 'NEAR THE SURFACE' : p.hidden ? 'HIDDEN' : p.crouch ? 'CREEPING' : p.sprint ? 'DASHING' : p.layer === 'canopy' ? 'IN THE TREES' : game.waterAt(p.x, p.z) && stage.medium !== 'land' ? 'SWIMMING' : p.moving ? 'MOVING' : 'STILL';
  $('posture').textContent = posture;
  $('posture').className = `posture${p.hidden ? ' hidden' : chased || bird ? ' seen' : ''}`;
  $('senseChip').className = `chip${game.senseT > 0 ? ' on' : game.senseCd > 0 ? ' cool' : ''}`;
  $('hideFx').style.opacity = p.hidden ? 1 : 0;
  $('hurtFx').style.opacity = p.hurtT > 0.3 && !game.result ? 0.8 : p.hp < p.maxHp * 0.3 ? 0.35 : p.breath < 0.25 ? 0.4 : 0;
  // the prompt
  const f = game.focus;
  if (f && !game.dead && !game.choice) {
    $('prompt').hidden = false;
    $('promptText').textContent = f.prompt;
    const hold = !!f.hold;
    $('holdBar').classList.toggle('on', hold);
    if (hold) $('holdBar').firstElementChild.style.width = `${(f.thing.progress / f.thing.hold) * 100}%`;
  } else $('prompt').hidden = true;
  if (dialogT > 0) { dialogT -= dt; if (dialogT <= 0) $('dialog').hidden = true; }
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('banner').hidden = true; }
  renderChoice();
  renderMarkers();
  drawMinimap($('minimap'), 180);
}

// ------------------------------------------------------------------ the map

function drawMinimap(cv, size) {
  const x = cv.getContext('2d'), b = stage.bounds;
  const r = b.r !== undefined ? { x0: -b.r, x1: b.r, z0: -b.r, z1: b.r } : b;
  const span = Math.max(r.x1 - r.x0, r.z1 - r.z0), k = (size - 12) / span;
  const X = (wx) => 6 + (wx - r.x0) * k + ((span - (r.x1 - r.x0)) * k) / 2;
  const Z = (wz) => 6 + (wz - r.z0) * k + ((span - (r.z1 - r.z0)) * k) / 2;
  const p = game.player;
  x.clearRect(0, 0, size, size);
  x.fillStyle = 'rgba(40,60,50,0.55)';
  if (b.r !== undefined) { x.beginPath(); x.arc(X(0), Z(0), b.r * k, 0, 7); x.fill(); } else x.fillRect(X(r.x0), Z(r.z0), (r.x1 - r.x0) * k, (r.z1 - r.z0) * k);
  const shape = (s, fill) => {
    x.fillStyle = fill;
    if (s.a) { x.strokeStyle = fill; x.lineWidth = s.w * k; x.beginPath(); x.moveTo(X(s.a[0]), Z(s.a[1])); x.lineTo(X(s.b[0]), Z(s.b[1])); x.stroke(); return; }
    if (s.w !== undefined) { x.save(); x.translate(X(s.x), Z(s.z)); x.rotate(-(s.rot || 0)); x.fillRect((-s.w / 2) * k, (-s.d / 2) * k, s.w * k, s.d * k); x.restore(); return; }
    x.beginPath(); x.arc(X(s.x), Z(s.z), Math.max(1.2, s.r * k), 0, 7); x.fill();
  };
  if (stage.id === 'shore') {
    x.fillStyle = 'rgba(60,140,170,0.6)';
    x.fillRect(X(r.x0), Z(6), (r.x1 - r.x0) * k, (r.z1 - 6) * k);
    x.fillRect(X(-40), Z(-36), 9 * k, 48 * k);
    x.fillStyle = game.vars.tide > 0.7 ? 'rgba(60,140,170,0.6)' : 'rgba(110,80,50,0.7)';
    x.fillRect(X(1), Z(-26), 7 * k, 32 * k);
    x.fillStyle = 'rgba(60,140,170,0.6)';
    x.beginPath(); x.arc(X(4.5), Z(-29), 4.2 * k, 0, 7); x.fill();
  }
  for (const pl of game.platforms) shape(pl, p.layer === 'canopy' ? 'rgba(150,110,70,0.9)' : 'rgba(150,110,70,0.35)');
  for (const zn of game.zones) if (zn.kind === 'cover') shape(zn, 'rgba(90,160,80,0.4)');
  for (const zn of game.zones) if (zn.kind === 'hazard') shape(zn, 'rgba(120,255,120,0.35)');
  for (const zn of game.zones) if (zn.kind === 'current') shape(zn, 'rgba(255,240,200,0.18)');
  for (const o of game.obstacles) if (o.kind !== 'lake' && o.kind !== 'river') shape(o, o.pass && o.pass(game) ? 'rgba(200,160,180,0.35)' : 'rgba(150,140,130,0.85)');
  // where you can evolve
  for (const th of game.things) {
    if (th.gone || !th.found) continue;
    if (th.kind === 'goal') { const st = stage.routes[th.route].style; x.strokeStyle = { tooth: '#ff7a5a', shadow: '#7ac0ff', spark: '#ffd25a' }[st]; x.lineWidth = 2; if (th.w) x.strokeRect(X(th.x - th.w / 2), Z(th.z - th.d / 2), th.w * k, th.d * k); else { x.beginPath(); x.arc(X(th.x), Z(th.z), Math.max(3, th.r * k), 0, 7); x.stroke(); } }
    else if (th.kind === 'item' && !th.carried) { x.fillStyle = '#ffd25a'; x.fillRect(X(th.x) - 2, Z(th.z) - 2, 4, 4); }
    else if (th.kind === 'use' && th.look !== 'climb' && th.look !== 'climbdown') { x.fillStyle = '#e0f0ff'; x.fillRect(X(th.x) - 2, Z(th.z) - 2, 4, 4); }
    else if (th.kind === 'use' && th.look === 'climb' && p.layer === 'ground') { x.fillStyle = '#c09060'; x.fillRect(X(th.x) - 1.5, Z(th.z) - 1.5, 3, 3); }
  }
  // what you can perceive
  for (const c of game.critters) {
    if (!c.alive || c.gone) continue;
    const d = dist(c.x, c.z, p.x, p.z);
    const b2 = c.def.behaviour;
    const known = b2 === 'npc' || c.def.boss || d < 16 || game.senseT > 0 || c.state === 'chase';
    if (!known) continue;
    x.fillStyle = b2 === 'npc' ? '#7ad8ff' : b2 === 'prey' ? '#f0f0e0' : b2 === 'drifter' ? '#c0f8ff' : c.state === 'chase' ? '#ff4030' : c.state === 'sleep' ? '#8a9ad0' : '#ff9a70';
    x.beginPath(); x.arc(X(c.x), Z(c.z), b2 === 'prey' ? 1.6 : Math.max(2.4, c.def.r * k * 0.8), 0, 7); x.fill();
  }
  // you, and which way the camera looks
  x.save();
  x.translate(X(p.x), Z(p.z));
  x.fillStyle = 'rgba(255,255,255,0.12)';
  x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 26, -view.yaw - Math.PI / 2 - 0.5, -view.yaw - Math.PI / 2 + 0.5); x.fill();
  x.rotate(-p.yaw);
  x.fillStyle = '#fff';
  x.beginPath(); x.moveTo(0, -5); x.lineTo(3.5, 4); x.lineTo(-3.5, 4); x.closePath(); x.fill();
  x.restore();
  // the wind, in the forest
  if (stage.id === 'canopy') {
    const w = fwd(game.vars.wind || 0);
    x.save(); x.translate(size - 22, 22); x.strokeStyle = game.senseT > 0 ? '#ffd25a' : 'rgba(255,255,255,0.7)'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(-w.x * 10, -w.z * 10); x.lineTo(w.x * 10, w.z * 10); x.stroke();
    x.beginPath(); x.arc(w.x * 10, w.z * 10, 3, 0, 7); x.fill(); x.restore();
    x.fillStyle = 'rgba(255,255,255,0.7)'; x.font = '9px monospace'; x.fillText('WIND', size - 34, 44);
  }
}

// ------------------------------------------------------------------ events

function handleEvents() {
  for (const e of game.events) {
    audio.event(e, game);
    world.onEvent(e);
    switch (e.type) {
      case 'say': showDialog(e.text, e.who); break;
      case 'toast': toast(e.text); break;
      case 'spotted': if (game.critter(e.id)?.def.boss) banner(`${game.critter(e.id).def.name.toUpperCase()} HAS SEEN YOU`); else banner('SEEN!'); break;
      case 'wake': banner(`${game.critter(e.id).def.name.toUpperCase()} WAKES`); break;
      case 'lost': toast('It has lost you'); break;
      case 'birdSpot': banner('SEEN FROM ABOVE'); break;
      case 'birdHit': banner('STRUCK FROM ABOVE', false, 2); break;
      case 'grown': banner(word('grown'), true, 3); break;
      case 'death': banner(`${word('death')} ${String(e.by || 'something').toUpperCase()}`, false, 3); toast(word('again')); break;
      case 'kill': if (e.boss) banner(`${game.critter(e.id).def.name.toUpperCase()} IS BEATEN`, true, 3); break;
      case 'found': toast('You sense something here'); break;
      case 'evolve': beginEvolution(); break;
      default: break;
    }
  }
  game.events.length = 0;
}

// ------------------------------------------------------------------ evolving

let evolveT = 0;
function beginEvolution() {
  setMode('evolving');
  evolveT = 0;
  $('dialog').hidden = true;
  $('prompt').hidden = true;
  $('choice').hidden = true;
}

function updateEvolving(dt) {
  evolveT += dt;
  // spin and glow, then white
  world.player.rotation.y += dt * (2 + evolveT * 4);
  post.uniforms.uFade.value = Math.min(1, Math.max(0, (evolveT - 0.8) / 1.4));
  if (evolveT > 2.4) showEvolved();
}

function showEvolved() {
  const r = game.result, route = stage.routes[r.route];
  const nextStage = STAGES[stageN + 1];
  $('eKicker').innerHTML = `<span class="s-${route.style}">${STYLES[route.style].glyph} ${STYLES[route.style].name.toUpperCase()}</span> · AGE ${stageN} · ${stage.name.toUpperCase()}`;
  $('eMorph').innerHTML = nextStage ? `${game.form.name}<span class="arrow">→</span>${FORMS[nextStage.form].name}` : `${game.form.name}<span class="arrow">→</span>${stage.becomes}`;
  $('eTitle').textContent = route.name;
  $('eBlurb').textContent = route.blurb;
  $('eStats').innerHTML = `<span>TIME <b>${fmt(r.t)}</b></span><span>LIVES LOST <b>${r.deaths}</b></span><span>EATEN <b>${r.eaten}</b></span><span>SEEN <b>${r.spotted}×</b></span><span>WAYS FOUND <b>${lineage.found}/${TOTAL_ROUTES}</b></span>`;
  $('eNext').textContent = nextStage ? `Next: ${nextStage.name}, ${nextStage.era}.` : 'This is as far as the story goes. For now.';
  $('nextBtn').textContent = nextStage ? `Become ${a(FORMS[nextStage.form].name)}` : 'See your line';
  setMode('evolved');
  post.uniforms.uFade.value = 0.35;
  progress.set(nextStage ? stageN + 1 : stageN);
}

// ------------------------------------------------------------------ title, lineage, ending

let pick = stageN;
function renderTitle() {
  const box = $('stagePick');
  box.innerHTML = '';
  for (const s of STAGE_LIST) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `stage-card${s.n === pick ? ' sel' : ''}`;
    const dots = Object.entries(s.routes).map(([id, r]) => `<span class="s-${r.style}">${lineage.taken(id) ? STYLES[r.style].glyph : '·'}</span>`).join(' ');
    b.innerHTML = `<span class="n">AGE ${s.n}</span><span class="nm">${s.name}</span><span class="er">${s.era}</span><span class="fm">${FORMS[s.form].name.toUpperCase()}</span><span class="dots">${dots}</span>`;
    b.onclick = () => { pick = s.n; renderTitle(); };
    box.appendChild(b);
  }
  $('startBtn').textContent = pick === 1 ? 'Begin' : `Begin at age ${pick}`;
  const pr = progress.get();
  $('continueBtn').hidden = !pr || !STAGES[pr.stage];
  if (pr && STAGES[pr.stage]) $('continueBtn').textContent = `Continue: age ${pr.stage}, ${STAGES[pr.stage].name}`;
  const t = lineage.temperament;
  $('titleRank').innerHTML = lineage.found ? `Ways found: <b>${lineage.found}/${TOTAL_ROUTES}</b> · lines completed: <b>${lineage.data.runs}</b>${lineage.data.path.length ? ` · your line so far: <b>${t.title}</b>` : ''}` : '';
}

function treeHtml(showHints = false) {
  const d = lineage.data;
  const onPath = new Set(d.path.map((p) => p.route));
  return STAGE_LIST.map((s) => {
    const cells = Object.entries(s.routes).map(([id, r]) => {
      const taken = lineage.taken(id);
      const cls = `node ${r.style}${taken ? ' taken' : ' unknown'}${onPath.has(id) ? ' path' : ''}`;
      const hint = showHints && (s.n === stageN || taken) ? `<div class="hint">${r.hint}</div>` : '';
      return `<div class="${cls}"><div class="st">${STYLES[r.style].glyph} ${STYLES[r.style].name.toUpperCase()}</div>${taken || s.n === stageN ? r.name : '???'}${taken ? `<div class="best">best ${fmt(taken.best)} · ×${taken.n}</div>` : ''}${hint}</div>`;
    }).join('');
    return `<div class="tree-row"><div class="age"><b>${s.n}. ${s.name}</b><span>${FORMS[s.form].name} · ${s.era}</span></div>${cells}</div>`;
  }).join('');
}

function renderLineage() {
  const t = lineage.temperament, d = lineage.data;
  $('lineageRank').innerHTML = d.path.length ? `Your line so far: <b>${t.title}</b>. ${t.line} <span class="muted">(${STYLES.tooth.glyph} ${t.counts.tooth} · ${STYLES.shadow.glyph} ${t.counts.shadow} · ${STYLES.spark.glyph} ${t.counts.spark})</span>` : 'Nothing has happened to your line yet. The path you take through each age will be marked in gold.';
  $('lineageTree').innerHTML = treeHtml(true);
  $('lineageNote').textContent = `Ways found ${lineage.found}/${TOTAL_ROUTES} · lines completed ${d.runs} · lives lost ${d.deaths}. The gold path is your current line; going back to an earlier age and choosing again rewrites it from there.`;
}

function showEnding() {
  const t = temperament(lineage.data.path);
  $('endTitle').textContent = t.title;
  $('endLine').textContent = t.line;
  $('endTree').innerHTML = treeHtml(false);
  post.uniforms.uFade.value = 0.6;
  setMode('ending');
  progress.clear();
}

// ------------------------------------------------------------------ buttons

$('startBtn').onclick = () => startStage(pick, { fresh: true });
$('continueBtn').onclick = () => { const pr = progress.get(); if (pr) startStage(pr.stage); };
$('titleLineageBtn').onclick = () => { lineageBack = 'title'; setMode('lineage'); };
$('pauseLineageBtn').onclick = () => { lineageBack = 'pause'; setMode('lineage'); };
$('eLineageBtn').onclick = () => { lineageBack = 'evolved'; setMode('lineage'); };
$('lineageClose').onclick = () => setMode(lineageBack);
$('lineageWipe').onclick = () => { if (confirm('Forget every way you have found and every line you have lived?')) { lineage.wipe(); progress.clear(); renderLineage(); } };
$('resumeBtn').onclick = () => setMode('play');
$('restartBtn').onclick = () => startStage(stageN);
$('quitBtn').onclick = () => { setMode('title'); };
$('nextBtn').onclick = () => { if (stageN >= FINAL_STAGE) showEnding(); else { pick = stageN + 1; startStage(stageN + 1); } };
$('againBtn').onclick = () => startStage(stageN);
$('endAgainBtn').onclick = () => { pick = 1; startStage(1, { fresh: true }); };
$('endTitleBtn').onclick = () => { pick = 1; setMode('title'); };
$('lineageBtn').onclick = () => { lineageBack = 'play'; setMode('lineage'); };
$('muteBtn').onclick = () => { audio.setMuted(!audio.muted); toast(audio.muted ? 'Sound off' : 'Sound on'); };
$('lookBtn').onclick = (e) => { e.currentTarget.blur(); toggleSkin(); };
$('titleLookBtn').onclick = toggleSkin;

// ------------------------------------------------------------------ loop

let last = performance.now(), simAcc = 0;
const STEP = 1 / 60;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const t = now / 1000;
  if (mode === 'play') {
    simAcc += dt;
    let n = 0;
    while (simAcc >= STEP && n++ < 6) {
      const inp = bot ? bot.input(STEP) : readInput();
      game.update(STEP, inp);
      handleEvents();
      simAcc -= STEP;
      if (mode !== 'play') break;
    }
    if (bot && !game.result) { const p = game.player; view.yaw += ((p.yaw) - view.yaw) * 0.02; }
    audio.tick(dt, game);
    if (mode === 'play') renderHud(dt); // the last step may have ended play
  } else if (mode === 'evolving') updateEvolving(dt);
  else simAcc = 0;
  if (world) {
    world.update(dt, t);
    updateCamera(dt);
  }
  // the title screen: a slow turn around the first pool
  if (mode === 'title') { view.yaw += dt * 0.08; }
  post.render(t);
}

// ------------------------------------------------------------------ boot

loadStage(stageN);
resize();
pick = stageN;
setMode('title');
requestAnimationFrame((n) => { last = n; frame(n); });
setTimeout(() => $('loading').classList.add('done'), 200);
if (AUTOPLAY) startStage(stageN);

// For the browser test and for poking around: ?debug
if (DEBUG || AUTOPLAY) {
  window.__evo = {
    ready: true,
    get game() { return game; }, get world() { return world; }, get stage() { return stage; }, get mode() { return mode; },
    camera, view, lineage, post, setMode, start: (n) => startStage(n), Bot, sdf, setSkin, get skin() { return skin; },
    step(n = 1, inp = {}) { for (let i = 0; i < n; i++) { game.update(STEP, inp); handleEvents(); } },
  };
}
