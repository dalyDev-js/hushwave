// Hushwave audio engine: every sound is synthesized live with the Web Audio API.
// No samples, no network. Each layer owns a GainNode feeding the master bus.

export type LayerId =
  | "rain"
  | "thunder"
  | "wind"
  | "waves"
  | "fire"
  | "birds"
  | "crickets"
  | "stream"
  | "brown"
  | "drone";

type Layer = {
  out: GainNode;
  /** schedule discrete events between `from` and `to` (audio clock seconds) */
  tick?: (from: number, to: number) => void;
  nextAt: number;
  level: number;
};

const LOOKAHEAD = 1.5; // seconds; generous so throttled background timers don't gap

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A short silent WAV as a data URI. Playing it through an <audio> element puts iOS
 * into the "media playback" audio session, so Web Audio is no longer muted by the
 * ring/silent switch. */
function silentWav(): string {
  const rate = 8000, samples = 800; // 0.1 s
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const str = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + samples, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, "data"); v.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) v.setUint8(44 + i, 128); // 8-bit silence
  let bin = "";
  new Uint8Array(buf).forEach(b => (bin += String.fromCharCode(b)));
  return "data:audio/wav;base64," + btoa(bin);
}

export class Engine {
  ctx: AudioContext;
  master: GainNode;
  analyser: AnalyserNode;
  private bus: GainNode;
  private layers = new Map<LayerId, Layer>();
  private buffers: { white: AudioBuffer; pink: AudioBuffer; brown: AudioBuffer };
  private timer: number | undefined;
  private keepAlive: HTMLAudioElement;
  private wantPlaying = false;

