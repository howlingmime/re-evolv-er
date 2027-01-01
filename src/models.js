// Every creature, built from primitives in code and animated by hand: no
// model files. Each builder returns a THREE.Group sized to about one unit of
// radius, with userData.anim(state) to pose it each frame:
//   state = { t, dt, speed, attack (0..1 wind-up), hurt, crouch, dead, sleep, swim, carry, growth }

import * as THREE from 'three';
import { noGlow } from './builder.js';
import { MODEL_SURF } from './skins.js';

const TAU = Math.PI * 2;

export class Models {
  constructor(toon) {
    this.toon = toon;
    this.mats = new Map();
    this.geo = new Map();
  }

  // Materials belong to one look: drop them all when the look or the age changes.
  reset() {
    const gone = new Set(this.mats.values());
    for (const m of gone) m.dispose();
    this.mats.clear();
    this.toon.materials = this.toon.materials.filter((m) => !gone.has(m));
  }

  mat(color, { emissive = 0, ei = 0, opacity = 1, side = THREE.FrontSide, glow = false, surf } = {}) {
    // see-through and glowing things override the surface, so resolve it before
    // keying: one light is one material, wherever it was built from
    surf = opacity < 1 ? 'water' : ei > 0.6 ? 'plain' : surf || this.surface || 'mottle';
    const key = `${color}|${emissive}|${ei}|${opacity}|${side}|${glow}|${surf}`;
    let m = this.mats.get(key);
    if (!m) {
      m = this.toon.make({ color, emissive, emissiveIntensity: ei, transparent: opacity < 1, opacity, side, depthWrite: opacity >= 1, surf });
      if (!glow && !ei) noGlow(m);
      this.mats.set(key, m);
    }
    return m;
  }

  // a cached unit geometry
  g(kind, ...args) {
    const key = `${kind}|${args.join(',')}`;
    let geo = this.geo.get(key);
    if (!geo) {
      geo = {
        sphere: () => new THREE.SphereGeometry(1, args[0] || 14, args[1] || 10),
        ico: () => new THREE.IcosahedronGeometry(1, args[0] ?? 1),
        cyl: () => new THREE.CylinderGeometry(args[0] ?? 1, args[1] ?? 1, 1, args[2] || 8),
        cone: () => new THREE.ConeGeometry(1, 1, args[0] || 8),
        box: () => new THREE.BoxGeometry(1, 1, 1),
        torus: () => new THREE.TorusGeometry(1, args[0] ?? 0.3, 8, args[1] || 16, args[2] ?? TAU),
        fin: () => {
          const s = new THREE.Shape();
          s.moveTo(0, 0); s.lineTo(-1, 0.7); s.quadraticCurveTo(-0.7, 0, -1, -0.7); s.lineTo(0, 0);
          return new THREE.ShapeGeometry(s);
        },
      }[kind]();
      geo.userData.shared = true;
      this.geo.set(key, geo);
    }
    return geo;
  }

  mesh(kind, args, color, opts, sx = 1, sy = sx, sz = sx) {
    const m = new THREE.Mesh(this.g(kind, ...(args || [])), typeof color === 'object' && color.isMaterial ? color : this.mat(color, opts));
    m.scale.set(sx, sy, sz);
    return m;
  }

  // a limb hanging from a pivot: rotate the pivot to swing it
  limb(parent, x, y, z, len, r, color, { down = true } = {}) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    const seg = this.mesh('cyl', [1, 0.8, 7], color, {}, r, len, r);
    seg.position.y = down ? -len / 2 : len / 2;
    pivot.add(seg);
    parent.add(pivot);
    pivot.userData.seg = seg;
    return pivot;
  }

  build(kind, opt = {}) {
    const fn = BUILDERS[kind];
    if (!fn) throw new Error(`no model for ${kind}`);
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    // creature parts wear their kind's skin (eyes and teeth too: they're small)
    this.surface = MODEL_SURF[kind] || 'mottle';
    const anim = fn.call(this, body, opt) || (() => {});
    this.surface = null;
    root.userData.anim = (s) => {
      anim(s);
      // shared: flinch when hurt, lie still when dead
      body.position.x = s.hurt > 0 ? Math.sin(s.t * 60) * 0.06 : 0;
      if (s.dead) { body.rotation.z += (Math.PI / 2 - body.rotation.z) * Math.min(1, s.dt * 4); }
      else if (!s.keepRoll) body.rotation.z *= 0.8;
    };
    root.userData.body = body;
    root.userData.hand = body.userData.hand || null;
    return root;
  }
}

// ------------------------------------------------------------------ helpers

function blobGeometry(detail = 3) {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  geo.userData.base = Float32Array.from(geo.attributes.position.array);
  return geo;
}

function wobble(geo, t, amt, speed = 1, seed = 0) {
  const base = geo.userData.base, pos = geo.attributes.position.array;
  for (let i = 0; i < pos.length; i += 3) {
    const x = base[i], y = base[i + 1], z = base[i + 2];
    const k = 1 + amt * (Math.sin(x * 3.1 + t * 2.1 * speed + seed) * 0.5 + Math.sin(y * 2.7 - t * 1.7 * speed + seed * 2) * 0.35 + Math.sin(z * 3.7 + t * 2.9 * speed) * 0.3);
    pos[i] = x * k; pos[i + 1] = y * k; pos[i + 2] = z * k;
  }
  geo.attributes.position.needsUpdate = true;
  geo.computeVertexNormals();
}

// legs that walk: pairs swing in opposition, faster with speed
function gait(legs, s, stride = 0.7, rate = 2.2) {
  const ph = (s.phase = (s.phase || 0) + s.dt * Math.min(s.speed, 9) * rate);
  legs.forEach((leg, i) => {
    const off = i % 2 === 0 ? 0 : Math.PI;
    const side = i < 2 ? 0 : Math.PI / 2;
    leg.rotation.x = s.speed > 0.2 ? Math.sin(ph + off + side) * stride : leg.rotation.x * 0.8;
  });
  return ph;
}

// ------------------------------------------------------------------ builders

