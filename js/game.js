/* ==========================================================================
   Wolf3D.js — a Wolfenstein 3D-style raycaster in pure Canvas 2D.
   No libraries. DDA raycasting, procedurally generated textures,
   billboard sprites, simple enemy AI, keyboard + touch controls.
   v2: multiple levels, openable doors, pickups, exit, visible weapon.
   v3: shotgun + machine gun, enemy death animations & corpses,
       textured floor, iPhone home-screen install hint.
   ========================================================================== */

(() => {
  "use strict";

  // ------------------------------------------------------------------
  // Levels
  // ------------------------------------------------------------------
  // Legend: '#' brick, '1' stone, '2' mossy, '3' tech, 'D' door,
  //         '.' floor, 'P' player start, 'G' guard, 'E' elite guard,
  //         'h' health pack, 'a' ammo box, 's' shotgun, 'm' machine gun,
  //         'X' exit
  const LEVELS = [
    {
      name: "BREAKOUT",
      src: [
        "######################",
        "#P....#......#......X#",
        "#..2..#...3..#....G..#",
        "#.....D......D.......#",
        "#..1..#......#..E....#",
        "#..h..#......#.......#",
        "#.3...#..G...#...2...#",
        "###.#####.####.#######",
        "#....................#",
        "#..G...a.......E.....#",
        "#....................#",
        "######.####.####.#####",
        "#..a.#......#........#",
        "#.2s.#..G...#...1.hE.#",
        "#....D......D........#",
        "######################",
      ],
    },
    {
      name: "THE CROSSROADS",
      src: [
        "######################",
        "#.P....#....#...m....#",
        "#..G...#.h..#...G....#",
        "#......D....D........#",
        "#......#....#........#",
        "###..#######.####..###",
        "#....................#",
        "#..a......E......a...#",
        "#....................#",
        "###..#######.####..###",
        "#......#....#........#",
        "#.E....#.2..#....G...#",
        "#......D..X.D........#",
        "#..h...#....#...a....#",
        "#......#....#........#",
        "######################",
      ],
    },
    {
      name: "THE GAUNTLET",
      src: [
        "######################",
        "#P.....#........#...X#",
        "#..G...#..E.....#....#",
        "#......D........D....#",
        "#..a...#...h....#..E.#",
        "#......#........#....#",
        "####.#######.#########",
        "#.........s..........#",
        "#....................#",
        "#.E...a....m.G...a...#",
        "#....................#",
        "####.#######.#########",
        "#......#........#....#",
        "#..G...#...2....#..h.#",
        "#......D...E....D....#",
        "#..h...#........#..a.#",
        "######################",
      ],
    },
  ];

  const DOOR_TEX = 4; // grid value meaning "door"
  const EMPTY = 255;

  // Runtime map state (rebuilt by loadLevel)
  let MAP_W = 22, MAP_H = 16;
  let grid = new Uint8Array(MAP_W * MAP_H);
  let enemies = [];
  let pickups = [];
  let exitPos = null;
  let startPos = { x: 2.5, y: 2.5 };
  let levelEnemiesTotal = 0;

  // doorStates: Map cellIndex -> {open: 0..1, timer: seconds until close}
  const doorStates = new Map();

  function loadLevel(idx) {
    const src = LEVELS[idx].src;
    MAP_H = src.length;
    MAP_W = src[0].length;
    grid = new Uint8Array(MAP_W * MAP_H);
    enemies = [];
    pickups = [];
    doorStates.clear();
    exitPos = null;

    for (let y = 0; y < MAP_H; y++) {
      const row = src[y];
      if (row.length !== MAP_W) {
        throw new Error(`Level ${idx} row ${y} has length ${row.length}, expected ${MAP_W}`);
      }
      for (let x = 0; x < MAP_W; x++) {
        const c = row[x];
        const i = y * MAP_W + x;
        switch (c) {
          case "P":
            startPos = { x: x + 0.5, y: y + 0.5 };
            grid[i] = EMPTY;
            break;
          case "G":
          case "E":
            grid[i] = EMPTY;
            enemies.push({
              x: x + 0.5,
              y: y + 0.5,
              hp: c === "E" ? 60 : 30,
              speed: c === "E" ? 1.6 : 1.1,
              elite: c === "E",
              state: "idle",
              attackCd: 0,
              hurtT: 0,
              dead: false,     // killed — play death anim, then become a corpse
              deathT: 0,       // seconds since death
            });
            break;
          case "h":
            grid[i] = EMPTY;
            pickups.push({ x: x + 0.5, y: y + 0.5, type: "health", taken: false });
            break;
          case "a":
            grid[i] = EMPTY;
            pickups.push({ x: x + 0.5, y: y + 0.5, type: "ammo", taken: false });
            break;
          case "s":
            grid[i] = EMPTY;
            pickups.push({ x: x + 0.5, y: y + 0.5, type: "shotgun", taken: false });
            break;
          case "m":
            grid[i] = EMPTY;
            pickups.push({ x: x + 0.5, y: y + 0.5, type: "mg", taken: false });
            break;
          case "X":
            grid[i] = EMPTY;
            exitPos = { x: x + 0.5, y: y + 0.5 };
            break;
          case ".":
            grid[i] = EMPTY;
            break;
          case "D":
            grid[i] = DOOR_TEX;
            doorStates.set(i, { open: 0, timer: 0 });
            break;
          default: {
            const t = TILE[c];
            if (!t) throw new Error(`Unknown map character '${c}' at ${x},${y}`);
            grid[i] = t.solid ? t.tex : EMPTY;
          }
        }
      }
    }
    levelEnemiesTotal = enemies.length;
  }

  const TILE = {
    "#": { tex: 0, solid: true },
    "1": { tex: 1, solid: true },
    "2": { tex: 2, solid: true },
    "3": { tex: 3, solid: true },
  };

  function cellAt(mx, my) {
    if (mx < 0 || my < 0 || mx >= MAP_W || my >= MAP_H) return "#";
    return grid[my * MAP_W + mx];
  }

  function isSolid(x, y) {
    const g = cellAt(x | 0, y | 0);
    if (g === EMPTY) return false;
    if (g === DOOR_TEX) {
      const d = doorStates.get((y | 0) * MAP_W + (x | 0));
      return !(d && d.open > 0.85);
    }
    return true;
  }

  // ------------------------------------------------------------------
  // Procedural textures (64x64, stored as Uint32 pixels, R in low byte)
  // ------------------------------------------------------------------
  const TEX_SIZE = 64;

  function rgb(r, g, b) {
    return (255 << 24) | (b << 16) | (g << 8) | r; // little-endian: R,G,B,A in memory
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

  // Floor texture (kept out of textures[] so wall indices don't shift):
  // dark concrete slabs with grout lines, speckles and oil stains.
  function makeFloor(seed) {
    const rnd = mulberry32(seed);
    const tex = new Uint32Array(TEX_SIZE * TEX_SIZE);
    const cells = new Float32Array(4 * 4); // per-slab tint variation
    for (let i = 0; i < cells.length; i++) cells[i] = rnd();
    for (let y = 0; y < TEX_SIZE; y++) {
      for (let x = 0; x < TEX_SIZE; x++) {
        const n = cells[((y / 16) | 0) * 4 + ((x / 16) | 0)];
        let v = 46 + n * 26 + rnd() * 10;
        let c = rgb(v, v * 0.93, v * 0.85);
        if (x % 16 === 0 || y % 16 === 0) c = rgb(26, 23, 20); // grout
        tex[y * TEX_SIZE + x] = c;
      }
    }
    // speckles
    for (let i = 0; i < 110; i++) {
      const x = (rnd() * TEX_SIZE) | 0, y = (rnd() * TEX_SIZE) | 0;
      const v = 28 + rnd() * 34;
      tex[y * TEX_SIZE + x] = rgb(v, v, v * 0.9);
    }
    // a few dark oil stains
    for (let k = 0; k < 4; k++) {
      const sx = (rnd() * TEX_SIZE) | 0, sy = (rnd() * TEX_SIZE) | 0;
      const r = 2 + rnd() * 4;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          tex[((sy + dy) & 63) * TEX_SIZE + ((sx + dx) & 63)] = rgb(20, 17, 14);
        }
      }
    }
    return tex;
  }

  const floorTex = makeFloor(66);
  // ------------------------------------------------------------------
  // Sprites (drawn once into offscreen canvases, cached as pixel data)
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

  function drawHealth(ctx) {
    const S = SPRITE_SIZE;
    ctx.clearRect(0, 0, S, S);
    // white box
    ctx.fillStyle = "#e8e4d8";
    ctx.fillRect(14, 26, 36, 26);
    ctx.fillStyle = "#b8b4a8";
    ctx.fillRect(14, 26, 36, 4);
    // red cross
    ctx.fillStyle = "#d02020";
    ctx.fillRect(29, 32, 6, 16);
    ctx.fillRect(24, 37, 16, 6);
  }

  function drawAmmo(ctx) {
    const S = SPRITE_SIZE;
    ctx.clearRect(0, 0, S, S);
    // wooden crate
    ctx.fillStyle = "#7a5a30";
    ctx.fillRect(14, 30, 36, 22);
    ctx.fillStyle = "#5c4222";
    ctx.fillRect(14, 30, 36, 3);
    ctx.fillRect(14, 49, 36, 3);
    ctx.fillRect(14, 30, 3, 22);
    ctx.fillRect(47, 30, 3, 22);
    // bullets sticking out the top
    ctx.fillStyle = "#d4af37";
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(20 + i * 7, 22, 4, 10);
    }
    ctx.fillStyle = "#8a6d1f";
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(20 + i * 7, 22, 4, 3);
    }
  }

  function drawExit(ctx, active) {
    const S = SPRITE_SIZE;
    ctx.clearRect(0, 0, S, S);
    // glowing doorway
    const glow = active ? "#40ff70" : "#3a6a48";
    const inner = active ? "#a8ffc8" : "#28402f";
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(16, 8, 32, 52);
    ctx.fillStyle = glow;
    ctx.fillRect(18, 10, 28, 48);
    ctx.fillStyle = inner;
    ctx.fillRect(22, 14, 20, 44);
    if (active) {
      // pulsing rings
      ctx.strokeStyle = "#d8ffe8";
      ctx.lineWidth = 2;
      ctx.strokeRect(26, 22, 12, 28);
    } else {
      // lock bar
      ctx.fillStyle = "#c04030";
      ctx.fillRect(18, 32, 28, 5);
    }
  }

  function drawGuardDeath(ctx, elite, stage) {
    // stage 0: stagger · 1: crumple · 2: hit the floor · 3: corpse (lying)
    const S = SPRITE_SIZE;
    ctx.clearRect(0, 0, S, S);
    const skin = elite ? "#c9a27a" : "#d8b08a";
    const body = elite ? "#5a6e8c" : "#6b6b3f";
    const dark = elite ? "#3d4c63" : "#4c4c2c";
    const blood = "#7a1410";

    if (stage >= 3) {
      // corpse: body lying horizontally, blood pool underneath
      ctx.fillStyle = blood;
      ctx.fillRect(8, 52, 48, 6);
      ctx.fillRect(14, 48, 36, 5);
      // legs (stretched out to one side)
      ctx.fillStyle = dark;
      ctx.fillRect(36, 42, 20, 7);
      // torso
      ctx.fillStyle = body;
      ctx.fillRect(16, 40, 22, 12);
      // arm flopped out
      ctx.fillRect(20, 50, 14, 5);
      // head
      ctx.fillStyle = skin;
      ctx.fillRect(6, 40, 12, 11);
      ctx.fillStyle = dark;
      ctx.fillRect(5, 38, 14, 5); // helmet
      if (elite) {
        ctx.fillStyle = "#d4af37";
        ctx.fillRect(5, 38, 14, 2);
      }
      // X eyes
      ctx.fillStyle = "#201111";
      ctx.fillRect(8, 44, 2, 2);
      ctx.fillRect(13, 44, 2, 2);
      return;
    }

    // standing-ish stages, progressively lower and tilted
    const drop = stage === 0 ? 6 : stage === 1 ? 16 : 26; // px the body sinks
    const tilt = stage === 0 ? 2 : stage === 1 ? 5 : 8;   // px the head leans

    // legs (knees buckling as the body drops)
    ctx.fillStyle = dark;
    ctx.fillRect(22, 44 + drop * 0.4, 8, 18 - drop * 0.4);
    ctx.fillRect(34, 44 + drop * 0.4, 8, 18 - drop * 0.4);
    // torso
    ctx.fillStyle = body;
    ctx.fillRect(18 - tilt * 0.3, 24 + drop, 28, 22 - drop * 0.3);
    // arms (flailing up at stage 0, dangling after)
    ctx.fillRect(12 - tilt * 0.3, stage === 0 ? 20 + drop : 26 + drop, 6, 16);
    ctx.fillRect(46 + tilt * 0.3, stage === 0 ? 22 + drop : 28 + drop, 6, 16);
    // head
    ctx.fillStyle = skin;
    ctx.fillRect(24 - tilt, 8 + drop, 16, 16);
    ctx.fillStyle = dark;
    ctx.fillRect(23 - tilt, 6 + drop, 18, 7);
    if (elite) {
      ctx.fillStyle = "#d4af37";
      ctx.fillRect(23 - tilt, 6 + drop, 18, 2);
    }
    // eyes (wide / X-ed as it goes down)
    ctx.fillStyle = "#201111";
    if (stage === 2) {
      ctx.fillRect(26 - tilt, 14 + drop, 4, 2);
      ctx.fillRect(34 - tilt, 14 + drop, 4, 2);
    } else {
      ctx.fillRect(27 - tilt, 15 + drop, 3, 3);
      ctx.fillRect(34 - tilt, 15 + drop, 3, 3);
    }
    // blood spurt on the two later stages
    if (stage >= 1) {
      ctx.fillStyle = blood;
      ctx.fillRect(20 - tilt, 22 + drop, 6, 4);
      ctx.fillRect(38 + tilt * 0.3, 30 + drop, 5, 3);
    }
  }

  function drawShotgunPickup(ctx) {
    const S = SPRITE_SIZE;
    ctx.clearRect(0, 0, S, S);
    // wooden rack
    ctx.fillStyle = "#5c4222";
    ctx.fillRect(10, 46, 44, 8);
    ctx.fillRect(12, 54, 6, 6);
    ctx.fillRect(46, 54, 6, 6);
    // twin barrels (pointing up-left)
    ctx.fillStyle = "#4a4a52";
    ctx.fillRect(18, 14, 7, 34);
    ctx.fillRect(27, 14, 7, 34);
    ctx.fillStyle = "#6a6a74";
    ctx.fillRect(18, 14, 7, 4);
    ctx.fillRect(27, 14, 7, 4);
    // pump + stock (wood)
    ctx.fillStyle = "#8a5a2c";
    ctx.fillRect(16, 40, 20, 8);
    ctx.beginPath();
    ctx.moveTo(34, 44);
    ctx.lineTo(50, 52);
    ctx.lineTo(46, 58);
    ctx.lineTo(32, 50);
    ctx.closePath();
    ctx.fill();
  }

  function drawMGPickup(ctx) {
    const S = SPRITE_SIZE;
    ctx.clearRect(0, 0, S, S);
    // ammo box base
    ctx.fillStyle = "#3d4c33";
    ctx.fillRect(12, 44, 40, 14);
    ctx.fillStyle = "#2c3826";
    ctx.fillRect(12, 44, 40, 3);
    // gun body (blocky SMG)
    ctx.fillStyle = "#333";
    ctx.fillRect(16, 26, 30, 12);
    // barrel + muzzle
    ctx.fillStyle = "#555";
    ctx.fillRect(46, 29, 12, 6);
    ctx.fillStyle = "#222";
    ctx.fillRect(56, 27, 4, 10);
    // top handle / carry grip
    ctx.fillStyle = "#444";
    ctx.fillRect(24, 18, 14, 8);
    // magazine
    ctx.fillStyle = "#2a2a2a";
    ctx.fillRect(24, 38, 8, 12);
    // stock
    ctx.fillStyle = "#6a4a26";
    ctx.fillRect(8, 28, 8, 8);
  }

  function spriteFromDraw(drawFn) {
    const cv = document.createElement("canvas");
    cv.width = SPRITE_SIZE;
    cv.height = SPRITE_SIZE;
    const sctx = cv.getContext("2d", { willReadFrequently: true });
    drawFn(sctx);
    return sctx.getImageData(0, 0, SPRITE_SIZE, SPRITE_SIZE).data;
  }

  function makeGuardSprites(elite) {
    return {
      idle: spriteFromDraw((c) => drawGuard(c, elite, false)),
      hurt: spriteFromDraw((c) => drawGuard(c, elite, true)),
      // death anim: stagger → crumple → collapse → corpse
      death: [0, 1, 2, 3].map((st) =>
        spriteFromDraw((c) => drawGuardDeath(c, elite, st))
      ),
    };
  }

  const guardSprites = makeGuardSprites(false);
  const eliteSprites = makeGuardSprites(true);
  const healthSprite = spriteFromDraw(drawHealth);
  const ammoSprite = spriteFromDraw(drawAmmo);
  const shotgunSprite = spriteFromDraw(drawShotgunPickup);
  const mgSprite = spriteFromDraw(drawMGPickup);
  const DEATH_ANIM_TIME = 0.55; // seconds of collapse before becoming a corpse
  const exitSpriteOff = spriteFromDraw((c) => drawExit(c, false));
  const exitSpriteOn = spriteFromDraw((c) => drawExit(c, true));

  // --- weapons (hand + gun), drawn at screen res each frame ---
  const WEAPON_SIZE = 160;

  function drawWeaponBase(ctx, kind) {
    const S = WEAPON_SIZE;
    ctx.clearRect(0, 0, S, S);
    // arm (from bottom-right toward center)
    ctx.fillStyle = "#c8967a"; // skin
    ctx.beginPath();
    ctx.moveTo(S * 0.62, S);
    ctx.lineTo(S * 0.52, S * 0.62);
    ctx.lineTo(S * 0.72, S * 0.55);
    ctx.lineTo(S * 0.88, S);
    ctx.closePath();
    ctx.fill();
    // sleeve
    ctx.fillStyle = "#4c5c33";
    ctx.beginPath();
    ctx.moveTo(S * 0.66, S);
    ctx.lineTo(S * 0.88, S);
    ctx.lineTo(S * 0.95, S * 0.8);
    ctx.lineTo(S * 0.78, S * 0.78);
    ctx.closePath();
    ctx.fill();

    if (kind === "shotgun") {
      // wooden stock
      ctx.fillStyle = "#7a4a24";
      ctx.fillRect(S * 0.54, S * 0.52, S * 0.13, S * 0.2);
      // receiver
      ctx.fillStyle = "#3a3a3a";
      ctx.fillRect(S * 0.5, S * 0.34, S * 0.2, S * 0.2);
      // twin barrels pointing up-away
      ctx.fillStyle = "#4a4a52";
      ctx.fillRect(S * 0.52, S * 0.08, S * 0.07, S * 0.28);
      ctx.fillRect(S * 0.61, S * 0.08, S * 0.07, S * 0.28);
      // muzzle
      ctx.fillStyle = "#222";
      ctx.fillRect(S * 0.52, S * 0.05, S * 0.16, S * 0.04);
      // wooden pump
      ctx.fillStyle = "#8a5a2c";
      ctx.fillRect(S * 0.5, S * 0.29, S * 0.2, S * 0.07);
      // support hand on the pump
      ctx.fillStyle = "#d8a68a";
      ctx.fillRect(S * 0.5, S * 0.44, S * 0.2, S * 0.13);
      ctx.fillStyle = "#b8866a";
      ctx.fillRect(S * 0.5, S * 0.5, S * 0.2, S * 0.03);
      return;
    }

    if (kind === "mg") {
      // wooden stock
      ctx.fillStyle = "#5a3a1c";
      ctx.fillRect(S * 0.62, S * 0.56, S * 0.13, S * 0.13);
      // boxy receiver
      ctx.fillStyle = "#2e2e2e";
      ctx.fillRect(S * 0.44, S * 0.34, S * 0.3, S * 0.18);
      // barrel + muzzle brake
      ctx.fillStyle = "#555";
      ctx.fillRect(S * 0.55, S * 0.12, S * 0.08, S * 0.24);
      ctx.fillStyle = "#222";
      ctx.fillRect(S * 0.53, S * 0.07, S * 0.12, S * 0.06);
      // carry handle
      ctx.fillStyle = "#444";
      ctx.fillRect(S * 0.47, S * 0.26, S * 0.16, S * 0.06);
      // magazine
      ctx.fillStyle = "#2a2a2a";
      ctx.fillRect(S * 0.5, S * 0.52, S * 0.09, S * 0.15);
      // hand on the grip
      ctx.fillStyle = "#d8a68a";
      ctx.fillRect(S * 0.6, S * 0.48, S * 0.18, S * 0.13);
      ctx.fillStyle = "#b8866a";
      ctx.fillRect(S * 0.6, S * 0.54, S * 0.18, S * 0.03);
      return;
    }

    // pistol (default)
    // pistol grip
    ctx.fillStyle = "#2b2b2b";
    ctx.fillRect(S * 0.55, S * 0.42, S * 0.14, S * 0.24);
    // pistol body / slide (pointing up-away)
    ctx.fillStyle = "#3a3a3a";
    ctx.fillRect(S * 0.5, S * 0.22, S * 0.16, S * 0.24);
    ctx.fillStyle = "#555";
    ctx.fillRect(S * 0.53, S * 0.1, S * 0.1, S * 0.16); // barrel
    // front sight
    ctx.fillStyle = "#222";
    ctx.fillRect(S * 0.565, S * 0.06, S * 0.03, S * 0.05);
    // hand wrapping the grip
    ctx.fillStyle = "#d8a68a";
    ctx.fillRect(S * 0.52, S * 0.5, S * 0.2, S * 0.14);
    ctx.fillStyle = "#b8866a";
    ctx.fillRect(S * 0.52, S * 0.56, S * 0.2, S * 0.03);
  }

  function drawMuzzleFlash(ctx, kind) {
    const S = WEAPON_SIZE;
    ctx.clearRect(0, 0, S, S);
    // flash sits at the muzzle of each weapon
    const cx = S * (kind === "shotgun" ? 0.6 : kind === "mg" ? 0.59 : 0.58);
    const cy = S * (kind === "shotgun" ? 0.05 : kind === "mg" ? 0.08 : 0.1);
    // starburst
    ctx.fillStyle = "#fff6c8";
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r1 = S * 0.16, r2 = S * 0.06;
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      const a2 = a + Math.PI / 8;
      ctx.lineTo(cx + Math.cos(a2) * r2, cy + Math.sin(a2) * r2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(cx, cy, S * 0.05, 0, Math.PI * 2);
    ctx.fill();
  }

  function makeWeaponCanvas(drawFn) {
    const cv = document.createElement("canvas");
    cv.width = WEAPON_SIZE;
    cv.height = WEAPON_SIZE;
    drawFn(cv.getContext("2d"));
    return cv;
  }

  const weaponCanvases = {
    pistol: makeWeaponCanvas((c) => drawWeaponBase(c, "pistol")),
    shotgun: makeWeaponCanvas((c) => drawWeaponBase(c, "shotgun")),
    mg: makeWeaponCanvas((c) => drawWeaponBase(c, "mg")),
  };
  const flashCanvases = {
    pistol: makeWeaponCanvas((c) => drawMuzzleFlash(c, "pistol")),
    shotgun: makeWeaponCanvas((c) => drawMuzzleFlash(c, "shotgun")),
    mg: makeWeaponCanvas((c) => drawMuzzleFlash(c, "mg")),
  };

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
    x: 2.5,
    y: 2.5,
    angle: 0,
    hp: 100,
    ammo: 40,
    kills: 0,        // kills on current level
    totalKills: 0,   // kills across the run
    fireCd: 0,
    fireAnim: 0,     // recoil/flash timer
    hurtT: 0,
    bobPhase: 0,
    weapons: { pistol: true, shotgun: false, mg: false },
    weapon: "pistol",
    firingHeld: false, // fire button / space held down (auto-fire weapons)
  };

  const FOV_TAN = 0.66; // ~66deg vertical-ish classic feel
  const MOVE_SPEED = 3.2;
  const ROT_SPEED = 2.6;
  const PLAYER_RADIUS = 0.25;
  const DOOR_TRIGGER_DIST = 1.1;
  const DOOR_CLOSE_DELAY = 3.5;
  const DOOR_SPEED = 2.2; // open/close units per second
  const MAX_AMMO = 99;

  let levelIndex = 0;
  let gameState = "playing"; // playing | dead | won
  let msgTimer = 0;
  let msgText = "";

  function allGuardsDead() {
    return player.kills >= levelEnemiesTotal;
  }

  function loadAndStartLevel(idx) {
    levelIndex = idx;
    loadLevel(idx);
    player.x = startPos.x;
    player.y = startPos.y;
    player.angle = 0;
    player.kills = 0;
    gameState = "playing";
    overlayEl.classList.add("hidden");
    showMsg(`LEVEL ${idx + 1}: ${LEVELS[idx].name}`, 3);
  }

  function resetGame() {
    player.hp = 100;
    player.ammo = 40;
    player.totalKills = 0;
    player.fireCd = 0;
    player.fireAnim = 0;
    player.hurtT = 0;
    player.bobPhase = 0;
    player.weapons = { pistol: true, shotgun: false, mg: false };
    player.weapon = "pistol";
    player.firingHeld = false;
    loadAndStartLevel(0);
  }

  function showMsg(text, secs) {
    msgText = text;
    msgTimer = secs;
  }

  // ------------------------------------------------------------------
  // Doors
  // ------------------------------------------------------------------
  function updateDoors(dt) {
    for (const [cellIdx, d] of doorStates) {
      const cx = (cellIdx % MAP_W) + 0.5;
      const cy = ((cellIdx / MAP_W) | 0) + 0.5;

      // triggered by player or any alerted enemy nearby
      let triggered =
        Math.hypot(player.x - cx, player.y - cy) < DOOR_TRIGGER_DIST;
      if (!triggered) {
        for (const e of enemies) {
          if (e.dead || e.state !== "alert") continue;
          if (Math.hypot(e.x - cx, e.y - cy) < DOOR_TRIGGER_DIST) {
            triggered = true;
            break;
          }
        }
      }

      const wasOpen = d.open;
      if (triggered) {
        d.timer = DOOR_CLOSE_DELAY;
        d.open = Math.min(1, d.open + DOOR_SPEED * dt);
      } else {
        d.timer -= dt;
        if (d.timer <= 0) {
          d.open = Math.max(0, d.open - DOOR_SPEED * dt);
        }
      }
      // sounds on state changes
      if (wasOpen < 0.05 && d.open >= 0.05) sfx.doorOpen();
      if (wasOpen > 0.95 && d.open <= 0.95) sfx.doorClose();
    }
  }

  // ------------------------------------------------------------------
  // Input — keyboard
  // ------------------------------------------------------------------
  const keys = new Set();

  window.addEventListener("keydown", (e) => {
    keys.add(e.code);
    if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      player.firingHeld = true; // held = auto-fire (matters for the M.GUN)
      tryFire();
    }
    if (e.code === "Digit1") switchWeapon("pistol");
    if (e.code === "Digit2") switchWeapon("shotgun");
    if (e.code === "Digit3") switchWeapon("mg");
    if (e.code === "KeyR" && gameState !== "playing") resetGame();
    // iOS/desktop audio unlock on first input
    unlockAudio();
  });
  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
    if (e.code === "Space" || e.code === "Enter") player.firingHeld = false;
  });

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
  const weaponBtn = document.getElementById("weapon-btn");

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
    player.firingHeld = true;
    tryFire();
  }, { passive: false });

  const endFire = (e) => {
    e.preventDefault();
    player.firingHeld = false;
  };
  fireBtn.addEventListener("touchend", endFire, { passive: false });
  fireBtn.addEventListener("touchcancel", endFire, { passive: false });

  // weapon swap button (touch): cycles through unlocked weapons
  if (weaponBtn) {
    weaponBtn.addEventListener("touchstart", (e) => {
      e.preventDefault();
      unlockAudio();
      cycleWeapon();
    }, { passive: false });
  }

  // Mouse fallback for desktop testing (click/hold to fire, drag to turn)
  let mouseDown = false, mouseLastX = 0;
  canvas.addEventListener("mousedown", (e) => {
    mouseDown = true;
    mouseLastX = e.clientX;
    unlockAudio();
    player.firingHeld = true;
    tryFire();
  });
  window.addEventListener("mouseup", () => {
    mouseDown = false;
    player.firingHeld = false;
  });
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
    shotgun: () => {
      blip(120, 0.25, "sawtooth", 0.25, 35);
      blip(85, 0.32, "square", 0.18, 28);
    },
    mgFire: () => blip(300, 0.06, "square", 0.12, 90),
    click: () => blip(900, 0.04, "square", 0.08, 700),
    hit: () => blip(160, 0.1, "sawtooth", 0.2, 80),
    hurt: () => blip(110, 0.25, "sawtooth", 0.25, 50),
    kill: () => blip(300, 0.3, "square", 0.2, 40),
    pickup: () => blip(520, 0.12, "square", 0.15, 880),
    doorOpen: () => blip(70, 0.35, "sawtooth", 0.12, 140),
    doorClose: () => blip(140, 0.3, "sawtooth", 0.12, 60),
    levelClear: () => {
      blip(392, 0.14, "square", 0.18);
      setTimeout(() => blip(523, 0.14, "square", 0.18), 150);
      setTimeout(() => blip(659, 0.25, "square", 0.18), 300);
    },
    die: () => blip(200, 0.8, "sawtooth", 0.3, 30),
    win: () => {
      blip(440, 0.15, "square", 0.2);
      setTimeout(() => blip(660, 0.3, "square", 0.2), 160);
    },
  };

  // ------------------------------------------------------------------
  // Weapons + Shooting
  // ------------------------------------------------------------------
  const WEAPONS = {
    // dmg = per-pellet random range; cd = seconds between shots;
    // pellets > 1 with spread = shotgun-style cone; recoil = flash/recoil timer
    pistol:  { name: "PISTOL",  dmgMin: 25, dmgMax: 40, cd: 0.35, pellets: 1, spread: 0,     recoil: 0.12 },
    shotgun: { name: "SHOTGUN", dmgMin: 11, dmgMax: 18, cd: 0.85, pellets: 5, spread: 0.16,  recoil: 0.2 },
    mg:      { name: "M.GUN",   dmgMin: 10, dmgMax: 17, cd: 0.11, pellets: 1, spread: 0.035, recoil: 0.08 },
  };
  const WEAPON_KEYS = ["pistol", "shotgun", "mg"];

  function switchWeapon(kind) {
    if (!player.weapons[kind] || player.weapon === kind) return;
    player.weapon = kind;
    player.fireCd = Math.max(player.fireCd, 0.2); // brief swap delay
    sfx.click();
    showMsg(`${WEAPONS[kind].name} EQUIPPED — KEYS 1/2/3 TO SWITCH`, 2);
  }

  function cycleWeapon() {
    const owned = WEAPON_KEYS.filter((k) => player.weapons[k]);
    if (owned.length < 2) return;
    const i = owned.indexOf(player.weapon);
    switchWeapon(owned[(i + 1) % owned.length]);
  }

  function tryFire() {
    if (gameState !== "playing" || player.fireCd > 0) return;
    const w = WEAPONS[player.weapon];
    if (player.ammo <= 0) {
      sfx.click();
      showMsg("OUT OF AMMO — FIND AMMO BOXES", 1.5);
      player.fireCd = 0.3;
      return;
    }
    player.ammo--;
    player.fireCd = w.cd;
    player.fireAnim = w.recoil;
    if (player.weapon === "shotgun") sfx.shotgun();
    else if (player.weapon === "mg") sfx.mgFire();
    else sfx.fire();

    let hitAny = false, killedAny = false;
    for (let p = 0; p < w.pellets; p++) {
      // per-pellet angular jitter — shotgun sprays, pistol/MG aim tight
      const jitter = w.pellets > 1
        ? (Math.random() - 0.5) * 2 * w.spread
        : (Math.random() - 0.5) * w.spread;
      const aim = player.angle + jitter;

      // hitscan: nearest enemy within a small angular cone, with line of sight
      let best = null, bestDist = Infinity;
      for (const e of enemies) {
        if (e.dead) continue;
        const dx = e.x - player.x, dy = e.y - player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 20) continue;
        const ang = Math.atan2(dy, dx) - aim;
        const wrapped = Math.atan2(Math.sin(ang), Math.cos(ang));
        const cone = Math.atan2(0.5, dist) + 0.06; // enemy radius tolerance
        if (Math.abs(wrapped) < cone && dist < bestDist && hasLOS(player.x, player.y, e.x, e.y)) {
          best = e;
          bestDist = dist;
        }
      }
      if (best) {
        hitAny = true;
        best.hp -= w.dmgMin + Math.random() * (w.dmgMax - w.dmgMin);
        best.hurtT = 0.15;
        best.state = "alert";
        if (best.hp <= 0 && !best.dead) {
          best.dead = true;
          best.deathT = 0;
          killedAny = true;
          player.kills++;
          player.totalKills++;
          sfx.kill();
          if (allGuardsDead()) {
            sfx.levelClear();
            showMsg("ALL GUARDS DOWN — REACH THE EXIT!", 4);
          }
        }
      }
    }
    if (hitAny && !killedAny) sfx.hit();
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
  // Pickups + exit
  // ------------------------------------------------------------------
  function checkPickupsAndExit() {
    for (const p of pickups) {
      if (p.taken) continue;
      if (Math.hypot(player.x - p.x, player.y - p.y) > 0.6) continue;
      if (p.type === "health") {
        if (player.hp >= 100) continue; // don't waste it at full health
        player.hp = Math.min(100, player.hp + 25);
        showMsg("+25 HEALTH", 1.5);
      } else if (p.type === "ammo") {
        if (player.ammo >= MAX_AMMO) continue;
        player.ammo = Math.min(MAX_AMMO, player.ammo + 25);
        showMsg("+25 AMMO", 1.5);
      } else {
        // weapon pickup — equip it if it's new, otherwise top up ammo
        const kind = p.type === "shotgun" ? "shotgun" : "mg";
        const w = WEAPONS[kind];
        if (!player.weapons[kind]) {
          player.weapons[kind] = true;
          player.weapon = kind;
          player.ammo = Math.min(MAX_AMMO, player.ammo + 10);
          showMsg(`${w.name} ACQUIRED! ${kind === "shotgun" ? "KEY 2" : "KEY 3"} TO SWITCH`, 2.5);
        } else {
          player.ammo = Math.min(MAX_AMMO, player.ammo + 15);
          showMsg(`+15 AMMO (${w.name})`, 1.5);
        }
      }
      p.taken = true;
      sfx.pickup();
    }

    if (exitPos && Math.hypot(player.x - exitPos.x, player.y - exitPos.y) < 0.7) {
      if (allGuardsDead()) {
        if (levelIndex + 1 < LEVELS.length) {
          loadAndStartLevel(levelIndex + 1);
        } else {
          gameState = "won";
          sfx.win();
          showOverlay(
            `FACILITY CLEARED!\n\nTotal kills: ${player.totalKills}`,
            "PLAY AGAIN"
          );
        }
      } else {
        showMsg("EXIT LOCKED — DESTROY ALL GUARDS", 1.5);
      }
    }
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
    player.fireAnim = Math.max(0, player.fireAnim - dt);
    player.hurtT = Math.max(0, player.hurtT - dt);
    if (msgTimer > 0) msgTimer -= dt;

    // hold-to-fire (auto weapons keep shooting while the button/space is down)
    if (player.firingHeld) tryFire();

    // --- movement ---
    let fwd = 0, strafe = 0, rot = 0;
    if (keys.has("KeyW") || keys.has("ArrowUp")) fwd += 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) fwd -= 1;
    if (keys.has("KeyA")) strafe -= 1;
    if (keys.has("KeyD")) strafe += 1;
    if (keys.has("ArrowLeft") || keys.has("KeyQ")) rot -= 1;
    if (keys.has("ArrowRight")) rot += 1;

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

    // --- doors ---
    updateDoors(dt);

    // --- enemies ---
    for (const e of enemies) {
      if (e.dead) {
        e.deathT += dt; // collapse anim plays, then the corpse persists
        continue;
      }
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
          showOverlay(
            `YOU DIED\n\nLevel ${levelIndex + 1} — kills: ${player.kills}`,
            "TRY AGAIN"
          );
        }
      }
    }

    // --- pickups + exit ---
    checkPickupsAndExit();
  }
  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  const CEIL_TOP = rgb(70, 80, 95);
  const CEIL_BOT = rgb(35, 40, 50);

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

  let nowSec = 0; // wall-clock seconds, for pulsing effects

  function render() {
    const W = bufW, H = bufH;
    const dirX = Math.cos(player.angle), dirY = Math.sin(player.angle);
    // plane length scaled so horizontal FOV grows with aspect ratio
    const planeLen = FOV_TAN * (W / H);
    const planeX = -dirY * planeLen, planeY = dirX * planeLen;
    const projDist = (H / 2) / FOV_TAN; // pixels per unit distance at center

    const bob = Math.sin(player.bobPhase) * 2.2;
    const horizon = (H / 2 + bob) | 0;

    // --- ceiling: gradient bands (cheap, looks decent) ---
    const bands = 24;
    for (let b = 0; b < bands; b++) {
      const y0 = Math.floor((b / bands) * H);
      const y1 = Math.floor(((b + 1) / bands) * H);
      if (y0 >= horizon) break; // below the horizon is floor-cast instead
      const t = b / (bands - 1);
      const c = lerpColor(CEIL_TOP, CEIL_BOT, t);
      for (let y = Math.max(0, y0); y < Math.min(H, Math.min(y1, horizon)); y++) {
        const row = y * W;
        buf32.fill(c, row, row + W);
      }
    }
    // --- floor: textured floor casting below the horizon ---
    {
      const rayDirX0 = dirX - planeX, rayDirY0 = dirY - planeY;
      const rayDirX1 = dirX + planeX, rayDirY1 = dirY + planeY;
      const farC = shadeColor(rgb(24, 21, 18), 1);
      for (let y = Math.max(0, horizon); y < H; y++) {
        const dy = y - horizon;
        const row = y * W;
        if (dy <= 0) {
          // exactly at the horizon: infinitely far — fade to dark
          buf32.fill(farC, row, row + W);
          continue;
        }
        const rowDistance = projDist / (2 * dy);
        if (rowDistance > 26) {
          buf32.fill(farC, row, row + W); // beyond shading range
          continue;
        }
        const stepX = (rowDistance * (rayDirX1 - rayDirX0)) / W;
        const stepY = (rowDistance * (rayDirY1 - rayDirY0)) / W;
        let fx = player.x + rowDistance * rayDirX0;
        let fy = player.y + rowDistance * rayDirY0;
        let shade = 1 / (1 + rowDistance * rowDistance * 0.045);
        shade = Math.min(1, shade * 1.6);
        for (let x = 0; x < W; x++) {
          // wrap handles negative coords via two's-complement masking
          const tx = ((fx * TEX_SIZE) | 0) & (TEX_SIZE - 1);
          const ty = ((fy * TEX_SIZE) | 0) & (TEX_SIZE - 1);
          buf32[row + x] = shadeColor(floorTex[(ty << 6) + tx], shade);
          fx += stepX;
          fy += stepY;
        }
      }
    }

    // --- walls (DDA raycasting, with door pass-through) ---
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

      let hit = false, side = 0, texIdx = 0, hitWallX = 0, hitPerp = 0;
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
        if (g === EMPTY) continue;

        // wall coordinate at this cell's face
        const perp = side === 0 ? sideDistX - deltaX : sideDistY - deltaY;
        let wallX = side === 0 ? player.y + perp * rayY : player.x + perp * rayX;
        wallX -= Math.floor(wallX);

        if (g === DOOR_TEX) {
          const d = doorStates.get(mapY * MAP_W + mapX);
          const open = d ? d.open : 0;
          if (open > 0.001 && wallX < open) continue; // ray passes through the opening
        }
        hit = true;
        texIdx = g;
        hitWallX = wallX;
        hitPerp = perp;
        break;
      }

      if (!hit) {
        zBuffer[x] = Infinity;
        continue;
      }

      const dist = Math.max(0.05, hitPerp);
      zBuffer[x] = dist;

      const lineH = projDist / dist;
      let drawStart = ((horizon - lineH / 2) | 0);
      let drawEnd = ((horizon + lineH / 2) | 0);
      if (drawStart < 0) drawStart = 0;
      if (drawEnd > H) drawEnd = H;
      if (drawEnd <= drawStart) continue;

      let texX;
      if (texIdx === DOOR_TEX) {
        // remaining panel occupies wallX ∈ [open, 1]; remap across the panel
        const d = doorStates.get(mapY * MAP_W + mapX);
        const open = d ? d.open : 0;
        const u = Math.min(0.999, Math.max(0, (hitWallX - open) / (1 - open)));
        texX = (u * TEX_SIZE) | 0;
      } else {
        texX = (hitWallX * TEX_SIZE) | 0;
        if ((side === 0 && rayX > 0) || (side === 1 && rayY < 0)) {
          texX = TEX_SIZE - texX - 1;
        }
      }

      const tex = textures[texIdx];
      const step = TEX_SIZE / lineH;
      let texPos = (drawStart - horizon + lineH / 2) * step;

      // distance + side shading
      let shade = 1 / (1 + dist * dist * 0.045);
      if (side === 1) shade *= 0.72;
      shade = Math.min(1, shade * 1.6);

      for (let y = drawStart; y < drawEnd; y++) {
        const texY = ((texPos & (TEX_SIZE - 1)) >>> 0); // wrap (lineH can exceed tex)
        texPos += step;
        const c = tex[(texY << 6) + texX];
        buf32[y * W + x] = shadeColor(c, shade);
      }
    }

    // --- billboards: enemies, pickups, exit (back-to-front) ---
    const sprites = [];
    for (const e of enemies) {
      const gs = e.elite ? eliteSprites : guardSprites;
      if (e.dead) {
        // collapse animation, then the corpse stays on the floor forever
        let data;
        if (e.deathT < DEATH_ANIM_TIME) {
          const stage = Math.min(2, ((e.deathT / DEATH_ANIM_TIME) * 3) | 0);
          data = gs.death[stage];
        } else {
          data = gs.death[3];
        }
        sprites.push({ x: e.x, y: e.y, data, hFrac: 1, bottom: true });
        continue;
      }
      sprites.push({
        x: e.x, y: e.y,
        data: gs[e.hurtT > 0 ? "hurt" : "idle"],
        hFrac: 1, bottom: false,
      });
    }
    for (const p of pickups) {
      if (p.taken) continue;
      let data, hFrac = 0.4;
      if (p.type === "health") data = healthSprite;
      else if (p.type === "ammo") data = ammoSprite;
      else if (p.type === "shotgun") { data = shotgunSprite; hFrac = 0.5; }
      else { data = mgSprite; hFrac = 0.45; }
      sprites.push({ x: p.x, y: p.y, data, hFrac, bottom: true });
    }
    if (exitPos) {
      const active = allGuardsDead();
      sprites.push({
        x: exitPos.x, y: exitPos.y,
        data: active ? exitSpriteOn : exitSpriteOff,
        hFrac: 0.95, bottom: true, glow: active,
      });
    }
    for (const s of sprites) {
      const dx = s.x - player.x, dy = s.y - player.y;
      s.dist2 = dx * dx + dy * dy;
    }
    sprites.sort((a, b) => b.dist2 - a.dist2);

    const invDet = 1 / (planeX * dirY - dirX * planeY);
    for (const s of sprites) {
      const relX = s.x - player.x, relY = s.y - player.y;
      const transformX = invDet * (dirY * relX - dirX * relY);
      const transformY = invDet * (-planeY * relX + planeX * relY);
      if (transformY <= 0.15) continue;

      const screenX = ((W / 2) * (1 + transformX / transformY)) | 0;
      const wallH = projDist / transformY; // height a full wall would have here
      const spriteH = wallH * s.hFrac;
      const spriteW = spriteH; // square sprites
      const floorY = horizon + wallH / 2; // floor line at this distance
      const topY = s.bottom ? floorY - spriteH : horizon - spriteH / 2;

      const drawStartY = Math.max(0, topY | 0);
      const drawEndY = Math.min(H, (topY + spriteH) | 0);
      const drawStartX = Math.max(0, (screenX - spriteW / 2) | 0);
      const drawEndX = Math.min(W, (screenX + spriteW / 2) | 0);

      let shade = 1 / (1 + transformY * transformY * 0.045);
      shade = Math.min(1, shade * 1.6);
      if (s.glow) shade = Math.min(1.4, shade * (1.15 + 0.25 * Math.sin(nowSec * 6)));

      const sdata = s.data;
      for (let x = drawStartX; x < drawEndX; x++) {
        if (transformY >= zBuffer[x]) continue;
        const texX = (((x - screenX + spriteW / 2) / spriteW) * SPRITE_SIZE) | 0;
        if (texX < 0 || texX >= SPRITE_SIZE) continue;
        for (let y = drawStartY; y < drawEndY; y++) {
          const texY = (((y - topY) / spriteH) * SPRITE_SIZE) | 0;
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

    // --- weapon + HUD (drawn at screen resolution, crisp) ---
    drawWeapon();
    drawHUD();

    // hurt flash
    if (player.hurtT > 0) {
      ctx.fillStyle = `rgba(255,0,0,${(player.hurtT / 0.3) * 0.35})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    // muzzle flash lights up the room briefly
    const wRecoil = WEAPONS[player.weapon].recoil;
    if (player.fireAnim > wRecoil * 0.5) {
      ctx.fillStyle = `rgba(255,220,130,${((player.fireAnim - wRecoil * 0.5) / (wRecoil * 0.5)) * 0.1})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  function drawWeapon() {
    const cw = canvas.width, ch = canvas.height;
    const s = ch / 400;
    const size = 240 * s;
    const barH = 46 * s;
    const w = WEAPONS[player.weapon];

    // sway: walk bob + gentle idle sway; recoil pushes the gun down
    const moving = Math.abs(Math.sin(player.bobPhase)) > 0.01;
    const swayX = (moving ? Math.sin(player.bobPhase) * 7 * s : Math.sin(nowSec * 1.4) * 1.6 * s);
    const swayY = (moving ? Math.abs(Math.cos(player.bobPhase)) * 5 * s : Math.sin(nowSec * 1.4 + 1) * 1.2 * s);
    const recoil = (player.fireAnim / w.recoil) * 22 * s;

    const x = cw / 2 - size / 2 + swayX;
    const y = ch - barH - size * 0.94 + swayY + recoil;

    ctx.drawImage(weaponCanvases[player.weapon], x, y, size, size);
    if (player.fireAnim > w.recoil * 0.5) {
      ctx.drawImage(flashCanvases[player.weapon], x, y, size, size);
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
    ctx.fillText(`KILLS ${player.kills}/${levelEnemiesTotal}`, cw / 2, ch - barH + 12 * s);

    // ammo + current weapon
    ctx.textAlign = "right";
    ctx.fillStyle = player.ammo > 10 ? "#e8d8b0" : "#ff9040";
    ctx.fillText(`AMMO ${player.ammo}`, cw - 14 * s, ch - barH + 5 * s);
    ctx.font = font(13);
    ctx.fillStyle = "#c8b88a";
    ctx.fillText(WEAPONS[player.weapon].name, cw - 14 * s, ch - barH + 28 * s);
    ctx.font = font(20);

    // level indicator (top-left)
    ctx.font = font(15);
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(232,216,176,0.8)";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 3 * s;
    const levelText = `LEVEL ${levelIndex + 1}/${LEVELS.length} · ${LEVELS[levelIndex].name}`;
    ctx.strokeText(levelText, 12 * s, 10 * s);
    ctx.fillText(levelText, 12 * s, 10 * s);

    // message
    if (msgTimer > 0) {
      ctx.font = font(22);
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffd24a";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 3 * s;
      ctx.strokeText(msgText, cw / 2, 34 * s);
      ctx.fillText(msgText, cw / 2, 34 * s);
    }

    // controls hint (desktop only)
    if (!isTouchDevice && msgTimer <= 0) {
      ctx.font = font(13);
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(232,216,176,0.55)";
      ctx.fillText("WASD/arrows move · click-drag or ←/→ turn · space/click fire (hold for auto) · 1/2/3 switch weapons · doors open as you approach", cw / 2, ch - barH - 20 * s);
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
        const g = grid[y * MAP_W + x];
        if (g === EMPTY) continue;
        if (g === DOOR_TEX) {
          const d = doorStates.get(y * MAP_W + x);
          ctx.fillStyle = d && d.open > 0.5 ? "#3a3226" : "#8a6a3a";
        } else {
          ctx.fillStyle = "#7a6a4a";
        }
        ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
      }
    }
    // pickups (weapons get bigger, colored dots)
    for (const p of pickups) {
      if (p.taken) continue;
      ctx.fillStyle =
        p.type === "health" ? "#ffffff" :
        p.type === "ammo" ? "#ffd24a" :
        p.type === "shotgun" ? "#ff9040" : "#60d0ff";
      const sz = p.type === "health" || p.type === "ammo" ? 2 * s : 3 * s;
      ctx.fillRect(ox + p.x * cell - sz / 2, oy + p.y * cell - sz / 2, sz, sz);
    }
    // exit (pulsing green when active)
    if (exitPos) {
      const active = allGuardsDead();
      ctx.fillStyle = active
        ? (Math.sin(nowSec * 6) > 0 ? "#40ff70" : "#1a7a38")
        : "#2a5a38";
      ctx.fillRect(ox + exitPos.x * cell - 1.5 * s, oy + exitPos.y * cell - 1.5 * s, 3 * s, 3 * s);
    }
    // enemies as red dots, corpses as dark ones
    for (const e of enemies) {
      ctx.fillStyle = e.dead ? "#5a2018" : "#ff4030";
      ctx.fillRect(ox + e.x * cell - s, oy + e.y * cell - s, 2 * s, 2 * s);
    }
    // player
    ctx.fillStyle = "#40ff60";
    ctx.fillRect(ox + player.x * cell - 1.5 * s, oy + player.y * cell - 1.5 * s, 3 * s, 3 * s);
    ctx.globalAlpha = 1;

    ctx.restore();
  }
  // ------------------------------------------------------------------
  // Overlay (game over / win / restart)
  // ------------------------------------------------------------------
  const overlayEl = document.getElementById("overlay");
  const overlayText = document.getElementById("overlay-text");
  const overlayBtn = document.getElementById("overlay-btn");

  function showOverlay(text, btnLabel) {
    overlayText.textContent = text;
    overlayBtn.textContent = btnLabel;
    overlayEl.classList.remove("hidden");
  }

  overlayBtn.addEventListener("click", () => resetGame());
  overlayBtn.addEventListener("touchstart", (e) => {
    e.preventDefault();
    resetGame();
  }, { passive: false });

  // ------------------------------------------------------------------
  // iPhone install hint — "Add to Home Screen" + rotate-to-landscape
  // Shown only on iOS Safari (not when already installed as a PWA).
  // ------------------------------------------------------------------
  const installHint = document.getElementById("install-hint");
  const installHintText = document.getElementById("install-hint-text");
  const installHintBtn = document.getElementById("install-hint-btn");

  const isIOS =
    /iphone|ipad|ipod/i.test(navigator.userAgent || "") ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone =
    !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
    navigator.standalone === true;

  function hideInstallHint() {
    installHint.classList.add("hidden");
  }

  if (installHint && isTouchDevice && isIOS && !isStandalone) {
    installHintText.textContent =
      "WOLF3D.JS — BEST ON YOUR HOME SCREEN\n\n" +
      "1. Rotate your device to LANDSCAPE (side to side)\n" +
      "2. Tap the Share button (square with an up arrow)\n" +
      '3. Tap "Add to Home Screen", then tap Add\n\n' +
      "Launch it from the home screen for a fullscreen,\n" +
      "app-like experience — no browser bars.";
    installHint.classList.remove("hidden");
    installHintBtn.addEventListener("click", hideInstallHint);
    installHintBtn.addEventListener("touchstart", (e) => {
      e.preventDefault();
      hideInstallHint();
    }, { passive: false });
  }

  // ------------------------------------------------------------------
  // Main loop
  // ------------------------------------------------------------------
  window.addEventListener("resize", setupBuffers);

  let lastTime = 0;

  function frame(t) {
    const dt = Math.min(0.05, (t - lastTime) / 1000 || 0.016);
    lastTime = t;
    nowSec = t / 1000;
    update(dt);
    render();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------
  setupBuffers();
  resetGame();
  requestAnimationFrame(frame);
})();