  constructor() {
    // Safari 16.4+: ask for a playback session so the silent switch doesn't mute us
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) {
      try {
        session.type = "playback";
      } catch {}
    }
    this.ctx = new AudioContext({ latencyHint: "playback" });
    this.keepAlive = new Audio(silentWav());
    this.keepAlive.loop = true;
    this.keepAlive.setAttribute("playsinline", "");
    this.keepAlive.setAttribute("x-webkit-airplay", "deny");
    // iOS can leave the context "interrupted" after a call, Siri or backgrounding
    const revive = () => {
      if (this.wantPlaying && this.ctx.state !== "running" && document.visibilityState === "visible") {
        this.keepAlive.play().catch(() => {});
        this.ctx.resume().catch(() => {});
      }
    };
    this.ctx.addEventListener("statechange", revive);
    document.addEventListener("visibilitychange", revive);
    for (const ev of ["pointerdown", "touchend", "keydown"]) window.addEventListener(ev, revive, { passive: true });
    this.bus = this.ctx.createGain();
    this.master = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    comp.knee.value = 12;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.85;
    this.bus.connect(comp).connect(this.master).connect(this.analyser).connect(this.ctx.destination);
    this.buffers = {
      white: this.noise("white"),
      pink: this.noise("pink"),
      brown: this.noise("brown"),
    };
  }

  // ---------- noise sources ----------

  private noise(kind: "white" | "pink" | "brown"): AudioBuffer {
    const len = this.ctx.sampleRate * 6;
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === "white") d[i] = w * 0.5;
        else if (kind === "pink") {
          // Paul Kellet's refined pink filter
          b0 = 0.99886 * b0 + w * 0.0555179;
          b1 = 0.99332 * b1 + w * 0.0750759;
          b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856;
          b4 = 0.55 * b4 + w * 0.5329522;
          b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
          b6 = w * 0.115926;
        } else {
          last = (last + 0.02 * w) / 1.02;
          d[i] = last * 3.5;
        }
      }
      // crossfade the loop seam
      const fade = 2048;
      for (let i = 0; i < fade; i++) {
        const t = i / fade;
        d[len - fade + i] = d[len - fade + i] * (1 - t) + d[i] * t;
      }
    }
    return buf;
  }

  private loop(kind: "white" | "pink" | "brown") {
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[kind];
    src.loop = true;
    src.loopStart = 0;
    src.loopEnd = src.buffer.duration - 2048 / this.ctx.sampleRate;
    src.start(this.ctx.currentTime, Math.random() * 5);
    return src;
  }

  private lfo(freq: number, depth: number, target: AudioParam, type: OscillatorType = "sine") {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = depth;
    o.connect(g).connect(target);
    o.start();
    return o;
  }

  private filter(type: BiquadFilterType, freq: number, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  private gain(v: number) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  private panner(v: number) {
    const p = this.ctx.createStereoPanner();
    p.pan.value = v;
    return p;
  }

  /** a short filtered noise burst, used for drops, crackles, pebbles */
  private burst(t: number, dest: AudioNode, opts: { freq: number; q: number; peak: number; decay: number; pan: number; type?: BiquadFilterType }) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.white;
    const f = this.filter(opts.type ?? "bandpass", opts.freq, opts.q);
    const g = this.ctx.createGain();
    const p = this.panner(opts.pan);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(opts.peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + opts.decay);
    src.connect(f).connect(g).connect(p).connect(dest);
    src.start(t, Math.random() * 5, opts.decay + 0.05);
  }

  private chirp(t: number, dest: AudioNode, f0: number, f1: number, dur: number, peak: number, pan: number) {
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + dur * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.panner(pan)).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // ---------- layer builders ----------

  private build(id: LayerId): Layer {
    const out = this.gain(0);
    out.connect(this.bus);
    const layer: Layer = { out, nextAt: this.ctx.currentTime, level: 0 };
    const c = this.ctx;

    switch (id) {
      case "rain": {
        const hiss = this.loop("pink");
        const hp = this.filter("highpass", 500);
        const lp = this.filter("lowpass", 7000);
        const g = this.gain(0.55);
        hiss.connect(hp).connect(lp).connect(g).connect(out);
        this.lfo(0.11, 0.12, g.gain);
        const drops = this.gain(1);
        drops.connect(out);
        layer.tick = (from, to) => {
          let t = Math.max(layer.nextAt, from);
          while (t < to) {
            this.burst(t, drops, { freq: rand(1800, 6000), q: rand(4, 12), peak: rand(0.08, 0.35), decay: rand(0.02, 0.06), pan: rand(-0.9, 0.9) });
            t += rand(0.008, 0.06);
          }
          layer.nextAt = t;
        };
        break;
      }
      case "thunder": {
        layer.nextAt = c.currentTime + rand(1, 3);
        layer.tick = (from, to) => {
          if (layer.nextAt < from) layer.nextAt = from + rand(1, 4);
          while (layer.nextAt < to) {
            const t = layer.nextAt;
            const src = this.loop("brown");
            const lp = this.filter("lowpass", rand(140, 320), 0.9);
            const g = this.ctx.createGain();
            const len = rand(5, 9);
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(rand(1.4, 2), t + rand(0.15, 0.6));
            g.gain.setTargetAtTime(rand(0.7, 1.1), t + 0.8, 0.6);
            g.gain.exponentialRampToValueAtTime(0.0001, t + len);
            lp.frequency.setValueAtTime(lp.frequency.value * 2.5, t);
            lp.frequency.exponentialRampToValueAtTime(90, t + len);
            src.connect(lp).connect(g).connect(this.panner(rand(-0.6, 0.6))).connect(out);
            src.stop(t + len + 0.1);
            // the initial crack
            this.burst(t, out, { freq: 900, q: 0.5, peak: rand(0.2, 0.4), decay: 0.6, pan: 0, type: "lowpass" });
            layer.nextAt = t + rand(12, 30);
          }
        };
        break;
      }
      case "wind": {
        const src = this.loop("pink");
        const bp = this.filter("bandpass", 500, 1.4);
        const g = this.gain(0.9);
        const pan = this.panner(0);
        src.connect(bp).connect(g).connect(pan).connect(out);
        this.lfo(0.06, 320, bp.frequency);
        this.lfo(0.13, 180, bp.frequency, "triangle");
        this.lfo(0.08, 0.45, g.gain);
        this.lfo(0.04, 0.6, pan.pan);
        break;
      }
      case "waves": {
        const src = this.loop("brown");
        const lp = this.filter("lowpass", 700, 0.5);
        const g = this.gain(0.5);
        src.connect(lp).connect(g).connect(out);
        const foam = this.loop("pink");
        const fhp = this.filter("highpass", 1800);
        const fg = this.gain(0);
        foam.connect(fhp).connect(fg).connect(out);
        // one shared swell drives level, brightness and foam
        const swell = this.ctx.createOscillator();
        swell.frequency.value = 0.085;
        const shaper = this.ctx.createWaveShaper();
        const curve = new Float32Array(256);
        for (let i = 0; i < 256; i++) {
          const x = i / 255; // 0..1
          curve[i] = Math.pow(x, 2.4) * 2 - 1; // slow rise, sharp crash
        }
        shaper.curve = curve;
        const toGain = this.gain(0.48);
        const toFreq = this.gain(550);
        const toFoam = this.gain(0.09);
        swell.connect(shaper);
        shaper.connect(toGain).connect(g.gain);
        shaper.connect(toFreq).connect(lp.frequency);
        shaper.connect(toFoam).connect(fg.gain);
        fg.gain.value = 0.09;
        swell.start();
        break;
      }
      case "fire": {
        const src = this.loop("brown");
        const lp = this.filter("lowpass", 380);
        const g = this.gain(0.75);
        src.connect(lp).connect(g).connect(out);
        this.lfo(0.3, 0.15, g.gain, "triangle");
        layer.tick = (from, to) => {
          let t = Math.max(layer.nextAt, from);
          while (t < to) {
            const big = Math.random() < 0.12;
            this.burst(t, out, {
              freq: big ? rand(1200, 2500) : rand(2500, 7000),
              q: rand(1, 4),
              peak: big ? rand(0.35, 0.6) : rand(0.08, 0.25),
              decay: big ? rand(0.03, 0.08) : rand(0.006, 0.02),
              pan: rand(-0.4, 0.4),
              type: big ? "bandpass" : "highpass",
            });
            // crackles come in little clusters
            t += Math.random() < 0.3 ? rand(0.01, 0.04) : rand(0.08, 0.6);
          }
          layer.nextAt = t;
        };
        break;
      }
      case "birds": {
        layer.nextAt = c.currentTime + rand(0.3, 1.5);
        layer.tick = (from, to) => {
          if (layer.nextAt < from) layer.nextAt = from + rand(0.5, 2);
          while (layer.nextAt < to) {
            let t = layer.nextAt;
            const pan = rand(-0.85, 0.85);
            const base = rand(2400, 4200);
            const notes = Math.floor(rand(2, 7));
            const style = Math.floor(rand(0, 3));
            const peak = rand(0.25, 0.5);
            for (let n = 0; n < notes; n++) {
              const dur = rand(0.06, 0.16);
              if (style === 0) this.chirp(t, out, base, base * rand(1.2, 1.6), dur, peak, pan);
              else if (style === 1) this.chirp(t, out, base * 1.5, base * rand(0.7, 0.9), dur, peak, pan);
              else this.chirp(t, out, base * (n % 2 ? 1.25 : 1), base * (n % 2 ? 1 : 1.25), dur * 0.7, peak, pan);
              t += dur + rand(0.03, 0.12);
            }
            layer.nextAt = t + rand(0.8, 5);
          }
        };
        break;
      }
      case "crickets": {
        const voices = [rand(4300, 4700), rand(4800, 5200)];
        layer.tick = (from, to) => {
          let t = Math.max(layer.nextAt, from);
          while (t < to) {
            for (const [v, f] of voices.entries()) {
              if (Math.random() < 0.15) continue;
              const start = t + v * rand(0.15, 0.35);
              const pulses = Math.floor(rand(3, 5));
              const pan = v ? 0.55 : -0.55;
              for (let p = 0; p < pulses; p++) {
                const o = this.ctx.createOscillator();
                o.frequency.value = f;
                const gg = this.ctx.createGain();
                const s = start + p * 0.045;
                gg.gain.setValueAtTime(0, s);
                gg.gain.linearRampToValueAtTime(0.14, s + 0.008);
                gg.gain.linearRampToValueAtTime(0, s + 0.03);
                o.connect(gg).connect(this.panner(pan)).connect(out);
                o.start(s);
                o.stop(s + 0.04);
              }
            }
            t += rand(0.7, 1.1);
          }
          layer.nextAt = t;
        };
        break;
      }
      case "stream": {
        const src = this.loop("white");
        const bp = this.filter("bandpass", 1100, 0.6);
        const g = this.gain(0.55);
        src.connect(bp).connect(g).connect(out);
        this.lfo(0.7, 250, bp.frequency, "triangle");
        layer.tick = (from, to) => {
          let t = Math.max(layer.nextAt, from);
          while (t < to) {
            this.chirp(t, out, rand(500, 1100), rand(1200, 2600), rand(0.03, 0.07), rand(0.03, 0.1), rand(-0.7, 0.7));
            t += rand(0.02, 0.12);
          }
          layer.nextAt = t;
        };
        break;
      }
      case "brown": {
        const src = this.loop("brown");
        const lp = this.filter("lowpass", 900);
        src.connect(lp).connect(this.gain(0.8)).connect(out);
        break;
      }
      case "drone": {
        const lp = this.filter("lowpass", 900, 0.3);
        const g = this.gain(0.13);
        lp.connect(g).connect(out);
        this.lfo(0.03, 500, lp.frequency);
        // A minor add9, spread across the stereo field
        [110, 164.81, 220, 246.94, 329.63].forEach((f, i) => {
          for (const det of [-6, 6]) {
            const o = this.ctx.createOscillator();
            o.type = i < 2 ? "triangle" : "sine";
            o.frequency.value = f;
            o.detune.value = det + rand(-2, 2);
            const pg = this.gain(i < 2 ? 0.5 : 0.28);
            this.lfo(rand(0.02, 0.07), 0.2, pg.gain);
            o.connect(pg).connect(this.panner(det < 0 ? -0.5 : 0.5)).connect(lp);
            o.start();
          }
        });
        break;
      }
    }
    return layer;
  }

  // ---------- public API ----------

  setLevel(id: LayerId, level: number) {
    let layer = this.layers.get(id);
    if (!layer) {
      if (level <= 0) return;
      layer = this.build(id);
      this.layers.set(id, layer);
    }
    // perceptual curve: slider 0..1 -> gain
    const g = level <= 0 ? 0 : Math.pow(level, 1.6);
    layer.level = g;
    layer.out.gain.setTargetAtTime(g, this.ctx.currentTime, 0.25);
  }

  setMaster(v: number, ramp = 0.15) {
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setTargetAtTime(Math.pow(v, 1.5), this.ctx.currentTime, ramp);
  }

  fadeMaster(v: number, seconds: number) {
    const p = this.master.gain;
    const now = this.ctx.currentTime;
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
    p.linearRampToValueAtTime(Math.pow(v, 1.5), now + seconds);
  }

  /** Must be called synchronously inside a user gesture (tap/click/key). */
  async resume() {
    this.wantPlaying = true;
    // all of this runs before the first await, so it stays inside the gesture
    this.keepAlive.play().catch(() => {});
    const resumed = this.ctx.resume();
    // old iOS only unlocks after a buffer starts from a gesture
    const tick = this.ctx.createBufferSource();
    tick.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
    tick.connect(this.ctx.destination);
    tick.start(0);
    await resumed;
    if (this.timer === undefined) {
      const run = () => {
        const now = this.ctx.currentTime;
        for (const layer of this.layers.values()) {
          // skip event scheduling for silent layers
          if (layer.tick && layer.level > 0) layer.tick(now + 0.05, now + LOOKAHEAD);
          else layer.nextAt = now;
        }
      };
      run();
      this.timer = window.setInterval(run, 200);
    }
  }

  async suspend() {
    this.wantPlaying = false;
    this.keepAlive.pause();
    window.clearInterval(this.timer);
    this.timer = undefined;
    await this.ctx.suspend();
  }
}
