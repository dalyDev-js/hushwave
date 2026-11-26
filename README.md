# Hushwave

Ambient soundscape mixer where **every sound is synthesized live** in the browser with the Web Audio API. No audio files, nothing downloaded, and nothing ever loops audibly.

Day 5 of the Everyday App series.

## Features

- 10 generative layers: rain, thunder, wind, waves, campfire, birds, night crickets, stream, brown noise and a drone pad
- Scenes (Rainy window, Cabin night, Ocean dusk, Forest morning, Deep focus) plus "Surprise me"
- Per-sound and master volume, sleep timer with a gentle one-minute fade
- Share a mix as a link (`#m=rain.70-thunder.35`), mix is remembered locally
- Ambient background that breathes with the audio (AnalyserNode + canvas)
- Installable PWA, works offline, lock-screen controls via the Media Session API
- Keyboard: `1`–`0` toggle sounds, `Space` plays/pauses

## How the sounds are made

Noise buffers (white, pink, brown) are generated once and looped, then shaped with biquad filters and slow LFOs (wind, waves, drone). Discrete events such as raindrops, fire crackles, bird phrases, cricket pulses and thunder rolls are scheduled ahead on the audio clock with randomized timing, so the result never repeats.

## Stack

SolidJS 2.0 · Vite 8 · TypeScript 7 · Web Audio API · plain CSS (oklch, color-mix, backdrop-filter)

```sh
npm install
npm run dev
npm run build
```
