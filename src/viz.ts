// Ambient background: one soft light per active sound, breathing with the audio.

type Blob = { hue: number; level: number; shown: number; x: number; y: number; phase: number; speed: number };

export class Viz {
  private ctx: CanvasRenderingContext2D;
  private blobs: Blob[];
  private raf = 0;
  private energy = 0;
  private data = new Uint8Array(256);
  analyser: AnalyserNode | null = null;
  playing = false;

  constructor(private canvas: HTMLCanvasElement, hues: number[]) {
    this.ctx = canvas.getContext("2d")!;
    this.blobs = hues.map((hue, i) => ({
      hue,
      level: 0,
      shown: 0,
      x: 0.15 + ((i * 0.37) % 0.7),
      y: 0.2 + ((i * 0.53) % 0.6),
      phase: i * 1.7,
      speed: 0.04 + (i % 4) * 0.012,
    }));
  }

  setLevels(levels: number[]) {
    levels.forEach((l, i) => (this.blobs[i].level = l));
  }

  start() {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frame = (ms: number) => {
      this.draw(ms / 1000, reduce);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop() {
    cancelAnimationFrame(this.raf);
  }

  private draw(t: number, reduce: boolean) {
    const { canvas, ctx } = this;
    const dpr = Math.min(devicePixelRatio, 1.5);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr / 2)) {
      // render at half resolution: it's all blur anyway
      canvas.width = Math.round(w * dpr / 2);
      canvas.height = Math.round(h * dpr / 2);
    }
    const W = canvas.width, H = canvas.height;
    let e = 0;
    if (this.analyser && this.playing) {
      this.analyser.getByteFrequencyData(this.data);
      let sum = 0;
      for (let i = 2; i < 120; i++) sum += this.data[i];
      e = sum / (118 * 255);
    }
    this.energy += (e - this.energy) * 0.08;

    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = dark ? "lighter" : "multiply";
    const span = Math.max(W, H);
    const tt = reduce ? 0 : t;
    for (const b of this.blobs) {
      const target = this.playing ? b.level : b.level * 0.35;
      b.shown += (target - b.shown) * 0.04;
      if (b.shown < 0.01) continue;
      const x = (b.x + Math.sin(tt * b.speed + b.phase) * 0.12) * W;
      const y = (b.y + Math.cos(tt * b.speed * 0.8 + b.phase * 1.3) * 0.1) * H;
      const r = span * (0.22 + b.shown * 0.25 + this.energy * 0.35);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const a = (dark ? 0.55 : 0.4) * b.shown;
      g.addColorStop(0, `hsl(${b.hue} ${dark ? 70 : 75}% ${dark ? 55 : 72}% / ${a})`);
      g.addColorStop(1, `hsl(${b.hue} 70% 50% / 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
  }
}
