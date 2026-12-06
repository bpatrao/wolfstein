// Headless smoke test: stubs just enough DOM to run js/game.js for N frames,
// simulates key input, and reports any runtime errors.
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "js/game.js"), "utf8");

// --- map connectivity check per level: flood-fill from 'P' ---
const levelBlocks = [...src.matchAll(/src: \[([\s\S]*?)\]/g)];
if (!levelBlocks.length) {
  console.error("MAP_FAIL: could not find any level 'src' arrays in game.js");
  process.exit(1);
}
let totalEnemies = 0;
levelBlocks.forEach((block, li) => {
  const mapRows = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (!mapRows.length) {
    console.error(`MAP_FAIL: level ${li} has no rows`);
    process.exit(1);
  }
  const mw = mapRows[0].length;
  for (const [i, r] of mapRows.entries()) {
    if (r.length !== mw) {
      console.error(`MAP_FAIL: level ${li} row ${i} length ${r.length} != ${mw}`);
      process.exit(1);
    }
  }
  let px = -1, py = -1, ex = -1, ey = -1;
  const targets = [];
  for (let y = 0; y < mapRows.length; y++) {
    for (let x = 0; x < mw; x++) {
      const c = mapRows[y][x];
      if (c === "P") { px = x; py = y; }
      if (c === "X") { ex = x; ey = y; }
      if ("GEhasm".includes(c)) targets.push([x, y, c]);
      if (c === "G" || c === "E") totalEnemies++;
    }
  }
  if (px < 0) { console.error(`MAP_FAIL: level ${li} has no player start`); process.exit(1); }
  if (ex < 0) { console.error(`MAP_FAIL: level ${li} has no exit`); process.exit(1); }
  // doors now open automatically when approached, so treat them as walkable
  const walkable = (c) => c !== "#";
  const seen = new Set([`${px},${py}`]);
  const queue = [[px, py]];
  while (queue.length) {
    const [cx, cy] = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      const key = `${nx},${ny}`;
      if (nx < 0 || ny < 0 || nx >= mw || ny >= mapRows.length || seen.has(key)) continue;
      if (!walkable(mapRows[ny][nx])) continue;
      seen.add(key);
      queue.push([nx, ny]);
    }
  }
  const unreachable = targets.filter(([x, y]) => !seen.has(`${x},${y}`));
  if (!seen.has(`${ex},${ey}`)) unreachable.push([ex, ey, "X"]);
  if (unreachable.length) {
    console.error(`MAP_FAIL: level ${li} — ${unreachable.length} unreachable target(s): ${unreachable.map(([x, y, c]) => `${c}(${x},${y})`).join(" ")}`);
    process.exit(1);
  }
  console.log(`MAP_OK level ${li} — ${targets.length} targets + exit all reachable from spawn`);
});
console.log(`MAP_OK — ${levelBlocks.length} levels, ${totalEnemies} enemies total`);

function makeCtx(cv) {
  return {
    canvas: cv,
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: (img) => { global.__lastFrame = img; },
    drawImage: () => {},
    fillRect: () => {},
    strokeText: () => {},
    fillText: () => {},
    clearRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    fill: () => {},
    arc: () => {},
    stroke: () => {},
    strokeRect: () => {},
    save: () => {},
    restore: () => {},
    imageSmoothingEnabled: false,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    globalAlpha: 1,
  };
}

function makeCanvas() {
  const cv = { width: 300, height: 150, style: {} };
  cv.getContext = () => makeCtx(cv);
  cv.addEventListener = () => {};
  return cv;
}

const elements = {};
function el(id) {
  if (!elements[id]) {
    elements[id] = {
      id,
      style: {},
      classList: { add: () => {}, remove: () => {} },
      addEventListener: () => {},
      textContent: "",
    };
  }
  return elements[id];
}

const winListeners = {};
global.document = {
  getElementById: (id) => (id === "screen" ? makeCanvas() : el(id)),
  createElement: (tag) => (tag === "canvas" ? makeCanvas() : el(tag)),
  body: { classList: { add: () => {} } },
};
global.window = {
  innerWidth: 800,
  innerHeight: 600,
  devicePixelRatio: 1,
  addEventListener: (ev, fn) => {
    (winListeners[ev] ||= []).push(fn);
  },
};
global.navigator = { maxTouchPoints: 0 };
global.performance = { now: () => t };

let t = 0;
let frames = 0;
const MAX_FRAMES = 180;
const winEvents = []; // queued {frame, event, obj}
function fireWinEvent(ev, obj) {
  for (const fn of winListeners[ev] || []) fn(obj);
}
function fireAtFrame(frame, ev, obj) {
  winEvents.push({ frame, ev, obj });
}

global.requestAnimationFrame = (cb) => {
  if (frames >= MAX_FRAMES) return;
  frames++;
  setImmediate(() => {
    t += 16.7;
    for (const we of winEvents) {
      if (we.frame === frames) fireWinEvent(we.ev, we.obj);
    }
    cb(t);
  });
};

