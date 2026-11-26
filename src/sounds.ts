import type { LayerId } from "./audio/engine";

export type Sound = { id: LayerId; name: string; hue: number; key: string; icon: string };

// icon = SVG path data on a 24x24 grid, drawn as a stroke
export const SOUNDS: Sound[] = [
  { id: "rain", name: "Rain", hue: 230, key: "1", icon: "M7 4l-2 5M12 3l-2 5M17 4l-2 5M8 12l-2 5M13 11l-2 5M18 12l-2 5M10 18l-1 3M15 18l-1 3" },
  { id: "thunder", name: "Thunder", hue: 275, key: "2", icon: "M17 15a4 4 0 0 0-1-8 6 6 0 0 0-11 2 3 3 0 0 0 1 6M12 12l-2 5h4l-2 5" },
  { id: "wind", name: "Wind", hue: 190, key: "3", icon: "M3 8h10a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7" },
  { id: "waves", name: "Waves", hue: 205, key: "4", icon: "M2 10c3 0 3-3 6-3s3 3 6 3 3-3 6-3M2 15c3 0 3-3 6-3s3 3 6 3 3-3 6-3M2 20c3 0 3-3 6-3s3 3 6 3 3-3 6-3" },
  { id: "fire", name: "Campfire", hue: 25, key: "5", icon: "M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9zM5 21h14" },
  { id: "birds", name: "Birds", hue: 95, key: "6", icon: "M3 11c3-3 6-3 8 0 2-3 5-3 8 0M6 17c2-2 4-2 5 0 1-2 3-2 5 0" },
  { id: "crickets", name: "Night", hue: 255, key: "7", icon: "M20 14a8 8 0 1 1-10-10 6 6 0 0 0 10 10zM17 3v2M16 4h2" },
  { id: "stream", name: "Stream", hue: 170, key: "8", icon: "M4 6c4 0 4 3 8 3s4-3 8-3M6 12c3 0 3 2 6 2s3-2 6-2M4 18c4 0 4 3 8 3s4-3 8-3" },
  { id: "brown", name: "Brown noise", hue: 35, key: "9", icon: "M3 12h2l2-5 3 10 3-12 3 9 2-4h3" },
  { id: "drone", name: "Drone", hue: 320, key: "0", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" },
];

export type Mix = Partial<Record<LayerId, number>>;

export const SCENES: { name: string; mix: Mix }[] = [
  { name: "Rainy window", mix: { rain: 0.7, thunder: 0.35, brown: 0.2 } },
  { name: "Cabin night", mix: { fire: 0.75, wind: 0.4, crickets: 0.25 } },
  { name: "Ocean dusk", mix: { waves: 0.8, wind: 0.25, drone: 0.2 } },
  { name: "Forest morning", mix: { birds: 0.6, stream: 0.55, wind: 0.2 } },
  { name: "Deep focus", mix: { brown: 0.6, drone: 0.35, rain: 0.2 } },
];

const ids = new Set(SOUNDS.map(s => s.id));

export function encodeMix(mix: Mix): string {
  return Object.entries(mix)
    .filter(([, v]) => (v ?? 0) > 0)
    .map(([k, v]) => `${k}.${Math.round((v ?? 0) * 100)}`)
    .sort()
    .join("-");
}

export function decodeMix(s: string): Mix | null {
  const mix: Mix = {};
  for (const part of s.split("-")) {
    const [k, v] = part.split(".");
    const n = Number(v);
    if (ids.has(k as LayerId) && n > 0 && n <= 100) mix[k as LayerId] = n / 100;
  }
  return Object.keys(mix).length ? mix : null;
}
