# Wolf3D.js

A Wolfenstein 3D-style raycaster that runs in any browser — on your Mac and on your iPhone. Built with **pure Canvas 2D and zero libraries**: the 3D view is a classic DDA raycasting algorithm rendering into a low-resolution pixel buffer, upscaled for a retro look.

**Play it:** https://bpatrao.github.io/wolfstein/

## Features

- DDA raycasting engine with procedurally generated textures (red brick, stone, mossy stone, tech panels, doors) — no image assets
- Billboard enemy sprites (guards + elites) with alert/chase AI and melee attacks
- Hitscan shooting, health/kills HUD, live minimap, head-bob, hurt flash
- Procedural WebAudio sound effects (unlocked on first tap, as iOS requires)
- Touch controls: virtual joystick, swipe-to-look, fire button
- PWA manifest — installable to the iPhone home screen, runs fullscreen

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
| Fire | Space / Enter or click | FIRE button |
| Restart after death | R or button | Button |

### Install on iPhone

1. Open the URL in Safari
2. Share sheet → **Add to Home Screen**
3. Launch it from the home screen for a fullscreen, app-like experience

## Goal

Find and destroy all 7 guards hidden in the facility. Elite guards (blue) hit harder and take more damage than regular guards (green).

## Project structure

```
index.html      page shell, touch UI, game-over overlay
style.css       fullscreen canvas + control styling
js/game.js      the whole engine (~1100 lines): raycaster, textures,
                sprites, AI, input, audio, HUD
manifest.json   PWA manifest
icon.svg        app icon
smoke-test.cjs  headless test harness (dev only, not used by the site)
```

## Tests

The smoke test stubs just enough DOM to run the game headless in Node:

```sh
node smoke-test.cjs
```

It verifies:

- Map validity (row lengths, known characters)
- **Map connectivity** — flood-fill from the player spawn; every enemy must be reachable (doors count as solid, since they can't be opened yet)
- 180 frames of simulated input (move, turn, fire) without runtime errors
- The render buffer contains real imagery (color variety, non-blank)

## Deployment

GitHub Pages serves the `main` branch automatically. To ship a change:

```sh
git add -A && git commit -m "your change" && git push
```

Pages rebuilds within ~a minute.

## Known limitations / ideas

- Doors are solid decorative walls — walk-into-open or a "use" key would be more Wolf3D-faithful
- No pickups (health/ammo), single map
- Enemies use simple straight-line chasing; no pathfinding around corners