const BUILDERS = {
  // ---- the pool
  cell(body, { color = 0x9fe8c8, nucleus = 0x5d3f96, size = 1, gulper = false }) {
    const geo = blobGeometry(3);
    const skin = new THREE.Mesh(geo, this.mat(color, { opacity: 0.72 }));
    body.add(skin);
    const nuc = this.mesh('sphere', [12, 8], nucleus, {}, 0.38);
    nuc.position.set(0.1, 0.05, 0.15);
    body.add(nuc);
    const dots = [];
    for (let i = 0; i < 7; i++) {
      const d = this.mesh('sphere', [6, 4], gulper ? 0x6a2440 : 0x3f8f6a, {}, 0.08 + (i % 3) * 0.03);
      d.position.set(Math.sin(i * 2.4) * 0.55, Math.cos(i * 1.7) * 0.35, Math.cos(i * 2.4) * 0.55);
      body.add(d);
      dots.push(d);
    }
    // the guest, when you have taken one in
    const guests = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const g = this.mesh('sphere', [8, 6], 0x9a6ad8, { emissive: 0x7a3ad8, ei: 0.7, glow: true }, 0.1, 0.1, 0.2);
      g.position.set(Math.sin(i * 1.6 + 1) * 0.45, -0.15 + i * 0.1, Math.cos(i * 1.6 + 1) * 0.45);
      guests.add(g);
    }
    guests.visible = false;
    body.add(guests);
    body.scale.setScalar(size);
    return (s) => {
      wobble(geo, s.t, gulper ? 0.12 : 0.09, 1 + s.speed * 0.3, gulper ? 3 : 0);
      body.scale.set(size * (1 + Math.sin(s.t * 3) * 0.03), size * 0.82, size * (1 - Math.sin(s.t * 3) * 0.03) * (1 + s.speed * 0.03));
      nuc.position.y = 0.05 + Math.sin(s.t * 1.3) * 0.05;
      guests.visible = !!s.guest;
      guests.rotation.y = s.t * 0.8;
      dots.forEach((d, i) => { d.position.y = Math.cos(i * 1.7 + s.t) * 0.3; });
      // gulpers open wide on the wind-up
      if (gulper) skin.scale.set(1 + s.attack * 0.35, 1, 1 + s.attack * 0.35);
    };
  },

  bacterium(body, { color = 0xb8c04a }) {
    const pill = this.mesh('sphere', [10, 8], color, {}, 0.45, 0.45, 1);
    body.add(pill);
    const tail = this.mesh('cone', [5], color, {}, 0.08, 0.9, 0.08);
    tail.rotation.x = -Math.PI / 2; tail.position.z = 1.2;
    body.add(tail);
    return (s) => { tail.rotation.y = Math.sin(s.t * 18) * 0.5; pill.rotation.z = s.t * 0.4; };
  },

  // ---- the reef and the shore
  // a big seabird: long narrow wings, a dagger beak. It faces -z.
  bird(body, { color = 0xe8e8e0, back = 0x5a5a62, tip = 0x1a1a20, beak = 0xd8a040 }) {
    const torso = this.mesh('sphere', [12, 8], color, {}, 0.32, 0.3, 0.75);
    body.add(torso);
    const mantle = this.mesh('sphere', [12, 8], back, {}, 0.3, 0.16, 0.6);
    mantle.position.set(0, 0.15, 0.05);
    body.add(mantle);
    const head = this.mesh('sphere', [10, 8], color, {}, 0.22, 0.22, 0.26);
    head.position.set(0, 0.12, -0.8);
    body.add(head);
    const bk = this.mesh('cone', [6], beak, {}, 0.07, 0.42, 0.07);
    bk.rotation.x = -Math.PI / 2; bk.position.set(0, 0.08, -1.18);
    body.add(bk);
    for (const x of [-1, 1]) {
      const eye = this.mesh('sphere', [6, 4], 0x101010, {}, 0.04);
      eye.position.set(x * 0.15, 0.17, -0.88);
      body.add(eye);
    }
    const tail = this.mesh('box', [], back, {}, 0.36, 0.05, 0.45);
    tail.position.set(0, 0.05, 0.8);
    body.add(tail);
    const wings = [];
    for (const x of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(x * 0.25, 0.12, -0.05);
      const inner = this.mesh('box', [], back, {}, 1.2, 0.05, 0.55);
      inner.position.set(x * 0.6, 0, 0);
      const outer = new THREE.Group();
      outer.position.set(x * 1.2, 0, 0);
      const o = this.mesh('box', [], back, {}, 1.3, 0.04, 0.42);
      o.position.set(x * 0.65, 0, 0.06);
      const t = this.mesh('box', [], tip, {}, 0.5, 0.045, 0.34);
      t.position.set(x * 1.45, 0, 0.1);
      outer.add(o, t);
      pivot.add(inner, outer);
      body.add(pivot);
      wings.push({ pivot, outer, x });
    }
    return (s) => {
      // gliding with the odd beat; folded back into a dart when diving
      const beat = s.fold > 0.5 ? 0 : Math.sin(s.t * 5) * (0.15 + 0.35 * Math.max(0, Math.sin(s.t * 0.7)));
      for (const w of wings) {
        w.pivot.rotation.z = w.x * (beat + 0.08) * (1 - s.fold);
        w.pivot.rotation.y = -w.x * s.fold * 1.25;
        w.outer.rotation.z = w.x * beat * 0.6 * (1 - s.fold);
        w.outer.rotation.y = -w.x * s.fold * 0.9;
      }
    };
  },

  fish(body, { color = 0x7fc8e8, belly = 0xe8f4f0, len = 1.6, jaw = false, legs = false, eyesTop = false, fin = 0x5aa8c8, teeth = false }) {
    const trunk = this.mesh('sphere', [14, 10], color, {}, 0.32, 0.38, len * 0.66);
    body.add(trunk);
    const under = this.mesh('sphere', [12, 8], belly, {}, 0.27, 0.27, len * 0.52);
    under.position.y = -0.14;
    body.add(under);
    const tailPivot = new THREE.Group();
    tailPivot.position.z = len * 0.55;
    body.add(tailPivot);
    const tail = this.mesh('fin', [], fin, { side: THREE.DoubleSide }, 0.85, 0.8, 0.8);
    tail.rotation.y = Math.PI / 2; tail.position.z = 0.05;
    tailPivot.add(tail);
    const dorsal = this.mesh('fin', [], fin, { side: THREE.DoubleSide }, 0.45, 0.32, 1);
    dorsal.rotation.set(0, Math.PI / 2, -Math.PI / 2 + 0.2); dorsal.position.set(0, 0.38, 0.1);
    body.add(dorsal);
    const eyeY = eyesTop ? 0.32 : 0.12;
    for (const sx of [-1, 1]) {
      const eye = this.mesh('sphere', [8, 6], 0x14141c, {}, 0.09);
      eye.position.set(sx * (eyesTop ? 0.18 : 0.3), eyeY, -len * 0.45);
      body.add(eye);
    }
    let lower = null;
    if (jaw) {
      lower = this.mesh('box', [], belly, {}, 0.5, 0.1, 0.5);
      lower.position.set(0, -0.2, -len * 0.5);
      body.add(lower);
      if (teeth) for (const sx of [-0.15, 0, 0.15]) { const t = this.mesh('cone', [4], 0xf4f0e0, {}, 0.05, 0.16, 0.05); t.position.set(sx, -0.1, -len * 0.7); body.add(t); }
    }
    const fins = [];
    if (legs) {
      for (const [x, z] of [[-1, -0.35], [1, -0.35], [-1, 0.3], [1, 0.3]]) {
        const leg = this.limb(body, x * 0.38, -0.15, z * len * 0.6, 0.5, 0.09, fin);
        leg.rotation.z = x * 0.9;
        fins.push(leg);
      }
    } else {
      for (const x of [-1, 1]) {
        const pf = this.mesh('fin', [], fin, { side: THREE.DoubleSide }, 0.35, 0.25, 1);
        pf.rotation.set(Math.PI / 2, 0, x > 0 ? 0 : Math.PI); pf.position.set(x * 0.4, -0.12, -0.2);
        body.add(pf); fins.push(pf);
      }
    }
    return (s) => {
      const rate = 3 + s.speed * 1.6;
      s.phase = (s.phase || 0) + s.dt * rate;
      const sw = Math.sin(s.phase) * (0.25 + Math.min(0.4, s.speed * 0.05));
      tailPivot.rotation.y = sw;
      body.rotation.y = -sw * 0.15;
      if (lower) lower.rotation.x = s.attack * 0.6 + (s.bite > 0 ? 0.5 : 0);
      if (legs) fins.forEach((f, i) => { f.rotation.x = s.speed > 0.3 ? Math.sin(s.phase * 0.7 + (i % 2) * Math.PI + (i < 2 ? 0 : 1.5)) * 0.8 : 0; });
      else fins.forEach((f, i) => { f.rotation.y = Math.sin(s.phase + i) * 0.3; });
    };
  },

  raker(body) {
    const col = 0xc0603a, under = 0xe8a070;
    const segs = [];
    for (let i = 0; i < 7; i++) {
      const w = 1 - Math.abs(i - 2) * 0.12;
      const seg = this.mesh('sphere', [12, 6], i % 2 ? col : 0xb05030, {}, 0.7 * w, 0.22, 0.32);
      seg.position.z = -0.9 + i * 0.36;
      body.add(seg);
      for (const x of [-1, 1]) {
        const flap = this.mesh('sphere', [8, 4], under, {}, 0.32, 0.04, 0.16);
        flap.position.set(x * 0.72 * w, -0.04, seg.position.z);
        seg.add(flap);
        flap.position.set(x * 1.05, 0, 0);
        flap.userData.x = x;
        segs.push(flap);
      }
    }
    const head = this.mesh('sphere', [12, 8], 0xd07048, {}, 0.5, 0.25, 0.38);
    head.position.z = -1.25;
    body.add(head);
    // the grasping arms, curled under
    const arms = [];
    for (const x of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(x * 0.22, -0.05, -1.5);
      const c = this.mesh('torus', [0.28, 10, Math.PI * 1.3], 0xe09060, {}, 0.32);
      c.rotation.y = Math.PI / 2;
      arm.add(c);
      body.add(arm);
      arms.push(arm);
    }
    for (const x of [-1, 1]) {
      const stalk = this.mesh('cyl', [1, 1, 5], col, {}, 0.04, 0.3, 0.04);
      stalk.position.set(x * 0.38, 0.22, -1.2); stalk.rotation.z = -x * 0.5;
      body.add(stalk);
      const eye = this.mesh('sphere', [8, 6], 0x1a2a1a, {}, 0.11);
      eye.position.set(x * 0.48, 0.36, -1.2);
      body.add(eye);
    }
    const tail = this.mesh('fin', [], 0xd08050, { side: THREE.DoubleSide }, 0.5, 0.5, 0.5);
    tail.rotation.x = -Math.PI / 2; tail.rotation.z = Math.PI / 2; tail.position.z = 1.6;
    body.add(tail);
    return (s) => {
      s.phase = (s.phase || 0) + s.dt * (2.5 + s.speed * 1.2);
      segs.forEach((f, i) => { f.rotation.z = Math.sin(s.phase - i * 0.5) * 0.5 * f.userData.x; });
      arms.forEach((a) => { a.rotation.x = -0.4 + s.attack * 1.6; });
    };
  },

  trilobite(body, { color = 0x8a7a5a }) {
    const shell = this.mesh('sphere', [12, 8, 0], color, {}, 0.55, 0.22, 0.8);
    body.add(shell);
    for (let i = 0; i < 5; i++) {
      const rib = this.mesh('torus', [0.15, 12, Math.PI], 0x6a5a40, {}, 0.5 - Math.abs(i - 2) * 0.06, 0.5, 0.5);
      rib.rotation.set(0, 0, 0); rib.position.set(0, 0.05, -0.45 + i * 0.22);
      body.add(rib);
    }
    const head = this.mesh('sphere', [10, 6], 0x9a8a60, {}, 0.5, 0.15, 0.32);
    head.position.z = -0.7;
    body.add(head);
    return (s) => { body.position.y = Math.abs(Math.sin(s.t * 10)) * 0.02 * Math.min(1, s.speed); };
  },

  jelly(body) {
    const dome = this.mesh('sphere', [14, 8, 0], 0x9ef0ff, { opacity: 0.55, emissive: 0x4ad0ff, ei: 0.5 }, 0.8, 0.7, 0.8);
    body.add(dome);
    const core = this.mesh('sphere', [8, 6], 0xe0fcff, { emissive: 0x9ef0ff, ei: 1.2, glow: true }, 0.25);
    core.position.y = 0.1;
    body.add(core);
    const tents = [];
    for (let i = 0; i < 6; i++) {
      const t = this.mesh('cyl', [1, 0.3, 4], 0xbaf4ff, { opacity: 0.6, emissive: 0x6ae0ff, ei: 0.6 }, 0.03, 1.5, 0.03);
      const a = (i / 6) * TAU;
      t.position.set(Math.cos(a) * 0.45, -0.75, Math.sin(a) * 0.45);
      body.add(t); tents.push(t);
    }
    return (s) => {
      const pulse = Math.sin(s.t * 2.4);
      dome.scale.set(0.8 + pulse * 0.08, 0.7 - pulse * 0.08, 0.8 + pulse * 0.08);
      body.position.y = Math.sin(s.t * 1.2) * 0.3;
      tents.forEach((t, i) => { t.rotation.x = Math.sin(s.t * 1.8 + i) * 0.25; t.rotation.z = Math.cos(s.t * 1.5 + i) * 0.25; });
    };
  },

  nautilus(body) {
    const shell = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const r = 0.7 * Math.pow(0.62, i);
      const ring = this.mesh('torus', [0.45, 18, Math.PI * 1.6], i % 2 ? 0xe8d8b0 : 0xc06040, {}, r);
      ring.position.set(0, (1 - Math.pow(0.62, i)) * 0.25, (1 - Math.pow(0.62, i)) * 0.35);
      ring.rotation.z = i * 0.9;
      shell.add(ring);
    }
    shell.rotation.y = Math.PI / 2;
    body.add(shell);
    const tents = [];
    for (let i = 0; i < 8; i++) {
      const t = this.mesh('cone', [5], 0xd0a080, {}, 0.06, 0.7, 0.06);
      t.rotation.x = Math.PI / 2 + 0.3; t.position.set(Math.sin(i) * 0.25, -0.35 + (i % 3) * 0.12, -0.75);
      body.add(t); tents.push(t);
    }
    const eye = this.mesh('sphere', [8, 6], 0x202020, {}, 0.1);
    eye.position.set(0.35, 0, -0.5);
    body.add(eye);
    return (s) => {
      body.position.y = Math.sin(s.t * 0.9) * 0.15;
      tents.forEach((t, i) => { t.rotation.y = Math.sin(s.t * 2 + i) * 0.3; });
    };
  },

  arthropod(body, { color = 0x7a4a3a, segs = 6, claws = true, spike = true, legs = 3, width = 0.7, paddle = true }) {
    const parts = [];
    for (let i = 0; i < segs; i++) {
      const w = width * (1 - (i / segs) * 0.55);
      const p = this.mesh('sphere', [10, 6], i % 2 ? color : 0x8a5a44, {}, w, 0.26, 0.3);
      p.position.z = -0.6 + i * 0.34;
      body.add(p);
      parts.push(p);
    }
    const head = this.mesh('sphere', [10, 8], 0x9a6048, {}, width * 0.95, 0.28, 0.4);
    head.position.z = -0.95;
    body.add(head);
    const legsA = [];
    for (let i = 0; i < legs; i++) for (const x of [-1, 1]) {
      const l = this.limb(body, x * width * 0.8, 0, -0.7 + i * 0.3, 0.55, 0.05, 0x6a3a2a);
      l.rotation.z = x * 1.1;
      legsA.push(l);
    }
    const clawsA = [];
    if (claws) for (const x of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(x * 0.4, 0, -1.2);
      const a = this.mesh('cyl', [1, 1, 6], color, {}, 0.07, 0.6, 0.07);
      a.rotation.x = Math.PI / 2; a.position.z = -0.3;
      const pincer = this.mesh('sphere', [8, 6], 0xa05a40, {}, 0.16, 0.12, 0.3);
      pincer.position.z = -0.65;
      arm.add(a, pincer);
      body.add(arm); clawsA.push(arm);
    }
    let tail = null;
    if (spike) {
      tail = new THREE.Group();
      tail.position.z = -0.6 + segs * 0.34;
      const t = this.mesh('cone', [6], 0x5a3020, {}, 0.12, 0.8, 0.12);
      t.rotation.x = Math.PI / 2; t.position.z = 0.4;
      tail.add(t);
      body.add(tail);
    }
    if (paddle) for (const x of [-1, 1]) {
      const p = this.mesh('sphere', [8, 4], 0x8a5040, {}, 0.35, 0.04, 0.18);
      p.position.set(x * 0.85, -0.02, 0.05);
      body.add(p);
    }
    return (s) => {
      const ph = gait(legsA, s, 0.5, 4);
      parts.forEach((p, i) => { p.position.x = Math.sin(ph * 0.5 - i * 0.6) * 0.04 * Math.min(1, s.speed); });
      clawsA.forEach((c, i) => { c.rotation.y = (i ? -1 : 1) * (0.2 + s.attack * 0.6); c.rotation.x = -s.attack * 0.4; });
      if (tail) tail.rotation.x = -0.3 - s.attack * 0.8;
    };
  },

  millipede(body, { color = 0x5a3a2a }) {
    const segs = [];
    for (let i = 0; i < 9; i++) {
      const s = this.mesh('sphere', [8, 6], i % 2 ? color : 0x7a4a2a, {}, 0.28, 0.24, 0.22);
      s.position.z = -0.9 + i * 0.22;
      body.add(s); segs.push(s);
    }
    return (s) => {
      s.phase = (s.phase || 0) + s.dt * (2 + s.speed * 4);
      segs.forEach((g, i) => { g.position.x = Math.sin(s.phase - i * 0.7) * 0.1; g.position.y = Math.abs(Math.sin(s.phase * 2 - i)) * 0.03; });
    };
  },

  // ---- land animals
  quad(body, { color = 0x8a6a5a, color2 = 0xc0a890, len = 1.4, h = 0.7, girth = 0.42, head = 0.32, snout = 0.3, tail = 0.8, tailR = 0.08, legR = 0.09, ears = 0, earLen = 0.2, mane = 0, spots = 0, slope = 0, nose = 0x2a1a1a }) {
    const torso = this.mesh('sphere', [14, 10], color, {}, girth, girth * 0.9, len * 0.55);
    torso.position.y = h;
    torso.rotation.x = slope;
    body.add(torso);
    const belly = this.mesh('sphere', [12, 8], color2, {}, girth * 0.8, girth * 0.6, len * 0.45);
    belly.position.y = h - girth * 0.3;
    body.add(belly);
    if (spots) for (let i = 0; i < spots; i++) {
      const sp = this.mesh('sphere', [6, 4], 0x3a2a1a, {}, 0.07 + (i % 3) * 0.02);
      sp.position.set(Math.sin(i * 2.3) * girth * 0.85, h + Math.cos(i * 1.3) * girth * 0.5, -len * 0.4 + (i / spots) * len * 0.8);
      body.add(sp);
    }
    const neck = new THREE.Group();
    neck.position.set(0, h + girth * 0.4 + slope * 0.6, -len * 0.5);
    body.add(neck);
    const hd = this.mesh('sphere', [12, 10], color, {}, head, head * 0.9, head * 1.1);
    neck.add(hd);
    const sn = this.mesh('sphere', [10, 8], color2, {}, head * 0.55, head * 0.5, snout);
    sn.position.set(0, -head * 0.25, -head * 0.9);
    neck.add(sn);
    const tip = this.mesh('sphere', [6, 4], nose, {}, head * 0.18);
    tip.position.set(0, -head * 0.15, -head * 0.9 - snout * 0.95);
    neck.add(tip);
    for (const x of [-1, 1]) {
      const eye = this.mesh('sphere', [6, 4], 0x0e0a08, {}, head * 0.16);
      eye.position.set(x * head * 0.55, head * 0.25, -head * 0.75);
      neck.add(eye);
      if (ears) {
        const ear = this.mesh('cone', [6], color, {}, head * 0.3 * ears, earLen * ears * 1.4, head * 0.15);
        ear.position.set(x * head * 0.55, head * 0.9, -head * 0.1);
        ear.rotation.z = -x * 0.3;
        neck.add(ear);
      }
    }
    let jaw = null;
    if (mane) {
      const m = this.mesh('ico', [1], 0x7a4a1a, {}, head * 1.6 * mane, head * 1.5 * mane, head * 1.2 * mane);
      m.position.set(0, 0, head * 0.3);
      neck.add(m);
    }
    jaw = this.mesh('box', [], color2, {}, head * 0.8, head * 0.18, snout * 1.2);
    jaw.position.set(0, -head * 0.55, -head * 0.9);
    neck.add(jaw);
    const tl = new THREE.Group();
    tl.position.set(0, h + girth * 0.3 - slope * 0.6, len * 0.52);
    const tm = this.mesh('cyl', [1, 0.4, 6], color, {}, tailR, tail, tailR);
    tm.rotation.x = Math.PI / 2 + 0.5; tm.position.set(0, -tail * 0.2, tail * 0.45);
    tl.add(tm);
    body.add(tl);
    const legs = [];
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const front = z < 0;
      const hip = h - girth * 0.2 + (front ? slope * 0.5 : -slope * 0.5);
      const leg = this.limb(body, x * girth * 0.55, hip, z * len * 0.36, hip, legR, color);
      legs.push(leg);
    }
    return (s) => {
      const crouchK = s.crouch ? 0.65 : 1;
      body.scale.y = crouchK;
      const ph = gait([legs[0], legs[3], legs[1], legs[2]], s, Math.min(0.9, 0.3 + s.speed * 0.08), 2.6 / Math.max(0.6, h));
      torso.position.y = h + Math.abs(Math.sin(ph)) * 0.04 * Math.min(1, s.speed);
      tl.rotation.y = Math.sin(s.t * 3 + ph * 0.3) * 0.3;
      neck.rotation.x = s.sleep ? 0.5 : -s.attack * 0.4 + (s.bite > 0 ? -0.3 : 0);
      jaw.rotation.x = s.attack * 0.7 + (s.bite > 0 ? 0.6 : 0);
    };
  },

  theropod(body, { color = 0x6a7a4a, color2 = 0xc0b890, stripes = 0x3a4a2a, size = 1, arm = 0.3 }) {
    const hip = new THREE.Group();
    hip.position.y = 1.15;
    body.add(hip);
    const torso = this.mesh('sphere', [14, 10], color, {}, 0.55, 0.55, 1.0);
    hip.add(torso);
    const belly = this.mesh('sphere', [12, 8], color2, {}, 0.45, 0.4, 0.8);
    belly.position.y = -0.18;
    hip.add(belly);
    for (let i = 0; i < 4; i++) {
      const st = this.mesh('box', [], stripes, {}, 1.1, 0.06, 0.12);
      st.position.set(0, 0.3, -0.4 + i * 0.3);
      st.rotation.x = 0.3;
      hip.add(st);
    }
    const neck = new THREE.Group();
    neck.position.set(0, 0.35, -0.85);
    hip.add(neck);
    const nk = this.mesh('cyl', [1, 1, 8], color, {}, 0.22, 0.6, 0.22);
    nk.rotation.x = -0.9; nk.position.set(0, 0.2, -0.15);
    neck.add(nk);
    const head = new THREE.Group();
    head.position.set(0, 0.5, -0.45);
    neck.add(head);
    const skull = this.mesh('box', [], color, {}, 0.4, 0.34, 0.75);
    skull.position.z = -0.2;
    head.add(skull);
    const jaw = this.mesh('box', [], color2, {}, 0.34, 0.12, 0.6);
    jaw.position.set(0, -0.2, -0.2);
    head.add(jaw);
    for (const x of [-1, 1]) {
      const eye = this.mesh('sphere', [6, 4], 0xffd040, { emissive: 0xffa000, ei: 0.6, glow: true }, 0.05);
      eye.position.set(x * 0.2, 0.08, -0.3);
      head.add(eye);
      const a = this.limb(hip, x * 0.35, -0.05, -0.75, arm, 0.05, color);
      a.rotation.x = -0.6;
    }
    for (let i = 0; i < 5; i++) {
      const tooth = this.mesh('cone', [4], 0xf0ece0, {}, 0.03, 0.08, 0.03);
      tooth.rotation.x = Math.PI; tooth.position.set(-0.12 + i * 0.06, -0.16, -0.5);
      head.add(tooth);
    }
    const tail = new THREE.Group();
    tail.position.set(0, 0.05, 0.9);
    hip.add(tail);
    const tm = this.mesh('cone', [8], color, {}, 0.38, 1.7, 0.38);
    tm.rotation.x = Math.PI / 2; tm.position.z = 0.8;
    tail.add(tm);
    const legs = [];
    for (const x of [-1, 1]) {
      const leg = this.limb(body, x * 0.38, 1.05, 0.1, 1.05, 0.15, color);
      legs.push(leg);
    }
    body.scale.setScalar(size);
    return (s) => {
      const ph = gait(legs, s, Math.min(0.9, 0.3 + s.speed * 0.07), 1.6);
      hip.position.y = 1.15 + Math.abs(Math.sin(ph)) * 0.06 * Math.min(1, s.speed) - (s.sleep ? 0.62 : 0);
      hip.rotation.x = s.sleep ? 0.12 : 0;
      tail.rotation.y = Math.sin(s.t * 1.5 + ph * 0.5) * 0.25;
      neck.rotation.x = s.sleep ? 0.8 : -s.attack * 0.3;
      jaw.rotation.x = s.sleep ? 0 : s.attack * 0.8 + (s.speed > 4 ? 0.2 : 0);
      legs.forEach((l) => { if (s.sleep) { l.rotation.x = Math.PI / 2; l.position.y = 0.5; } else l.position.y = 1.05; });
    };
  },

  beetle(body, { color = 0x2a5a6a }) {
    const shell = this.mesh('sphere', [10, 8], color, { emissive: 0x1a4a5a, ei: 0.3 }, 0.4, 0.25, 0.55);
    shell.position.y = 0.25;
    body.add(shell);
    const head = this.mesh('sphere', [8, 6], 0x1a1a1a, {}, 0.18);
    head.position.set(0, 0.2, -0.5);
    body.add(head);
    const legs = [];
    for (let i = 0; i < 3; i++) for (const x of [-1, 1]) {
      const l = this.limb(body, x * 0.3, 0.2, -0.2 + i * 0.2, 0.25, 0.03, 0x1a1a1a);
      l.rotation.z = x * 0.8;
      legs.push(l);
    }
    return (s) => { gait(legs, s, 0.6, 8); };
  },

  ape(body, { color = 0x5a3a2a, face = 0xb08a70, size = 1, silver = false, upright = 0 }) {
    const hip = new THREE.Group();
    hip.position.y = 0.75;
    body.add(hip);
    const torso = this.mesh('sphere', [14, 10], color, {}, 0.5, 0.62, 0.42);
    torso.position.set(0, 0.45, 0);
    hip.add(torso);
    if (silver) { const sb = this.mesh('sphere', [12, 8], 0xb0b0b0, {}, 0.46, 0.4, 0.3); sb.position.set(0, 0.6, 0.18); hip.add(sb); }
    const head = new THREE.Group();
    head.position.set(0, 1.05, -0.18);
    hip.add(head);
    head.add(this.mesh('sphere', [12, 10], color, {}, 0.3, 0.3, 0.3));
    const f = this.mesh('sphere', [10, 8], face, {}, 0.22, 0.2, 0.15);
    f.position.set(0, -0.04, -0.2);
    head.add(f);
    const brow = this.mesh('box', [], color, {}, 0.42, 0.08, 0.14);
    brow.position.set(0, 0.1, -0.22);
    head.add(brow);
    for (const x of [-1, 1]) {
      const e = this.mesh('sphere', [6, 4], 0x100a08, {}, 0.04);
      e.position.set(x * 0.09, 0.03, -0.32);
      head.add(e);
      const ear = this.mesh('sphere', [6, 4], face, {}, 0.06, 0.09, 0.04);
      ear.position.set(x * 0.3, 0.02, -0.02);
      head.add(ear);
    }
    const arms = [], legs = [];
    for (const x of [-1, 1]) {
      const a = this.limb(hip, x * 0.55, 0.85, -0.05, 0.95, 0.11, color);
      arms.push(a);
      const l = this.limb(body, x * 0.25, 0.8, 0.12, 0.8, 0.13, color);
      legs.push(l);
    }
    // a hand to hold things in
    const hand = new THREE.Group();
    hand.position.set(0, -0.95, 0);
    arms[1].add(hand);
    body.userData.hand = hand;
    body.scale.setScalar(size);
    return (s) => {
      const walk = s.speed > 0.3;
      // knuckle-walk when moving (apes), upright when still
      const lean = walk ? 0.55 * (1 - upright) : 0.12;
      hip.rotation.x += (-lean - hip.rotation.x) * Math.min(1, s.dt * 8);
      const ph = gait([arms[0], legs[1], arms[1], legs[0]], s, 0.6, 1.9);
      if (!walk) { arms.forEach((a, i) => { a.rotation.x = Math.sin(s.t * 1.2 + i) * 0.05; }); }
      // carrying: walk on three limbs, the full hand held up against the chest
      if (s.carry) arms[1].rotation.x = -0.9 - hip.rotation.x;
      if (s.attack > 0 || s.bite > 0) { arms[1].rotation.x = -1.6 - s.attack * 0.6 + (s.bite > 0 ? 1.4 : 0); arms[0].rotation.x = -s.attack * 1.2; }
      hip.position.y = 0.75 + Math.abs(Math.sin(ph)) * 0.04 * Math.min(1, s.speed) - (s.crouch ? 0.2 : 0);
    };
  },

  human(body, { skin = 0x9a6a4a, hair = 0x2a1a12, wrap = 0x8a6a3a, size = 1, grey = false }) {
    const hip = new THREE.Group();
    hip.position.y = 0.95;
    body.add(hip);
    const torso = this.mesh('cyl', [0.9, 1, 10], skin, {}, 0.28, 0.65, 0.2);
    torso.position.y = 0.38;
    hip.add(torso);
    const cloth = this.mesh('cyl', [1, 1.1, 10], wrap, {}, 0.3, 0.3, 0.22);
    cloth.position.y = 0.02;
    hip.add(cloth);
    const head = new THREE.Group();
    head.position.set(0, 0.92, 0);
    hip.add(head);
    head.add(this.mesh('sphere', [12, 10], skin, {}, 0.19, 0.22, 0.2));
    const hr = this.mesh('sphere', [12, 8], grey ? 0xc8c0b0 : hair, {}, 0.21, 0.16, 0.21);
    hr.position.set(0, 0.08, 0.03);
    head.add(hr);
    for (const x of [-1, 1]) {
      const e = this.mesh('sphere', [6, 4], 0x100a08, {}, 0.03);
      e.position.set(x * 0.07, 0.02, -0.18);
      head.add(e);
    }
    const brow = this.mesh('box', [], skin, {}, 0.3, 0.05, 0.08);
    brow.position.set(0, 0.07, -0.16);
    head.add(brow);
    const arms = [], legs = [];
    for (const x of [-1, 1]) {
      arms.push(this.limb(hip, x * 0.34, 0.68, 0, 0.68, 0.07, skin));
      legs.push(this.limb(body, x * 0.14, 0.95, 0, 0.95, 0.09, skin));
    }
    const hand = new THREE.Group();
    hand.position.set(0, -0.68, 0);
    arms[1].add(hand);
    body.scale.setScalar(size);
    body.userData.hand = hand;
    body.userData.parts = { hip, torso, head, arms, legs };
    return (s) => {
      const ph = gait([legs[0], legs[1], arms[1], arms[0]], s, Math.min(0.9, 0.35 + s.speed * 0.06), 1.4);
      hip.position.y = 0.95 + Math.abs(Math.sin(ph)) * 0.04 * Math.min(1, s.speed) - (s.crouch ? 0.35 : 0);
      hip.rotation.x = s.crouch ? -0.45 : s.speed > 6 ? -0.15 : 0;
      if (s.carry) {
        arms[1].rotation.x = s.carry === 'torch' ? -1.0 : s.carry === 'long' ? -0.35 : -0.6;
        arms[1].rotation.z = 0.12;
      } else arms[1].rotation.z = 0;
      if (s.attack > 0 || s.bite > 0) arms[1].rotation.x = s.bite > 0 ? -1.5 : -2.4 * s.attack;
    };
  },

  // ---- after people
  // a human with parts bolted on: a steel arm to begin with, and more machine
  // the more you have grown (`full` for someone who finished long ago)
  cyborg(body, { chrome = 0xb8c4d0, dark = 0x3a4250, glow = 0x4ae8ff, coat = 0x56607e, collar = 0xc04a5a, full = false, ...person }) {
    this.surface = 'skin';
    const walk = BUILDERS.human.call(this, body, { wrap: coat, ...person });
    this.surface = 'metal';
    const { hip, head, arms, legs } = body.userData.parts;
    const light = { emissive: glow, ei: 1.3, glow: true };
    const stages = []; // [growth it takes, the parts]
    const fit = (at, parent, ...meshes) => { const g = new THREE.Group(); g.add(...meshes); parent.add(g); stages.push([at, g]); };
    const put = (m, x, y, z) => { m.position.set(x, y, z); return m; };
    // a jacket and trousers, against the rain
    const cloth = { surf: 'mottle' };
    fit(0, hip,
      put(this.mesh('cyl', [0.95, 1.08, 10], coat, cloth, 0.29, 0.62, 0.215), 0, 0.37, 0),
      put(this.mesh('cyl', [1.1, 0.9, 10], collar, cloth, 0.2, 0.1, 0.19), 0, 0.7, 0));
    for (const leg of legs) fit(0, leg, put(this.mesh('cyl', [1.15, 1, 8], coat, cloth, 0.1, 0.74, 0.1), 0, -0.36, 0));
    // the arm you have never missed, and the eye that came with it
    fit(0, arms[1],
      put(this.mesh('sphere', [10, 8], chrome, {}, 0.13), 0, 0, 0),
      put(this.mesh('cyl', [1, 0.85, 8], chrome, {}, 0.09, 0.3, 0.09), 0, -0.2, 0),
      put(this.mesh('sphere', [8, 6], dark, {}, 0.085), 0, -0.36, 0),
      put(this.mesh('cyl', [0.9, 1.1, 8], chrome, {}, 0.09, 0.26, 0.09), 0, -0.52, 0),
      put(this.mesh('cyl', [1, 1, 8], glow, light, 0.095, 0.03, 0.095), 0, -0.44, 0));
    fit(0, head, put(this.mesh('sphere', [8, 6], glow, light, 0.045), 0.07, 0.02, -0.18), put(this.mesh('box', [], chrome, {}, 0.05, 0.14, 0.18), 0.18, 0.03, -0.06));
    // a breastplate with something bright in it
    fit(0.3, hip,
      put(this.mesh('cyl', [1.05, 0.95, 10], chrome, {}, 0.3, 0.38, 0.22), 0, 0.5, 0),
      put(this.mesh('sphere', [10, 8], glow, light, 0.085, 0.085, 0.05), 0, 0.54, -0.22));
    // legs
    for (const leg of legs) {
      fit(0.6, leg,
        put(this.mesh('cyl', [1, 0.9, 8], chrome, {}, 0.12, 0.36, 0.12), 0, -0.22, 0),
        put(this.mesh('sphere', [8, 6], glow, light, 0.06), 0, -0.45, -0.09),
        put(this.mesh('cyl', [0.8, 1.1, 8], dark, {}, 0.11, 0.38, 0.11), 0, -0.7, 0),
        put(this.mesh('box', [], chrome, {}, 0.16, 0.08, 0.3), 0, -0.92, -0.06));
    }
    // everything else: the other arm, a crest, and fins to lose the heat
    fit(1, arms[0], put(this.mesh('sphere', [10, 8], chrome, {}, 0.13), 0, 0, 0), put(this.mesh('cyl', [1, 0.9, 8], chrome, {}, 0.09, 0.6, 0.09), 0, -0.34, 0));
    fit(1, head, put(this.mesh('sphere', [12, 8], chrome, {}, 0.22, 0.17, 0.22), 0, 0.09, 0.03), put(this.mesh('box', [], glow, light, 0.03, 0.05, 0.36), 0, 0.26, 0.02));
    fit(1, hip, ...[-1, 1].flatMap((x) => [0, 1].map((i) => { const f = put(this.mesh('box', [], i ? glow : chrome, i ? light : {}, 0.05, 0.34 - i * 0.1, 0.2), x * (0.12 + i * 0.09), 0.58, 0.24); f.rotation.x = -0.5; return f; })));
    return (s) => {
      walk(s);
      for (const [at, g] of stages) g.visible = full || (s.growth || 0) >= at;
    };
  },

  // a drone: a disc on nothing, one eye, two rings
  drone(body, { color = 0x5a6478, eye = 0xff5a4a }) {
    const hull = new THREE.Group();
    body.add(hull);
    hull.add(this.mesh('sphere', [14, 8], color, {}, 0.6, 0.26, 0.6));
    const cap = this.mesh('sphere', [12, 8], 0xd0d8e4, {}, 0.32, 0.22, 0.32);
    cap.position.y = 0.16;
    hull.add(cap);
    const lens = this.mesh('sphere', [10, 8], eye, { emissive: eye, ei: 1.8, glow: true }, 0.16);
    lens.position.set(0, 0, -0.55);
    hull.add(lens);
    const fans = [];
    for (const x of [-1, 1]) {
      const ring = this.mesh('torus', [0.16, 14], 0x2c3444, {}, 0.32);
      ring.rotation.x = Math.PI / 2; ring.position.set(x * 0.85, 0.05, 0.1);
      const blade = this.mesh('box', [], 0xc0ccd8, {}, 0.56, 0.03, 0.07);
      blade.position.copy(ring.position);
      hull.add(ring, blade);
      fans.push(blade);
    }
    return (s) => {
      hull.position.y = s.dead ? 0.2 : 1.7 + Math.sin(s.t * 2.2) * 0.12 - s.attack * 0.5;
      hull.rotation.x = -Math.min(0.35, s.speed * 0.06) - s.attack * 0.3;
      lens.scale.setScalar(0.16 * (1 + s.attack * 0.7));
      fans.forEach((f) => { f.rotation.y = s.dead ? 0 : s.t * 30; });
    };
  },

  // a walking machine the size of a van
  robot(body, { color = 0xa8aec0, dark = 0x5a6076, trim = 0xf0b040, eye = 0xff4a3a }) {
    const hip = new THREE.Group();
    body.add(hip);
    const chest = this.mesh('box', [], color, {}, 1.25, 0.85, 0.8);
    chest.position.y = 0.55;
    const plate = this.mesh('box', [], trim, {}, 0.95, 0.24, 0.1);
    plate.position.set(0, 0.42, -0.42);
    const pelvis = this.mesh('box', [], dark, {}, 0.7, 0.3, 0.55);
    const head = this.mesh('box', [], dark, {}, 0.5, 0.34, 0.45);
    head.position.set(0, 1.12, -0.1);
    const visor = this.mesh('box', [], eye, { emissive: eye, ei: 1.8, glow: true }, 0.4, 0.09, 0.05);
    visor.position.set(0, 1.14, -0.34);
    hip.add(chest, plate, pelvis, head, visor);
    const arms = [], legs = [];
    for (const x of [-1, 1]) {
      const a = this.limb(hip, x * 0.82, 0.85, 0, 0.95, 0.14, dark);
      const shoulder = this.mesh('box', [], trim, {}, 0.4, 0.3, 0.5);
      const fist = this.mesh('box', [], color, {}, 0.36, 0.42, 0.42);
      fist.position.y = -1.0;
      a.add(shoulder, fist);
      arms.push(a);
      const l = this.limb(body, x * 0.34, 0.95, 0, 0.9, 0.16, color);
      const foot = this.mesh('box', [], dark, {}, 0.36, 0.14, 0.6);
      foot.position.set(0, -0.88, -0.08);
      l.add(foot);
      legs.push(l);
    }
    return (s) => {
      const ph = gait([legs[0], legs[1], arms[1], arms[0]], s, 0.5, 1.5);
      hip.position.y = 1.0 + Math.abs(Math.sin(ph)) * 0.05 * Math.min(1, s.speed);
      if (s.attack > 0) arms.forEach((a) => { a.rotation.x = -2.6 * s.attack; });
    };
  },

  // somebody with no body: a figure of light that never quite touches the floor
  mind(body, { color = 0x8af0ff, core = 0xf0ffff }) {
    const fig = new THREE.Group();
    body.add(fig);
    const veil = { opacity: 0.62, emissive: color, ei: 0.55 };
    const head = this.mesh('sphere', [14, 10], color, veil, 0.2, 0.24, 0.21);
    head.position.y = 1.62;
    const chest = this.mesh('sphere', [14, 10], color, veil, 0.3, 0.4, 0.2);
    chest.position.y = 1.12;
    const trail = this.mesh('cone', [12], color, veil, 0.26, 0.95, 0.2);
    trail.rotation.x = Math.PI; trail.position.y = 0.5;
    const heart = this.mesh('ico', [0], core, { emissive: core, ei: 1.6, glow: true }, 0.13);
    heart.position.y = 1.16;
    fig.add(head, chest, trail, heart);
    const arms = [-1, 1].map((x) => {
      const pivot = new THREE.Group();
      pivot.position.set(x * 0.32, 1.36, 0);
      const seg = this.mesh('cone', [8], color, veil, 0.08, 0.7, 0.08);
      seg.rotation.x = Math.PI; seg.position.y = -0.34;
      pivot.add(seg);
      fig.add(pivot);
      return pivot;
    });
    const hand = new THREE.Group();
    hand.position.y = -0.68;
    arms[1].add(hand);
    body.userData.hand = hand;
    const rings = [0, 1].map((i) => {
      const r = this.mesh('torus', [0.03, 28], core, { emissive: color, ei: 1.2, glow: true }, 0.5 + i * 0.14);
      r.position.y = 1.15;
      fig.add(r);
      return r;
    });
    return (s) => {
      fig.position.y = 0.12 + Math.sin(s.t * 1.8) * 0.06 - (s.crouch ? 0.3 : 0);
      fig.rotation.x = -Math.min(0.4, s.speed * 0.05);
      trail.rotation.z = Math.sin(s.t * 2.3) * 0.12;
      heart.rotation.y = s.t * 1.5;
      rings.forEach((r, i) => { r.rotation.set(Math.PI / 2 + Math.sin(s.t * 0.9 + i * 2) * 0.5, s.t * (i ? -0.8 : 0.6), 0); r.visible = !i || (s.growth || 0) >= 0.5; });
      arms.forEach((a, i) => { a.rotation.z = (i ? 1 : -1) * 0.25; a.rotation.x = Math.sin(s.t * 1.4 + i * 2) * 0.12; });
      if (s.carry) arms[1].rotation.x = -1.1;
      if (s.bite > 0) arms[1].rotation.x = -1.7;
    };
  },

  // you, as a small crowd: a core, and more lights round it the more voices you carry
  swarm(body, { color = 0xffd890, core = 0xfff6e0, tint = 0x8ad8ff }) {
    const hub = new THREE.Group();
    body.add(hub);
    const heart = this.mesh('ico', [1], core, { emissive: color, ei: 1.3, glow: true }, 0.3);
    const halo = this.mesh('sphere', [16, 12], color, { opacity: 0.2, emissive: color, ei: 0.5 }, 0.62);
    hub.add(heart, halo);
    const motes = [];
    for (let i = 0; i < 24; i++) {
      const c = i % 3 ? color : tint;
      const m = this.mesh('ico', [0], c, { emissive: c, ei: 1.4, glow: true }, 0.07 + (i % 4) * 0.02);
      hub.add(m);
      motes.push(m);
    }
    return (s) => {
      hub.position.y = 1.0 + Math.sin(s.t * 1.6) * 0.1 - (s.crouch ? 0.4 : 0);
      heart.rotation.set(s.t * 0.7, s.t * 1.1, 0);
      halo.scale.setScalar(0.62 * (1 + Math.sin(s.t * 2.4) * 0.06 + (s.bite > 0 ? 0.35 : 0)));
      const n = 7 + Math.round((s.growth || 0) * (motes.length - 7)), pull = s.crouch ? 0.6 : 1;
      motes.forEach((m, i) => {
        m.visible = i < n;
        const a = i * 2.4 + s.t * (0.7 + (i % 5) * 0.16) * (i % 2 ? 1 : -1), r = (0.6 + (i % 6) * 0.09) * pull;
        // the ones behind string out into a tail as you move
        m.position.set(Math.cos(a) * r, Math.sin(a * 1.3 + i) * 0.45 * pull, Math.sin(a) * r + Math.min(0.9, s.speed * 0.09) * (i % 4) * 0.45);
      });
    };
  },

  // things made of rules rather than flesh: a solid round a light, with rings and shards about it
  construct(body, { color = 0x3a5a8a, core = 0x8af0ff, shape = 'ico', rings = 1, shards = 4, hover = 1.2, pace = 1, jitter = 0, veil = 1, hollow = false }) {
    const hub = new THREE.Group();
    body.add(hub);
    const hull = this.mesh(shape, shape === 'ico' ? [0] : [], color, { opacity: veil }, shape === 'box' ? 0.85 : 0.62);
    hub.add(hull);
    const eye = this.mesh('sphere', [12, 8], core, { emissive: core, ei: hollow ? 0 : 1.7, glow: !hollow }, 0.2);
    eye.position.z = -0.58;
    hub.add(eye);
    const hoops = Array.from({ length: rings }, (_, i) => {
      const r = this.mesh('torus', [0.05, 26], core, { emissive: core, ei: hollow ? 0.2 : 1, glow: true }, 0.92 + i * 0.16);
      hub.add(r);
      return r;
    });
    const orbit = new THREE.Group();
    hub.add(orbit);
    const bits = Array.from({ length: shards }, (_, i) => {
      const m = this.mesh('cone', [4], color, {}, 0.12, 0.42, 0.12);
      m.userData.a = (i / shards) * TAU;
      orbit.add(m);
      return m;
    });
    return (s) => {
      hub.position.y = s.dead ? 0.4 : hover + Math.sin(s.t * 1.5 * pace) * 0.1;
      if (jitter) hub.position.set(Math.round(Math.sin(s.t * 13) * 2) * jitter, hub.position.y, Math.round(Math.cos(s.t * 17) * 2) * jitter);
      hull.rotation.set(s.t * 0.4 * pace, s.t * 0.7 * pace, 0);
      eye.scale.setScalar(0.2 * (1 + s.attack * 0.9));
      hoops.forEach((h, i) => { h.rotation.set(Math.PI / 2 + Math.sin(s.t * 0.8 * pace + i * 1.7) * 0.7, s.t * (i % 2 ? -1 : 1) * pace, 0); });
      orbit.rotation.y = s.t * 0.9 * pace;
      // the shards fold out before it strikes
      bits.forEach((m) => { const r = 0.95 + s.attack * 0.45, a = m.userData.a; m.position.set(Math.cos(a) * r, Math.sin(a * 2 + s.t) * 0.12, Math.sin(a) * r); m.rotation.set(0, -a, -Math.PI / 2 * s.attack); });
    };
  },
};

