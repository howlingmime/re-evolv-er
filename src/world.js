// Draws a Game: the ground, the scenery, the cover, the water, everything that
// moves, and the little effects. Static scenery is merged by the Builder into
// a handful of draw calls with ink edges; creatures are built by Models.

import * as THREE from 'three';
import { Builder, noGlow } from './builder.js';
import { LOOKS, LOOK_SCALE } from './models.js';
import { fbm, rng } from './util.js';
import { fwd } from './geom.js';
import { SKINS, SCENE_SURF, skinPalette } from './skins.js';

const STYLE_COLOR = { tooth: 0xff6a4a, shadow: 0x6ab8ff, spark: 0xffd25a };

// How each thing sits in the hand: a tilt (rx: tip up, rz: roll), and `at`,
// the offset from the palm to the thing's centre in its own frame.
const GRIPS = {
  stick: { rx: 0.25, at: [0, 0, -0.35] },          // carried low, pointing ahead
  spear: { rx: 0.18, at: [0, 0, -0.45] },          // held a third from the butt, point forward
  ember: { rx: -0.25, rz: 0.15, at: [0, 0.3, 0] }, // a torch, flame up
  charcoal: { rx: 0.4, at: [0, 0, -0.12] },
  copy: { at: [0, 0.1, -0.25] },                   // another you, held out at arm's length
  small: { at: [0, -0.06, -0.08] },               // a stone, a nut, a lump of ochre: in the fist
};
const _off = new THREE.Vector3();
const _pc = new THREE.Color();
const _m4 = new THREE.Matrix4();

// Per stage: sky, fog, light and the colours of the ground.
export const PALETTES = {
  pool: { sky: 0x9ed8c8, fog: 0x8fcfba, near: 8, far: 62, ground: 0x7a9a68, ground2: 0x9ab878, hemi: [0xf0fff4, 0x4a7a5a, 1.1], sun: [0xfff4d0, 1.4], ink: 0x16302a, swim: 1.3, surface: 9, water: 0xc8f8e0 },
  reef: { sky: 0x3aa8d0, fog: 0x3aa0c8, near: 10, far: 72, ground: 0xe6d6a6, ground2: 0xc8b888, hemi: [0xd0f4ff, 0x3a7a8a, 1.1], sun: [0xfffae0, 1.5], ink: 0x0e2a3a, swim: 1.6, surface: 10, water: 0x8ae0ff },
  shore: { sky: 0xa8d4ec, fog: 0xbcdce4, near: 24, far: 120, ground: 0xa8946a, ground2: 0x7a8a4a, hemi: [0xf4fbff, 0x6a6a4a, 1.0], sun: [0xfff2d8, 1.6], ink: 0x1e1a14, water: 0x3a96a8 },
  night: { sky: 0x18234a, fog: 0x1e2c52, near: 10, far: 62, ground: 0x4e6a58, ground2: 0x3e5a4c, hemi: [0xa8b8ff, 0x2a3a2a, 1.25], sun: [0xc0d0ff, 1.3], ink: 0x080a14 },
  canopy: { sky: 0xa8d4b0, fog: 0x98c4a0, near: 16, far: 95, ground: 0x5a6a34, ground2: 0x7a7a3a, hemi: [0xf0ffe8, 0x3a4a2a, 1.0], sun: [0xfff4d0, 1.4], ink: 0x141a0e },
  savanna: { sky: 0xf0b070, fog: 0xe8b080, near: 24, far: 130, ground: 0xc8a860, ground2: 0xb09048, hemi: [0xfff0d8, 0x6a5030, 1.0], sun: [0xffc890, 1.6], ink: 0x22140a, dusk: { sky: 0x3a2a4a, fog: 0x3a2c48, hemi: 0x8a7aa8, sun: 0xff8a5a } },
  city: { sky: 0x1e1838, fog: 0x2a2048, near: 14, far: 82, ground: 0x44445a, ground2: 0x34344a, hemi: [0xc8b8ff, 0x3a3050, 1.5], sun: [0xa8c4ff, 1.2], ink: 0x07060f },
  lattice: { sky: 0x071c34, fog: 0x0a2642, near: 14, far: 84, ground: 0x143a5a, ground2: 0x1a4a70, hemi: [0xb0ecff, 0x1a4060, 1.4], sun: [0xd8f8ff, 1.2], ink: 0x02080f },
  chorus: { sky: 0x0e0a24, fog: 0x1e1640, near: 24, far: 120, ground: 0x4a3c70, ground2: 0x6a5890, hemi: [0xffecd8, 0x4a3a70, 1.3], sun: [0xffe4b8, 1.5], ink: 0x06040e },
};

// The city's lights, which go down together in a brownout.
const NEON = [0xff4a9a, 0x4ae0ff, 0xffc04a, 0x9a7aff];

// The shape of the ground at (x, z), per stage.
const HEIGHT = {
  pool: (x, z) => Math.pow(Math.hypot(x, z) / 32, 3) * 4 + fbm(x * 0.12, z * 0.12, 3) * 0.8,
  reef: (x, z) => fbm(x * 0.08, z * 0.08, 3) * 1.0 + Math.sin(x * 0.9 + z * 0.3) * 0.06,
  shore: (x, z) => {
    let h = z > 6 ? -1.6 + Math.max(0, (10 - z) * 0.2) : Math.min(2.5, (6 - z) * 0.1);
    if (x > 1 && x < 8 && z < 6 && z > -26) h = Math.min(h, -0.6);
    if (Math.hypot(x - 4.5, z + 29) < 4.4) h = -1.2;
    if (x < -31 && z < 12) h = -1.3;
    return h + fbm(x * 0.1, z * 0.1, 3) * 0.5;
  },
  night: (x, z) => fbm(x * 0.06, z * 0.06, 4) * 1.6,
  canopy: (x, z) => fbm(x * 0.05, z * 0.05, 4) * 1.8,
  savanna: (x, z) => fbm(x * 0.04, z * 0.04, 4) * 1.6 + Math.max(0, 8 - Math.hypot(x - 17, z + 40) * 0.6) + Math.max(0, 8 - Math.hypot(x + 17, z + 40) * 0.6) + Math.max(0, -z - 30) * 0.15 * (Math.abs(x) > 5 ? 1 : 0),
  city: () => 0,
  lattice: () => 0,
  chorus: (x, z) => fbm(x * 0.05, z * 0.05, 3) * 1.2 * Math.min(1, Math.hypot(x, z) / 16),
};

