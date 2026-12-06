# Wolf3D.js

A Wolfenstein 3D-style raycaster that runs in any browser — on your Mac and on your iPhone. Built with **pure Canvas 2D and zero libraries**: the 3D view is a classic DDA raycasting algorithm rendering into a low-resolution pixel buffer, upscaled for a retro look.

**Play it:** https://bpatrao.github.io/wolfstein/

## Features

- DDA raycasting engine with procedurally generated textures (red brick, stone, mossy stone, tech panels, doors) — no image assets
- **Textured floor** — per-pixel floor casting with a concrete-slab texture (grout, speckles, oil stains); gradient ceiling
- **3 levels** with a name, exit portal, and level progression — clear all guards on a level to unlock its exit
- **Openable doors** — they slide open as you approach (player or alerted enemies can trigger them) and close behind you
- **3 weapons** — pistol, **shotgun** (5-pellet spread) and **machine gun** (full-auto): pickups in the maps, switch with `1/2/3` or the touch `WPN` button, hold fire for auto
- **Pickups** — health packs, ammo boxes, and weapon crates scattered through the maps
- Visible hand-and-gun weapon with walk sway, recoil, and muzzle flash (per-weapon sprites)
- Billboard enemy sprites (guards + elites) with alert/chase AI and melee attacks
- **Death animations** — guards stagger, crumple and collapse into a **persistent corpse** (with blood pool) instead of vanishing
- Hitscan shooting with limited ammo, health/kills/ammo/weapon HUD, live minimap (corpses included), head-bob, hurt flash
- Procedural WebAudio sound effects (unlocked on first tap, as iOS requires)
- Touch controls: virtual joystick, swipe-to-look, fire button, weapon-swap button
- PWA manifest + real PNG `apple-touch-icon`s — installable to the iPhone home screen, runs fullscreen
- **Install hint** on iOS Safari: explains Share → Add to Home Screen and asks you to rotate to landscape

## Running locally

No build step, no dependencies. Serve the folder with any static server:

```sh
npx serve .
# or
python3 -m http.server 8000
```

Then open http://localhost:3000 (or :8000).

## Controls

| Action | Desktop | iPhone |
|---|---|---|
| Move / strafe | WASD or arrows | Left-half virtual joystick |
| Turn | ←/→ or click-drag | Swipe on right half of screen |
| Fire (hold = auto) | Space / Enter or click | FIRE button (hold) |
| Switch weapon | 1 / 2 / 3 | WPN button |
| Restart after death | R or button | Button |

### Install on iPhone

1. Open the URL in Safari
2. Share sheet → **Add to Home Screen**
3. Launch it from the home screen for a fullscreen, app-like experience

## Goal

Fight through 3 levels of the facility. Destroy every guard on a level to unlock its glowing green exit, then step through to advance. Watch your ammo — health packs, ammo boxes and weapon crates are hidden around each map. Elite guards (blue, gold trim) hit harder and take more damage than regular guards (green).

Levels: **1. BREAKOUT** → **2. THE CROSSROADS** → **3. THE GAUNTLET**

Weapons: the **shotgun** lands in BREAKOUT's south-west room, the **machine gun** in THE CROSSROADS' east room, and both again in THE GAUNTLET's central corridor. Picking one up equips it immediately; a duplicate crate tops up your ammo instead.

## Project structure

```
index.html      page shell, touch UI, game-over overlay, iOS install hint
style.css       fullscreen canvas + control styling (safe-area aware)
js/game.js      the whole engine (~1900 lines): raycaster, floor casting,
                textures, sprites, AI, weapons, input, audio, HUD
manifest.json   PWA manifest
icon.svg        app icon (vector)
icon-*.png      raster icons for iOS home screen / Android
smoke-test.cjs  headless test harness (dev only, not used by the site)
```

## Tests

The smoke test stubs just enough DOM to run the game headless in Node:

```sh
node smoke-test.cjs
```

It verifies:

- Every level's validity (row lengths, known characters)
- **Map connectivity** — flood-fill from the player spawn on each level; every enemy, pickup (incl. weapons), and the exit must be reachable (doors count as walkable, since they open automatically)
- 180 frames of simulated input (move, turn, fire, weapon switches) without runtime errors
- **Weapon switching** via number keys and an enemy **death → corpse** transition
- The render buffer contains real imagery (color variety, non-blank)

## Deployment

GitHub Pages serves the `main` branch automatically. To ship a change:

```sh
git add -A && git commit -m "your change" && git push
```

Pages rebuilds within ~a minute.

## Known limitations / ideas

- No enemy pathfinding around corners — guards beeline toward you
- No ranged enemies with projectiles yet
- Ceiling is still a gradient (floor is textured)
- One shared ammo pool for all weapons
- Keys & locked doors, service worker for offline PWA, localStorage high scores