// Kinds used by the game, mapped onto the builders above with their looks.
export const LOOKS = {
  // player forms
  cell: ['cell', {}],
  finling: ['fish', { len: 1.6 }],
  finlingJaws: ['fish', { len: 1.7, jaw: true, teeth: true, color: 0x5ab0d8 }],
  fishapod: ['fish', { len: 1.8, legs: true, eyesTop: true, jaw: true, color: 0x7a9a5a, belly: 0xd8d0a0, fin: 0x5a7a4a }],
  shrew: ['quad', { color: 0x8a6a5a, color2: 0xd0b8a0, len: 0.9, h: 0.32, girth: 0.3, head: 0.22, snout: 0.3, tail: 0.7, tailR: 0.04, legR: 0.05, ears: 0.6, earLen: 0.18 }],
  ape: ['ape', {}],
  human: ['human', {}],
  // the pool
  gulper: ['cell', { color: 0xd88ab0, nucleus: 0x5a1a3a, gulper: true }],
  greatgulper: ['cell', { color: 0xb05a88, nucleus: 0x3a0a28, gulper: true }],
  sulphur: ['bacterium', { color: 0xb8c04a }],
  purple: ['bacterium', { color: 0x9a6ad8 }],
  amber: ['bacterium', { color: 0xe0a040 }],
  // the reef
  raker: ['raker', {}],
  trilobite: ['trilobite', {}],
  jelly: ['jelly', {}],
  nautilus: ['nautilus', {}],
  // the shore
  lurker: ['fish', { len: 2.2, jaw: true, teeth: true, color: 0x4a5a4a, belly: 0x8a9a7a, fin: 0x3a4a3a }],
  scorpion: ['arthropod', {}],
  millipede: ['millipede', {}],
  lungfish: ['fish', { len: 2.4, legs: true, color: 0x6a7a6a, belly: 0xa0a890, fin: 0x5a6a5a, eyesTop: true }],
  // the night
  snapper: ['theropod', { color: 0x6a7a4a, stripes: 0x2a3a1a }],
  stalker: ['theropod', { color: 0x5a4a3a, color2: 0xa09070, stripes: 0x3a2a1a, arm: 0.2 }],
  beetle: ['beetle', {}],
  scar: ['quad', { color: 0x5a4a3a, color2: 0x9a8a70, len: 1.1, h: 0.4, girth: 0.36, head: 0.26, snout: 0.3, tail: 0.8, tailR: 0.05, legR: 0.06, ears: 0.5 }],
  whiskers: ['quad', { color: 0x9a9aa0, color2: 0xd0d0d0, len: 0.9, h: 0.32, girth: 0.3, head: 0.22, snout: 0.3, tail: 0.7, tailR: 0.04, legR: 0.05, ears: 0.6 }],
  // the canopy
  cat: ['quad', { color: 0xc09050, color2: 0xe8d0a0, len: 1.9, h: 0.7, girth: 0.38, head: 0.32, snout: 0.18, tail: 1.3, legR: 0.1, ears: 0.6, earLen: 0.12, spots: 14, nose: 0x6a3a2a }],
  bigbrow: ['ape', { color: 0x3a2a22, size: 1.2, silver: true }],
  troop: ['ape', { color: 0x7a6a5a, face: 0xc0a090 }],
  // the savanna
  lion: ['quad', { color: 0xc8a060, color2: 0xe8d0a0, len: 2.0, h: 0.8, girth: 0.45, head: 0.38, snout: 0.22, tail: 1.2, legR: 0.12, ears: 0.4, earLen: 0.1, mane: 1, nose: 0x5a3a2a }],
  hyena: ['quad', { color: 0x9a8a60, color2: 0xc0b080, len: 1.4, h: 0.65, girth: 0.34, head: 0.3, snout: 0.25, tail: 0.5, legR: 0.08, ears: 0.6, earLen: 0.14, spots: 12, slope: 0.25 }],
  hare: ['quad', { color: 0xa08a6a, color2: 0xe0d0c0, len: 0.7, h: 0.3, girth: 0.25, head: 0.18, snout: 0.12, tail: 0.15, tailR: 0.1, legR: 0.05, ears: 1.4, earLen: 0.35 }],
  elder: ['human', { grey: true, wrap: 0x6a4a2a, skin: 0x8a5a3a }],
  // the city
  cyborg: ['cyborg', {}],
  drone: ['drone', {}],
  warden: ['robot', {}],
  crawler: ['beetle', { color: 0xa8b0bc }],
  doc: ['cyborg', { full: true, grey: true, skin: 0xb08058, coat: 0x8a4456, collar: 0xe0c080, glow: 0xffb04a }],
  // the lattice
  mind: ['mind', {}],
  sentinel: ['construct', { color: 0xd8e4f4, core: 0xff5a6a, rings: 1, shards: 6 }],
  daemon: ['construct', { color: 0x5a2a6a, core: 0xff6af0, shape: 'box', rings: 3, shards: 8, hover: 1.15, pace: 0.6 }],
  glitch: ['construct', { color: 0x9aff8a, core: 0xe8ffe0, shape: 'box', rings: 0, shards: 0, hover: 1.4, pace: 4, jitter: 0.07 }],
  librarian: ['construct', { color: 0xf0d890, core: 0xfff4c8, rings: 2, shards: 0, hover: 1.5, pace: 0.5 }],
  // the chorus
  swarmling: ['swarm', {}],
  hush: ['construct', { color: 0x08060e, core: 0x2a2040, rings: 1, shards: 5, hover: 1.1, pace: 0.7, hollow: true }],
  silence: ['construct', { color: 0x050308, core: 0x3a2458, rings: 4, shards: 12, hover: 1.1, pace: 0.4, hollow: true }],
  voice: ['construct', { color: 0xffe8b0, core: 0xffffff, rings: 1, shards: 0, hover: 2.2, pace: 1.6 }],
  firstvoice: ['swarm', { color: 0xffb0d8, core: 0xfff0f8, tint: 0xffe08a }],
  // above the water
  bird: ['bird', {}],
};

// How big each looks against its collision radius.
export const LOOK_SCALE = {
  cell: 1, gulper: 1, greatgulper: 1, sulphur: 0.9, purple: 0.9, amber: 0.9,
  finling: 1.3, finlingJaws: 1.3, raker: 0.95, trilobite: 1.1, jelly: 1, nautilus: 1.1,
  fishapod: 1.1, lurker: 0.9, scorpion: 1.0, millipede: 1.1, lungfish: 0.8,
  shrew: 1.6, snapper: 1.15, stalker: 1.2, beetle: 1.5, scar: 1.4, whiskers: 1.6,
  ape: 1.5, cat: 1.05, bigbrow: 1.45, troop: 1.5,
  human: 1.75, lion: 1.05, hyena: 1.05, hare: 1.3, elder: 1.75,
  cyborg: 1.75, drone: 1.15, warden: 1.25, crawler: 1.3, doc: 1.75,
  mind: 1.75, sentinel: 1.2, daemon: 1.25, glitch: 1.2, librarian: 1.2,
  swarmling: 1.3, hush: 1.2, silence: 1.25, voice: 1.0, firstvoice: 1.2,
};
