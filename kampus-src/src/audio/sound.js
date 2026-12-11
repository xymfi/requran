// All sound is synthesised with the Web Audio API — no audio files, nothing to license.
//   ambience: birds by day, crickets and frogs by night, wind that rises with speed, lapping water by the lakes
//   you: footsteps, engine notes for the motorcycle and the bus
//   world: nearby traffic, horns, the bus pulling in (air brakes + door chime)
//   game: Nur chime, mission jingle, a soft bell when a prayer time begins, speech blips
// Positional sounds are panned and attenuated by hand relative to the camera.

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.birdT = 1;
    this.frogT = 3;
    this.listener = { x: 0, z: 0, rx: 1, rz: 0 };
  }

  // must be called from a user gesture (the start button)
  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    // shared noise buffers
    const len = ctx.sampleRate * 2;
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = this.white.getChannelData(0), b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      w[i] = Math.random() * 2 - 1;
      last = (last + 0.02 * w[i]) / 1.02;
      b[i] = last * 3.5;
    }

    // wind
    this.wind = this.loopNoise(this.brown, "lowpass", 520, 0.03);
    // lake water
    this.water = this.loopNoise(this.white, "lowpass", 380, 0);
    // crickets: a high tone chopped by a fast pulse, gated slowly
    this.crickets = ctx.createGain();
    this.crickets.gain.value = 0;
    this.crickets.connect(this.master);
    for (const [f, rate] of [[4300, 27], [4750, 33]]) {
      const o = ctx.createOscillator(), g = ctx.createGain(), gate = ctx.createGain();
      o.frequency.value = f;
      g.gain.value = 0;
      this.lfo(rate, 0.5, g.gain, "square", 0.5);
      gate.gain.value = 0;
      this.lfo(0.45 + Math.random() * 0.3, 0.5, gate.gain, "sine", 0.5);
      o.connect(g).connect(gate).connect(this.crickets);
      o.start();
    }
    // engine for the player's vehicle (two oscillators through a lowpass)
    this.engine = this.makeEngine(0);
    // up to three traffic voices
    this.traffic = [0, 1, 2].map(() => this.makeEngine(0, true));
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  // ---------- building blocks ----------
  loopNoise(buf, type, freq, gain) {
    const ctx = this.ctx, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf;
    src.loop = true;
    f.type = type;
    f.frequency.value = freq;
    g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master);
    src.start();
    return { src, filter: f, gain: g };
  }

  lfo(rate, depth, param, type = "sine", offset = 0) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = rate;
    g.gain.value = depth;
    o.connect(g).connect(param);
    if (offset) { const c = this.ctx.createConstantSource(); c.offset.value = offset; c.connect(param); c.start(); }
    o.start();
    return o;
  }

  makeEngine(gain, panned = false) {
    const ctx = this.ctx, a = ctx.createOscillator(), b = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    a.type = "sawtooth";
    b.type = "square";
    f.type = "lowpass";
    f.frequency.value = 300;
    g.gain.value = gain;
    a.connect(f);
    const bg = ctx.createGain();
    bg.gain.value = 0.5;
    b.connect(bg).connect(f);
    let out = f.connect(g);
    let pan = null;
    if (panned && ctx.createStereoPanner) { pan = ctx.createStereoPanner(); out = out.connect(pan); }
    out.connect(this.master);
    a.start(); b.start();
    return { a, b, f, g, pan };
  }

  // stereo pan and distance gain for a source at (x, z)
  place(x, z, ref = 8) {
    const L = this.listener, dx = x - L.x, dz = z - L.z, d = Math.hypot(dx, dz) || 1;
    return { pan: Math.max(-1, Math.min(1, (dx * L.rx + dz * L.rz) / d)), gain: 1 / (1 + (d / ref) ** 2), d };
  }

  // a short enveloped tone
  tone(freq, { type = "sine", dur = 0.25, gain = 0.1, at = 0, slide = 0, pan = 0 } = {}) {
    const ctx = this.ctx, t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o.connect(g);
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node = node.connect(p); }
    node.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // a burst of filtered noise
  burst({ type = "bandpass", freq = 1200, q = 1, dur = 0.08, gain = 0.1, at = 0, pan = 0 } = {}) {
    const ctx = this.ctx, t = ctx.currentTime + at, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.white;
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = src.connect(f).connect(g);
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node = node.connect(p); }
    node.connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  // ---------- one-shots ----------
  step(run) {
    if (!this.ctx) return;
    this.burst({ freq: 900 + Math.random() * 500, q: 0.9, dur: run ? 0.07 : 0.055, gain: run ? 0.07 : 0.045 });
    this.burst({ type: "lowpass", freq: 220, q: 0.7, dur: 0.06, gain: run ? 0.08 : 0.05 });
  }
  nur() {
    if (!this.ctx) return;
    [1318.5, 1568, 1975.5].forEach((f, i) => this.tone(f, { dur: 0.45, gain: 0.07, at: i * 0.06 }));
    this.tone(2637, { type: "triangle", dur: 0.6, gain: 0.025, at: 0.18 });
  }
  jingle() {
    if (!this.ctx) return;
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => this.tone(f, { type: "triangle", dur: 0.35, gain: 0.09, at: i * 0.11 }));
    for (const f of [523.3, 659.3, 784]) this.tone(f, { dur: 1.2, gain: 0.05, at: 0.48 });
  }
  bell() {
    if (!this.ctx) return;
    for (const [f, g] of [[523.3, 0.08], [784, 0.04], [1046.5, 0.025]]) this.tone(f, { dur: 2.6, gain: g });
  }
  blip(x, z) {
    if (!this.ctx) return;
    const p = this.place(x, z, 5);
    if (p.d > 30) return;
    this.tone(520 + Math.random() * 200, { type: "triangle", dur: 0.09, gain: 0.05 * p.gain + 0.01, slide: 260, pan: p.pan });
    this.tone(700 + Math.random() * 200, { type: "triangle", dur: 0.08, gain: 0.04 * p.gain + 0.01, at: 0.1, slide: -150, pan: p.pan });
  }
  click() { if (this.ctx) this.tone(1200, { type: "square", dur: 0.03, gain: 0.02 }); }
  horn(x, z) {
    if (!this.ctx) return;
    const p = this.place(x, z, 14);
    if (p.d > 120) return;
    for (const at of [0, 0.32])
      for (const f of [392, 494]) this.tone(f, { type: "square", dur: 0.22, gain: 0.05 * p.gain, at, pan: p.pan });
  }
  busStop(x, z, arriving) {
    if (!this.ctx) return;
    const p = this.place(x, z, 12);
    if (p.d > 90) return;
    if (arriving) this.burst({ type: "highpass", freq: 2500, q: 0.5, dur: 0.7, gain: 0.09 * p.gain, pan: p.pan });
    this.tone(880, { dur: 0.5, gain: 0.05 * p.gain, at: arriving ? 0.5 : 0, pan: p.pan });
    this.tone(660, { dur: 0.7, gain: 0.05 * p.gain, at: arriving ? 0.78 : 0.28, pan: p.pan });
  }

  // ---------- per frame ----------
  // s: { listener, day, night, speed, vehicle: null|"bike"|"bus"|"car", throttle, water (0..1), cars: [{x, z, speed}] }
  update(dt, s) {
    if (!this.ctx || this.ctx.state !== "running") return;
    this.listener = s.listener;
    const t = this.ctx.currentTime, ease = 0.15;
    this.wind.gain.gain.setTargetAtTime(0.025 + Math.min(0.22, (s.speed / 20) ** 2 * 0.22), t, ease);
    this.wind.filter.frequency.setTargetAtTime(420 + s.speed * 40, t, ease);
    this.crickets.gain.setTargetAtTime(0.012 * s.night, t, 0.5);
    this.water.filter.frequency.setTargetAtTime(300 + s.water * 200, t, 0.3);
    this.water.gain.gain.setTargetAtTime(0.05 * s.water * (0.7 + 0.3 * Math.sin(t * 1.9) * Math.sin(t * 0.7)), t, 0.3);

    // engine
    const E = this.engine;
    if (s.vehicle) {
      const bus = s.vehicle === "bus", car = s.vehicle === "car", v = s.speed;
      // the car: a small petrol engine, between the bus diesel and the bike
      const f = bus ? 34 + v * 4.2 : car ? 42 + v * 5.5 + s.throttle * 10 : 58 + v * 8.5 + s.throttle * 12;
      E.a.frequency.setTargetAtTime(f, t, 0.08);
      E.b.frequency.setTargetAtTime(f * (bus ? 0.5 : car ? 0.75 : 1.01), t, 0.08);
      E.f.frequency.setTargetAtTime((bus ? 240 : car ? 300 : 420) + v * (bus ? 25 : car ? 35 : 60) + s.throttle * 300, t, 0.08);
      E.g.gain.setTargetAtTime((bus ? 0.06 : car ? 0.045 : 0.045) + s.throttle * 0.03, t, 0.1);
    } else E.g.gain.setTargetAtTime(0, t, 0.15);

    // traffic
    this.traffic.forEach((V, i) => {
      const c = s.cars[i];
      if (!c) { V.g.gain.setTargetAtTime(0, t, 0.2); return; }
      const p = this.place(c.x, c.z, 9), f = (c.bus ? 30 : 40) + c.speed * (c.bus ? 3.5 : 5);
      V.a.frequency.setTargetAtTime(f, t, 0.1);
      V.b.frequency.setTargetAtTime(f * 0.5, t, 0.1);
      V.f.frequency.setTargetAtTime(200 + c.speed * 25, t, 0.1);
      V.g.gain.setTargetAtTime((c.bus ? 0.05 : 0.035) * p.gain * (0.4 + Math.min(1, c.speed / 6)), t, 0.15);
      if (V.pan) V.pan.pan.setTargetAtTime(p.pan, t, 0.1);
    });

    // birds by day: short phrases of chirps from random directions
    if ((this.birdT -= dt) <= 0) {
      this.birdT = 1.2 + Math.random() * 3.5;
      if (s.day > 0.3) {
        const base = 2600 + Math.random() * 1800, n = 2 + Math.floor(Math.random() * 5), pan = Math.random() * 1.6 - 0.8, g = 0.018 * s.day;
        for (let k = 0; k < n; k++) this.tone(base * (0.9 + Math.random() * 0.25), { dur: 0.07, gain: g, at: k * 0.11, slide: (Math.random() < 0.5 ? 1 : -1) * 900, pan });
      }
    }
    // frogs near water at night
    if ((this.frogT -= dt) <= 0) {
      this.frogT = 0.8 + Math.random() * 2.5;
      if (s.night > 0.5 && s.water > 0.15) {
        const pan = Math.random() * 1.4 - 0.7;
        for (let k = 0; k < 3; k++) this.tone(140 + Math.random() * 30, { type: "square", dur: 0.06, gain: 0.02 * s.water, at: k * 0.09, slide: -40, pan });
      }
    }
  }
}