export class World {
  constructor(scene, toon, models, game, { skin = 'toon' } = {}) {
    this.scene = scene;
    this.toon = toon;
    this.models = models;
    this.game = game;
    this.stage = game.stage;
    // the Natural look: its own palette, surfaces, sky and shadows per age
    this.natural = skin === 'natural' && !!SKINS[this.stage.id];
    this.skin = this.natural ? SKINS[this.stage.id] : null;
    this.pal = this.natural ? skinPalette(PALETTES[this.stage.id], this.stage.id) : PALETTES[this.stage.id];
    this.surf = null;
    this.h = HEIGHT[this.stage.id] || (() => 0);
    this.time = { value: 0 };
    this.fx = [];
    this.root = new THREE.Group();
    scene.add(this.root);
    this.rand = rng(this.stage.n * 31 + 7);
    this.mats = new Map();
    this.lights();
    this.buildGround();
    this.buildStatic();
    this.buildCover();
    this.buildWater();
    this.surf = this.natural && ['reef', 'shore', 'pool'].includes(this.stage.id) ? 'rock' : null;
    this.dress();
    this.surf = null;
    if (this.natural && !this.skyDome && this.stage.medium !== 'water') {
      this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(200, 24, 12), noGlow(new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: THREE.BackSide, fog: false })));
      this.skyColors();
      this.root.add(this.skyDome);
    }
    this.thingViews = new Map();
    for (const th of game.things) this.viewThing(th);
    this.critterViews = new Map();
    for (const c of game.critters) this.viewCritter(c);
    this.playerKey = null;
    this.syncPlayerModel();
    if (game.bird) {
      // the hunter above the water, and its shadow sliding over the sand
      this.birdView = this.models.build('bird', {});
      this.birdView.scale.setScalar(2.4);
      this.birdView.visible = false;
      this.root.add(this.birdView);
      this.castShadows(this.birdView);
      this.birdShadow = new THREE.Mesh(new THREE.CircleGeometry(1, 20), noGlow(new THREE.MeshBasicMaterial({ color: 0x0a1a24, transparent: true, opacity: 0, depthWrite: false })));
      this.birdShadow.rotation.x = -Math.PI / 2;
      this.birdShadow.scale.set(3.2, 1.6, 1);
      this.birdShadow.layers.set(2);
      this.root.add(this.birdShadow);
      this.birdSt = { t: 0, dt: 0, fold: 0 };
    }
    this.shadowGeo = new THREE.CircleGeometry(1, 16);
    this.shadowMat = noGlow(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: this.natural ? 0.12 : 0.22, depthWrite: false }));
    if (this.natural) {
      const nat = this.toon.nat;
      nat.uCaustic.value = this.skin.caustic || 0;
      nat.uCausticTop.value = this.pal.surface || 10;
      this.castShadows(this.root);
    }
  }

  m(color, opts = {}) {
    if (!opts.surf && this.surf) {
      // leaves on a tree are leaves, not bark
      const c = new THREE.Color(color);
      const surf = this.surf === 'bark' && c.g > c.r * 1.1 && c.g > c.b ? 'leaf' : this.surf;
      opts = { ...opts, surf };
    }
    return this.models.mat(color, opts);
  }

  // Real shadows in the Natural look: everything solid casts and receives.
  castShadows(obj) {
    if (!this.natural) return;
    obj.traverse((o) => {
      if (!o.isMesh || o === this.skyDome) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.some((m) => m.transparent || m.isMeshBasicMaterial)) return;
      o.castShadow = o !== this.groundMesh;
      o.receiveShadow = true;
    });
  }

  // ------------------------------------------------------------------ build

  lights() {
    const p = this.pal;
    this.hemi = new THREE.HemisphereLight(p.hemi[0], p.hemi[1], p.hemi[2]);
    this.root.add(this.hemi);
    this.sun = new THREE.DirectionalLight(p.sun[0], p.sun[1]);
    this.sun.position.set(30, 60, 20);
    this.root.add(this.sun);
    if (this.natural) {
      const sun = this.sun;
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const c = sun.shadow.camera;
      c.left = c.bottom = -30; c.right = c.top = 30; c.near = 1; c.far = 160;
      c.layers.enable(2);
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.04;
      sun.shadow.radius = 3;
      this.root.add(sun.target);
      // night: the moon is low and to one side
      this.sunOffset = this.stage.id === 'night' ? new THREE.Vector3(-40, 45, 30) : this.stage.id === 'savanna' ? new THREE.Vector3(60, 32, 30) : this.stage.id === 'chorus' ? new THREE.Vector3(10, 45, -45) : new THREE.Vector3(26, 60, 18);
    }
  }

  groundY(x, z) { return this.h(x, z); }

  // Where something stands or swims.
  yAt(x, z, layer = 'ground', kind = 'walk') {
    const s = this.stage, g = this.game;
    if (layer === 'canopy') return s.canopyY;
    const gy = this.h(x, z);
    if (s.medium === 'water') return gy + (kind === 'item' ? 0.3 : this.pal.swim) + (s.liftAt ? s.liftAt(g, x, z) : 0);
    if (s.id === 'shore' && g.waterAt(x, z)) return Math.max(gy + 0.2, this.waterY(x, z) - (kind === 'deep' ? 0.6 : 0.12));
    return gy;
  }

  waterY(x, z) {
    if (this.stage.id !== 'shore') return 0;
    if (x > 1 && x < 8 && z < 6 && z > -26) return -1.6 + (this.game.vars.tide || 0) * 1.6;
    return -0.2 + (this.game.vars.tide || 0) * 0.3;
  }

  buildGround() {
    const b = this.stage.bounds;
    const R = b.r !== undefined ? b.r + 30 : Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2 + 40;
    const cx = b.r !== undefined ? 0 : (b.x0 + b.x1) / 2, cz = b.r !== undefined ? 0 : (b.z0 + b.z1) / 2;
    const seg = 110;
    const geo = new THREE.PlaneGeometry(R * 2, R * 2, seg, seg);
    geo.rotateX(-Math.PI / 2);
    geo.translate(cx, 0, cz);
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const c1 = new THREE.Color(this.pal.ground), c2 = new THREE.Color(this.pal.ground2), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      let y = this.h(x, z);
      // the land rises beyond the edge of play, so the world has walls
      const out = b.r !== undefined ? Math.hypot(x, z) - b.r : Math.max(b.x0 - x, x - b.x1, b.z0 - z, z - b.z1);
      if (out > 0) y += out * out * 0.04 + out * 0.4;
      pos.setY(i, y);
      c.copy(c1).lerp(c2, fbm(x * 0.07 + 3, z * 0.07, 3));
      if (this.stage.id === 'shore' && z > 6) c.lerp(new THREE.Color(0xd8c898), 0.6);
      if (this.stage.id === 'shore' && ((x > 1 && x < 8 && z < 6 && z > -26) || Math.hypot(x - 4.5, z + 29) < 4.4)) c.lerp(new THREE.Color(0x5a4a34), 0.6);
      if (this.natural) {
        // patches: weed, bare earth, damp: blended in where noise is high
        this.skin.patches.forEach(([col, f, th], k) => {
          const n = fbm(x * f + k * 11.3, z * f - k * 7.1, 3);
          c.lerp(_pc.set(col), Math.max(0, Math.min(1, (n - th) * 6)) * 0.75);
        });
      }
      cols.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    const mat = this.toon.make({ color: 0xffffff, vertexColors: true, surf: this.skin?.ground || 'mottle' });
    noGlow(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    this.groundMesh = mesh;
    this.root.add(mesh);
  }

  buildStatic() {
    const B = new Builder({ inkColor: this.pal.ink, inkOpacity: this.natural ? 0.4 : 1 });
    const r = this.rand;
    for (const o of this.game.obstacles) {
      const y0 = o.layer === 'canopy' ? this.stage.canopyY : this.h(o.x, o.z);
      const k = o.kind;
      this.surf = SCENE_SURF[k] || (/tree|trunk|log/.test(k) ? 'bark' : 'rock');
      if (k === 'diatom') {
        B.cyl(o.r, o.r, 1.2, 18, this.m(0xe8f0e0), o.x, y0 + 0.9, o.z, {});
        B.cyl(o.r * 0.82, o.r * 0.82, 1.24, 18, this.m(0xc8dcc8), o.x, y0 + 0.92, o.z, { ink: false });
        for (let i = 0; i < 6; i++) B.box(o.r * 1.6, 0.03, 0.08, this.m(0xa8c0a8), o.x, y0 + 1.555, o.z, { rotY: (i / 6) * Math.PI, ink: false });
      } else if (k === 'bubble') {
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(o.r, 20, 14), this.m(0xeafff8, { opacity: 0.35 }));
        mesh.position.set(o.x, y0 + o.r + 0.4, o.z);
        mesh.layers.set(2);
        this.root.add(mesh);
      } else if (k === 'reef') {
        // a reef wall: coral blocks of many colours, heaped
        const cols = [0xe86a6a, 0xf0a050, 0xd070c0, 0xe8d070, 0x70c0a0];
        const nx = Math.max(1, Math.round(o.w / 2.4)), nz = Math.max(1, Math.round(o.d / 2.4));
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
          const x = o.x - o.w / 2 + (i + 0.5) * (o.w / nx), z = o.z - o.d / 2 + (j + 0.5) * (o.d / nz);
          const hh = 3.5 + r.range(0, 2.5);
          B.box(o.w / nx * 1.05, hh, o.d / nz * 1.05, this.m(cols[(i + j) % cols.length]), x, this.h(x, z) + hh / 2, z, { rotY: r.range(-0.1, 0.1) });
          if (r.chance(0.5)) B.cyl(0.2, 0.35, 1.6, 6, this.m(cols[(i + j + 2) % cols.length]), x + r.range(-0.6, 0.6), this.h(x, z) + hh + 0.6, z, {});
        }
      } else if (k === 'coral') {
        const col = [0xe86a8a, 0xf09a50, 0xb070e0, 0x60c8b0][Math.floor(r.next() * 4)];
        B.cyl(o.r * 0.6, o.r, 1.2, 9, this.m(col), o.x, y0 + 0.6, o.z, {});
        for (let i = 0; i < 5; i++) {
          const a = r.range(0, Math.PI * 2), d = r.range(0, o.r * 0.6);
          B.cyl(0.12, 0.22, 2.4, 6, this.m(col), o.x + Math.cos(a) * d, y0 + 2, o.z + Math.sin(a) * d, { rotX: r.range(-0.4, 0.4), rotZ: r.range(-0.4, 0.4) });
        }
      } else if (k === 'rock' || k === 'boulder' || k === 'outcrop') {
        const g = new THREE.DodecahedronGeometry(o.r, 0);
        g.scale(1, k === 'outcrop' ? 1.1 : 0.7, 1);
        g.rotateY(r.range(0, 3));
        g.translate(o.x, y0 + o.r * 0.4, o.z);
        B.add(g, this.m(k === 'outcrop' ? 0x8a8a92 : this.stage.id === 'night' ? 0x5a5a6a : 0x9a8a78));
        if (k === 'outcrop') for (let i = 0; i < 6; i++) B.box(0.3, 0.5, 0.2, this.m(0x3a3a44), o.x + r.range(-2, 2), y0 + r.range(0.6, 1.8), o.z + r.range(-2, 2), { rotY: r.range(0, 3), rotZ: r.range(-0.5, 0.5) });
      } else if (k === 'cliff') {
        const hh = this.stage.id === 'savanna' ? 7 : 4.5;
        B.box(o.w, hh, o.d, this.m(this.stage.id === 'savanna' ? 0xa88a68 : 0x8a7a68), o.x, y0 + hh / 2 - 0.5, o.z, { rotY: o.rot || 0 });
        B.box(o.w * 1.08, 0.6, o.d * 1.04, this.m(this.stage.id === 'savanna' ? 0x8a6a48 : 0x6a7a4a), o.x, y0 + hh - 0.4, o.z, { rotY: o.rot || 0 });
      } else if (k === 'hill') {
        const g = new THREE.SphereGeometry(o.r, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
        g.scale(1, 0.7, 1);
        g.translate(o.x, y0 - 1, o.z);
        B.add(g, this.m(0xa88a58));
      } else if (k === 'protree') {
        B.cyl(0.35, 0.6, 6, 7, this.m(0x6a5038), o.x, y0 + 3, o.z, {});
        for (let i = 0; i < 4; i++) B.cyl(0, 1.6 - i * 0.3, 1.6, 7, this.m(0x4a7a3a), o.x, y0 + 4.5 + i * 0.9, o.z, {});
      } else if (k === 'trunk') {
        // cycads and conifers
        B.cyl(0.6, 0.9, 7, 8, this.m(0x4a3a2a), o.x, y0 + 3.5, o.z, {});
        for (let i = 0; i < 7; i++) B.box(0.4, 0.1, 3.2, this.m(0x2a4a2a), o.x, y0 + 7, o.z, { rotY: (i / 7) * Math.PI * 2, rotX: 0.5, matrix: new THREE.Matrix4().makeTranslation(0, 0, 0) });
        B.cyl(0, 2.6, 5, 8, this.m(0x2a4632), o.x, y0 + 9, o.z, {});
      } else if (k === 'log') {
        B.cyl(o.d / 2, o.d / 2, o.w, 10, this.m(0x5a4632), o.x, y0 + o.d / 2, o.z, { rotZ: Math.PI / 2, rotY: o.rot || 0 });
      } else if (k === 'lake') {
        const w = new THREE.Mesh(new THREE.PlaneGeometry(o.w, o.d), this.m(0x2a4a7a, { opacity: 0.85 }));
        w.rotation.x = -Math.PI / 2; w.position.set(o.x, y0 + 0.1, o.z);
        w.layers.set(2);
        this.root.add(w);
      } else if (k === 'river') {
        const w = new THREE.Mesh(new THREE.PlaneGeometry(o.w, o.d), this.m(0x4a8aa8, { opacity: 0.85 }));
        w.rotation.x = -Math.PI / 2; w.position.set(o.x, y0 + 0.15, o.z);
        w.layers.set(2);
        this.root.add(w);
      } else if (k === 'bigtree' || k === 'grovetree') {
        const big = k === 'bigtree', hh = big ? this.stage.canopyY + 4 : 11;
        B.cyl(o.r * 0.7, o.r * 1.1, hh, 10, this.m(0x5a4430), o.x, y0 + hh / 2, o.z, {});
        for (let i = 0; i < 4; i++) B.cyl(0.15, 0.4, 2.2, 5, this.m(0x5a4430), o.x + Math.cos(i * 1.6) * o.r, y0 + 0.5, o.z + Math.sin(i * 1.6) * o.r, { rotX: Math.sin(i * 1.6) * 0.8, rotZ: -Math.cos(i * 1.6) * 0.8 });
        if (!big) for (let i = 0; i < 4; i++) {
          const g = new THREE.IcosahedronGeometry(2.6 + r.range(0, 1), 0);
          g.translate(o.x + r.range(-2, 2), y0 + hh + r.range(-1, 1.5), o.z + r.range(-2, 2));
          B.add(g, this.m(0x4a7a34));
        }
      } else if (k === 'acacia') {
        B.cyl(0.3, 0.45, 4, 7, this.m(0x6a5038), o.x, y0 + 2, o.z, { rotZ: 0.1 });
        const g = new THREE.CylinderGeometry(3.4, 2.4, 0.9, 10);
        g.translate(o.x + 0.4, y0 + 4.4, o.z);
        B.add(g, this.m(0x6a8a3a));
      } else if (k === 'burning') {
        B.cyl(0.6, 0.9, 6, 8, this.m(0x2a1a14), o.x, y0 + 3, o.z, {});
        for (let i = 0; i < 3; i++) B.cyl(0.15, 0.3, 3, 6, this.m(0x2a1a14), o.x + (i - 1) * 0.8, y0 + 5.5, o.z, { rotZ: (i - 1) * 0.7 });
      } else if (k === 'tower') this.tower(B, o.x, o.z, o.w, o.d, o.h);
      else if (k === 'stall') {
        const neon = this.neon(r.int(0, NEON.length - 1));
        B.box(o.w, 1.0, o.d, this.m(0x4a4656), o.x, y0 + 0.5, o.z, {});
        for (const x of [-1, 1]) B.cyl(0.06, 0.06, 2.6, 5, this.m(0x3a3a48), o.x + x * o.w * 0.46, y0 + 1.3, o.z, {});
        B.box(o.w * 1.15, 0.12, o.d * 1.5, this.m(r.pick([0x8a3a5a, 0x3a6a8a, 0x8a6a3a])), o.x, y0 + 2.6, o.z, { rotX: 0.14 });
        B.box(o.w * 0.9, 0.12, 0.08, neon, o.x, y0 + 2.35, o.z + o.d * 0.72, { ink: false });
        for (let i = 0; i < 5; i++) B.box(0.3, 0.25, 0.3, this.m(r.pick([0xb8c4d0, 0x6a7488, 0xc08a4a])), o.x + (i - 2) * o.w * 0.18, y0 + 1.12, o.z + r.range(-0.3, 0.3), { rotY: r.range(0, 3) });
      } else if (k === 'crate') {
        B.box(o.w, 1.3, o.d, this.m(0x5a6070), o.x, y0 + 0.65, o.z, { rotY: o.rot || 0 });
        B.box(o.w * 1.02, 0.14, o.d * 1.02, this.m(0xc08a3a), o.x, y0 + 1.0, o.z, { rotY: o.rot || 0 });
      } else if (k === 'furnace') {
        B.cyl(o.r * 0.7, o.r, 7, 12, this.m(0x4a4250), o.x, y0 + 3.5, o.z, {});
        B.cyl(o.r * 0.9, o.r * 0.95, 0.5, 12, this.m(0xff8a3a, { emissive: 0xff6a1a, ei: 1.6, glow: true }), o.x, y0 + 1.6, o.z, { ink: false });
        B.cyl(o.r * 0.6, o.r * 0.7, 0.5, 12, this.m(0xff8a3a, { emissive: 0xff6a1a, ei: 1.6, glow: true }), o.x, y0 + 7.1, o.z, { ink: false });
      } else if (k === 'mast') {
        B.cyl(0.25, o.r, 26, 6, this.m(0x5a6478), o.x, y0 + 13, o.z, {});
        for (let i = 1; i < 6; i++) B.box(3.4 - i * 0.45, 0.16, 0.16, this.m(0x7a8498), o.x, y0 + i * 4, o.z, { rotY: i * 0.7 });
        for (let i = 1; i < 4; i++) B.cyl(0.5, 0.5, 0.2, 10, this.neon(1), o.x, y0 + i * 6.5, o.z, { ink: false });
      } else if (k === 'bulkhead') {
        // a slab of firewall, with the light showing at its seams
        const edge = this.m(0xff7a5a, { emissive: 0xff5a3a, ei: 1.1, glow: true });
        B.box(o.w, 4.2, o.d, this.m(0x24506e), o.x, y0 + 2.1, o.z, {});
        for (const y of [0.5, 4.22]) for (const s of [-1, 1]) B.box(o.w, 0.09, 0.06, edge, o.x, y0 + y, o.z + s * (o.d / 2 + 0.02), { ink: false });
        for (let x = -o.w / 2 + 2; x < o.w / 2; x += 3) for (const s of [-1, 1]) B.box(1.6, 1.8, 0.1, this.m(0x2e6484), o.x + x, y0 + 2.3, o.z + s * (o.d / 2 + 0.03), {});
      } else if (k === 'firewall') {
        // a gate: up when it's shut, sunk into the floor when it's open
        const G = new THREE.Group();
        const pane = new THREE.Mesh(new THREE.BoxGeometry(o.w, 4, 0.3), this.m(0xff8a6a, { opacity: 0.5, emissive: 0xff5a3a, ei: 0.8, glow: true }));
        pane.position.y = 2;
        G.add(pane);
        for (let i = 0; i < 4; i++) { const bar = new THREE.Mesh(new THREE.BoxGeometry(o.w, 0.1, 0.4), this.m(0xffb09a, { emissive: 0xff6a4a, ei: 1.4, glow: true })); bar.position.y = 0.6 + i * 1.05; G.add(bar); }
        G.traverse((m) => m.layers.set(2));
        G.position.set(o.x, y0, o.z);
        this.root.add(G);
        (this.gates ||= []).push({ o, G, up: 1 });
        // a sill that stays: where the gate is, even when it's down
        B.box(o.w, 0.08, o.d, this.m(0x8ae8ff, { emissive: 0x4ac8ff, ei: 0.7, glow: true }), o.x, y0 + 0.04, o.z, { ink: false });
      } else if (k === 'pillar') {
        const hh = r.range(4, 9);
        B.cyl(o.r * 0.85, o.r, hh, 6, this.m(0x2a5a7a), o.x, y0 + hh / 2, o.z, {});
        for (let y = 1; y < hh; y += 1.6) B.cyl(o.r * 0.98, o.r * 0.98, 0.1, 6, this.m(0x8af0ff, { emissive: 0x5ad8ff, ei: 1.0, glow: true }), o.x, y0 + y, o.z, { ink: false });
      } else if (k === 'mirrorwall') {
        B.box(o.w, 4.6, o.d * 0.5, this.m(0xf0d8a8, { emissive: 0xc09a60, ei: 0.25 }), o.x, y0 + 2.2, o.z, { rotY: o.rot || 0 });
        B.box(o.w * 1.05, 0.25, o.d * 0.9, this.m(0x8a6a4a), o.x, y0 + 4.55, o.z, { rotY: o.rot || 0 });
        B.box(o.w * 1.05, 0.5, o.d, this.m(0x8a6a4a), o.x, y0 + 0.1, o.z, { rotY: o.rot || 0 });
      } else if (k === 'monolith') {
        const hh = r.range(5, 11);
        B.cyl(o.r * 0.5, o.r, hh, 4, this.m(0x5a4a80), o.x, y0 + hh / 2 - 0.3, o.z, { rotY: r.range(0, 3), rotZ: r.range(-0.12, 0.12) });
      } else if (k === 'spire') {
        const hh = 3 + o.size * 2.4;
        B.cyl(0.1, o.r, hh, 8, this.m(0xe8d8f8), o.x, y0 + hh / 2, o.z, {});
        for (let i = 0; i < o.size; i++) B.cyl(o.r * (1.25 - i * 0.2), o.r * (1.35 - i * 0.2), 0.3, 8, this.m(0xb09ad0), o.x, y0 + 0.5 + i * 1.5, o.z, {});
      }
    }
    this.surf = 'bark';
    // canopy: branches and leafy platforms
    if (this.stage.canopyY) {
      const Y = this.stage.canopyY;
      for (const p of this.game.platforms) {
        if (p.a) {
          const dx = p.b[0] - p.a[0], dz = p.b[1] - p.a[1], L = Math.hypot(dx, dz);
          const g = new THREE.CylinderGeometry(0.45, 0.55, L, 8);
          g.rotateZ(Math.PI / 2);
          g.rotateY(-Math.atan2(dz, dx));
          g.translate((p.a[0] + p.b[0]) / 2, Y - 0.45, (p.a[1] + p.b[1]) / 2);
          B.add(g, this.m(0x6a4c34));
          for (let t = 0.15; t < 0.9; t += 0.18) {
            const leaf = new THREE.IcosahedronGeometry(0.9, 0);
            leaf.translate(p.a[0] + dx * t + r.range(-1, 1), Y - 0.9, p.a[1] + dz * t + r.range(-1, 1));
            B.add(leaf, this.m(0x5a8a3a));
          }
        } else {
          B.cyl(p.r, p.r * 0.92, 0.5, 16, this.m(0x7a5a3a), p.x, Y - 0.25, p.z, {});
          const n = Math.round(p.r * 2.5);
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2;
            const leaf = new THREE.IcosahedronGeometry(0.8 + r.range(0, 0.4), 0);
            leaf.translate(p.x + Math.cos(a) * (p.r + 0.5), Y - 0.9 + r.range(-0.3, 0.2), p.z + Math.sin(a) * (p.r + 0.5));
            B.add(leaf, this.m(r.chance(0.5) ? 0x5a9a3a : 0x4a8a34));
          }
          for (let i = 0; i < 3; i++) {
            const leaf = new THREE.IcosahedronGeometry(2.4, 0);
            leaf.translate(p.x + r.range(-2.5, 2.5), Y + 7.5 + r.range(0, 1.5), p.z + r.range(-2.5, 2.5));
            B.add(leaf, this.m(0x4a8a34));
          }
        }
      }
    }
    B.finish(this.root);
    this.surf = null;
  }

  neon(i) { return this.m(NEON[i % NEON.length], { emissive: NEON[i % NEON.length], ei: 1.3, glow: true }); }

  // A city block: storeys of lit strips, a sign or two, and clutter on the roof.
  tower(B, x, z, w, d, h, far = false) {
    const r = this.rand;
    B.box(w, h, d, this.m(r.pick([0x3c3c54, 0x46405a, 0x34445a])), x, h / 2, z, {});
    B.box(w * 1.04, 0.5, d * 1.04, this.m(0x2a2a3c), x, h, z, {});
    const lit = this.m(0xffe0a0, { emissive: 0xffc870, ei: 0.8, glow: true });
    for (let y = 2.6; y < h - 1; y += 2.4) {
      for (const [sx, sz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        if (!r.chance(far ? 0.35 : 0.7)) continue;
        const L = (sx ? d : w) * r.range(0.25, 0.8), off = ((sx ? d : w) - L) * r.range(-0.4, 0.4);
        B.box(sx ? 0.08 : L, far ? 0.7 : 0.45, sz ? 0.08 : L, r.chance(0.75) ? lit : this.neon(r.int(0, 3)), x + sx * (w / 2 + 0.03) + (sz ? off : 0), y, z + sz * (d / 2 + 0.03) + (sx ? off : 0), { ink: false });
      }
    }
    if (far) return;
    // a sign down one corner, over the street
    const s = r.sign(), t = r.sign();
    B.box(0.2, 4, 1.1, this.m(0x22222e), x + s * (w / 2 + 0.12), 5.2, z + t * d * 0.3, {});
    B.box(0.12, 3.6, 0.8, this.neon(r.int(0, 3)), x + s * (w / 2 + 0.22), 5.2, z + t * d * 0.3, { ink: false });
    B.box(2, 1.2, 2, this.m(0x4a4a60), x + r.range(-2, 2), h + 0.8, z + r.range(-2, 2), {});
  }

  // Cover you can see through and that may drift: a cloud of small shapes kept
  // together as one mesh, so it can follow its zone about (see animateScenery).
  cloud(zn) {
    const r = this.rand, R = zn.r;
    const { color, ei, opacity, n, top } = {
      steam: { color: 0xd8d4ec, ei: 0.12, opacity: 0.3, n: 30, top: 2.6 },
      static: { color: 0x9af4ff, ei: 0.5, opacity: 0.45, n: 110, top: 2.4 },
      dust: { color: 0xffd8a0, ei: 0.35, opacity: 0.28, n: 46, top: 2.4 },
    }[zn.look];
    const parts = [];
    for (let i = 0; i < n; i++) {
      const a = r.range(0, Math.PI * 2), d = Math.sqrt(r.next()) * R, y = r.range(0.1, top);
      const g = zn.look === 'static' ? new THREE.BoxGeometry(r.range(0.1, 0.5), r.range(0.06, 0.2), r.range(0.1, 0.5)) : new THREE.IcosahedronGeometry(r.range(0.35, zn.look === 'steam' ? 1.1 : 0.8), 1);
      g.translate(Math.cos(a) * d, y, Math.sin(a) * d);
      parts.push(g);
    }
    const mesh = new THREE.Mesh(mergeAll(parts), this.m(color, { opacity, emissive: color, ei }));
    mesh.layers.set(2);
    this.root.add(mesh);
    (this.clouds ||= []).push({ zn, mesh });
  }

  // A material that sways in the current or the wind; drawn without outlines.
  swayMat(color, amount = 0.25) {
    const key = `${color}|${amount}`;
    if (this.mats.has(key)) return this.mats.get(key);
    const m = this.toon.make({ color, side: THREE.DoubleSide, surf: this.stage.id === 'savanna' || this.stage.id === 'canopy' && color > 0xa00000 ? 'grass' : 'leaf' });
    noGlow(m);
    const prev = m.onBeforeCompile;
    const time = this.time;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      sh.uniforms.uTime = time;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        float swayH = max(0.0, position.y - ${(-5).toFixed(1)});
        float swayK = ${amount.toFixed(3)} * swayH * swayH * 0.05;
        transformed.x += sin(uTime * 1.3 + position.x * 0.35 + position.z * 0.2) * swayK;
        transformed.z += cos(uTime * 1.1 + position.z * 0.3) * swayK * 0.6;`);
    };
    m.customProgramCacheKey = () => `sway-${amount}`;
    this.mats.set(key, m);
    return m;
  }

  buildCover() {
    const r = this.rand;
    const lists = new Map();
    const add = (mat, g) => { if (!lists.has(mat)) lists.set(mat, []); lists.get(mat).push(g); };
    for (const zn of this.game.zones) {
      if (zn.kind !== 'cover' && !zn.look) continue;
      const look = zn.look;
      if (['steam', 'static', 'dust'].includes(look)) { this.cloud(zn); continue; }
      const area = Math.PI * (zn.r || 3) ** 2;
      const y0 = (x, z) => (zn.layer === 'canopy' ? this.stage.canopyY : this.h(x, z));
      const spot = () => { const a = r.range(0, Math.PI * 2), d = Math.sqrt(r.next()) * (zn.r || 3); return [zn.x + Math.cos(a) * d, zn.z + Math.sin(a) * d]; };
      if (look === 'kelp') {
        for (let i = 0; i < area * 0.9; i++) {
          const [x, z] = spot(); const hh = r.range(5, 9);
          const g = new THREE.PlaneGeometry(0.5, hh, 1, 6); g.translate(0, hh / 2, 0); g.rotateY(r.range(0, 3)); g.translate(x, y0(x, z), z);
          add(this.swayMat(r.chance(0.5) ? 0x5a8a2a : 0x7a9a30, 0.6), g);
        }
      } else if (look === 'weed') {
        for (let i = 0; i < area * 1.4; i++) {
          const [x, z] = spot(); const hh = r.range(1.6, 2.6);
          const g = new THREE.PlaneGeometry(0.3, hh, 1, 3); g.translate(0, hh / 2, 0); g.rotateY(r.range(0, 3)); g.translate(x, y0(x, z) - 0.4, z);
          add(this.swayMat(0x4a8a4a, 0.8), g);
        }
      } else if (look === 'fern') {
        for (let i = 0; i < area * 0.45; i++) {
          const [x, z] = spot();
          for (let k = 0; k < 5; k++) {
            const g = new THREE.PlaneGeometry(0.5, 1.9, 1, 3); g.translate(0, 0.95, 0); g.rotateX(-0.7); g.rotateY((k / 5) * Math.PI * 2 + r.range(0, 1)); g.translate(x, y0(x, z), z);
            add(this.swayMat(this.stage.id === 'night' ? 0x2a6a4a : 0x4a8a3a, 0.4), g);
          }
        }
      } else if (look === 'grass') {
        for (let i = 0; i < area * 1.3; i++) {
          const [x, z] = spot(); const hh = r.range(1.4, 2.1);
          const g = new THREE.PlaneGeometry(0.35, hh, 1, 3); g.translate(0, hh / 2, 0); g.rotateY(r.range(0, 3)); g.rotateZ(r.range(-0.15, 0.15)); g.translate(x, y0(x, z), z);
          add(this.swayMat(r.chance(0.6) ? 0xd8b860 : 0xc0a048, 0.5), g);
        }
      } else if (look === 'silt') {
        for (let i = 0; i < area * 0.18; i++) {
          const [x, z] = spot();
          const g = new THREE.IcosahedronGeometry(r.range(0.5, 1.1), 1); g.scale(1, 0.5, 1); g.translate(x, y0(x, z) + 0.2, z);
          add(this.swayMat(0xa8a070, 0.05), g);
        }
      }
    }
    for (const [mat, gs] of lists) {
      const merged = mergeAll(gs);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.layers.set(2);
      mesh.frustumCulled = false;
      this.root.add(mesh);
    }
  }

  buildWater() {
    const s = this.stage, p = this.pal;
    if (s.medium === 'water') {
      // the surface overhead, seen from beneath
      const b = s.bounds, R = b.r !== undefined ? b.r * 2.2 : 120;
      const surf = new THREE.Mesh(new THREE.PlaneGeometry(R * 2, R * 2), this.m(p.water, { opacity: 0.55, side: THREE.DoubleSide, emissive: p.water, ei: 0.25 }));
      surf.rotation.x = Math.PI / 2; surf.position.y = p.surface;
      surf.layers.set(2);
      this.root.add(surf);
      // shafts of sunlight
      const shaft = this.m(0xffffff, { opacity: 0.07, side: THREE.DoubleSide });
      for (let i = 0; i < 12; i++) {
        const sm = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 3, p.surface + 2, 8, 1, true), shaft);
        sm.position.set(this.rand.range(-28, 28), p.surface / 2, this.rand.range(-28, 28));
        sm.rotation.z = 0.25;
        sm.layers.set(2);
        this.root.add(sm);
      }
      // drifting specks
      this.addSpecks(500, b.r !== undefined ? b.r : 36, 0.5, p.surface, 0xffffff, 0.12);
      return;
    }
    if (s.id === 'shore') {
      const wm = this.m(p.water, { opacity: 0.5, emissive: 0x1a5a6a, ei: 0.15 });
      const sea = new THREE.Mesh(new THREE.PlaneGeometry(120, 60), wm);
      sea.rotation.x = -Math.PI / 2; sea.position.set(0, -0.2, 36);
      sea.layers.set(2);
      this.root.add(sea);
      this.sea = sea;
      const chan = new THREE.Mesh(new THREE.PlaneGeometry(7, 32), wm);
      chan.rotation.x = -Math.PI / 2; chan.position.set(4.5, -1.6, -10);
      chan.layers.set(2);
      this.root.add(chan);
      this.channel = chan;
      const spring = new THREE.Mesh(new THREE.CircleGeometry(4.4, 24), this.m(0x5ab8c8, { opacity: 0.8 }));
      spring.rotation.x = -Math.PI / 2; spring.position.set(4.5, -0.25, -29);
      spring.layers.set(2);
      this.root.add(spring);
      const river = new THREE.Mesh(new THREE.PlaneGeometry(9, 52), wm);
      river.rotation.x = -Math.PI / 2; river.position.set(-35.5, -0.2, -14);
      river.layers.set(2);
      this.root.add(river);
    }
  }

  addSpecks(n, R, y0, y1, color, size) {
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) pos.set([this.rand.range(-R, R), this.rand.range(y0, y1), this.rand.range(-R, R)], i * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, noGlow(new THREE.PointsMaterial({ color, size, transparent: true, opacity: 0.7, depthWrite: false })));
    pts.layers.set(2);
    this.root.add(pts);
    this.specks = pts;
    return pts;
  }

  // Per-stage set dressing that nothing collides with.
  dress() {
    const s = this.stage, B = new Builder({ inkColor: this.pal.ink, inkOpacity: this.natural ? 0.4 : 1 }), r = this.rand;
    if (s.id === 'pool') {
      // the inside of the droplet
      const dome = new THREE.Mesh(new THREE.SphereGeometry(46, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), this.m(0xb8f0d8, { opacity: 0.35, side: THREE.BackSide }));
      dome.position.y = -6;
      dome.layers.set(2);
      this.root.add(dome);
      // the vent: a dark chimney at the north rim
      B.cyl(1.4, 3, 5, 10, this.m(0x4a3a3a), 0, this.h(0, -33) + 2, -34, {});
      // the bloom: green threads, swaying, without outlines
      const threads = [];
      for (let i = 0; i < 70; i++) {
        const a = r.range(0, Math.PI * 2), d = Math.sqrt(r.next()) * 6.5, hh = r.range(1.5, 3.5);
        const g = new THREE.CylinderGeometry(0.05, 0.09, hh, 5);
        g.translate(0, hh / 2, 0); g.rotateX(r.range(-0.5, 0.5)); g.rotateZ(r.range(-0.5, 0.5));
        g.translate(21 + Math.cos(a) * d, this.h(21 + Math.cos(a) * d, Math.sin(a) * d) - 0.2, Math.sin(a) * d);
        threads.push(g);
      }
      const tm = new THREE.Mesh(mergeAll(threads), this.swayMat(0x7ad86a, 0.5));
      tm.layers.set(2); tm.frustumCulled = false;
      this.root.add(tm);
      this.bloomGlow = new THREE.Mesh(new THREE.SphereGeometry(7, 24, 12), this.m(0x8aff8a, { opacity: 0.12, emissive: 0x6aff6a, ei: 0.4 }));
      this.bloomGlow.position.set(21, 1.5, 0);
      this.bloomGlow.scale.y = 0.45;
      this.bloomGlow.layers.set(2);
      this.root.add(this.bloomGlow);
      this.addCurrent(0, -25, 5, [0, -1]);
      this.addCurrent(14, -4, 4, [0, 1], 14);
    } else if (s.id === 'reef') {
      for (let i = 0; i < 60; i++) {
        const x = r.range(-34, 34), z = r.range(-34, 34);
        if (this.game.solidAt(x, z, 'ground', 1)) continue;
        B.cyl(0.04, 0.14, r.range(0.3, 0.8), 5, this.m(r.chance(0.5) ? 0xf0e0c0 : 0xd8a070), x, this.h(x, z) + 0.2, z, { ink: false });
      }
      // the vent
      B.cyl(0.5, 1.4, 1.6, 9, this.m(0x5a5048), 26, this.h(26, 15) + 0.6, 15, {});
      this.bubbles = this.makeBubbles(26, this.h(26, 15) + 1.2, 15);
    } else if (s.id === 'shore') {
      // distant bare hills inland
      for (let i = 0; i < 9; i++) {
        const g = new THREE.SphereGeometry(r.range(14, 24), 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
        g.scale(1, 0.5, 1);
        g.translate(-80 + i * 20, 0, -75 - r.range(0, 15));
        B.add(g, this.m(i % 2 ? 0x8a9a5a : 0x9a8a5a), { ink: false });
      }
      for (let i = 0; i < 60; i++) {
        const x = r.range(-38, 38), z = r.range(-34, 4);
        if (this.game.solidAt(x, z, 'ground', 1) || (x > 0 && x < 9)) continue;
        B.cyl(0.03, 0.06, r.range(0.4, 0.9), 4, this.m(0x5a8a3a), x, this.h(x, z) + 0.3, z, { ink: false });
      }
    } else if (s.id === 'night') {
      this.addStars();
      const moon = new THREE.Mesh(new THREE.SphereGeometry(6, 20, 14), this.m(0xf0f0ff, { emissive: 0xd8e0ff, ei: 0.9, glow: true }));
      moon.position.set(-80, 70, 60);
      this.root.add(moon);
      this.meteor = new THREE.Group();
      const head = new THREE.Mesh(new THREE.SphereGeometry(2, 16, 10), this.m(0xfff0d0, { emissive: 0xffd8a0, ei: 2, glow: true }));
      const tail = new THREE.Mesh(new THREE.ConeGeometry(1.8, 14, 12, 1, true), this.m(0xffc080, { emissive: 0xff9a50, ei: 1.4, opacity: 0.6, glow: true }));
      tail.rotation.z = -Math.PI / 2 - 0.4; tail.position.set(7, 3, 0);
      this.meteor.add(head, tail);
      this.meteor.position.set(30, 90, -120);
      this.root.add(this.meteor);
      this.fireflies = this.addSpecks(160, 38, 0.5, 4, 0xd8ff8a, 0.18);
      this.fireflies.material.opacity = 0.9;
    } else if (s.id === 'canopy') {
      // open grass beyond the forest edge
      for (let i = 0; i < 120; i++) {
        const x = r.range(-40, 40), z = r.range(-40, -33);
        B.cyl(0.02, 0.08, r.range(0.8, 1.6), 4, this.m(0xc8b060), x, this.h(x, z) + 0.5, z, { ink: false });
      }
      this.addSpecks(200, 38, 2, 14, 0xfff8c0, 0.12);
    } else if (s.id === 'savanna') {
      this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(200, 24, 12), noGlow(new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, side: THREE.BackSide, fog: false })));
      this.skyColors();
      this.root.add(this.skyDome);
      const sunM = new THREE.Mesh(new THREE.SphereGeometry(9, 20, 12), this.m(0xffd0a0, { emissive: 0xffa060, ei: 1.6, glow: true }));
      sunM.position.set(120, 30, 60);
      this.sunDisk = sunM;
      this.root.add(sunM);
      // the fire on the lightning tree, and the hearth
      this.flames = [];
      const tree = this.game.obstacles.find((o) => o.kind === 'burning');
      for (let i = 0; i < 6; i++) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.8, 7), this.m(0xffa040, { emissive: 0xff7020, ei: 2, glow: true }));
        f.position.set(tree.x + r.range(-1.2, 1.2), this.h(tree.x, tree.z) + 5 + r.range(-1, 1.5), tree.z + r.range(-1, 1));
        this.root.add(f); this.flames.push(f);
      }
      this.fireLight = new THREE.PointLight(0xff8a40, 30, 24, 1.6);
      this.fireLight.position.set(tree.x, this.h(tree.x, tree.z) + 5, tree.z);
      this.root.add(this.fireLight);
      // ochre clay, burnt ground
      const clay = new THREE.Mesh(new THREE.CircleGeometry(3, 16), this.m(0xa04a2a));
      clay.rotation.x = -Math.PI / 2; clay.position.set(-16, this.h(-16, 37) + 0.05, 37);
      clay.layers.set(2); this.root.add(clay);
      const burnt = new THREE.Mesh(new THREE.CircleGeometry(6, 16), this.m(0x2a2220));
      burnt.rotation.x = -Math.PI / 2; burnt.position.set(29, this.h(29, -6) + 0.05, -6);
      burnt.layers.set(2); this.root.add(burnt);
      this.addSpecks(160, 44, 0.5, 6, 0xffe8b0, 0.1);
    } else if (s.id === 'city') {
      // the rest of the city, going on for ever
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * Math.PI * 2, R = r.range(58, 70);
        this.tower(B, Math.cos(a) * R, Math.sin(a) * R, r.range(8, 13), r.range(8, 13), r.range(24, 46), true);
      }
      // puddles, with the signs in them
      for (let i = 0; i < 26; i++) {
        const x = r.range(-40, 40), z = r.range(-40, 40);
        if (this.game.solidAt(x, z, 'ground', 1.4)) continue;
        const p = new THREE.Mesh(new THREE.CircleGeometry(r.range(0.7, 1.6), 14), this.m(NEON[i % NEON.length], { opacity: 0.22, emissive: NEON[i % NEON.length], ei: 0.3 }));
        p.rotation.x = -Math.PI / 2; p.position.set(x, 0.03, z); p.scale.y = r.range(0.5, 1);
        p.layers.set(2);
        this.root.add(p);
      }
      this.rain = this.makeRain(900, 46, 14);
    } else if (s.id === 'lattice') {
      const grid = new THREE.GridHelper(72, 36, 0x8af0ff, 0x3a9ad0);
      Object.assign(grid.material, { transparent: true, opacity: 0.4, depthWrite: false });
      noGlow(grid.material);
      grid.position.y = 0.03;
      grid.layers.set(2);
      this.root.add(grid);
      // other people's thoughts, hanging in the dark
      for (let i = 0; i < 60; i++) {
        const a = r.range(0, Math.PI * 2), R = r.range(20, 70), k = r.range(0.6, 3.2);
        B.box(k, k, k, i % 4 ? this.m(0x2a6a92) : this.m(0x8af0ff, { emissive: 0x5ad8ff, ei: 0.9, glow: true }), Math.cos(a) * R, r.range(13, 34), Math.sin(a) * R, { rotY: r.range(0, 3) });
      }
      this.addSpecks(420, 40, 0.4, 14, 0xa0f4ff, 0.13);
    } else if (s.id === 'chorus') {
      this.addStars();
      // the quiet star, low in the north, in its cage of mirrors
      const star = new THREE.Mesh(new THREE.SphereGeometry(17, 28, 18), this.m(0xffe8c0, { emissive: 0xffc070, ei: 1.5, glow: true }));
      star.position.set(0, 34, -125);
      star.material.fog = false;
      this.root.add(star);
      this.hoops = [24, 30, 37].map((R, i) => {
        const h = new THREE.Mesh(new THREE.TorusGeometry(R, 0.5, 6, 60), this.m(0x9a7aa8, { emissive: 0x7a5a50, ei: 0.4 }));
        h.position.copy(star.position);
        h.rotation.set(1.2 + i * 0.35, i * 0.8, 0);
        this.root.add(h);
        return h;
      });
      // the others: enormous, unhurried, and all facing the middle
      this.choir = Array.from({ length: 9 }, (_, i) => {
        const a = (i / 9) * Math.PI * 2 + 0.35, R = 58 + (i % 3) * 7;
        const col = [0xffb0d8, 0x8ad8ff, 0xffe08a, 0xb0ff9a, 0xc8a0ff][i % 5];
        const G = new THREE.Group();
        const glass = new THREE.Mesh(i % 2 ? new THREE.IcosahedronGeometry(4.6, 0) : new THREE.OctahedronGeometry(5, 0), this.m(col, { opacity: 0.4, emissive: col, ei: 0.5 }));
        const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 1), this.m(col, { emissive: col, ei: 1.5, glow: true }));
        const ring = new THREE.Mesh(new THREE.TorusGeometry(7, 0.16, 6, 48), this.m(col, { emissive: col, ei: 1.0, glow: true }));
        glass.layers.set(2);
        G.add(glass, heart, ring);
        G.position.set(Math.cos(a) * R, 17 + (i % 4) * 3, Math.sin(a) * R);
        G.userData = { y: G.position.y, ring, glass };
        this.root.add(G);
        return G;
      });
      this.addSpecks(300, 40, 0.4, 12, 0xffe8c0, 0.14);
    }
    B.finish(this.root);
  }

  skyColors() {
    const d = this.game.vars.dusk || 0, pal = this.pal;
    const top = new THREE.Color(this.skin?.sky2 ?? 0x6a8ac8).lerp(new THREE.Color(0x1a1a3a), d);
    const hor = new THREE.Color(pal.sky).lerp(new THREE.Color(pal.dusk?.sky ?? pal.sky), d);
    const pos = this.skyDome.geometry.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 200;
      c.copy(hor).lerp(top, Math.max(0, Math.min(1, y * 1.6)));
      cols.set([c.r, c.g, c.b], i * 3);
    }
    this.skyDome.geometry.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }

  addStars() {
    const n = 900, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = this.rand.range(0, Math.PI * 2), e = this.rand.range(0.08, 1.4);
      pos.set([Math.cos(a) * Math.cos(e) * 160, Math.sin(e) * 160, Math.sin(a) * Math.cos(e) * 160], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({ color: 0xffffff, size: 0.8, fog: false });
    this.root.add(new THREE.Points(g, m));
  }

  addCurrent(x, z, r, dir, len = 0) {
    const n = 60, pos = new Float32Array(n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, noGlow(new THREE.PointsMaterial({ color: 0xfff8d8, size: 0.25, transparent: true, opacity: 0.8, depthWrite: false })));
    pts.layers.set(2);
    pts.userData = { x, z, r, dir, len: len || r * 2, seeds: Array.from({ length: n }, () => [this.rand.range(-1, 1), this.rand.range(0, 1), this.rand.range(0.5, 2)]) };
    this.root.add(pts);
    (this.currents ||= []).push(pts);
  }

  // Rain: streaks that repeat every `H` units up, so sliding them down and
  // back never shows a seam.
  makeRain(n, R, H) {
    const pos = [];
    for (let i = 0; i < n; i++) {
      const x = this.rand.range(-R, R), y = this.rand.range(0, H), z = this.rand.range(-R, R);
      for (const k of [0, H]) pos.push(x, y + k, z, x + 0.05, y + k + 0.7, z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const rain = new THREE.LineSegments(g, noGlow(new THREE.LineBasicMaterial({ color: 0xa8b8e8, transparent: true, opacity: 0.35, depthWrite: false })));
    rain.layers.set(2);
    rain.frustumCulled = false;
    rain.userData.H = H;
    this.root.add(rain);
    return rain;
  }

  makeBubbles(x, y, z) {
    const n = 40, pos = new Float32Array(n * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(g, noGlow(new THREE.PointsMaterial({ color: 0xe8ffff, size: 0.35, transparent: true, opacity: 0.85, depthWrite: false })));
    pts.layers.set(2);
    pts.userData = { x, y, z, seeds: Array.from({ length: n }, () => [this.rand.range(-0.5, 0.5), this.rand.range(0, 1), this.rand.range(-0.5, 0.5)]) };
    this.root.add(pts);
    return pts;
  }

  // ------------------------------------------------------------------ things

  viewThing(th) {
    (this.viewed ||= new Set()).add(th);
    const v = this.thingMesh(th);
    if (!v) return;
    this.root.add(v);
    this.castShadows(v);
    this.thingViews.set(th, v);
  }

  thingMesh(th) {
    const G = new THREE.Group();
    const add = (geo, color, opts = {}, layer = 0) => { const m = new THREE.Mesh(geo, this.m(color, opts)); m.layers.set(layer); G.add(m); return m; };
    switch (th.look) {
      case 'mote': add(new THREE.IcosahedronGeometry(0.22, 1), 0xfff2a0, { emissive: 0xffe070, ei: 1.2, glow: true }); break;
      case 'grub': add(new THREE.CapsuleGeometry(0.1, 0.25, 4, 6), 0xf0e0c0, {}).rotation.z = Math.PI / 2; break;
      case 'fruit': for (let i = 0; i < 3; i++) add(new THREE.SphereGeometry(0.2, 8, 6), 0xff9a30, { emissive: 0xff7010, ei: 0.35, glow: true }).position.set(Math.sin(i * 2) * 0.2, 0.3 + i * 0.05, Math.cos(i * 2) * 0.2); break;
      case 'nut': add(new THREE.SphereGeometry(0.22, 8, 6), 0x7a5030, {}).position.y = 0.2; break;
      case 'stone': add(new THREE.DodecahedronGeometry(0.28, 0), 0x8a8a90, {}).position.y = 0.2; break;
      case 'stick': add(new THREE.CylinderGeometry(0.045, 0.06, 1.8, 6), 0x8a6a40, {}).rotation.x = Math.PI / 2; break;
      case 'spear': { const s = add(new THREE.CylinderGeometry(0.05, 0.06, 2.2, 6), 0x8a6a40, {}); s.rotation.x = Math.PI / 2; const t = add(new THREE.ConeGeometry(0.1, 0.35, 5), 0x4a4a54, {}); t.rotation.x = -Math.PI / 2; t.position.z = -1.25; break; }
      case 'ember': {
        add(new THREE.CylinderGeometry(0.05, 0.07, 1.2, 6), 0x3a2414, {});
        const tip = add(new THREE.SphereGeometry(0.11, 8, 6), 0xff6a20, { emissive: 0xff4010, ei: 1.6, glow: true }); tip.position.y = 0.6;
        const f = add(new THREE.ConeGeometry(0.2, 0.55, 6), 0xffa040, { emissive: 0xff6010, ei: 2.2, glow: true }); f.position.y = 0.9;
        G.userData.flame = f;
        break;
      }
      case 'ochre': add(new THREE.DodecahedronGeometry(0.25, 0), 0xb04a2a, {}).position.y = 0.2; break;
      case 'charcoal': add(new THREE.CylinderGeometry(0.06, 0.07, 0.6, 6), 0x1a1614, {}).rotation.x = Math.PI / 2; break;
      case 'flint': for (let i = 0; i < 4; i++) add(new THREE.TetrahedronGeometry(0.3), 0x3a3a48, {}).position.set(Math.sin(i * 1.7) * 0.4, 0.2, Math.cos(i * 1.7) * 0.4); break;
      case 'anvil': add(new THREE.CylinderGeometry(0.9, 1.0, 0.45, 9), 0x8a8478, {}).position.y = 0.22; { const nut = add(new THREE.SphereGeometry(0.22, 8, 6), 0x7a5030, {}); nut.position.y = 0.62; G.userData.nut = nut; nut.visible = false; } break;
      case 'hearth': for (let i = 0; i < 8; i++) add(new THREE.DodecahedronGeometry(0.25, 0), 0x6a6460, {}).position.set(Math.cos(i / 8 * 6.28) * 0.8, 0.12, Math.sin(i / 8 * 6.28) * 0.8); break;
      case 'wall': {
        const cv = document?.createElement?.('canvas');
        if (cv) {
          cv.width = 256; cv.height = 128;
          G.userData.canvas = cv;
          const tex = new THREE.CanvasTexture(cv);
          tex.colorSpace = THREE.SRGBColorSpace;
          G.userData.tex = tex;
          const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 3), noGlow(new THREE.MeshBasicMaterial({ map: tex, transparent: true })));
          m.position.set(0, 2, -0.3);
          m.layers.set(2);
          G.add(m);
          this.paintWall(G, 0);
        }
        break;
      }
      case 'vent': break;
      case 'soft': { const m = add(new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0x6a4a2a, {}); m.scale.set(1.2, 0.3, 1.2); break; }
      case 'climb': case 'climbdown': return null;
      case 'hollowlog': { const l = add(new THREE.CylinderGeometry(1.3, 1.3, 5, 12, 1, true), 0x5a4030, { side: THREE.DoubleSide }); l.rotation.z = Math.PI / 2; l.position.y = 1.1; break; }
      case 'burrow': { const h = add(new THREE.CircleGeometry(0.8, 16), 0x0a0806, {}); h.rotation.x = -Math.PI / 2; h.position.y = 0.05; const m = add(new THREE.TorusGeometry(1, 0.35, 6, 14), 0x5a4030, {}); m.rotation.x = Math.PI / 2; break; }
      // ---- the city
      case 'chip': { const c = add(new THREE.BoxGeometry(0.34, 0.08, 0.26), 0x3a8a6a, {}); c.position.y = 0.35; const g = add(new THREE.BoxGeometry(0.16, 0.1, 0.12), 0xffd060, { emissive: 0xffb030, ei: 1.1, glow: true }); g.position.y = 0.37; break; }
      case 'lace': for (let i = 0; i < 3; i++) { const t = add(new THREE.TorusGeometry(0.2 + i * 0.05, 0.02, 5, 20), 0xe8b0ff, { emissive: 0xc070ff, ei: 1.3, glow: true }); t.rotation.set(i * 1.1, i * 0.7, 0); t.position.y = 0.3; } break;
      case 'junction': {
        const m = add(new THREE.BoxGeometry(1.5, 0.12, 1.1), 0x3a3a4a, {}); m.position.y = 0.06;
        for (const x of [-1, 1]) { const w = add(new THREE.CylinderGeometry(0.07, 0.07, 0.6, 6), 0xffa040, {}); w.rotation.z = Math.PI / 2; w.position.set(x * 0.42, 0.18, 0); }
        const spark = add(new THREE.IcosahedronGeometry(0.2, 0), 0x9af0ff, { emissive: 0x5ae0ff, ei: 1.8, glow: true }); spark.position.y = 0.2;
        G.userData.lamp = spark;
        break;
      }
      case 'chair': {
        const seat = add(new THREE.BoxGeometry(1.0, 0.2, 1.1), 0x7a3a4a, {}); seat.position.y = 0.6;
        const back = add(new THREE.BoxGeometry(1.0, 1.5, 0.2), 0x7a3a4a, {}); back.position.set(0, 1.3, -0.6); back.rotation.x = -0.3;
        add(new THREE.CylinderGeometry(0.2, 0.5, 0.6, 8), 0x8a94a4, {}).position.y = 0.3;
        const arm = add(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), 0x8a94a4, {}); arm.position.set(0.8, 1.6, -0.7); arm.rotation.z = 0.25;
        const lamp = add(new THREE.SphereGeometry(0.32, 12, 8), 0xffe8b0, { emissive: 0xffd080, ei: 1.8, glow: true }); lamp.position.set(0.4, 2.8, -0.6);
        G.userData.lamp = lamp;
        break;
      }
      // ---- the lattice
      case 'bit': add(new THREE.BoxGeometry(0.26, 0.26, 0.26), 0x9affb0, { emissive: 0x5aff8a, ei: 1.0, glow: true }); break;
      case 'copy': case 'mirror': case 'lock': {
        if (th.look === 'mirror') {
          const f = add(new THREE.TorusGeometry(1.1, 0.12, 6, 28), 0xd8e8f8, {}); f.position.y = 1.5; f.scale.y = 1.35;
          const p = add(new THREE.CircleGeometry(1.05, 24), 0xc0f4ff, { opacity: 0.55, emissive: 0x8ae8ff, ei: 0.6, side: THREE.DoubleSide }, 2); p.position.y = 1.5; p.scale.y = 1.35;
          break;
        }
        if (th.look === 'lock') {
          add(new THREE.CylinderGeometry(0.9, 1.1, 0.25, 6), 0x2a5a7a, {}).position.y = 0.12;
          const post = add(new THREE.CylinderGeometry(0.16, 0.3, 1.2, 6), 0xd8e8f8, {}); post.position.set(0, 0.8, 0);
          const eye = add(new THREE.IcosahedronGeometry(0.24, 0), 0xffd25a, { emissive: 0xffb030, ei: 1.4, glow: true }); eye.position.y = 1.6;
        }
        // the other you: in your hand, or standing at the lock
        const you = new THREE.Group(), k = th.look === 'lock' ? 1.6 : 0.6, look = { opacity: 0.6, emissive: 0xffc0f0, ei: 0.7 };
        for (const [geo, y] of [[new THREE.SphereGeometry(0.15, 10, 8), 0.95], [new THREE.SphereGeometry(0.2, 10, 8).scale(1, 1.4, 0.7), 0.6], [new THREE.ConeGeometry(0.17, 0.6, 10).rotateX(Math.PI), 0.25]]) {
          const m = new THREE.Mesh(geo, this.m(0xffc0f0, look)); m.position.y = y; you.add(m);
        }
        you.scale.setScalar(k);
        if (th.look === 'lock') { you.position.set(0.9, 0.1, 0.4); G.userData.lamp = you; }
        G.add(you);
        break;
      }
      // ---- the chorus
      case 'note': { const n = add(new THREE.OctahedronGeometry(0.2, 0), 0xffd8f0, { emissive: 0xff9ad8, ei: 1.1, glow: true }); n.scale.y = 1.5; break; }
      case 'spire': {
        const y = 3.6 + th.size * 2.4;
        const lamp = new THREE.Group();
        const star = new THREE.Mesh(new THREE.IcosahedronGeometry(0.35 + th.size * 0.15, 0), this.m(0xfff0c0, { emissive: 0xffd25a, ei: 1.8, glow: true })); star.position.y = y;
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.9, 30, 10, 1, true), this.m(0xffd25a, { opacity: 0.16, emissive: 0xffd25a, ei: 0.6, side: THREE.DoubleSide, glow: true })); beam.position.y = y + 14; beam.layers.set(2);
        lamp.add(star, beam);
        G.add(lamp);
        G.userData.lamp = lamp;
        break;
      }
      case 'heart': {
        // all of them, close to: a ball of lights that never quite holds still
        const n = 90, pts = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.11, 0), this.m(0xffffff, { emissive: 0xffe0b0, ei: 1.4, glow: true }), n);
        pts.frustumCulled = false;
        G.add(pts);
        G.userData.crowd = pts;
        break;
      }
      default: break;
    }
    if (th.kind === 'goal') {
      // where you can evolve: a ring of light in the route's colour
      const route = this.stage.routes[th.route];
      const col = STYLE_COLOR[route.style];
      const R = th.r || Math.min(th.w, th.d) / 2 || 2;
      if (th.w) {
        const strip = add(new THREE.PlaneGeometry(th.w, 0.8), col, { emissive: col, ei: 0.9, opacity: 0.5, glow: true, side: THREE.DoubleSide }, 2);
        strip.rotation.x = -Math.PI / 2; strip.position.z = th.d / 2 - 0.5; strip.position.y = 0.2;
      } else {
        const ring = add(new THREE.TorusGeometry(R, 0.08, 6, 40), col, { emissive: col, ei: 1.2, glow: true }, 2);
        ring.rotation.x = Math.PI / 2; ring.position.y = 0.15;
        G.userData.ring = ring;
        const col2 = add(new THREE.CylinderGeometry(R, R, 6, 24, 1, true), col, { emissive: col, ei: 0.5, opacity: 0.12, side: THREE.DoubleSide, glow: true }, 2);
        col2.position.y = 3;
        G.userData.column = col2;
      }
    }
    G.userData.thing = th;
    return G;
  }

  paintWall(G, stage) {
    const cv = G.userData.canvas; if (!cv) return;
    const x = cv.getContext('2d');
    x.clearRect(0, 0, 256, 128);
    const g = this.game;
    if (g.flags.ochre) {
      x.fillStyle = 'rgba(176,64,40,0.75)';
      for (let i = 0; i < 9; i++) { x.beginPath(); x.ellipse(40 + i * 22, 64 + Math.sin(i) * 20, 14, 9, i, 0, 6.3); x.fill(); }
    }
    if (g.flags.charcoal) {
      x.strokeStyle = 'rgba(20,16,14,0.9)'; x.lineWidth = 3;
      x.beginPath(); x.moveTo(60, 80); x.quadraticCurveTo(90, 40, 130, 70); x.quadraticCurveTo(160, 90, 190, 60); x.stroke();
      x.beginPath(); x.arc(200, 40, 12, 0, 6.3); x.stroke();
      for (let i = 0; i < 4; i++) { x.beginPath(); x.moveTo(80 + i * 25, 82); x.lineTo(76 + i * 25, 104); x.stroke(); }
    }
    if (stage >= 1) {
      // the handprint, stencilled in red
      x.fillStyle = 'rgba(150,40,24,0.55)';
      x.beginPath(); x.arc(128, 70, 34, 0, 6.3); x.fill();
      x.fillStyle = 'rgba(232,212,180,1)';
      x.beginPath(); x.ellipse(128, 78, 13, 16, 0, 0, 6.3); x.fill();
      for (const [dx, len, a] of [[-14, 18, -0.5], [-6, 24, -0.15], [2, 26, 0], [10, 23, 0.15], [17, 17, 0.4]]) {
        x.save(); x.translate(128 + dx, 66); x.rotate(a); x.fillRect(-3, -len, 6, len); x.restore();
      }
    }
    G.userData.tex.needsUpdate = true;
  }

  // ------------------------------------------------------------------ creatures

  viewCritter(c) {
    const [kind, opt] = LOOKS[c.type];
    const m = this.models.build(kind, opt);
    const s = c.def.r * (LOOK_SCALE[c.type] || 1);
    m.scale.setScalar(s);
    m.userData.anim0 = { t: 0, phase: 0 };
    this.root.add(m);
    this.castShadows(m);
    const sh = this.blobShadow(c.def.r);
    this.critterViews.set(c, { m, sh, st: { t: Math.random() * 10 } });
  }

  blobShadow(r) {
    const sh = new THREE.Mesh(this.shadowGeo || (this.shadowGeo = new THREE.CircleGeometry(1, 16)), this.shadowMat || (this.shadowMat = noGlow(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }))));
    sh.rotation.x = -Math.PI / 2;
    sh.scale.setScalar(r * 1.1);
    sh.layers.set(2);
    this.root.add(sh);
    return sh;
  }

  playerLook() {
    const f = this.stage.form, g = this.game;
    if (f === 'finling' && g.flags.jaws) return 'finlingJaws';
    return f;
  }

  syncPlayerModel() {
    const key = this.playerLook();
    if (key === this.playerKey) return;
    if (this.player) { this.root.remove(this.player); }
    const [kind, opt] = LOOKS[key];
    this.player = this.models.build(kind, opt);
    this.root.add(this.player);
    this.castShadows(this.player);
    this.playerKey = key;
    this.pst = { t: 0 };
    if (!this.pshadow) this.pshadow = this.blobShadow(1);
  }

  playerPos() {
    const p = this.game.player;
    return new THREE.Vector3(p.x, this.yAt(p.x, p.z, p.layer) + (p.alt || 0), p.z);
  }

  updateBird(dt) {
    const b = this.game.bird, v = this.birdView, st = this.birdSt;
    if (!b || !v) return;
    const top = this.pal.surface || 10;
    const shown = b.state !== 'away';
    v.visible = shown;
    st.t += dt; st.dt = dt;
    const fold = b.state === 'diving' || b.state === 'rising' ? 1 : 0;
    st.fold += (fold - st.fold) * Math.min(1, dt * 6);
    // how deep the strike reaches: the top of the danger band
    const p = this.game.player;
    const strikeY = this.yAt(b.x, b.z, 'ground') + this.stage.sky.danger - 0.2;
    const airY = top + 5 + Math.sin(st.t * 0.6) * 0.6;
    let y = airY;
    if (b.state === 'diving') y = airY + (strikeY - airY) * Math.pow(b.k, 2.2);
    else if (b.state === 'rising') y = airY + (strikeY - airY) * b.k;
    const was = v.userData.y ?? y;
    // a splash where it goes through the surface
    if ((was > top && y <= top) || (was < top && y >= top)) this.burst(b.x, top, b.z, 0xffffff, 30, 3, 0.8, 0.25);
    v.userData.y = y;
    const lx = v.position.x, lz = v.position.z;
    v.position.set(b.x, y, b.z);
    if (Math.hypot(b.x - lx, b.z - lz) > 1e-3) v.rotation.y = Math.atan2(-(b.x - lx), -(b.z - lz));
    v.rotation.x = -st.fold * 1.35;
    // banking in the turn
    v.rotation.z = b.state === 'circling' ? 0.35 : 0;
    v.rotation.order = 'YXZ';
    v.userData.anim(st);
    // its shadow on the sand: faint far off, dark when it's over you
    const sh = this.birdShadow;
    sh.position.set(b.x, this.h(b.x, b.z) + 0.06, b.z);
    sh.rotation.z = -v.rotation.y + Math.PI / 2;
    const want = shown ? (b.state === 'diving' ? 0.55 : 0.3) : 0;
    sh.material.opacity += (want - sh.material.opacity) * Math.min(1, dt * 3);
    void p;
  }

  // ------------------------------------------------------------------ frame

  update(dt, t) {
    const g = this.game, p = g.player;
    this.time.value = t;
    if (this.natural) {
      this.toon.nat.uNatTime.value = t;
      // the shadow map covers the ground round the player, in steps so it doesn't shimmer
      const sx = Math.round(p.x / 2) * 2, sz = Math.round(p.z / 2) * 2;
      this.sun.target.position.set(sx, 0, sz);
      this.sun.position.set(sx + this.sunOffset.x, this.sunOffset.y, sz + this.sunOffset.z);
    }
    this.syncPlayerModel();
    // the player
    const pp = this.playerPos();
    const pv = this.player;
    pv.position.lerp(pp, 1 - Math.exp(-20 * dt));
    if (pv.position.distanceTo(pp) > 3) pv.position.copy(pp);
    pv.rotation.y = p.yaw;
    const look = LOOK_SCALE[this.playerKey] || 1;
    pv.scale.setScalar(g.pr * look);
    const st = this.pst;
    Object.assign(st, { t: st.t + dt, dt, speed: p.speed, attack: 0, bite: p.biteT > 0.25 ? 1 : 0, hurt: p.hurtT > 0.4 ? 1 : 0, crouch: p.crouch, dead: g.dead, guest: g.flags.guest, growth: p.growth, carry: !p.carrying ? false : p.carrying.look === 'ember' ? 'torch' : ['stick', 'spear'].includes(p.carrying.look) ? 'long' : 'small' });
    pv.userData.anim(st);
    pv.visible = true;
    this.placeShadow(this.pshadow, pv.position, p.layer, g.pr);
    // critters
    for (const [c, v] of this.critterViews) {
      const { m, sh } = v;
      if (c.gone || (!c.alive && c.def.behaviour === 'prey')) { m.visible = false; sh.visible = false; continue; }
      m.visible = true; sh.visible = true;
      const y = this.yAt(c.x, c.z, c.layer, c.def.medium === 'water' ? 'deep' : 'walk');
      m.position.set(c.x, y, c.z);
      m.rotation.y = c.yaw;
      const s = v.st;
      Object.assign(s, { t: s.t + dt, dt, speed: c.speed || 0, attack: c.atk ? Math.min(1, c.atk.t / c.def.windup) : 0, hurt: c.hitT > 0 ? 1 : 0, dead: !c.alive && !c.frozen, sleep: c.state === 'sleep', crouch: !!c.yielded, bite: 0 });
      m.userData.anim(s);
      this.placeShadow(sh, m.position, c.layer, c.def.r);
    }
    this.updateBird(dt);
    // things (some are made during play: give those a view the first time they're seen)
    for (const th of g.things) if (!this.viewed?.has(th)) this.viewThing(th);
    for (const [th, v] of this.thingViews) {
      const hide = th.gone || !th.found;
      v.visible = !hide;
      if (hide) continue;
      if (th.carried) {
        const grip = GRIPS[th.look] || GRIPS.small;
        const hand = pv.userData.hand;
        if (hand) {
          pv.updateMatrixWorld(true);
          hand.getWorldPosition(v.position);
        } else {
          // no hands: in the mouth
          const f = fwd(p.yaw);
          v.position.set(pv.position.x + f.x * (g.pr + 0.2), pv.position.y + g.pr * 1.1, pv.position.z + f.z * (g.pr + 0.2));
        }
        v.rotation.set(grip.rx || 0, p.yaw + (grip.ry || 0), grip.rz || 0, 'YXZ');
        // the grip point on the thing sits in the palm
        _off.set(...grip.at).applyEuler(v.rotation);
        v.position.add(_off);
      } else {
        const y = th.kind === 'goal' ? this.yAt(th.x, th.z, th.layer, 'item') - (this.stage.medium === 'water' ? 0.3 : 0) : this.yAt(th.x, th.z, th.layer, 'item');
        v.position.set(th.x, y, th.z);
        if (th.kind === 'food') { v.rotation.y = t * 0.8; v.position.y += Math.sin(t * 2 + th.x) * 0.1 + (this.stage.medium === 'water' ? 0.6 : 0.05); }
        if (th.kind === 'item') v.position.y += 0.05;
      }
      if (v.userData.flame) {
        const left = th.carried && th.lifeT !== undefined ? 0.35 + 0.65 * Math.max(0, th.lifeT / th.life) : 1;
        v.userData.flame.scale.set(left, left * (0.9 + Math.sin(t * 20) * 0.15), left);
      }
      if (th.kind === 'item' && !th.carried) v.rotation.set(0, th.ox * 1.7 + th.oz, 0);
      if (v.userData.ring) {
        const ok = !th.when || th.when(g);
        v.userData.ring.scale.setScalar(1 + Math.sin(t * 2) * 0.05);
        v.userData.column.material.opacity = ok ? 0.14 + Math.sin(t * 2) * 0.05 : 0.04;
      }
      if (v.userData.lamp) {
        const lit = !!(typeof th.lit === 'function' ? th.lit(g) : th.lit);
        v.userData.lamp.visible = lit;
      }
      if (v.userData.crowd) {
        const pts = v.userData.crowd;
        for (let i = 0; i < pts.count; i++) {
          const a = i * 2.4 + t * (0.2 + (i % 7) * 0.05) * (i % 2 ? 1 : -1), e = Math.sin(i * 1.7 + t * 0.3) * 1.3, R = 1.1 + (i % 5) * 0.3 + Math.sin(t * 1.1 + i) * 0.15;
          _m4.makeTranslation(Math.cos(a) * Math.cos(e) * R, 3 + Math.sin(e) * R, Math.sin(a) * Math.cos(e) * R);
          pts.setMatrixAt(i, _m4);
        }
        pts.instanceMatrix.needsUpdate = true;
      }
      if (v.userData.nut) v.userData.nut.visible = !!g.flags.nutSet;
      if (v.userData.canvas) {
        const key = `${g.flags.ochre}|${g.flags.charcoal}|${g.result?.route === 'mark'}`;
        if (key !== v.userData.paintKey) { v.userData.paintKey = key; this.paintWall(v, g.result?.route === 'mark' ? 1 : 0); }
        v.position.y = this.h(th.x, th.z) + 0.2;
      }
      // things you sensed glow while the sense lasts
      if (th.secret && g.senseT > 0) v.scale.setScalar(1 + Math.sin(t * 6) * 0.1);
    }
    this.animateScenery(dt, t);
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      f.update(f.t / f.life);
      if (f.t >= f.life) {
        this.root.remove(f.obj);
        f.obj.geometry.dispose();
        f.obj.material.dispose();
        this.fx.splice(i, 1);
      }
    }
  }

  placeShadow(sh, pos, layer, r) {
    const y = layer === 'canopy' ? this.stage.canopyY + 0.02 : this.h(pos.x, pos.z) + 0.04;
    sh.position.set(pos.x, y, pos.z);
    sh.scale.setScalar(r * 1.2);
  }

  animateScenery(dt, t) {
    const g = this.game;
    if (this.specks) this.specks.rotation.y = t * 0.01;
    for (const pts of this.currents || []) {
      const u = pts.userData, a = pts.geometry.attributes.position;
      u.seeds.forEach(([sx, s0, sp], i) => {
        const k = (s0 + t * 0.12 * sp) % 1;
        const along = (k - 0.5) * u.len;
        const side = sx * u.r * 0.8;
        a.setXYZ(i, u.x + u.dir[0] * along + u.dir[1] * side, this.h(u.x, u.z) + 1 + Math.sin(t + i) * 0.4, u.z + u.dir[1] * along + u.dir[0] * side);
      });
      a.needsUpdate = true;
    }
    if (this.bubbles) {
      const u = this.bubbles.userData, a = this.bubbles.geometry.attributes.position;
      u.seeds.forEach(([sx, s0, sz], i) => { const k = (s0 + t * 0.25) % 1; a.setXYZ(i, u.x + sx + Math.sin(t * 3 + i) * 0.2, u.y + k * 9, u.z + sz); });
      a.needsUpdate = true;
    }
    if (this.bloomGlow) this.bloomGlow.material.opacity = g.flags.guest ? 0.06 : 0.12 + Math.sin(t * 2) * 0.03;
    if (this.channel) {
      this.channel.position.y = this.waterY(4.5, -10);
      this.sea.position.y = this.waterY(0, 20);
    }
    if (this.meteor) {
      const k = g.vars.star || 0;
      this.meteor.scale.setScalar(0.4 + k * 2.2);
      this.meteor.position.set(30 - k * 10, 90 - k * 30, -120 + k * 20);
    }
    if (this.fireflies) this.fireflies.material.opacity = 0.5 + Math.sin(t * 3) * 0.4;
    if (this.flames) {
      this.flames.forEach((f, i) => { f.scale.set(1, 0.8 + Math.sin(t * 9 + i * 2) * 0.3, 1); });
      this.fireLight.intensity = 26 + Math.sin(t * 13) * 6;
    }
    for (const { zn, mesh } of this.clouds || []) {
      mesh.position.set(zn.x, this.h(zn.x, zn.z), zn.z);
      // static jumps, steam and dust turn over slowly
      mesh.rotation.y = zn.look === 'static' ? Math.floor(t * 8 + zn.x) * 1.9 : t * 0.12 + zn.r;
      mesh.scale.y = 1 + Math.sin(t * 0.9 + zn.x) * 0.12;
    }
    for (const gate of this.gates || []) {
      gate.up += ((gate.o.pass(g) ? 0 : 1) - gate.up) * Math.min(1, dt * 9);
      gate.G.scale.y = Math.max(0.01, gate.up);
      gate.G.visible = gate.up > 0.03;
    }
    if (this.rain) {
      this.rain.position.y = -((t * 17) % this.rain.userData.H);
      // a brownout: the signs and windows go down, and the street with them
      const on = 1 - (g.vars.dark || 0);
      const flicker = on > 0.05 && on < 0.95 ? 0.6 + 0.4 * Math.sin(t * 47) : 1;
      for (const m of this.lamps ||= this.cityLights()) m.emissiveIntensity = m.userData.ei * (0.06 + 0.94 * on * flicker);
      this.hemi.intensity = this.pal.hemi[2] * (0.5 + 0.5 * on);
    }
    for (const h of this.hoops || []) h.rotation.z = t * 0.03;
    (this.choir || []).forEach((c, i) => {
      const u = c.userData;
      c.position.y = u.y + Math.sin(t * 0.35 + i) * 1.6;
      u.glass.rotation.set(t * 0.1 + i, t * 0.14, 0);
      u.ring.rotation.set(1.2 + Math.sin(t * 0.2 + i) * 0.5, t * 0.2, 0);
    });
    if (this.skyDome && this.pal.dusk) {
      const d = g.vars.dusk || 0;
      if (Math.abs(d - (this.lastDusk ?? -1)) > 0.02) {
        this.lastDusk = d;
        this.skyColors();
        const pal = this.pal;
        this.scene.fog.color.set(pal.fog).lerp(new THREE.Color(pal.dusk.fog), d);
        this.hemi.color.set(pal.hemi[0]).lerp(new THREE.Color(pal.dusk.hemi), d);
        this.sun.color.set(pal.sun[0]).lerp(new THREE.Color(pal.dusk.sun), d);
        this.sun.intensity = pal.sun[1] * (1 - d * 0.5);
        this.sunDisk.position.y = 30 - d * 34;
      }
    }
  }

  // Every material the grid feeds: neon and windows.
  cityLights() {
    const mats = [...NEON.map((_, i) => this.neon(i)), this.m(0xffe0a0, { emissive: 0xffc870, ei: 0.8, glow: true })];
    for (const m of mats) m.userData.ei = m.emissiveIntensity;
    return mats;
  }

  // ------------------------------------------------------------------ effects

  burst(x, y, z, color, n = 12, speed = 2, life = 0.6, size = 0.18) {
    const pos = new Float32Array(n * 3), vel = [];
    for (let i = 0; i < n; i++) { pos.set([x, y, z], i * 3); vel.push([this.rand.range(-1, 1) * speed, this.rand.range(0, 1.5) * speed, this.rand.range(-1, 1) * speed]); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color, size, transparent: true, depthWrite: false });
    const obj = new THREE.Points(geo, mat);
    obj.layers.set(2);
    this.root.add(obj);
    let last = 0;
    this.fx.push({ obj, t: 0, life, update: (k) => {
      const dt = (k - last) * life; last = k;
      const a = geo.attributes.position;
      for (let i = 0; i < n; i++) a.setXYZ(i, a.getX(i) + vel[i][0] * dt, a.getY(i) + vel[i][1] * dt, a.getZ(i) + vel[i][2] * dt);
      a.needsUpdate = true;
      mat.opacity = 1 - k;
    } });
  }

  onEvent(e) {
    const g = this.game, p = g.player, pp = this.player?.position || this.playerPos();
    if (e.type === 'eat') this.burst(pp.x, pp.y + 0.3, pp.z, 0xfff2a0, 10, 1.5, 0.5);
    else if (e.type === 'hit') { const c = g.critter(e.id); if (c) this.burst(c.x, this.yAt(c.x, c.z, c.layer) + c.def.r * 0.6, c.z, e.sneak ? 0xffe060 : 0xffffff, e.sneak ? 22 : 12, 2.5, 0.5); }
    else if (e.type === 'clang') { const c = g.critter(e.id); if (c) this.burst(c.x, this.yAt(c.x, c.z, c.layer) + c.def.r * 0.6, c.z, 0xa0a0a0, 8, 2, 0.35); }
    else if (e.type === 'kill') { const c = g.critter(e.id); if (c) this.burst(c.x, this.yAt(c.x, c.z, c.layer) + 0.5, c.z, c.def.boss ? 0xffd060 : 0xffc0a0, c.def.boss ? 40 : 14, c.def.boss ? 4 : 2, 0.9); }
    else if (e.type === 'hurt' || e.type === 'sting') this.burst(pp.x, pp.y + 0.4, pp.z, 0xff5040, 10, 2, 0.4);
    else if (e.type === 'evolve') this.burst(pp.x, pp.y + 0.5, pp.z, 0xffffff, 80, 5, 2.2, 0.3);
    else if (e.type === 'grown') this.burst(pp.x, pp.y + 0.5, pp.z, 0x9affc0, 40, 3, 1.2, 0.25);
    else if (e.type === 'found') { const th = g.thing(e.id); if (th) this.burst(th.x, this.yAt(th.x, th.z, th.layer) + 0.5, th.z, 0xffd25a, 30, 2, 1.4); }
    else if (e.type === 'use' && e.id === 'vent') this.burst(pp.x, pp.y + 0.3, pp.z, 0xe8ffff, 20, 2, 0.8);
    else if (e.type === 'use' && e.id === 'junction') { const th = g.thing(e.id); this.burst(th.x, 0.4, th.z, 0x9af0ff, 40, 4, 0.9, 0.2); }
    else if (e.type === 'note') { const th = g.things.find((o) => o.look === 'spire' && o.size === 3 - e.note); if (th) this.burst(th.x, this.h(th.x, th.z) + 3, th.z, 0xffe08a, 40, 4, 1.4, 0.25); }
    else if (e.type === 'climb') { this.player.position.copy(this.playerPos()); }
    else if (e.type === 'respawn') { this.player.position.copy(this.playerPos()); }
    void p;
  }

  dispose() {
    // What Models caches is marked shared (reset() drops its materials); the
    // rest of what is drawn here is ours to free.
    const owned = new Set(this.mats.values());
    this.root.traverse((o) => {
      if (o.isInstancedMesh) o.dispose(); // the per-instance buffers
      if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose?.();
      if (o.material && !o.material.userData.shared) owned.add(o.material);
    });
    for (const m of owned) { m.map?.dispose(); m.dispose(); }
    this.mats.clear();
    this.sun.dispose(); // the shadow map
    this.scene.remove(this.root);
  }
}

function mergeAll(geos) {
  // flatten everything to non-indexed position+normal+uv so it all merges
  const parts = geos.map((g) => { const n = g.index ? g.toNonIndexed() : g; if (!n.attributes.normal) n.computeVertexNormals(); return n; });
  let count = 0;
  for (const g of parts) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
