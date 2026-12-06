/* ==========================================================================
   Wolf3D.js — a Wolfenstein 3D-style raycaster in pure Canvas 2D.
   No libraries. DDA raycasting, procedurally generated textures,
   billboard sprites, simple enemy AI, keyboard + touch controls.
   ========================================================================== */

(() => {
  "use strict";

  // ------------------------------------------------------------------
  // Map
  // ------------------------------------------------------------------
  // Legend: '#' brick, '1' stone, '2' mossy, '3' tech, 'D' door,
  //         '.' floor, 'P' player start, 'G' guard start, 'E' elite guard
  const MAP_SRC = [
    "######################",
    "#P....#......#.......#",
    "#..2..#...3..#....G..#",
    "#.....D......D.......#",
    "#..1..#......#..E....#",
    "#.....#......#.......#",
    "#..3..#..G...#...2...#",
    "###.#####.####.#######",
    "#....................#",
    "#..G...........E.....#",
    "#....................#",
    "######.####.####.#####",
    "#....#......#........#",
    "#.2..#..G...#...1..E.#",
    "#....D......D........#",
    "######################",
  ];

  const MAP_W = MAP_SRC[0].length;
  const MAP_H = MAP_SRC.length;

  const TILE = {
    "#": { tex: 0, solid: true },
    "1": { tex: 1, solid: true },
    "2": { tex: 2, solid: true },
    "3": { tex: 3, solid: true },
    "D": { tex: 4, solid: true },
    ".": { tex: -1, solid: false },
  };

  const grid = new Uint8Array(MAP_W * MAP_H); // wall texture index, 255 = empty
  const enemies = [];
  let startPos = { x: 2.5, y: 2.5 };

  for (let y = 0; y < MAP_H; y++) {
    const row = MAP_SRC[y];
    if (row.length !== MAP_W) {
      throw new Error(`Map row ${y} has length ${row.length}, expected ${MAP_W}`);
    }
    for (let x = 0; x < MAP_W; x++) {
      const c = row[x];
      if (c === "P") {
        startPos = { x: x + 0.5, y: y + 0.5 };
        grid[y * MAP_W + x] = 255;
        continue;
      }
      if (c === "G" || c === "E") {
        grid[y * MAP_W + x] = 255;
        enemies.push({
          x: x + 0.5,
          y: y + 0.5,
          hp: c === "E" ? 60 : 30,
          speed: c === "E" ? 1.6 : 1.1,
          elite: c === "E",
          state: "idle",
          attackCd: 0,
          hurtT: 0,
        });
        continue;
      }
      const t = TILE[c];
      if (!t) throw new Error(`Unknown map character '${c}' at ${x},${y}`);
      grid[y * MAP_W + x] = t.solid ? t.tex : 255;
    }
  }

  function cellAt(mx, my) {
    if (mx < 0 || my < 0 || mx >= MAP_W || my >= MAP_H) return "#";
    return grid[my * MAP_W + mx] === 255 ? "." : "#";
  }

  function isSolid(x, y) {
    return cellAt(x | 0, y | 0) === "#";
  }

  // ------------------------------------------------------------------
  // Procedural textures (64x64, stored as Uint32 pixels, ABGR order)
  // ------------------------------------------------------------------
  const TEX_SIZE = 64;

  function rgb(r, g, b) {
    return (255 << 24) | (b << 16) | (g << 8) | r; // little-endian ABGR
  }

  function clamp8(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v | 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeBrick(base, mortar, seed) {
    const rnd = mulberry32(seed);
    const tex = new Uint32Array(TEX_SIZE * TEX_SIZE);
    const bh = 16; // brick height
    const bw = 32; // brick width
    // base/mortar are 0xRRGGBB; convert mortar to our pixel layout (R in low byte)
    const mortarPx = rgb((mortar >> 16) & 255, (mortar >> 8) & 255, mortar & 255);
    for (let y = 0; y < TEX_SIZE; y++) {
      const row = (y / bh) | 0;
      const off = row % 2 ? bw / 2 : 0;
      for (let x = 0; x < TEX_SIZE; x++) {
        const bx = (x + off) % bw;
        const by = y % bh;
        let c;
        if (by < 2 || bx < 2) {
          c = mortarPx;
        } else {
          const jitter = (rnd() - 0.5) * 26;
          c = rgb(
            clamp8(((base >> 16) & 255) + jitter),
            clamp8(((base >> 8) & 255) + jitter),
            clamp8((base & 255) + jitter)
          );
        }
        tex[y * TEX_SIZE + x] = c;
      }
    }
    return tex;
  }

  function makeStone(seed) {
    const rnd = mulberry32(seed);
    const tex = new Uint32Array(TEX_SIZE * TEX_SIZE);
    // coarse noise blocks
    const cells = new Float32Array(8 * 8);
    for (let i = 0; i < cells.length; i++) cells[i] = rnd();
    for (let y = 0; y < TEX_SIZE; y++) {
      for (let x = 0; x < TEX_SIZE; x++) {
        const cx = (x / 8) | 0, cy = (y / 8) | 0;
        const n = cells[cy * 8 + cx];
        const fine = rnd() * 18;
        const v = 90 + n * 70 + fine;
        tex[y * TEX_SIZE + x] = rgb(clamp8(v), clamp8(v * 0.96), clamp8(v * 0.9));
      }
    }
    // crack lines
    for (let k = 0; k < 5; k++) {
      let cx = (rnd() * TEX_SIZE) | 0, cy = (rnd() * TEX_SIZE) | 0;
      for (let s = 0; s < 24; s++) {
        tex[(cy & 63) * TEX_SIZE + (cx & 63)] = rgb(40, 38, 36);
        cx += rnd() < 0.5 ? 1 : 0;
        cy += rnd() < 0.7 ? 1 : -1;
      }
    }
    return tex;
  }

  function makeMossy(seed) {
    const rnd = mulberry32(seed);
    const base = makeStone(seed);
    const tex = new Uint32Array(base);
    for (let i = 0; i < 260; i++) {
      const x = (rnd() * TEX_SIZE) | 0;
      const y = (rnd() * TEX_SIZE) | 0;
      const r = 1 + rnd() * 3;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const px = (x + dx) & 63, py = (y + dy) & 63;
          const g = 90 + rnd() * 80;
          tex[py * TEX_SIZE + px] = rgb(clamp8(g * 0.35), clamp8(g), clamp8(g * 0.3));
        }
      }
    }
    return tex;
  }

  function makeTech(seed) {
    const rnd = mulberry32(seed);
    const tex = new Uint32Array(TEX_SIZE * TEX_SIZE);
    for (let y = 0; y < TEX_SIZE; y++) {
      for (let x = 0; x < TEX_SIZE; x++) {
        const panel = ((x / 16) | 0) + ((y / 16) | 0) * 4;
        const shade = 60 + (panel % 2) * 14 + rnd() * 8;
        let c = rgb(shade, shade + 6, shade + 14);
        if (x % 16 === 0 || y % 16 === 0) c = rgb(30, 32, 40);
        tex[y * TEX_SIZE + x] = c;
      }
    }
    // glowing indicator lights
    const lights = [
      [8, 8, 0, 255, 90],
      [40, 8, 255, 60, 40],
      [24, 40, 90, 255, 200],
      [56, 40, 255, 200, 0],
    ];
    for (const [lx, ly, r, g, b] of lights) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dx * dx + dy * dy > 5) continue;
          tex[((ly + dy) & 63) * TEX_SIZE + ((lx + dx) & 63)] = rgb(r, g, b);
        }
      }
    }
    return tex;
  }

  function makeDoor(seed) {
    const rnd = mulberry32(seed);
    const tex = new Uint32Array(TEX_SIZE * TEX_SIZE);
    for (let y = 0; y < TEX_SIZE; y++) {
      for (let x = 0; x < TEX_SIZE; x++) {
        const plank = (x / 8) | 0;
        const shade = 96 + (plank % 2) * 18 + rnd() * 10;
        let c = rgb(shade, shade * 0.62, shade * 0.35);
        if (x % 8 === 0) c = rgb(48, 30, 18);
        tex[y * TEX_SIZE + x] = c;
      }
    }
    // metal bands + handle
    for (const by of [10, 50]) {
      for (let y = by; y < by + 5; y++) {
        for (let x = 0; x < TEX_SIZE; x++) {
          const v = 120 + rnd() * 30;
          tex[y * TEX_SIZE + x] = rgb(v, v, v * 1.05);
        }
      }
    }
    for (let y = 28; y < 36; y++) {
      for (let x = 44; x < 52; x++) {
        tex[y * TEX_SIZE + x] = rgb(210, 180, 60);
      }
    }
    return tex;
  }

  const textures = [
    makeBrick(0x9c4a30, 0x3a2a22, 11),   // 0 red brick
    makeStone(22),                        // 1 stone
    makeMossy(33),                        // 2 mossy stone
    makeTech(44),                         // 3 tech panel
    makeDoor(55),                         // 4 door
  ];

  // ------------------------------------------------------------------
  // Enemy sprites (drawn once into offscreen canvases)
  // ------------------------------------------------------------------
  const SPRITE_SIZE = 64;

  function drawGuard(ctx, elite, hurt) {
    const S = SPRITE_SIZE;
    ctx.clearRect(0, 0, S, S);
    const skin = hurt ? "#ff8080" : elite ? "#c9a27a" : "#d8b08a";
    const body = hurt ? "#ff6060" : elite ? "#5a6e8c" : "#6b6b3f";
    const dark = hurt ? "#c04040" : elite ? "#3d4c63" : "#4c4c2c";

    // legs
    ctx.fillStyle = dark;
    ctx.fillRect(22, 44, 8, 18);
    ctx.fillRect(34, 44, 8, 18);
    // torso
    ctx.fillStyle = body;
    ctx.fillRect(18, 24, 28, 22);
    // arms
    ctx.fillRect(12, 26, 6, 16);
    ctx.fillRect(46, 26, 6, 16);
    // head
    ctx.fillStyle = skin;
    ctx.fillRect(24, 8, 16, 16);
    // helmet / hair
    ctx.fillStyle = dark;
    ctx.fillRect(23, 6, 18, 7);
    if (elite) {
      ctx.fillStyle = "#d4af37";
      ctx.fillRect(23, 6, 18, 2); // gold trim
    }
    // eyes (mean little dots)
    ctx.fillStyle = "#201111";
    ctx.fillRect(27, 15, 3, 3);
    ctx.fillRect(34, 15, 3, 3);
    // mouth
    ctx.fillRect(29, 20, 6, 2);
    // belt
    ctx.fillStyle = "#2a2a1a";
    ctx.fillRect(18, 40, 28, 4);
  }

  function makeSpriteCanvases(elite) {
    const variants = [false, true]; // normal, hurt-flash
    return variants.map((hurt) => {
      const cv = document.createElement("canvas");
      cv.width = SPRITE_SIZE;
      cv.height = SPRITE_SIZE;
      const sctx = cv.getContext("2d", { willReadFrequently: true });
      drawGuard(sctx, elite, hurt);
      // cache pixel data once — avoids getImageData per frame
      return sctx.getImageData(0, 0, SPRITE_SIZE, SPRITE_SIZE).data;
    });
  }

  const guardSprites = makeSpriteCanvases(false);
  const eliteSprites = makeSpriteCanvases(true);

  // ------------------------------------------------------------------
  // Canvas + render buffers
  // ------------------------------------------------------------------
  const canvas = document.getElementById("screen");
  const ctx = canvas.getContext("2d");

  let bufCanvas, bufCtx, bufW, bufH, imgData, buf32, zBuffer;

  function setupBuffers() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);

    // Internal render resolution: fixed height, width follows aspect.
    // Retro look + fast on phones. Upscaled with pixelated smoothing.
    bufH = 200;
    bufW = Math.max(160, Math.min(520, Math.round((bufH * canvas.width) / canvas.height)));

    bufCanvas = document.createElement("canvas");
    bufCanvas.width = bufW;
    bufCanvas.height = bufH;
    bufCtx = bufCanvas.getContext("2d", { alpha: false });
    imgData = bufCtx.createImageData(bufW, bufH);
    buf32 = new Uint32Array(imgData.data.buffer);
    zBuffer = new Float32Array(bufW);
    ctx.imageSmoothingEnabled = false;
  }

  // ------------------------------------------------------------------
  // Game state
  // ------------------------------------------------------------------
  const player = {
    x: startPos.x,
    y: startPos.y,
    angle: 0,
    hp: 100,
    kills: 0,
    fireCd: 0,
    hurtT: 0,
    bobPhase: 0,
  };

  const FOV_TAN = 0.66; // ~66deg vertical-ish classic feel
  const MOVE_SPEED = 3.2;
  const ROT_SPEED = 2.6;
  const PLAYER_RADIUS = 0.25;

  let gameState = "playing"; // playing | dead | won
  let msgTimer = 0;
  let msgText = "";

  function resetGame() {
    player.x = startPos.x;
    player.y = startPos.y;
    player.angle = 0;
    player.hp = 100;
    player.kills = 0;
    player.fireCd = 0;
    player.hurtT = 0;
    // rebuild enemies from map (positions + hp)
    resetEnemiesFromMap();
    gameState = "playing";
    overlayEl.classList.add("hidden");
    showMsg("FIND AND DESTROY ALL GUARDS", 3);
  }

  function resetEnemiesFromMap() {
    enemies.length = 0;
    for (let y = 0; y < MAP_H; y++) {
      for (let x = 0; x < MAP_W; x++) {
        const c = MAP_SRC[y][x];
        if (c === "G" || c === "E") {
          enemies.push({
            x: x + 0.5,
            y: y + 0.5,
            hp: c === "E" ? 60 : 30,
            speed: c === "E" ? 1.6 : 1.1,
            elite: c === "E",
            state: "idle",
            attackCd: 0,
            hurtT: 0,
          });
        }
      }
    }
  }

  function showMsg(text, secs) {
    msgText = text;
    msgTimer = secs;
  }

  // ------------------------------------------------------------------
  // Input — keyboard
  // ------------------------------------------------------------------
  const keys = new Set();

  window.addEventListener("keydown", (e) => {
    keys.add(e.code);
    if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      tryFire();
    }
    if (e.code === "KeyR" && gameState !== "playing") resetGame();
    // iOS/desktop audio unlock on first input
    unlockAudio();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));

  // ------------------------------------------------------------------
  // Input — touch (virtual joystick + look drag + fire button)
  // ------------------------------------------------------------------
  const touch = {
    moveId: null,
    lookId: null,
    stickOrigin: null,
    stickVec: { x: 0, y: 0 }, // normalized -1..1
    lookLastX: 0,
  };

  const isTouchDevice =
    "ontouchstart" in window || navigator.maxTouchPoints > 0;
  if (isTouchDevice) document.body.classList.add("touch");

  const stickBase = document.getElementById("stick-base");
  const stickKnob = document.getElementById("stick-knob");
  const stickZone = document.getElementById("stick-zone");
  const lookZone = document.getElementById("look-zone");
  const fireBtn = document.getElementById("fire-btn");

  function placeStick(x, y) {
    stickBase.style.display = "block";
    stickBase.style.left = x - 55 + "px";
    stickBase.style.top = y - 55 + "px";
    stickKnob.style.left = "50%";
    stickKnob.style.top = "50%";
  }

  function moveStick(x, y) {
    const dx = x - (parseFloat(stickBase.style.left) + 55);
    const dy = y - (parseFloat(stickBase.style.top) + 55);
    const max = 44;
    const len = Math.hypot(dx, dy);
    const cl = len > max ? max / len : 1;
    const kx = dx * cl, ky = dy * cl;
    stickKnob.style.left = `calc(50% + ${kx}px)`;
    stickKnob.style.top = `calc(50% + ${ky}px)`;
    touch.stickVec.x = kx / max;
    touch.stickVec.y = ky / max;
  }

  function releaseStick() {
    touch.stickVec.x = 0;
    touch.stickVec.y = 0;
    touch.moveId = null;
    touch.stickOrigin = null;
    stickBase.style.display = "none";
  }

  stickZone.addEventListener("touchstart", (e) => {
    e.preventDefault();
    unlockAudio();
    if (touch.moveId !== null) return;
    const t = e.changedTouches[0];
    touch.moveId = t.identifier;
    touch.stickOrigin = { x: t.clientX, y: t.clientY };
    placeStick(t.clientX, t.clientY);
    moveStick(t.clientX, t.clientY);
  }, { passive: false });

  stickZone.addEventListener("touchmove", (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === touch.moveId) moveStick(t.clientX, t.clientY);
    }
  }, { passive: false });

  const endStick = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === touch.moveId) releaseStick();
    }
  };
  stickZone.addEventListener("touchend", endStick);
  stickZone.addEventListener("touchcancel", endStick);

  lookZone.addEventListener("touchstart", (e) => {
    e.preventDefault();
    unlockAudio();
    if (touch.lookId !== null) return;
    const t = e.changedTouches[0];
    touch.lookId = t.identifier;
    touch.lookLastX = t.clientX;
  }, { passive: false });

  lookZone.addEventListener("touchmove", (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === touch.lookId) {
        player.angle += (t.clientX - touch.lookLastX) * 0.008;
        touch.lookLastX = t.clientX;
      }
    }
  }, { passive: false });

  const endLook = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === touch.lookId) touch.lookId = null;
    }
  };
  lookZone.addEventListener("touchend", endLook);
  lookZone.addEventListener("touchcancel", endLook);

  fireBtn.addEventListener("touchstart", (e) => {
    e.preventDefault();
    unlockAudio();
    tryFire();
  }, { passive: false });

  // Mouse fallback for desktop testing (click to fire, drag to turn)
  let mouseDown = false, mouseLastX = 0;
  canvas.addEventListener("mousedown", (e) => {
    mouseDown = true;
    mouseLastX = e.clientX;
    unlockAudio();
  });
  window.addEventListener("mouseup", () => { mouseDown = false; });
  window.addEventListener("mousemove", (e) => {
    if (!mouseDown) return;
    player.angle += (e.clientX - mouseLastX) * 0.005;
    mouseLastX = e.clientX;
  });

  // ------------------------------------------------------------------
  // Audio (procedural WebAudio, unlocked on first user gesture)
  // ------------------------------------------------------------------
  let audioCtx = null;

  function unlockAudio() {
    if (!audioCtx) {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      } catch (_) {
        audioCtx = null;
      }
    }
    if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  }

  function blip(freq, dur, type, vol, slideTo) {
    if (!audioCtx || audioCtx.state !== "running") return;
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur);
  }

  const sfx = {
    fire: () => blip(220, 0.12, "square", 0.15, 60),
    hit: () => blip(160, 0.1, "sawtooth", 0.2, 80),
    hurt: () => blip(110, 0.25, "sawtooth", 0.25, 50),
    kill: () => blip(300, 0.3, "square", 0.2, 40),
    die: () => blip(200, 0.8, "sawtooth", 0.3, 30),
    win: () => {
      blip(440, 0.15, "square", 0.2);
      setTimeout(() => blip(660, 0.3, "square", 0.2), 160);
    },
  };

  // ------------------------------------------------------------------
  // Shooting
  // ------------------------------------------------------------------
  function tryFire() {
    if (gameState !== "playing" || player.fireCd > 0) return;
    player.fireCd = 0.35;
    sfx.fire();

    // hitscan: nearest enemy within a small angular cone, with line of sight
    let best = null, bestDist = Infinity;
    for (const e of enemies) {
      if (e.hp <= 0) continue;
      const dx = e.x - player.x, dy = e.y - player.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 20) continue;
      const ang = Math.atan2(dy, dx) - player.angle;
      const wrapped = Math.atan2(Math.sin(ang), Math.cos(ang));
      const cone = Math.atan2(0.5, dist) + 0.06; // enemy radius tolerance
      if (Math.abs(wrapped) < cone && dist < bestDist && hasLOS(player.x, player.y, e.x, e.y)) {
        best = e;
        bestDist = dist;
      }
    }
    if (best) {
      best.hp -= 25 + Math.random() * 15;
      best.hurtT = 0.15;
      best.state = "alert";
      if (best.hp <= 0) {
        player.kills++;
        sfx.kill();
        if (player.kills >= enemies.length) {
          gameState = "won";
          sfx.win();
          showOverlay("ALL GUARDS DESTROYED\n\nYou win!", "PLAY AGAIN");
        }
      } else {
        sfx.hit();
      }
    }
  }

  function hasLOS(x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0;
    const dist = Math.hypot(dx, dy);
    const steps = Math.ceil(dist / 0.1);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (isSolid(x0 + dx * t, y0 + dy * t)) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------
  // Update
  // ------------------------------------------------------------------
  function tryMove(nx, ny) {
    // slide along walls: test X and Y independently
    if (!isSolid(nx + Math.sign(nx - player.x) * PLAYER_RADIUS, player.y) &&
        !isSolid(nx, player.y + PLAYER_RADIUS) &&
        !isSolid(nx, player.y - PLAYER_RADIUS)) {
      player.x = nx;
    }
    if (!isSolid(player.x, ny + Math.sign(ny - player.y) * PLAYER_RADIUS) &&
        !isSolid(player.x + PLAYER_RADIUS, ny) &&
        !isSolid(player.x - PLAYER_RADIUS, ny)) {
      player.y = ny;
    }
  }

  function update(dt) {
    if (gameState !== "playing") return;

    player.fireCd = Math.max(0, player.fireCd - dt);
    player.hurtT = Math.max(0, player.hurtT - dt);
    if (msgTimer > 0) msgTimer -= dt;

    // --- movement ---
    let fwd = 0, strafe = 0, rot = 0;
    if (keys.has("KeyW") || keys.has("ArrowUp")) fwd += 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) fwd -= 1;
    if (keys.has("KeyA")) strafe -= 1;
    if (keys.has("KeyD")) strafe += 1;
    if (keys.has("ArrowLeft") || keys.has("KeyQ")) rot -= 1;
    if (keys.has("ArrowRight") || keys.has("KeyE")) rot += 1;

    // touch stick: y = forward/back, x = strafe
    fwd += -touch.stickVec.y;
    strafe += touch.stickVec.x;

    player.angle += rot * ROT_SPEED * dt;

    const cos = Math.cos(player.angle), sin = Math.sin(player.angle);
    const vx = (cos * fwd - sin * strafe) * MOVE_SPEED * dt;
    const vy = (sin * fwd + cos * strafe) * MOVE_SPEED * dt;
    if (vx || vy) {
      tryMove(player.x + vx, player.y + vy);
      player.bobPhase += dt * 9;
    }

    // --- enemies ---
    for (const e of enemies) {
      if (e.hp <= 0) continue;
      e.hurtT = Math.max(0, e.hurtT - dt);
      e.attackCd = Math.max(0, e.attackCd - dt);

      const dx = player.x - e.x, dy = player.y - e.y;
      const dist = Math.hypot(dx, dy);

      if (e.state === "idle" && dist < 9 && hasLOS(e.x, e.y, player.x, player.y)) {
        e.state = "alert";
      }
      if (e.state !== "alert") continue;

      if (dist > 0.7) {
        const step = (e.speed * dt) / dist;
        const nx = e.x + dx * step;
        const ny = e.y + dy * step;
        // simple wall avoidance: try full move, else try axis-separated
        if (!isSolid(nx, ny)) {
          e.x = nx; e.y = ny;
        } else if (!isSolid(nx, e.y)) {
          e.x = nx;
        } else if (!isSolid(e.x, ny)) {
          e.y = ny;
        }
      } else if (e.attackCd <= 0) {
        e.attackCd = 1.1;
        const dmg = (e.elite ? 14 : 8) + Math.random() * 6;
        player.hp -= dmg;
        player.hurtT = 0.3;
        sfx.hurt();
        if (player.hp <= 0) {
          player.hp = 0;
          gameState = "dead";
          sfx.die();
          showOverlay("YOU DIED\n\nKills: " + player.kills, "TRY AGAIN");
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  const CEIL_TOP = rgb(70, 80, 95);
  const CEIL_BOT = rgb(35, 40, 50);
  const FLOOR_TOP = rgb(30, 26, 22);
  const FLOOR_BOT = rgb(75, 66, 55);

  function shadeColor(c, factor) {
    // pixel layout: bits 0-7 = R, 8-15 = G, 16-23 = B
    const r = clamp8((c & 255) * factor);
    const g = clamp8(((c >> 8) & 255) * factor);
    const b = clamp8(((c >> 16) & 255) * factor);
    return (255 << 24) | (b << 16) | (g << 8) | r;
  }

  function lerpColor(a, b, t) {
    const ar = a & 255, ag = (a >> 8) & 255, ab = (a >> 16) & 255;
    const br = b & 255, bg = (b >> 8) & 255, bb = (b >> 16) & 255;
    return (255 << 24) |
      ((clamp8(ab + (bb - ab) * t)) << 16) |
      ((clamp8(ag + (bg - ag) * t)) << 8) |
      clamp8(ar + (br - ar) * t);
  }

  function render() {
    const W = bufW, H = bufH;
    const dirX = Math.cos(player.angle), dirY = Math.sin(player.angle);
    // plane length scaled so horizontal FOV grows with aspect ratio
    const planeLen = FOV_TAN * (W / H);
    const planeX = -dirY * planeLen, planeY = dirX * planeLen;
    const projDist = (H / 2) / FOV_TAN; // pixels per unit distance at center

    const bob = Math.sin(player.bobPhase) * 2.2;
    const horizon = (H / 2 + bob) | 0;

    // --- ceiling & floor: gradient bands (cheap, looks decent) ---
    const bands = 24;
    for (let b = 0; b < bands; b++) {
      const y0 = Math.floor((b / bands) * H);
      const y1 = Math.floor(((b + 1) / bands) * H);
      const t = b / (bands - 1);
      const isTop = y0 < horizon;
      const c = isTop
        ? lerpColor(CEIL_TOP, CEIL_BOT, t)
        : lerpColor(FLOOR_TOP, FLOOR_BOT, t);
      for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) {
        const row = y * W;
        buf32.fill(c, row, row + W);
      }
    }

    // --- walls (DDA raycasting) ---
    for (let x = 0; x < W; x++) {
      const cameraX = (2 * x) / W - 1;
      const rayX = dirX + planeX * cameraX;
      const rayY = dirY + planeY * cameraX;

      let mapX = player.x | 0, mapY = player.y | 0;
      const deltaX = Math.abs(1 / (rayX || 1e-9));
      const deltaY = Math.abs(1 / (rayY || 1e-9));

      let stepX, stepY, sideDistX, sideDistY;
      if (rayX < 0) {
        stepX = -1;
        sideDistX = (player.x - mapX) * deltaX;
      } else {
        stepX = 1;
        sideDistX = (mapX + 1 - player.x) * deltaX;
      }
      if (rayY < 0) {
        stepY = -1;
        sideDistY = (player.y - mapY) * deltaY;
      } else {
        stepY = 1;
        sideDistY = (mapY + 1 - player.y) * deltaY;
      }

      let hit = false, side = 0, texIdx = 0;
      for (let i = 0; i < 64; i++) {
        if (sideDistX < sideDistY) {
          sideDistX += deltaX;
          mapX += stepX;
          side = 0;
        } else {
          sideDistY += deltaY;
          mapY += stepY;
          side = 1;
        }
        if (mapX < 0 || mapY < 0 || mapX >= MAP_W || mapY >= MAP_H) break;
        const g = grid[mapY * MAP_W + mapX];
        if (g !== 255) {
          hit = true;
          texIdx = g;
          break;
        }
      }

      if (!hit) {
        zBuffer[x] = Infinity;
        continue;
      }

      const perp = side === 0
        ? sideDistX - deltaX
        : sideDistY - deltaY;
      const dist = Math.max(0.05, perp);
      zBuffer[x] = dist;

      const lineH = projDist / dist;
      let drawStart = ((horizon - lineH / 2) | 0);
      let drawEnd = ((horizon + lineH / 2) | 0);
      if (drawStart < 0) drawStart = 0;
      if (drawEnd > H) drawEnd = H;
      if (drawEnd <= drawStart) continue;

      // texture coordinate
      let wallX = side === 0
        ? player.y + dist * rayY
        : player.x + dist * rayX;
      wallX -= Math.floor(wallX);
      let texX = (wallX * TEX_SIZE) | 0;
      if ((side === 0 && rayX > 0) || (side === 1 && rayY < 0)) {
        texX = TEX_SIZE - texX - 1;
      }

      const tex = textures[texIdx];
      const step = TEX_SIZE / lineH;
      let texPos = (drawStart - horizon + lineH / 2) * step;

      // distance + side shading
      let shade = 1 / (1 + dist * dist * 0.045);
      if (side === 1) shade *= 0.72;
      shade = Math.min(1, shade * 1.6);

      const texStepF = step;
      for (let y = drawStart; y < drawEnd; y++) {
        const texY = ((texPos & (TEX_SIZE - 1)) >>> 0); // wrap (lineH can exceed tex)
        texPos += texStepF;
        const c = tex[(texY << 6) + texX];
        buf32[y * W + x] = shadeColor(c, shade);
      }
    }

    // --- sprites (billboards, back-to-front) ---
    const visible = [];
    for (const e of enemies) {
      if (e.hp <= 0) continue;
      const sx = e.x - player.x, sy = e.y - player.y;
      const dist = sx * sx + sy * sy; // squared, for sorting
      visible.push({ e, dist });
    }
    visible.sort((a, b) => b.dist - a.dist);

    const invDet = 1 / (planeX * dirY - dirX * planeY);
    for (const { e } of visible) {
      const relX = e.x - player.x, relY = e.y - player.y;
      const transformX = invDet * (dirY * relX - dirX * relY);
      const transformY = invDet * (-planeY * relX + planeX * relY);
      if (transformY <= 0.15) continue;

      const screenX = ((W / 2) * (1 + transformX / transformY)) | 0;
      const spriteH = Math.abs((projDist / transformY) | 0);
      const spriteW = spriteH; // square sprites
      const drawStartY = Math.max(0, (horizon - spriteH / 2) | 0);
      const drawEndY = Math.min(H, (horizon + spriteH / 2) | 0);
      const drawStartX = Math.max(0, screenX - (spriteW / 2) | 0);
      const drawEndX = Math.min(W, screenX + (spriteW / 2) | 0);

      const sprites = e.elite ? eliteSprites : guardSprites;
      const sdata = sprites[e.hurtT > 0 ? 1 : 0];

      let shade = 1 / (1 + transformY * transformY * 0.045);
      shade = Math.min(1, shade * 1.6);

      for (let x = drawStartX; x < drawEndX; x++) {
        if (transformY >= zBuffer[x]) continue;
        const texX = (((x - screenX + spriteW / 2) / spriteW) * SPRITE_SIZE) | 0;
        if (texX < 0 || texX >= SPRITE_SIZE) continue;
        for (let y = drawStartY; y < drawEndY; y++) {
          const texY = (((y - horizon + spriteH / 2) / spriteH) * SPRITE_SIZE) | 0;
          if (texY < 0 || texY >= SPRITE_SIZE) continue;
          const idx = (texY * SPRITE_SIZE + texX) * 4;
          const a = sdata[idx + 3];
          if (a < 128) continue;
          const r = clamp8(sdata[idx] * shade);
          const g = clamp8(sdata[idx + 1] * shade);
          const b = clamp8(sdata[idx + 2] * shade);
          buf32[y * W + x] = (255 << 24) | (b << 16) | (g << 8) | r;
        }
      }
    }

    // --- present buffer to screen ---
    bufCtx.putImageData(imgData, 0, 0);
    ctx.drawImage(bufCanvas, 0, 0, canvas.width, canvas.height);

    // --- HUD (drawn at screen resolution, crisp) ---
    drawHUD();

    // hurt flash
    if (player.hurtT > 0) {
      ctx.fillStyle = `rgba(255,0,0,${(player.hurtT / 0.3) * 0.35})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  function drawHUD() {
    const cw = canvas.width, ch = canvas.height;
    const s = ch / 400; // scale factor relative to a 400px-tall screen
    const font = (px) => `${Math.round(px * s)}px "Courier New", monospace`;

    ctx.save();
    ctx.textBaseline = "top";

    // bottom bar
    const barH = 46 * s;
    ctx.fillStyle = "rgba(20,16,12,0.85)";
    ctx.fillRect(0, ch - barH, cw, barH);
    ctx.fillStyle = "#5a4a32";
    ctx.fillRect(0, ch - barH, cw, 2 * s);

    // health
    ctx.font = font(20);
    ctx.fillStyle = player.hp > 30 ? "#e8d8b0" : "#ff5040";
    ctx.textAlign = "left";
    ctx.fillText(`HP ${Math.ceil(player.hp)}%`, 14 * s, ch - barH + 12 * s);

    // kills
    ctx.textAlign = "center";
    ctx.fillStyle = "#e8d8b0";
    ctx.fillText(`KILLS ${player.kills}/${enemies.length}`, cw / 2, ch - barH + 12 * s);

    // ammo-ish flavor: face
    ctx.textAlign = "right";
    const face = player.hp > 66 ? ":)" : player.hp > 33 ? ":|" : ":(";
    ctx.fillText(face, cw - 14 * s, ch - barH + 12 * s);

    // message
    if (msgTimer > 0) {
      ctx.font = font(22);
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffd24a";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 3 * s;
      ctx.strokeText(msgText, cw / 2, 20 * s);
      ctx.fillText(msgText, cw / 2, 20 * s);
    }

    // controls hint (desktop only, fades after a while)
    if (!isTouchDevice && msgTimer <= 0) {
      ctx.font = font(13);
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(232,216,176,0.55)";
      ctx.fillText("WASD/arrows move · click-drag or ←/→ turn · space/click fire", cw / 2, ch - barH - 20 * s);
    }

    // minimap
    const cell = 5 * s;
    const mw = MAP_W * cell, mh = MAP_H * cell;
    const ox = cw - mw - 10 * s, oy = 10 * s;
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = "#000";
    ctx.fillRect(ox - 2 * s, oy - 2 * s, mw + 4 * s, mh + 4 * s);
    for (let y = 0; y < MAP_H; y++) {
      for (let x = 0; x < MAP_W; x++) {
        if (grid[y * MAP_W + x] !== 255) continue;
        ctx.fillStyle = "#7a6a4a";
        ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
      }
    }
    // enemies as red dots
    ctx.fillStyle = "#ff4030";
    for (const e of enemies) {
      if (e.hp <= 0) continue;
      ctx.fillRect(ox + e.x * cell - s, oy + e.y * cell - s, 2 * s, 2 * s);
    }
    // player
    ctx.fillStyle = "#40ff60";
    ctx.fillRect(ox + player.x * cell - 1.5 * s, oy + player.y * cell - 1.5 * s, 3 * s, 3 * s);
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Overlay
  // ------------------------------------------------------------------
  const overlayEl = document.getElementById("overlay");
  const overlayText = document.getElementById("overlay-text");
  const overlayBtn = document.getElementById("overlay-btn");

  function showOverlay(text, btnLabel) {
    overlayText.textContent = text;
    overlayBtn.textContent = btnLabel;
    overlayEl.classList.remove("hidden");
  }

  overlayBtn.addEventListener("click", resetGame);
  overlayBtn.addEventListener("touchstart", (e) => {
    e.preventDefault();
    resetGame();
  }, { passive: false });

  // ------------------------------------------------------------------
  // Main loop
  // ------------------------------------------------------------------
  let lastT = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  window.addEventListener("resize", setupBuffers);

  setupBuffers();
  resetEnemiesFromMap();
  player.x = startPos.x;
  player.y = startPos.y;
  showMsg("FIND AND DESTROY ALL GUARDS", 3);
  requestAnimationFrame(frame);
})();