try {
  // Inject a test-only hook so the run can exercise weapons + death anims
  // (the real game.js stays a closed IIFE; this only exists in the test).
  const hookedSrc = src.replace(
    "requestAnimationFrame(frame);\n})();",
    "requestAnimationFrame(frame);\n  globalThis.__game = { player, enemies, pickups, switchWeapon, WEAPONS };\n})();"
  );
  if (hookedSrc === src) {
    console.error("SMOKE_FAIL: could not inject test hook into game.js");
    process.exit(1);
  }

  // Run the game IIFE
  eval(hookedSrc);

  setImmediate(() => {
    const g = globalThis.__game;
    if (!g) {
      console.error("SMOKE_FAIL: test hook missing after eval");
      process.exit(1);
    }
    // unlock + equip all weapons, then park a guard in front of the player
    // so held fire kills it and exercises the death anim + corpse rendering
    g.player.weapons.shotgun = true;
    g.player.weapons.mg = true;
    g.player.ammo = 99;
    g.switchWeapon("shotgun");
    const e0 = g.enemies[0];
    e0.x = g.player.x + 1.2;
    e0.y = g.player.y;
    e0.hp = 5;

    // frame-scheduled input: brief forward move, turn, fire
    // (note: frame 1 is consumed before this setImmediate runs, so schedule >= 2)
    fireWinEvent("keydown", { code: "KeyW", preventDefault: () => {} });
    fireAtFrame(3, "keydown", { code: "Space", preventDefault: () => {} });
    fireAtFrame(24, "keyup", { code: "KeyW" });
    fireAtFrame(30, "keydown", { code: "ArrowRight", preventDefault: () => {} });
    fireAtFrame(48, "keyup", { code: "ArrowRight" });
    fireAtFrame(60, "keydown", { code: "Digit3", preventDefault: () => {} }); // -> M.GUN
    fireAtFrame(90, "keydown", { code: "KeyW", preventDefault: () => {} });
    fireAtFrame(120, "keydown", { code: "Digit2", preventDefault: () => {} }); // -> SHOTGUN
    fireAtFrame(150, "keyup", { code: "Space" });
    fireAtFrame(152, "keydown", { code: "Space", preventDefault: () => {} });
    fireAtFrame(170, "keyup", { code: "KeyW" });

    // wait for frames to finish
    const iv = setInterval(() => {
      if (frames >= MAX_FRAMES) {
        clearInterval(iv);
        // v3 checks: weapon switching via keys + enemy death anim/corpse
        const g = globalThis.__game;
        if (g.player.weapon !== "shotgun") {
          console.error(`SMOKE_FAIL: expected shotgun after Digit2, got ${g.player.weapon}`);
          process.exit(1);
        }
        if (!g.enemies[0].dead || g.enemies[0].deathT < 0.55) {
          console.error("SMOKE_FAIL: test guard never died / corpse stage never reached");
          process.exit(1);
        }
        console.log(`weapons OK — final: ${g.player.weapon}, kills: ${g.player.totalKills}`);
        console.log(`death OK — guard corpse persisted (deathT=${g.enemies[0].deathT.toFixed(2)}s)`);
        // verify the rendered buffer contains real imagery
        const img = global.__lastFrame;
        if (!img) {
          console.error("SMOKE_FAIL: no frame captured");
          process.exit(1);
        }
        const colors = new Set();
        let nonBlack = 0;
        for (let i = 0; i < img.data.length; i += 4) {
          const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
          if (r + g + b > 20) nonBlack++;
          colors.add((r << 16) | (g << 8) | b);
        }
        const px = img.data.length / 4;
        console.log(`rendered ${img.width}x${img.height}, ${colors.size} distinct colors, ${(100 * nonBlack / px).toFixed(1)}% non-black`);
        // sample scanlines
        for (const y of [10, 50, 99, 101, 150, 190]) {
          const samples = [];
          for (let x = 0; x < img.width; x += 40) {
            const i = (y * img.width + x) * 4;
            samples.push(`(${img.data[i]},${img.data[i + 1]},${img.data[i + 2]})`);
          }
          console.log(`y=${y}: ${samples.join(" ")}`);
        }
        // look for mortar (58,42,34) correct vs swapped (34,42,58)
        let correctMortar = 0, swappedMortar = 0;
        const swapCoords = [];
        for (let y = 0; y < img.height; y++) {
          for (let x = 0; x < img.width; x++) {
            const i = (y * img.width + x) * 4;
            const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
            if (Math.abs(r - 58) <= 3 && Math.abs(g - 42) <= 3 && Math.abs(b - 34) <= 3) correctMortar++;
            if (Math.abs(r - 34) <= 3 && Math.abs(g - 42) <= 3 && Math.abs(b - 58) <= 3) {
              swappedMortar++;
              if (swapCoords.length < 5) swapCoords.push(`${x},${y}`);
            }
          }
        }
        console.log(`mortar correct=${correctMortar} swapped=${swappedMortar} at ${swapCoords.join(" ")}`);
        if (colors.size < 50 || nonBlack / px < 0.5) {
          console.error("SMOKE_FAIL: render buffer looks blank/uniform");
          process.exit(1);
        }
        console.log(`SMOKE_OK — ran ${frames} frames without errors`);
        process.exit(0);
      }
    }, 100);
    setTimeout(() => {
      console.error(`SMOKE_TIMEOUT — only ${frames} frames ran`);
      process.exit(1);
    }, 15000);
  });
} catch (err) {
  console.error("SMOKE_FAIL:", err);
  process.exit(1);
}

process.on("uncaughtException", (err) => {
  console.error("SMOKE_FAIL (uncaught):", err);
  process.exit(1);
});