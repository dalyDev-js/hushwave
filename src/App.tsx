import { createEffect, createSignal, createStore, For, onSettled, Show } from "solid-js";
import { Engine, type LayerId } from "./audio/engine";
import { decodeMix, encodeMix, SCENES, SOUNDS, type Mix } from "./sounds";
import { Viz } from "./viz";

type Channel = { on: boolean; vol: number };
type Saved = { mix: Mix; master: number };

const STORAGE_KEY = "hushwave:v1";
const TIMERS = [15, 30, 60, 90];

function loadInitial(): Saved {
  const fromHash = decodeMix(new URLSearchParams(location.hash.slice(1)).get("m") ?? "");
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {}
  return {
    mix: fromHash ?? saved?.mix ?? SCENES[0].mix,
    master: saved?.master ?? 0.8,
  };
}

function Icon(props: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={props.size ?? 28} height={props.size ?? 28} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={props.d} />
    </svg>
  );
}

const PLAY = "M8 5v14l11-7z";
const PAUSE = "M8 5v14M16 5v14";

export default function App() {
  const initial = loadInitial();
  const channels: Record<string, Channel> = {};
  for (const s of SOUNDS) {
    const v = initial.mix[s.id];
    channels[s.id] = { on: !!v, vol: v ?? 0.5 };
  }
  const [state, setState] = createStore(channels as Record<LayerId, Channel>);
  const [master, setMaster] = createSignal(initial.master);
  const [playing, setPlaying] = createSignal(false);
  const [endAt, setEndAt] = createSignal<number | null>(null);
  const [now, setNow] = createSignal(Date.now());
  const [toast, setToast] = createSignal("");

  let engine: Engine | null = null;
  let viz: Viz | null = null;
  let canvas!: HTMLCanvasElement;
  let fading = false;

  const mix = (): Mix => {
    const m: Mix = {};
    for (const s of SOUNDS) if (state[s.id].on) m[s.id] = state[s.id].vol;
    return m;
  };
  const activeCount = () => SOUNDS.filter(s => state[s.id].on).length;
  const activeScene = () => {
    const cur = encodeMix(mix());
    return SCENES.find(sc => encodeMix(sc.mix) === cur)?.name ?? null;
  };
  const remaining = () => {
    const e = endAt();
    return e === null ? null : Math.max(0, Math.ceil((e - now()) / 1000));
  };
  const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

  // ---- push state into the audio engine, the background and storage ----
  createEffect(
    () => ({ levels: SOUNDS.map(s => (state[s.id].on ? state[s.id].vol : 0)), master: master(), mix: mix() }),
    v => {
      viz?.setLevels(v.levels);
      if (engine) {
        SOUNDS.forEach((s, i) => engine!.setLevel(s.id, v.levels[i]));
        if (!fading) engine.setMaster(v.master);
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ mix: v.mix, master: v.master }));
      } catch {}
    },
  );

  createEffect(
    () => ({ playing: playing(), scene: activeScene(), n: activeCount() }),
    v => {
      if (viz) viz.playing = v.playing;
      document.title = v.playing ? `▶ ${v.scene ?? `${v.n} sounds`} · Hushwave` : "Hushwave · ambient sound mixer";
      if ("mediaSession" in navigator) {
        navigator.mediaSession.playbackState = v.playing ? "playing" : "paused";
        navigator.mediaSession.metadata = new MediaMetadata({
          title: v.scene ?? `Custom mix · ${v.n} sounds`,
          artist: "Hushwave",
          artwork: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
        });
      }
    },
  );

  async function play() {
    if (!engine) {
      engine = new Engine();
      if (viz) viz.analyser = engine.analyser;
      SOUNDS.forEach(s => engine!.setLevel(s.id, state[s.id].on ? state[s.id].vol : 0));
      engine.setMaster(0, 0.01);
    }
    fading = false;
    engine.setMaster(master(), 0.4);
    await engine.resume();
    setPlaying(true);
  }

  async function pause() {
    setPlaying(false);
    if (!engine) return;
    engine.setMaster(0, 0.12);
    await new Promise(r => setTimeout(r, 500));
    if (!playing()) await engine.suspend();
  }

  const togglePlay = () => (playing() ? pause() : play());

  function toggle(id: LayerId) {
    const turningOn = !state[id].on;
    setState(s => {
      s[id].on = turningOn;
    });
    if (turningOn && !playing()) play();
  }

  function setVol(id: LayerId, vol: number) {
    setState(s => {
      s[id].vol = vol;
      s[id].on = vol > 0;
    });
  }

  function applyMix(m: Mix) {
    setState(s => {
      for (const snd of SOUNDS) {
        const v = m[snd.id];
        s[snd.id].on = !!v;
        if (v) s[snd.id].vol = v;
      }
    });
    if (!playing()) play();
  }

  function shuffle() {
    const pool = [...SOUNDS].sort(() => Math.random() - 0.5).slice(0, 2 + Math.floor(Math.random() * 2));
    const m: Mix = {};
    for (const s of pool) m[s.id] = Math.round((0.25 + Math.random() * 0.6) * 20) / 20;
    applyMix(m);
  }

  function cycleTimer() {
    fading = false;
    if (engine && playing()) engine.setMaster(master());
    const cur = endAt();
    const mins = cur === null ? null : Math.round((cur - Date.now()) / 60000);
    const idx = mins === null ? -1 : TIMERS.findIndex(t => t >= mins);
    const next = TIMERS[idx + 1];
    setNow(Date.now());
    setEndAt(next ? Date.now() + next * 60000 : null);
    flash(next ? `Sleep timer: ${next} min, then a gentle fade` : "Sleep timer off");
  }

  let toastTimer: number | undefined;
  function flash(msg: string) {
    setToast(msg);
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => setToast(""), 2400);
  }

  async function share() {
    const url = `${location.origin}${location.pathname}#m=${encodeMix(mix())}`;
    history.replaceState(null, "", url);
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ title: "My Hushwave mix", url });
        return;
      }
      await navigator.clipboard.writeText(url);
      flash("Link to this mix copied");
    } catch {
      flash("Copy the link from the address bar");
    }
  }

  onSettled(() => {
    viz = new Viz(canvas, SOUNDS.map(s => s.hue));
    viz.setLevels(SOUNDS.map(s => (state[s.id].on ? state[s.id].vol : 0)));
    viz.start();

    const tick = window.setInterval(() => {
      const e = endAt();
      if (e === null) return;
      const t = Date.now();
      setNow(t);
      const left = (e - t) / 1000;
      if (left <= 60 && !fading && engine && playing()) {
        fading = true;
        engine.fadeMaster(0, Math.max(1, left));
      }
      if (left <= 0) {
        setEndAt(null);
        pause();
      }
    }, 1000);

    const onKey = (ev: KeyboardEvent) => {
      const el = ev.target as HTMLElement;
      if (el.closest("input, textarea") && ev.key !== " ") return;
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === " " && !el.closest("button")) {
        ev.preventDefault();
        togglePlay();
      }
      const snd = SOUNDS.find(s => s.key === ev.key);
      if (snd) toggle(snd.id);
    };
    window.addEventListener("keydown", onKey);

    if ("mediaSession" in navigator) {
      navigator.mediaSession.setActionHandler("play", () => play());
      navigator.mediaSession.setActionHandler("pause", () => pause());
    }

    return () => {
      viz?.stop();
      clearInterval(tick);
      window.removeEventListener("keydown", onKey);
    };
  });

  return (
    <>
      <canvas ref={canvas} class="bg" aria-hidden="true" />
      <main class={{ app: true, playing: playing() }}>
        <header class="top">
          <div class="brand">
            <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
              <path d="M3 18c4 0 4-6 8-6s4 10 8 10 4-14 8-14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
            <h1>Hushwave</h1>
          </div>
          <p class="tag">Ambient soundscapes, synthesized live in your browser. No recordings, no downloads, endless and never looping.</p>
        </header>

        <section class="hero">
          <button class="play" onClick={togglePlay} aria-label={playing() ? "Pause" : "Play"} title="Space">
            <Icon d={playing() ? PAUSE : PLAY} size={34} />
          </button>
          <div class="now">
            <span class="label">{playing() ? "Now playing" : "Ready"}</span>
            <strong>{activeScene() ?? (activeCount() ? `Custom mix · ${activeCount()} sound${activeCount() > 1 ? "s" : ""}` : "Pick a sound")}</strong>
            <Show when={remaining() !== null}>
              <span class="timer-left">Sleep in {fmt(remaining() ?? 0)}</span>
            </Show>
          </div>
        </section>

        <nav class="scenes" aria-label="Scenes">
          <For each={SCENES}>
            {sc => (
              <button class={{ chip: true, active: activeScene() === sc.name }} onClick={() => applyMix(sc.mix)}>
                {sc.name}
              </button>
            )}
          </For>
          <button class="chip ghost" onClick={shuffle}>
            <Icon d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" size={16} /> Surprise me
          </button>
        </nav>

        <section class="grid" aria-label="Sounds">
          <For each={SOUNDS}>
            {s => (
              <div class={{ tile: true, on: state[s.id].on }} style={{ "--h": String(s.hue) }}>
                <button class="tile-btn" aria-pressed={state[s.id].on ? "true" : "false"} onClick={() => toggle(s.id)}>
                  <span class="ico"><Icon d={s.icon} /></span>
                  <span class="name">{s.name}</span>
                  <kbd>{s.key}</kbd>
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  value={state[s.id].on ? state[s.id].vol : 0}
                  aria-label={`${s.name} volume`}
                  style={{ "--v": `${(state[s.id].on ? state[s.id].vol : 0) * 100}%` }}
                  onInput={e => setVol(s.id, Number(e.currentTarget.value))}
                />
              </div>
            )}
          </For>
        </section>

        <footer class="bar">
          <label class="master">
            <Icon d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" size={20} />
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={master()}
              aria-label="Master volume"
              style={{ "--v": `${master() * 100}%` }}
              onInput={e => setMaster(Number(e.currentTarget.value))}
            />
          </label>
          <button class={{ pill: true, active: endAt() !== null }} onClick={cycleTimer}>
            <Icon d="M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" size={18} />
            {remaining() !== null ? fmt(remaining() ?? 0) : "Sleep timer"}
          </button>
          <button class="pill" onClick={share} disabled={activeCount() === 0}>
            <Icon d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" size={18} />
            Share mix
          </button>
        </footer>

        <p class="foot">Headphones recommended. Keys 1–0 toggle sounds, Space plays. Works offline once loaded.</p>
        <p class="foot sig">
          built by{" "}
          <a href="https://eldaly.me" target="_blank" rel="noopener">
            eldaly.me
          </a>
        </p>
      </main>
      <div class={{ toast: true, show: !!toast() }} role="status" aria-live="polite">{toast()}</div>
    </>
  );
}
