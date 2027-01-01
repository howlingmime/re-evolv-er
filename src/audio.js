// Procedural Web Audio: no sound files. Each stage has its own bed of sound
// (bubbling water, surf, night insects, birds, wind), and every bite, splash
// and roar is synthesised, in the spirit of SoliStation's audio engine.

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.bed = null;
    this.stageId = null;
    this.tickT = 0;
  }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    this.master.connect(ctx.destination);
    const len = ctx.sampleRate * 2.2;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    this.verb = ctx.createConvolver();
    this.verb.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.45;
    this.verb.connect(wet).connect(this.master);
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    if (this.stageId) this.setStage(this.stageId);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  out(node, wet = 0.4) {
    node.connect(this.master);
    if (wet > 0) { const g = this.ctx.createGain(); g.gain.value = wet; node.connect(g).connect(this.verb); }
  }

  // A bed of sound for the stage: filtered noise plus a slow chord.
  setStage(id) {
    this.stageId = id;
    if (!this.ctx) return;
    const ctx = this.ctx;
    if (this.bed) { const old = this.bed; old.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.5); setTimeout(() => old.nodes.forEach((n) => { try { n.stop(); } catch { /* already stopped */ } }), 2500); }
    const BEDS = {
      pool: { noise: [500, 'lowpass', 0.06], chord: [110, 164.8, 220, 277.2], type: 'sine', g: 0.04 },
      reef: { noise: [700, 'lowpass', 0.08], chord: [130.8, 196, 261.6, 329.6], type: 'sine', g: 0.035 },
      shore: { noise: [900, 'bandpass', 0.12], chord: [98, 146.8, 196], type: 'triangle', g: 0.025, swell: 0.12 },
      night: { noise: [5200, 'bandpass', 0.025], chord: [65.4, 98, 123.5], type: 'triangle', g: 0.05 },
      canopy: { noise: [2200, 'bandpass', 0.03], chord: [146.8, 220, 293.7], type: 'sine', g: 0.025 },
      savanna: { noise: [400, 'lowpass', 0.09], chord: [87.3, 130.8, 174.6], type: 'triangle', g: 0.035, swell: 0.08 },
      city: { noise: [1800, 'lowpass', 0.07], chord: [55, 82.4, 110, 130.8], type: 'sawtooth', g: 0.022 },
      lattice: { noise: [6000, 'bandpass', 0.01], chord: [110, 164.8, 246.9, 370], type: 'square', g: 0.014 },
      chorus: { noise: [300, 'lowpass', 0.03], chord: [130.8, 164.8, 196, 246.9, 293.7], type: 'sine', g: 0.045, swell: 0.02 },
    };
    const b = BEDS[id] || BEDS.pool;
    const gain = ctx.createGain(); gain.gain.value = 0; gain.gain.setTargetAtTime(1, ctx.currentTime, 1.2);
    this.out(gain, 0.3);
    const nodes = [];
    const n = ctx.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    const f = ctx.createBiquadFilter(); f.type = b.noise[1]; f.frequency.value = b.noise[0]; f.Q.value = 0.7;
    const ng = ctx.createGain(); ng.gain.value = b.noise[2];
    if (b.swell) {
      // waves or wind: the noise rises and falls
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.12;
      const lg = ctx.createGain(); lg.gain.value = b.swell;
      lfo.connect(lg).connect(ng.gain); lfo.start(); nodes.push(lfo);
    }
    n.connect(f).connect(ng).connect(gain); n.start(); nodes.push(n);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600;
    const cg = ctx.createGain(); cg.gain.value = b.g;
    for (const fr of b.chord) {
      const o = ctx.createOscillator(); o.type = b.type; o.frequency.value = fr; o.detune.value = Math.random() * 8 - 4;
      o.connect(lp); o.start(); nodes.push(o);
    }
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lg = ctx.createGain(); lg.gain.value = 250;
    lfo.connect(lg).connect(lp.frequency); lfo.start(); nodes.push(lfo);
    lp.connect(cg).connect(gain);
    this.bed = { gain, nodes };
  }

  // Little sounds of the place, now and then.
  tick(dt, game) {
    if (!this.ctx || this.muted) return;
    this.tickT -= dt;
    if (this.tickT > 0) return;
    const id = this.stageId;
    this.tickT = 0.8 + Math.random() * 2.5;
    if (id === 'pool' || id === 'reef') this.tone(900 + Math.random() * 900, 0.12, { type: 'sine', gain: 0.03, slide: 1.6, wet: 0.6 });
    else if (id === 'night') { for (let i = 0; i < 3; i++) this.tone(4200 + Math.random() * 300, 0.04, { type: 'square', gain: 0.008, at: i * 0.07, wet: 0.2 }); }
    else if (id === 'canopy') { const f = 1400 + Math.random() * 900; this.tone(f, 0.12, { gain: 0.03, slide: 1.3 }); this.tone(f * 1.2, 0.1, { gain: 0.025, at: 0.14, slide: 0.8 }); }
    else if (id === 'shore' && Math.random() < 0.4) this.noise(1.6, { freq: 600, type: 'lowpass', gain: 0.07, attack: 0.6, wet: 0.3 });
    else if (id === 'savanna' && game?.vars.dusk > 0.4 && Math.random() < 0.3) this.tone(3000, 0.05, { type: 'square', gain: 0.006 });
    else if (id === 'city') { if (Math.random() < 0.5) this.noise(0.5, { freq: 3200, q: 0.8, gain: 0.03, attack: 0.1 }); else this.tone(80, 0.6, { type: 'sawtooth', gain: 0.02, slide: 1.3, wet: 0.8 }); }
    else if (id === 'lattice') { const f = [440, 554, 659, 880][Math.floor(Math.random() * 4)]; for (let i = 0; i < 3; i++) this.tone(f * (1 + i * 0.5), 0.05, { type: 'square', gain: 0.008, at: i * 0.06, wet: 0.7 }); }
    else if (id === 'chorus') this.tone([262, 330, 392, 494, 587][Math.floor(Math.random() * 5)], 2.4, { gain: 0.025, attack: 0.8, wet: 1 });
  }

  noise(dur, { freq = 800, q = 1, type = 'bandpass', gain = 0.3, attack = 0.005, wet = 0.3, at = 0 } = {}) {
    const ctx = this.ctx, t = ctx.currentTime + at;
    const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; // the buffer is shorter than many sounds
    s.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g); this.out(g, wet);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }

  tone(freq, dur, { type = 'sine', gain = 0.2, attack = 0.005, wet = 0.4, at = 0, slide = 0 } = {}) {
    const ctx = this.ctx, t = ctx.currentTime + at;
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); this.out(g, wet);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // the three spires of the Chorus: deep, middle, high
  spire(n, at = 0, gain = 0.12) {
    const f = [130.8, 196, 329.6][n];
    this.tone(f, 2.6, { gain, attack: 0.03, wet: 1, at });
    this.tone(f * 2, 1.8, { gain: gain * 0.4, attack: 0.03, wet: 1, at });
  }

  voice(type) {
    switch (type) {
      case 'gulper': case 'greatgulper': return this.tone(type === 'gulper' ? 180 : 90, 0.7, { type: 'sine', gain: 0.12, slide: 0.5, wet: 0.7 });
      case 'raker': return this.noise(0.5, { freq: 2600, q: 5, gain: 0.18 });
      case 'lurker': return this.tone(70, 1.0, { type: 'sine', gain: 0.18, slide: 0.6, wet: 0.8 });
      case 'scorpion': return [0, 1, 2].forEach((i) => this.noise(0.06, { freq: 3500, q: 6, gain: 0.12, at: i * 0.07 }));
      case 'snapper': return this.tone(700, 0.35, { type: 'sawtooth', gain: 0.07, slide: 1.8 });
      case 'stalker': this.noise(2.0, { freq: 180, q: 0.6, gain: 0.6, attack: 0.15, wet: 1 }); return [55, 73, 98].forEach((f) => this.tone(f, 1.8, { type: 'sawtooth', gain: 0.08, attack: 0.2, slide: 0.6, wet: 0.9 }));
      case 'scar': return this.tone(1800, 0.25, { type: 'square', gain: 0.04, slide: 0.7 });
      case 'cat': case 'lion': this.noise(1.2, { freq: 260, q: 0.8, gain: 0.4, attack: 0.1, wet: 0.7 }); return this.tone(type === 'lion' ? 90 : 140, 1.0, { type: 'sawtooth', gain: 0.07, slide: 0.7 });
      case 'bigbrow': return [0, 1, 2, 3].forEach((i) => this.noise(0.08, { freq: 220, q: 1, gain: 0.3, at: i * 0.11, type: 'lowpass' }));
      case 'hyena': return [0, 1, 2].forEach((i) => this.tone(600 + i * 150, 0.18, { type: 'triangle', gain: 0.05, at: i * 0.16, slide: 1.4 }));
      case 'drone': return [0, 1].forEach((i) => this.tone(1100, 0.12, { type: 'square', gain: 0.04, at: i * 0.16, slide: 1.3 }));
      case 'warden': this.noise(0.9, { freq: 140, q: 0.7, gain: 0.5, attack: 0.05, wet: 0.7 }); return this.tone(65, 1.1, { type: 'square', gain: 0.08, slide: 1.5 });
      case 'sentinel': return [0, 1, 2].forEach((i) => this.tone(1760 - i * 400, 0.09, { type: 'square', gain: 0.035, at: i * 0.09, wet: 0.6 }));
      case 'daemon': return [92, 98, 139].forEach((f) => this.tone(f, 1.4, { type: 'square', gain: 0.05, attack: 0.1, slide: 0.7, wet: 0.9 }));
      // the Hush make no sound: what you hear is the song being sucked out of the air
      case 'hush': case 'silence': return this.noise(1.1, { freq: type === 'hush' ? 900 : 400, q: 0.6, gain: 0.3, attack: 0.9, wet: 0.9 });
      default: return this.tone(300, 0.3, { type: 'sawtooth', gain: 0.05 });
    }
  }

  event(e, game) {
    if (!this.ctx) return;
    const water = game?.stage.medium === 'water';
    switch (e.type) {
      case 'step':
        if (game?.form.glide) return this.tone(e.sprint ? 520 : 390, 0.18, { gain: e.crouch ? 0.006 : e.sprint ? 0.025 : 0.014, attack: 0.05, wet: 0.7 });
        if (water) return this.noise(0.35, { freq: 400, type: 'lowpass', gain: e.sprint ? 0.08 : 0.04, attack: 0.1, wet: 0.5 });
        return this.noise(0.1, { freq: e.water ? 700 : e.crouch ? 600 : 1100, q: 1.2, gain: e.crouch ? 0.03 : e.sprint ? 0.12 : 0.07, wet: 0.15 });
      case 'bite': return this.noise(0.12, { freq: water ? 900 : 1600, q: 1, gain: 0.08, attack: 0.02, wet: 0.1 });
      case 'eat': this.tone(880, 0.08, { gain: 0.06 }); return this.tone(1320, 0.12, { gain: 0.05, at: 0.06 });
      case 'grown': return [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.5, { gain: 0.06, at: i * 0.09, wet: 0.7 }));
      case 'hit': this.noise(0.15, { freq: 500, gain: 0.3, wet: 0.2 }); return e.sneak ? this.tone(880, 0.4, { type: 'triangle', gain: 0.08 }) : null;
      case 'clang': return this.tone(1200, 0.3, { type: 'square', gain: 0.04, wet: 0.5 });
      case 'kill': return e.boss ? this.tone(110, 2.5, { type: 'sawtooth', gain: 0.12, slide: 0.3, wet: 1 }) : this.noise(0.3, { freq: 300, type: 'lowpass', gain: 0.25, wet: 0.4 });
      case 'hurt': case 'sting': this.noise(0.2, { freq: 260, type: 'lowpass', gain: 0.45, wet: 0.1 }); return this.tone(200, 0.3, { type: 'sawtooth', gain: 0.07, slide: 0.6 });
      case 'spotted': case 'wake': return this.voice(e.ctype);
      case 'windup': return this.noise(0.25, { freq: 400, q: 1, gain: 0.08, attack: 0.15 });
      case 'take': case 'drop': return this.tone(660, 0.08, { type: 'triangle', gain: 0.06 });
      case 'use': return this.tone(440, 0.1, { type: 'triangle', gain: 0.05 });
      case 'say': return this.tone(330, 0.25, { gain: 0.03, wet: 0.6 });
      case 'found': case 'sense': return [784, 988, 1175].forEach((f, i) => this.tone(f, 0.6, { gain: 0.03, at: i * 0.12, wet: 0.9 }));
      case 'death': return [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.7, { type: 'triangle', gain: 0.08, at: i * 0.22, wet: 0.8 }));
      case 'evolve': return [262, 330, 392, 523, 659, 784, 1047].forEach((f, i) => this.tone(f, 1.6, { type: 'sine', gain: 0.07, at: i * 0.14, wet: 1 }));
      case 'birdSpot': return [0, 1].forEach((i) => this.tone(1500 - i * 300, 0.35, { type: 'triangle', gain: 0.05, at: i * 0.3, slide: 0.7, wet: 0.8 }));
      case 'birdDive': return this.noise(1.0, { freq: 1200, q: 0.7, gain: 0.25, attack: 0.6, wet: 0.3 });
      case 'birdHit': case 'birdMiss': return this.noise(0.5, { freq: 700, type: 'lowpass', gain: 0.4, wet: 0.6 });
      case 'tideIn': return this.noise(3, { freq: 500, type: 'lowpass', gain: 0.2, attack: 1.2, wet: 0.5 });
      case 'climb': return this.noise(0.3, { freq: 2000, q: 1, gain: 0.08 });
      case 'crack': case 'craft': return [0, 1, 2].forEach((i) => this.noise(0.05, { freq: 3000, q: 3, gain: 0.3, at: i * 0.12 }));
      case 'splice': return [0, 1, 2, 3].forEach((i) => this.noise(0.09, { freq: 4200, q: 2, gain: 0.22, at: i * 0.09 }));
      case 'brownout': return this.tone(120, 1.6, { type: 'sawtooth', gain: 0.07, slide: 0.35, wet: 0.7 });
      case 'lightsOn': return this.tone(60, 0.9, { type: 'sawtooth', gain: 0.05, slide: 2, wet: 0.5 });
      case 'gate': return this.tone(e.gate === 'a' ? 330 : 247, 0.3, { type: 'triangle', gain: 0.03, slide: 0.8, wet: 0.7 });
      case 'copyLeft': return [880, 660].forEach((f, i) => this.tone(f, 0.5, { gain: 0.05, at: i * 0.15, wet: 0.9 }));
      case 'note': return this.spire(e.note);
      case 'chord': return [0, 1, 2].forEach((n) => this.spire(n, 0.5 + n * 0.7, 0.05));
      case 'fire': case 'emberOut': return this.noise(1.2, { freq: 1500, q: 0.6, gain: 0.15, attack: 0.3 });
      default: return null;
    }
  }
}
