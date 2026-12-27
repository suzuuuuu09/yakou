"use strict";

/* 窓の外を描く。高さ720を基準にした仮想座標で描き、最後に実寸へ拡大する。 */

const EYE = 5; // 地面から目までの高さ（m）。線路は盛土の上にある。
const PLATFORM_EYE = 1.3; // ホームの床から目までの高さ（m）
const TRACKSIDE = 45;
const PLATFORM = 100;

const INK = {
  window: [255, 206, 132],
  street: [255, 226, 178],
  distant: [255, 214, 160],
  boat: [214, 244, 236],
  beacon: [255, 74, 58],
  lamp: [190, 226, 255],
  signal: [96, 255, 178],
};

/** 夜 → 薄明 → 朝焼け → 日の出 の空。上・中・地平線の3色。 */
const SKY = [
  [0, [[8, 12, 31], [19, 29, 61], [44, 57, 92]]],
  [0.3, [[16, 26, 58], [40, 56, 100], [104, 104, 134]]],
  [0.65, [[36, 56, 104], [108, 112, 156], [232, 158, 128]]],
  [1, [[86, 132, 184], [172, 190, 206], [255, 214, 160]]],
];

const REGION_GLOW = {
  city: [132, 88, 72],
  suburb: [78, 66, 72],
  factory: [122, 72, 48],
  bridge: [70, 62, 74],
};

const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

function skyColors(dawn) {
  for (let i = 1; i < SKY.length; i++) {
    const [t1, to] = SKY[i];
    if (dawn > t1) continue;
    const [t0, from] = SKY[i - 1];
    return from.map((color, j) => mix(color, to[j], (dawn - t0) / (t1 - t0)));
  }
  return SKY[SKY.length - 1][1];
}

/** 同じ引数なら必ず同じ 0〜1 を返す。窓の明暗など、描くたびに変わっては困るものに使う。 */
function hash(a, b = 0, c = 0) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x, seed) {
  const i = Math.floor(x);
  return lerp(hash(i, seed), hash(i + 1, seed), smooth(x - i));
}

const hills = (x, seed) => noise(x, seed) * 0.6 + noise(x * 2.3, seed + 1) * 0.28 + noise(x * 5.1, seed + 2) * 0.12;

/** 今夜の月の満ち欠け。0が新月、0.5が満月。 */
function moonPhase(date) {
  const newMoon = Date.UTC(2000, 0, 6, 18, 14);
  const cycle = 29.530588853 * 86400000;
  return (((date - newMoon) % cycle) + cycle) % cycle / cycle;
}

function glowSprite(color) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, rgb(color, 0.9));
  gradient.addColorStop(0.08, rgb(color, 0.5));
  gradient.addColorStop(0.25, rgb(color, 0.16));
  gradient.addColorStop(0.55, rgb(color, 0.045));
  gradient.addColorStop(1, rgb(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return canvas;
}

function createScene(canvas, world, { calm }) {
  const ctx = canvas.getContext("2d", { alpha: false });
  const glows = Object.fromEntries(Object.entries(INK).map(([name, color]) => [name, glowSprite(color)]));
  const sunGlow = glowSprite([255, 226, 170]);
  const moonGlow = glowSprite([196, 214, 255]);
  const phase = moonPhase(Date.now());

  const stars = Array.from({ length: 340 }, (_, i) => ({
    x: hash(i, 1),
    y: hash(i, 2) ** 1.4,
    size: 0.5 + hash(i, 3) ** 6 * 1.7,
    twinkle: hash(i, 4) * 6.28,
  }));
  const flakes = Array.from({ length: 320 }, (_, i) => ({ x: hash(i, 11), y: hash(i, 12), depth: hash(i, 13) ** 2 }));

  let unit = 1;
  let W = 1280;
  let H = 720;
  let horizon = 432;
  let view; // このフレームの { s, v, time, weather, sky, land, snow }

  const at = (s, f) => W / 2 + (s - view.s) * f;
  const ground = (f) => horizon + EYE * f;
  const visible = (list, f, margin) => {
    const reach = W / 2 / f + margin;
    return slice(list, view.s - reach, view.s + reach);
  };

  /** 遠いほど地平線の色に溶かす。 */
  const land = (haze, lift = 0) => {
    const dark = mix([11, 14, 25], [64, 66, 88], view.weather.dawn * 0.75);
    const base = mix(dark, view.sky[2], haze);
    return lift ? mix(base, view.snowColor, lift * view.weather.cover) : base;
  };

  function light(name, x, y, size, strength) {
    if (x < -size || x > W + size) return;
    ctx.globalAlpha = clamp(strength, 0, 1);
    ctx.drawImage(glows[name], x - size, y - size, size * 2, size * 2);
    ctx.globalAlpha = 1;
  }

  /** 鳴った灯りは少しの間だけ強く光る。 */
  function flare(item) {
    const age = view.time - (item.rungAt ?? -9);
    return age < 1.6 ? Math.exp(-age * 3.2) : 0;
  }

  /* ------------------------------------------------------------ 空 */

  function drawSky() {
    const { weather, sky } = view;
    const gradient = ctx.createLinearGradient(0, 0, 0, horizon + 20);
    gradient.addColorStop(0, rgb(sky[0]));
    gradient.addColorStop(0.55, rgb(sky[1]));
    gradient.addColorStop(1, rgb(mix(sky[2], view.glow, 0.55 * (1 - weather.dawn))));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, W, H);

    const clear = (1 - weather.cloud) * (1 - smooth(clamp(weather.dawn * 1.6, 0, 1)));
    if (clear > 0.01) {
      ctx.fillStyle = "#e9efff";
      for (const star of stars) {
        const y = star.y * horizon * 0.96;
        const fade = 1 - (y / horizon) ** 3;
        ctx.globalAlpha = clear * fade * (0.55 + 0.35 * Math.sin(view.time * 1.7 + star.twinkle));
        ctx.fillRect(star.x * W, y, star.size, star.size);
      }
      ctx.globalAlpha = 1;
    }

    drawMoon();
    drawClouds();
    if (weather.dawn > 0.62) drawSun();
  }

  function moonPosition() {
    const across = view.weather.clock / 7;
    return [W * lerp(0.74, 0.16, across), horizon * (0.5 - 0.3 * Math.sin(Math.PI * clamp(across + 0.12, 0, 1)))];
  }

  function drawMoon() {
    const { cloud, dawn } = view.weather;
    const strength = (1 - cloud * 0.82) * (1 - dawn * 0.7);
    const [x, y] = moonPosition();
    const radius = 17;
    const lit = (1 - Math.cos(phase * 2 * Math.PI)) / 2;

    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = strength * (0.25 + 0.75 * lit);
    ctx.drawImage(moonGlow, x - 150, y - 150, 300, 300);
    ctx.globalCompositeOperation = "source-over";

    // 光っている半円と、明暗の境目の楕円を1本の道でつなぐ。
    const side = phase < 0.5 ? 1 : -1;
    const bulge = Math.cos(phase * 2 * Math.PI) * side;
    ctx.globalAlpha = strength;
    ctx.fillStyle = "#f3f0e2";
    ctx.beginPath();
    ctx.arc(x, y, radius, -Math.PI / 2, Math.PI / 2, side < 0);
    ctx.ellipse(x, y, radius * Math.abs(bulge), radius, 0, Math.PI / 2, -Math.PI / 2, bulge > 0);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawSun() {
    const rise = (view.weather.dawn - 0.62) / 0.38;
    const x = W * 0.64;
    const y = horizon + 26 - rise * 62;

    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = rise * 0.9;
    ctx.drawImage(sunGlow, x - 520, y - 520, 1040, 1040);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = clamp(rise * 1.6, 0, 1);
    ctx.fillStyle = "#fff6dd";
    ctx.beginPath();
    ctx.arc(x, y, 25, 0, 7);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawClouds() {
    const { cloud, dawn } = view.weather;
    if (cloud < 0.03 && dawn < 0.2) return;

    const amount = Math.max(cloud, dawn * 0.35);
    const color = mix(mix(view.sky[1], view.glow, 0.3), [255, 176, 140], dawn * 0.6);
    for (let band = 0; band < 5; band++) {
      const y = horizon * (0.18 + band * 0.17);
      const drift = view.s * 0.0011 * (band + 1) + band * 7.3;
      const veil = ctx.createLinearGradient(0, y - 40, 0, y + 25);
      veil.addColorStop(0, rgb(color, amount * 0.62));
      veil.addColorStop(1, rgb(color, 0));
      ctx.fillStyle = veil;
      ctx.beginPath();
      ctx.moveTo(-10, y + 26);
      for (let x = -10; x <= W + 24; x += 24) {
        ctx.lineTo(x, y + 26 - 62 * Math.max(0, hills(x / 210 + drift, 40 + band) - 0.42 + amount * 0.22));
      }
      ctx.lineTo(W + 24, y + 26);
      ctx.fill();
    }
  }

  /* ------------------------------------------------------------ 遠景 */

  function drawMountains() {
    const layers = [
      { f: 0.35, height: 96, scale: 210, haze: 0.62, seed: 3 },
      { f: 1.1, height: 58, scale: 150, haze: 0.4, seed: 9 },
    ];
    for (const { f, height, scale, haze, seed } of layers) {
      const rise = follow([[0, 0.35], [1, 0.4], [2, 0.3], [3.2, 0.8], [4, 1.25], [5, 0.7], [6, 0.9], [7, 0.45]], view.weather.clock);
      ctx.fillStyle = rgb(land(haze, 0.32));
      ctx.beginPath();
      ctx.moveTo(0, horizon + 8);
      for (let x = 0; x <= W + 8; x += 8) {
        const ridge = hills((x + view.s * f) / scale, seed);
        ctx.lineTo(x, horizon + 4 - ridge * height * rise * 1.5);
      }
      ctx.lineTo(W + 8, horizon + 8);
      ctx.fill();
    }
  }

  const isWater = (kind) => kind === "sea" || kind === "bridge";

  /** 見えている範囲を地区ごとに区切り、画面上の左右の端を渡す。 */
  function eachRegion(f, draw) {
    for (const region of world.regions) {
      const left = at(region.s0, f);
      const right = at(region.s1, f);
      if (right < 0 || left > W) continue;
      draw(region, Math.max(left, -2), Math.min(right, W + 2));
    }
  }

  function drawGround() {
    const { weather } = view;
    const night = land(0.12, 0.42);
    const gradient = ctx.createLinearGradient(0, horizon, 0, H);
    gradient.addColorStop(0, rgb(land(0.36, 0.5)));
    gradient.addColorStop(0.25, rgb(night));
    gradient.addColorStop(1, rgb(land(0, 0.3)));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, horizon, W, H - horizon);

    // 奥の端がいちばん広く見えるので、遠くの縮尺で見える地区を選ぶ。
    eachRegion(2.8, (region) => {
      if (isWater(region.kind)) drawWater(region);
      if (region.kind === "paddies") drawPaddies(region, weather.cover < 0.5);
      if (region.kind === "snowfield") drawFurrows(region);
    });
  }

  /** 地区の地面だけに描く。境目は消失点へ向かうので、海岸線は斜めに流れる。 */
  function clipGround(region) {
    const far = 2.8;
    const near = 70;
    ctx.beginPath();
    ctx.moveTo(at(region.s0, far), horizon);
    ctx.lineTo(at(region.s0, far), ground(far));
    ctx.lineTo(at(region.s0, near), ground(near));
    ctx.lineTo(at(region.s1, near), ground(near));
    ctx.lineTo(at(region.s1, far), ground(far));
    ctx.lineTo(at(region.s1, far), horizon);
    ctx.clip();
  }

  function drawWater(region) {
    const { weather, sky } = view;
    ctx.save();
    clipGround(region);

    const gradient = ctx.createLinearGradient(0, horizon, 0, H);
    gradient.addColorStop(0, rgb(mix(sky[2], sky[1], 0.35)));
    gradient.addColorStop(0.2, rgb(mix(sky[1], [4, 9, 18], 0.45 * (1 - weather.dawn * 0.6))));
    gradient.addColorStop(1, rgb(mix(sky[0], [3, 7, 14], 0.6 * (1 - weather.dawn * 0.6))));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, horizon, W, H);

    for (let i = 0; i < 46; i++) {
      const depth = (i / 46) ** 1.8;
      const y = horizon + 3 + depth * (H - horizon);
      const f = (y - horizon) / EYE;
      const drift = (((hash(i, 77) * W * 1.6 - view.s * f * 0.9) % (W * 1.6)) + W * 1.6) % (W * 1.6) - W * 0.3;
      const length = 40 + depth * 260;
      ctx.fillStyle = rgb(mix(sky[2], [230, 240, 255], 0.25), 0.05 + 0.06 * Math.sin(view.time * 0.8 + i));
      ctx.fillRect(drift, y, length, 1 + depth * 2);
    }

    const [moonX] = moonPosition();
    glitter(moonX, [214, 226, 255], (1 - weather.cloud) * (1 - weather.dawn) * 0.7, 26);
    if (weather.dawn > 0.62) glitter(W * 0.64, [255, 216, 156], (weather.dawn - 0.62) * 2.4, 60);
    ctx.restore();
  }

  function glitter(x, color, strength, width) {
    if (strength < 0.02) return;
    ctx.fillStyle = rgb(color);
    for (let i = 0; i < 70; i++) {
      const depth = (i / 70) ** 1.5;
      const y = horizon + 2 + depth * (H - horizon);
      const spread = width * (0.4 + depth * 2.6);
      const wobble = Math.sin(view.time * (1.1 + hash(i, 5)) + i * 2.1);
      ctx.globalAlpha = strength * (0.55 + 0.45 * wobble) * (1 - depth * 0.75);
      ctx.fillRect(x + (hash(i, 6) - 0.5) * spread - 8 + wobble * 5, y, 10 + depth * 34, 1.2 + depth * 2);
    }
    ctx.globalAlpha = 1;
  }

  /** 水田。あぜ道は消失点へ集まるので、走ると扇のように回って見える。 */
  function drawPaddies(region, wet) {
    const { sky, weather } = view;
    ctx.save();
    clipGround(region);

    if (wet) {
      const gradient = ctx.createLinearGradient(0, horizon, 0, H);
      gradient.addColorStop(0, rgb(mix(sky[2], [40, 58, 88], 0.4)));
      gradient.addColorStop(1, rgb(mix(sky[0], [12, 20, 38], 0.5)));
      ctx.fillStyle = gradient;
      ctx.fillRect(0, horizon + EYE * 2.6, W, H);

      const [moonX, moonY] = moonPosition();
      ctx.globalAlpha = (1 - weather.cloud) * 0.75;
      ctx.drawImage(moonGlow, moonX - 80, horizon * 2 - moonY - 90, 160, 160);
      ctx.globalAlpha = 1;
    }

    ctx.strokeStyle = rgb(land(0.05, 0.3), 0.95);
    for (const f of [3, 4.2, 6.3, 10.5, 19, 34]) {
      ctx.lineWidth = f * 0.35;
      ctx.beginPath();
      ctx.moveTo(0, ground(f));
      ctx.lineTo(W, ground(f));
      ctx.stroke();
    }
    drawConverging(region, 24, 0.55);
    ctx.restore();
  }

  function drawFurrows(region) {
    ctx.save();
    clipGround(region);
    ctx.strokeStyle = rgb(land(0.1, 0.1), 0.2);
    drawConverging(region, 9, 0.12);
    ctx.restore();
  }

  function drawConverging(region, spacing, thickness) {
    const reach = W / 2 / 3;
    const first = Math.max(region.s0, Math.ceil((view.s - reach) / spacing) * spacing);
    for (let s = first; s <= Math.min(region.s1, view.s + reach); s += spacing) {
      const near = 60;
      const far = 2.8;
      ctx.beginPath();
      ctx.moveTo(at(s, far), ground(far));
      ctx.lineTo(at(s - thickness, near), ground(near));
      ctx.lineTo(at(s + thickness, near), ground(near));
      ctx.closePath();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
    }
  }

  function drawLighthouses() {
    for (const { s, seed } of world.lighthouses) {
      const f = 3;
      const x = at(s, f);
      if (x < -500 || x > W + 500) continue;

      const base = horizon + 6;
      ctx.fillStyle = rgb(land(0.2, 0.2));
      ctx.beginPath();
      ctx.moveTo(x - 190, base + 6);
      ctx.quadraticCurveTo(x - 60, base - 34, x, base - 30);
      ctx.quadraticCurveTo(x + 60, base - 26, x + 130, base + 6);
      ctx.fill();
      ctx.fillStyle = rgb(mix(land(0.3), [210, 214, 220], 0.35));
      ctx.fillRect(x - 4, base - 74, 8, 46);
      ctx.fillRect(x - 5.5, base - 80, 11, 6);

      // 灯台の光は8秒で1回転する。こちらを向いた瞬間だけ強く光る。
      const angle = ((view.time + seed * 8) / 8) * 2 * Math.PI;
      const facing = Math.cos(angle);
      const reach = Math.sin(angle);
      ctx.globalCompositeOperation = "lighter";
      const beam = ctx.createLinearGradient(x, 0, x + reach * 420, 0);
      beam.addColorStop(0, "rgba(220,240,240,0.34)");
      beam.addColorStop(1, "rgba(220,240,240,0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(x, base - 77);
      ctx.lineTo(x + reach * 420, base - 100);
      ctx.lineTo(x + reach * 420, base - 50);
      ctx.fill();
      const flash = Math.max(0, facing) ** 18;
      light("boat", x, base - 77, 40 + flash * 170, 0.5 + flash * 0.5);
      ctx.globalCompositeOperation = "source-over";
    }
  }

  function drawFar() {
    const f = DEPTH.far;
    eachRegion(f, (region, left, right) => {
      if (region.kind === "sea" || region.kind === "tunnel") return;
      ctx.fillStyle = rgb(land(0.3, 0.42));

      if (region.kind === "city" || region.kind === "factory" || region.kind === "bridge") {
        const width = 11;
        const from = Math.max(region.s0, Math.floor((view.s - W / 2 / f) / width - 1) * width);
        for (let s = from; s < Math.min(region.s1, view.s + W / 2 / f); s += width) {
          const tall = region.kind === "city" ? 26 : 11;
          const height = 4 + hash(s, 21) ** 2 * tall;
          ctx.fillStyle = rgb(land(0.3, 0.2));
          ctx.fillRect(at(s, f), ground(f) - height * f, width * f + 1, height * f + 2);
          ctx.fillStyle = rgb(INK.window, 0.2 * view.weather.awake);
          for (let i = 0; i < height / 2.2; i++) {
            if (hash(s, i, 5) < 0.55) ctx.fillRect(at(s + 1 + hash(s, i) * 8.4, f), ground(f) - (i * 2.2 + 2) * f, 3, 3);
          }
        }
        return;
      }

      const tall = { mountain: 34, suburb: 13, paddies: 6, snowfield: 9 }[region.kind];
      ctx.beginPath();
      ctx.moveTo(left, ground(f) + 3);
      for (let x = left; x <= right + 6; x += 6) {
        const s = view.s + (x - W / 2) / f;
        const edge = smooth(clamp(Math.min(s - region.s0, region.s1 - s) / 60, 0, 1));
        ctx.lineTo(Math.min(x, right), ground(f) - hills(s / 42, 60) * tall * f * edge * 0.8);
      }
      ctx.lineTo(right, ground(f) + 3);
      ctx.fill();
    });

    ctx.globalCompositeOperation = "lighter";
    const list = world.lights.far;
    const [from, to] = visible(list, f, 12);
    for (let i = from; i < to; i++) {
      const item = list[i];
      const x = at(item.s, f);
      const y = item.kind === "boat" ? horizon + 5 - item.height * 5 : ground(f) - item.height * f;
      const lit = flare(item);
      const size = (item.kind === "boat" ? 20 : 13) * view.halo * (1 + lit * 2.2);

      light(item.kind, x, y, size, 0.75 + lit);
      ctx.fillStyle = rgb(INK[item.kind], 0.95);
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
      if (item.kind === "boat") reflect(x, y, item.kind, 0.32 + lit * 0.5);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function reflect(x, y, name, strength) {
    for (let i = 1; i < 9; i++) {
      const sway = Math.sin(view.time * 2 + i * 1.9 + x * 0.02) * i * 0.5;
      ctx.fillStyle = rgb(INK[name], (strength * (9 - i)) / 9);
      ctx.fillRect(x - 3 + sway, y + i * 6, 6, 1.6);
    }
  }

  /* ------------------------------------------------------------ 中景。旋律の灯り */

  function ridgeHeight(s) {
    const { ridge } = world;
    let low = 0;
    let high = ridge.length - 1;
    if (high < 1 || s <= ridge[0][0]) return 0;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (ridge[middle][0] <= s) low = middle;
      else high = middle;
    }
    const [s0, h0] = ridge[low];
    const [s1, h1] = ridge[high];
    return s1 > s0 ? lerp(h0, h1, smooth(clamp((s - s0) / (s1 - s0), 0, 1))) : h1;
  }

  function drawMid() {
    const f = DEPTH.mid;
    const base = ground(f);

    eachRegion(f, (region, left, right) => {
      if (!["suburb", "mountain", "paddies", "snowfield"].includes(region.kind)) return;
      ctx.fillStyle = rgb(land(0.13, 0.5));
      ctx.beginPath();
      ctx.moveTo(left, base + 14);
      for (let x = left; x < right; x += 7) ctx.lineTo(x, base - ridgeHeight(view.s + (x - W / 2) / f) * f);
      ctx.lineTo(right, base - ridgeHeight(view.s + (right - W / 2) / f) * f);
      ctx.lineTo(right, base + 14);
      ctx.fill();
    });

    drawTrees(world.trees.mid, f, (s) => ridgeHeight(s), 0.09);
    drawHouses(f, base);
    drawBuildings(f, base);
    drawWorks(f, base);

    // 街の足元は、見えない街灯で少し明るい。
    ctx.globalCompositeOperation = "lighter";
    eachRegion(f, (region, left, right) => {
      if (region.kind !== "city" && region.kind !== "factory") return;
      const haze = ctx.createLinearGradient(0, base - 150, 0, base + 16);
      haze.addColorStop(0, rgb(view.glow, 0));
      haze.addColorStop(1, rgb(view.glow, 0.3));
      ctx.fillStyle = haze;
      ctx.fillRect(left, base - 150, right - left, 166);
    });

    const list = world.lights.mid;
    const [from, to] = visible(list, f, 10);
    for (let i = from; i < to; i++) {
      const item = list[i];
      const x = at(item.s, f);
      const y = base - item.height * f;
      const lit = flare(item);

      if (item.kind === "window") {
        ctx.fillStyle = rgb(mix(INK.window, [255, 250, 232], lit), 0.92);
        ctx.fillRect(x - 5.5, y - 6.5, 11, 13);
        ctx.fillStyle = "rgba(60,30,10,0.5)";
      } else {
        const blink = item.kind === "beacon" ? 0.55 + 0.45 * Math.sin(view.time * 2.1 + item.s) : 1;
        ctx.fillStyle = rgb(INK[item.kind], blink);
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, 7);
        ctx.fill();
      }
      light(item.kind, x, y, 36 * view.halo * (1 + lit * 3.2), 0.62 + lit);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  function drawHouses(f, base) {
    const [from, to] = visible(world.houses, f, 12);
    for (let i = from; i < to; i++) {
      const house = world.houses[i];
      const x = at(house.s, f);
      const floor = base - (house.base ?? ridgeHeight(house.s)) * f;
      const half = (house.width * f) / 2;
      const wall = hash(house.seed) < 0.5 ? 2.9 : 5;
      const top = floor - wall * f;
      const roof = 1.5 + hash(house.seed, 2) * 0.9;

      ctx.fillStyle = rgb(mix(land(0.06), [54, 52, 62], 0.34));
      ctx.fillRect(x - half, top, half * 2, wall * f + 8);
      ctx.fillStyle = rgb(land(0.02, 0.62));
      ctx.beginPath();
      ctx.moveTo(x - half - 5, top + 2);
      ctx.lineTo(x - half * 0.45, top - roof * f);
      ctx.lineTo(x + half * 0.45, top - roof * f);
      ctx.lineTo(x + half + 5, top + 2);
      ctx.fill();

      if (!house.lit && hash(house.seed, 4) < 0.35 * view.weather.awake) {
        ctx.fillStyle = "rgba(120,140,170,0.24)";
        ctx.fillRect(x - half * 0.5, floor - 2.3 * f, 9, 8);
      }
    }
  }

  function drawBuildings(f, base) {
    const reach = W / 2 / f;
    for (const building of world.buildings) {
      if (building.s1 < view.s - reach || building.s0 > view.s + reach) continue;
      const left = at(building.s0, f);
      const width = (building.s1 - building.s0) * f;
      const height = (building.floors * FLOOR + 1.6) * f;
      const top = base - height;
      const tint = hash(building.seed, 9);

      ctx.fillStyle = rgb(mix(land(0.08), mix([48, 46, 62], [62, 54, 52], tint), 0.42));
      ctx.fillRect(left, top, width, height + 14);
      ctx.fillStyle = rgb(land(0, 0.8));
      ctx.fillRect(left - 2, top - 4, width + 4, 5);
      if (building.tank) {
        ctx.fillStyle = rgb(land(0.05, 0.3));
        ctx.fillRect(left + width * 0.62, top - 21, 24, 17);
      }

      const columns = Math.floor(width / (STEP * f * 0.5));
      for (let floor = 0; floor < building.floors; floor++) {
        for (let column = 0; column < columns; column++) {
          const x = left + (column + 0.5) * (width / columns) - 5;
          const y = base - (floor * FLOOR + 1.7) * f - 6;
          const roll = hash(building.seed, floor, column);
          ctx.fillStyle = roll < 0.13 * view.weather.awake ? "rgba(196,170,128,0.34)" : "rgba(6,8,14,0.42)";
          ctx.fillRect(x, y, 10, 12);
        }
      }

      if (building.shop) drawShop(building, left, base, width);
      if (building.sign) {
        ctx.fillStyle = "#e9e2cf";
        ctx.fillRect(left - 13, top + 30, 20, building.sign.length * 21 + 8);
        ctx.fillStyle = "#7c1f16";
        ctx.font = '700 15px "Zen Maru Gothic", sans-serif';
        ctx.textAlign = "center";
        [...building.sign].forEach((letter, i) => ctx.fillText(letter, left - 3, top + 49 + i * 21));
      }
    }
  }

  function drawShop(building, left, base, width) {
    const top = base - 2.9 * DEPTH.mid;
    ctx.fillStyle = "rgba(226,240,240,0.86)";
    ctx.fillRect(left + 5, top + 5, width - 10, 21);
    ctx.fillStyle = "rgba(40,54,60,0.55)";
    for (let x = left + 26; x < left + width - 10; x += 24) ctx.fillRect(x, top + 5, 2, 21);
    ctx.fillStyle = hash(building.seed, 3) < 0.5 ? "#2f7d64" : "#c9622c";
    ctx.fillRect(left + 3, top - 3, width - 6, 7);
    ctx.globalCompositeOperation = "lighter";
    light("lamp", left + width / 2, base - 8, 80, 0.4);
    ctx.globalCompositeOperation = "source-over";
  }

  function drawWorks(f, base) {
    const [from, to] = visible(world.works, f, 24);
    for (let i = from; i < to; i++) {
      const work = world.works[i];
      const x = at(work.s, f);
      const top = base - work.height * f;
      ctx.fillStyle = rgb(mix(land(0.1), [44, 42, 50], 0.4));
      ctx.strokeStyle = ctx.fillStyle;

      if (work.kind === "shed") {
        ctx.fillRect(x - 70, top, 150, work.height * f + 12);
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          ctx.moveTo(x - 70 + k * 37, top + 1);
          ctx.lineTo(x - 70 + k * 37, top - 17);
          ctx.lineTo(x - 34 + k * 37, top + 1);
        }
        ctx.fill();
      } else if (work.kind === "tank") {
        ctx.fillRect(x - 42, top + 8, 84, work.height * f);
        ctx.beginPath();
        ctx.ellipse(x, top + 9, 42, 9, 0, 0, 7);
        ctx.fill();
      } else if (work.kind === "chimney") {
        ctx.beginPath();
        ctx.moveTo(x - 6, top);
        ctx.lineTo(x + 6, top);
        ctx.lineTo(x + 12, base + 12);
        ctx.lineTo(x - 12, base + 12);
        ctx.fill();
        drawSmoke(x, top, work.seed);
      } else {
        drawLattice(x, top, base, work.kind === "crane");
      }
    }
  }

  function drawLattice(x, top, base, crane) {
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (const side of [-1, 1]) {
      ctx.moveTo(x + side * 7, top);
      ctx.lineTo(x + side * 17, base + 10);
    }
    for (let y = top; y < base - 16; y += 22) {
      const spread = 7 + (10 * (y - top)) / (base - top);
      ctx.moveTo(x - spread, y);
      ctx.lineTo(x + spread, y + 20);
      ctx.moveTo(x + spread, y);
      ctx.lineTo(x - spread, y + 20);
    }
    if (crane) {
      ctx.moveTo(x - 60, top + 8);
      ctx.lineTo(x + 130, top - 16);
      ctx.moveTo(x + 96, top - 10);
      ctx.lineTo(x + 96, top + 50);
    }
    ctx.stroke();
  }

  function drawSmoke(x, top, seed) {
    for (let k = 0; k < 9; k++) {
      const life = (view.time * 0.11 + k / 9 + hash(seed)) % 1;
      ctx.fillStyle = rgb(mix(view.glow, [120, 116, 128], 0.45), 0.14 * (1 - life));
      ctx.beginPath();
      ctx.arc(x - life * 150 + Math.sin(k + view.time * 0.3) * 6, top - 8 - life * 74, 8 + life * 34, 0, 7);
      ctx.fill();
    }
  }

  function drawTrees(list, f, heightAt, haze) {
    const [from, to] = visible(list, f, 8);
    for (let i = from; i < to; i++) {
      const tree = list[i];
      const x = at(tree.s, f);
      const base = ground(f) - heightAt(tree.s) * f + 4;
      const height = tree.height * f;

      if (tree.conifer) {
        const half = height * 0.24;
        ctx.fillStyle = rgb(land(haze, 0.28));
        ctx.beginPath();
        for (let k = 0; k < 4; k++) {
          const y = base - height + (k * height) / 4.6;
          const w = half * (0.4 + k * 0.2);
          ctx.moveTo(x, y);
          ctx.lineTo(x + w, y + height * 0.36);
          ctx.lineTo(x - w, y + height * 0.36);
        }
        ctx.fill();
        continue;
      }
      ctx.fillStyle = rgb(land(haze, 0.4));
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const px = x + (hash(tree.height * 1000, k) - 0.5) * height * 0.8;
        const py = base - height * (0.35 + 0.5 * hash(tree.height * 1000, k, 1));
        ctx.moveTo(px, py);
        ctx.arc(px, py, height * 0.27, 0, 7);
      }
      ctx.rect(x - 2, base - height * 0.4, 4, height * 0.4);
      ctx.fill();
    }
  }

  /* ------------------------------------------------------------ 近景 */

  const ROAD = 23;

  /** 線路に沿う道と車。車の位置は時刻だけで決まる。 */
  function drawRoad() {
    const f = ROAD;
    const y = ground(f);
    eachRegion(f, (region, left, right) => {
      if (!["city", "suburb", "factory"].includes(region.kind)) return;
      ctx.fillStyle = rgb(land(0.2, 0.16));
      ctx.fillRect(left, ground(19), right - left, ground(28) - ground(19));
      ctx.fillStyle = rgb(mix(land(0.2), [190, 190, 200], 0.3), 0.6);
      const from = Math.floor((view.s - W / 2 / f) / 10) * 10;
      for (let s = from; s < view.s + W / 2 / f; s += 10) {
        if (s > region.s0 && s + 5 < region.s1) ctx.fillRect(at(s, f), y, 5 * f, 2);
      }

      const length = region.s1 - region.s0;
      const cars = Math.round((length / 75) * view.weather.awake);
      for (let i = 0; i < cars; i++) {
        const ahead = hash(region.s0, i, 2) < 0.5;
        const travelled = hash(region.s0, i) * length + (ahead ? 1 : -1) * (9 + hash(region.s0, i, 4) * 5) * view.time;
        const x = at(region.s0 + (((travelled % length) + length) % length), f);
        if (x < -300 || x > W + 300) continue;
        drawCar(x, y + (ahead ? 13 : -8), ahead ? 1 : -1, hash(region.s0, i, 5));
      }
    });
  }

  function drawCar(x, y, direction, tint) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(direction, 1);
    ctx.fillStyle = rgb(mix(land(0.1), tint < 0.5 ? [120, 124, 134] : [96, 52, 48], 0.4));
    ctx.beginPath();
    ctx.moveTo(-46, -4);
    ctx.lineTo(-46, -18);
    ctx.lineTo(-28, -21);
    ctx.lineTo(-17, -34);
    ctx.lineTo(14, -34);
    ctx.lineTo(28, -20);
    ctx.lineTo(46, -16);
    ctx.lineTo(46, -4);
    ctx.fill();
    ctx.fillStyle = "#08090d";
    for (const wheel of [-28, 28]) {
      ctx.beginPath();
      ctx.arc(wheel, -4, 7, 0, 7);
      ctx.fill();
    }

    ctx.globalCompositeOperation = "lighter";
    const beam = ctx.createLinearGradient(46, 0, 230, 0);
    beam.addColorStop(0, "rgba(255,240,206,0.42)");
    beam.addColorStop(1, "rgba(255,240,206,0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(46, -14);
    ctx.lineTo(230, -26);
    ctx.lineTo(230, 8);
    ctx.lineTo(46, -8);
    ctx.fill();
    ctx.restore();

    ctx.globalCompositeOperation = "lighter";
    light("street", x + 45 * direction, y - 12, 34 * view.halo, 0.9);
    light("beacon", x - 46 * direction, y - 13, 26 * view.halo, 0.85);
    ctx.globalCompositeOperation = "source-over";
  }

  /** 線路ぎわの家の屋根。目線より低いので、屋根だけが下を流れていく。 */
  function drawRoofs() {
    const f = 33;
    const slot = 13;
    const reach = W / 2 / f + slot;
    for (let s = Math.floor((view.s - reach) / slot) * slot; s < view.s + reach; s += slot) {
      const kind = world.regionAt(s).kind;
      if (hash(s, 71) > ({ city: 0.5, suburb: 0.34, factory: 0.16 }[kind] ?? 0)) continue;

      const x = at(s + hash(s, 72) * 4, f);
      const half = (3.2 + hash(s, 73) * 2.2) * f;
      const top = horizon + (2.1 + hash(s, 74) * 1.3) * f;
      const eaves = top + 1.5 * f;
      ctx.fillStyle = rgb(mix(land(0.02), [40, 40, 54], 0.3));
      ctx.fillRect(x - half + 12, eaves, half * 2 - 24, H);
      ctx.fillStyle = rgb(mix(land(0.02), [74, 82, 108], 0.34));
      for (const side of [-0.5, 0.18]) ctx.fillRect(x + half * side, eaves + 26, half * 0.3, 40);
      ctx.fillStyle = rgb(mix(land(0.05, 0.7), [70, 70, 92], 0.22));
      ctx.beginPath();
      ctx.moveTo(x - half, eaves + 4);
      ctx.lineTo(x - half * 0.62, top);
      ctx.lineTo(x + half * 0.62, top);
      ctx.lineTo(x + half, eaves + 4);
      ctx.fill();
      ctx.fillStyle = rgb(land(0, 0), 0.35);
      for (let k = 1; k < 5; k++) ctx.fillRect(x - half * (0.62 + k * 0.076), top + k * 10, half * 2 * (0.62 + k * 0.076), 2);

      if (hash(s, 75) < 0.6) {
        const mast = x + half * 0.34;
        ctx.fillStyle = rgb(mix(land(0.1), [120, 124, 140], 0.3));
        ctx.fillRect(mast, top - 58, 2, 60);
        for (let k = 0; k < 4; k++) ctx.fillRect(mast - 21 + k * 3, top - 56 + k * 7, 44 - k * 6, 1.6);
      }
    }
  }

  function drawNear() {
    const f = DEPTH.near;
    drawTrees(world.trees.near, f, () => 0, 0);

    const list = world.lights.near;
    const [from, to] = visible(list, f, 6);
    for (let i = from; i < to; i++) {
      const item = list[i];
      const x = at(item.s, f);
      const top = ground(f) - item.height * f;
      const lit = flare(item);

      ctx.strokeStyle = rgb(land(0.02, 0.1));
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + 14, ground(f) + 6);
      ctx.lineTo(x + 14, top - 6);
      ctx.lineTo(x, top - 4);
      ctx.stroke();

      ctx.globalCompositeOperation = "lighter";
      const cone = ctx.createLinearGradient(0, top, 0, ground(f) + 6);
      cone.addColorStop(0, rgb(INK.street, 0.2 + lit * 0.2));
      cone.addColorStop(1, rgb(INK.street, 0.02));
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(x - 4, top);
      ctx.lineTo(x + 4, top);
      ctx.lineTo(x + 52, ground(f) + 6);
      ctx.lineTo(x - 52, ground(f) + 6);
      ctx.fill();
      light("street", x, top, 62 * view.halo * (1 + lit * 1.3), 0.85 + lit);
      ctx.fillStyle = "#fff6df";
      ctx.fillRect(x - 6, top - 2, 12, 4);
      ctx.globalCompositeOperation = "source-over";
    }
  }

  function drawCrossings() {
    const f = 30;
    for (const { s } of world.crossings) {
      const x = at(s, f);
      if (x < -500 || x > W + 500) continue;
      const base = ground(f);

      ctx.fillStyle = rgb(land(0.12));
      ctx.beginPath();
      ctx.moveTo(at(s, 6) - 7, ground(6));
      ctx.lineTo(at(s, 6) + 7, ground(6));
      ctx.lineTo(at(s, 60) + 120, ground(60));
      ctx.lineTo(at(s, 60) - 120, ground(60));
      ctx.fill();

      drawPerson(x - 66, base + 4, f * 1.02, 7);
      drawDog(x - 40, base + 4);

      ctx.fillStyle = "#1b1c20";
      ctx.fillRect(x + 60, base - 104, 6, 108);
      ctx.fillStyle = "#c9a227";
      ctx.save();
      ctx.translate(x + 63, base - 100);
      for (const angle of [0.62, -0.62]) {
        ctx.rotate(angle);
        ctx.fillRect(-25, -4, 50, 8);
        ctx.rotate(-angle);
      }
      ctx.restore();

      for (let k = 0; k < 9; k++) {
        ctx.fillStyle = k % 2 ? "#1b1c20" : "#d8b02e";
        ctx.fillRect(x + 58 - (k + 1) * 17, base - 32, 17, 5);
      }

      const beat = Math.floor(view.time / 0.46) % 2;
      ctx.globalCompositeOperation = "lighter";
      for (const side of [0, 1]) {
        const on = side === beat;
        light("beacon", x + 51 + side * 24, base - 72, on ? 74 : 12, on ? 1 : 0.4);
        if (on) light("beacon", x + 51 + side * 24, base - 72, 26, 1);
      }
      ctx.globalCompositeOperation = "source-over";
    }
  }

  function drawDog(x, base) {
    ctx.fillStyle = "#0c0d12";
    ctx.beginPath();
    ctx.ellipse(x, base - 12, 11, 5.5, 0, 0, 7);
    ctx.ellipse(x + 11, base - 18, 5, 4.4, 0, 0, 7);
    ctx.fill();
    for (const leg of [-7, -4, 5, 8]) ctx.fillRect(x + leg, base - 10, 2, 10);
    ctx.strokeStyle = "#0c0d12";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 10, base - 14);
    ctx.quadraticCurveTo(x - 17, base - 18, x - 14 + Math.sin(view.time * 11) * 3, base - 24);
    ctx.stroke();
  }

  function drawTrackside() {
    const { v } = view;
    const top = ground(26);
    const gradient = ctx.createLinearGradient(0, top, 0, H);
    gradient.addColorStop(0, rgb(land(0, 0.24), 0));
    gradient.addColorStop(0.35, rgb(land(0, 0.22), 0.92));
    gradient.addColorStop(1, rgb(land(0, 0.12)));
    ctx.fillStyle = gradient;
    ctx.fillRect(0, top, W, H - top);

    // 近すぎて形が残らないものは、速さに応じて伸ばした筋にする。
    const streak = 6 + v * 7;
    for (let i = 0; i < 80; i++) {
      const near = 30 + hash(i, 31) * 34;
      const y = ground(near) - hash(i, 32) * 16;
      const span = W + 400;
      const x = (((hash(i, 33) * span * 3 - view.s * near) % span) + span) % span - 200;
      ctx.fillStyle = rgb(mix(land(0.2, 0.5), [120, 130, 150], 0.18), 0.12);
      ctx.fillRect(x, y, streak + hash(i, 34) * 30, 1.4);
    }

  }

  function drawPoles() {
    if (calm || world.regionAt(view.s).kind === "tunnel") return;
    const { v } = view;
    const f = TRACKSIDE;
    const blur = 7 + v * 0.75;
    const spacing = 50;
    const reach = W / 2 / f + 30;
    const poles = [];
    for (let s = Math.floor((view.s - reach) / spacing) * spacing + 21; s < view.s + reach + spacing; s += spacing) poles.push(s);

    ctx.strokeStyle = rgb(land(0, 0), 0.75);
    ctx.lineWidth = 1.6;
    for (const height of [horizon - 206, horizon - 176]) {
      ctx.beginPath();
      for (let i = 1; i < poles.length; i++) {
        const x0 = at(poles[i - 1], f);
        const x1 = at(poles[i], f);
        ctx.moveTo(x0, height);
        ctx.quadraticCurveTo((x0 + x1) / 2, height + 74, x1, height);
      }
      ctx.stroke();
    }
    ctx.fillStyle = rgb(land(0, 0), clamp(13 / blur, 0.45, 1));
    for (const s of poles) {
      ctx.fillRect(at(s, f) - blur / 2, horizon - 232, blur, H);
      ctx.fillRect(at(s, f) - 26, horizon - 210, 52, 5);
    }
  }

  function drawBridge() {
    const f = 42;
    for (const region of world.regions) {
      if (region.kind !== "bridge") continue;
      const left = at(region.s0, f);
      const right = at(region.s1, f);
      if (right < 0 || left > W) continue;

      const top = horizon - 250;
      const bottom = horizon + 176;
      const blur = 11 + view.v * 0.5;
      const alpha = calm ? 0.25 : 0.82;
      ctx.fillStyle = rgb(land(0.03, 0.05), alpha);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.fillRect(left, top - 20, right - left, 22);
      ctx.fillRect(left, bottom, right - left, H);

      const panel = STEP * 2;
      const from = Math.max(region.s0, Math.floor((view.s - W / 2 / f) / panel - 1) * panel);
      for (let s = from; s < Math.min(region.s1, view.s + W / 2 / f + panel); s += panel) {
        const x0 = at(s, f);
        const x1 = at(s + panel, f);
        const down = Math.round(s / panel) % 2 === 0;
        ctx.fillRect(x0 - blur / 2, top, blur, bottom - top);
        ctx.lineWidth = blur * 0.8;
        ctx.beginPath();
        ctx.moveTo(x0, down ? top : bottom);
        ctx.lineTo(x1, down ? bottom : top);
        ctx.stroke();
      }
    }
  }

  function drawTunnel() {
    const f = 46;
    for (const region of world.regions) {
      if (region.kind !== "tunnel") continue;
      const left = at(region.s0, f);
      const right = at(region.s1, f);
      if (right < 0 || left > W) continue;

      ctx.fillStyle = "#07080a";
      ctx.fillRect(left, 0, right - left, H);
      ctx.fillStyle = "rgba(70,72,78,0.55)";
      ctx.fillRect(left - 26, 0, 30, H);
      ctx.fillRect(right - 4, 0, 30, H);

      ctx.save();
      ctx.beginPath();
      ctx.rect(left, 0, right - left, H);
      ctx.clip();
      for (const [y, thickness] of [[0.3, 5], [0.34, 3], [0.36, 3], [0.71, 9]]) {
        ctx.fillStyle = "rgba(52,54,60,0.5)";
        ctx.fillRect(left, H * y, right - left, thickness);
      }
      const spacing = STEP * 2;
      const from = Math.ceil((view.s - W / 2 / f - 8) / spacing) * spacing;
      ctx.globalCompositeOperation = "lighter";
      for (let s = from; s < view.s + W / 2 / f + 8; s += spacing) {
        if (s <= region.s0 || s >= region.s1) continue;
        const x = at(s, f);
        const stretch = 1 + view.v * 0.09;
        ctx.save();
        ctx.translate(x, H * 0.22);
        ctx.scale(stretch, 1);
        light("street", 0, 0, calm ? 0 : 210, 0.5);
        ctx.fillStyle = "rgba(255,226,170,0.85)";
        ctx.fillRect(-9, -3, 18, 6);
        ctx.restore();
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------ 駅 */

  function drawStations() {
    world.stations.forEach((station, index) => {
      const distance = station.s - view.s;
      if (Math.abs(distance) > 62 + W / 2 / PLATFORM) return;
      drawStation(station, index);
    });
  }

  function drawStation(station, index) {
    const f = PLATFORM;
    const place = (m) => at(station.s + m, f);
    const floor = horizon + PLATFORM_EYE * f;
    const left = place(-58);
    const right = place(58);
    const roofed = index < 3;
    const last = index === world.stations.length - 1;
    const { dawn } = view.weather;

    // ホームの床。奥の端は遠近のぶんだけ短い。
    const back = horizon + PLATFORM_EYE * 52;
    const paving = mix([112, 114, 120], [204, 198, 200], dawn * 0.7);
    ctx.fillStyle = rgb(mix(paving, view.snowColor, view.weather.cover * (roofed ? 0.1 : 0.72)));
    ctx.beginPath();
    ctx.moveTo(at(station.s - 58, 52), back);
    ctx.lineTo(at(station.s + 58, 52), back);
    ctx.lineTo(right, floor + 46);
    ctx.lineTo(left, floor + 46);
    ctx.fill();
    ctx.fillStyle = "rgba(210,172,58,0.85)";
    ctx.fillRect(left, floor + 24, right - left, 7);
    ctx.fillStyle = rgb(mix([28, 29, 34], [96, 92, 100], dawn * 0.6));
    ctx.fillRect(left, floor + 46, right - left, H);

    drawFence(station, back);

    const items = [
      [-11.4, () => drawVending(place(-11.4), floor)],
      [-6.6, () => drawBench(place(-6.6), floor, station)],
      [8.8, () => drawBoard(place(8.8), floor, station)],
    ];
    if (last) items.length = 0;
    for (const [, draw] of items) draw();

    const people = last ? 0 : 1 + Math.floor(hash(station.seed, 1) * 3);
    for (let i = 0; i < people; i++) {
      const spot = [-3.9, 5.6, -8.9][i] + hash(station.seed, i, 2) * 0.8;
      drawPerson(place(spot), floor + 6, f, Math.floor(hash(station.seed, i, 3) * 6));
    }
    if (hash(station.seed, 8) < 0.5 || last) drawCat(place(last || index === 0 ? 0.4 : 4.1), floor + 2);

    // 終点では朝日を隠さないよう、駅名標を左へ寄せる。
    // 始発駅では、曇った窓の題字と重ならないよう右へ寄せる。
    drawSign(place(last ? -2.9 : index === 0 ? 4.7 : 0.6), floor, station, index);

    if (roofed) {
      const eaves = floor - 372;
      ctx.fillStyle = rgb(mix([18, 19, 24], [70, 66, 74], dawn * 0.5));
      ctx.fillRect(left, 0, right - left, eaves);
      ctx.fillRect(left, eaves, right - left, 13);
      for (let m = -54; m <= 54; m += 9) {
        ctx.fillStyle = rgb(mix([26, 28, 34], [70, 66, 74], dawn * 0.5));
        ctx.fillRect(place(m + 3.6) - 7, eaves, 14, floor - eaves);
        tube(place(m), eaves + 16);
      }
    } else {
      for (let m = -48; m <= 48; m += 12) {
        const x = place(m + 3.4);
        ctx.fillStyle = "#23252b";
        ctx.fillRect(x - 4, floor - 330, 8, 330);
        tube(x - 34, floor - 326);
      }
    }
  }

  function tube(x, y) {
    if (x < -300 || x > W + 300) return;
    const on = 1 - view.weather.dawn * 0.85;
    ctx.fillStyle = `rgba(240,250,246,${0.35 + 0.6 * on})`;
    ctx.fillRect(x - 44, y, 88, 5);
    ctx.globalCompositeOperation = "lighter";
    light("lamp", x, y + 6, 260, 0.42 * on);
    light("lamp", x, y + 6, 90, 0.5 * on);
    ctx.globalCompositeOperation = "source-over";
  }

  function drawFence(station, base) {
    const f = 52;
    ctx.fillStyle = rgb(mix([46, 50, 56], [176, 172, 178], view.weather.dawn * 0.6));
    const left = at(station.s - 58, f);
    const right = at(station.s + 58, f);
    ctx.fillRect(left, base - 58, right - left, 4);
    ctx.fillRect(left, base - 24, right - left, 3);
    for (let m = -58; m <= 58; m += 1.6) {
      const x = at(station.s + m, f);
      if (x > -10 && x < W + 10) ctx.fillRect(x, base - 60, 4, 60);
    }
  }

  /** 国鉄風の駅名標。 */
  function drawSign(x, floor, station, index) {
    const width = 292;
    const height = 164;
    const top = floor - 300;
    const left = x - width / 2;
    if (left > W || left + width < 0) return;

    ctx.fillStyle = "#3d4046";
    ctx.fillRect(left + 22, top, 8, floor - top);
    ctx.fillRect(left + width - 30, top, 8, floor - top);

    const lit = 1 - view.weather.dawn * 0.4;
    ctx.fillStyle = rgb(mix([252, 250, 240], [214, 210, 214], 1 - lit));
    ctx.fillRect(left, top, width, height);
    ctx.fillStyle = "#e8710a";
    ctx.fillRect(left, top + 112, width, 9);
    ctx.fillStyle = "#0b5a43";
    ctx.fillRect(left, top + 121, width, 4);

    ctx.fillStyle = "#16181c";
    ctx.textAlign = "center";
    const kanaSize = Math.min(46, 250 / station.kana.length);
    ctx.font = `900 ${kanaSize}px "Zen Maru Gothic", "Hiragino Maru Gothic ProN", sans-serif`;
    ctx.fillText(station.kana, x, top + 56);
    ctx.font = '700 23px "Zen Maru Gothic", "Hiragino Maru Gothic ProN", sans-serif';
    ctx.fillText(station.name, x, top + 86);
    ctx.font = '500 12px "Zen Maru Gothic", sans-serif';
    ctx.fillText(station.roman, x, top + 104);

    ctx.font = '700 16px "Zen Maru Gothic", "Hiragino Maru Gothic ProN", sans-serif';
    ctx.textAlign = "left";
    if (index > 0) ctx.fillText(world.stations[index - 1].kana, left + 14, top + 148);
    ctx.textAlign = "right";
    if (index < world.stations.length - 1) ctx.fillText(world.stations[index + 1].kana, left + width - 14, top + 148);

    ctx.globalCompositeOperation = "lighter";
    light("lamp", x, top + 80, 270, 0.26 * lit);
    ctx.globalCompositeOperation = "source-over";
  }

  function drawVending(x, floor) {
    const top = floor - 186;
    if (x < -200 || x > W + 200) return;
    ctx.fillStyle = "#b9302a";
    ctx.fillRect(x - 52, top, 104, 188);
    ctx.fillStyle = "#eef6f4";
    ctx.fillRect(x - 44, top + 10, 88, 100);
    const cans = ["#c8452f", "#2d6fa8", "#e6b43a", "#3c7a4d", "#8a4a2a", "#efefef"];
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 7; i++) {
        ctx.fillStyle = cans[Math.floor(hash(row, i, 3) * cans.length)];
        ctx.fillRect(x - 40 + i * 12, top + 16 + row * 32, 8, 18);
        ctx.fillStyle = row === 2 ? "#c8452f" : "#2d6fa8";
        ctx.fillRect(x - 40 + i * 12, top + 37 + row * 32, 8, 3);
      }
    }
    ctx.fillStyle = "#1c1516";
    ctx.fillRect(x - 34, top + 146, 68, 24);
    ctx.globalCompositeOperation = "lighter";
    light("lamp", x, top + 66, 210, 0.7);
    ctx.globalCompositeOperation = "source-over";
  }

  function drawBench(x, floor, station) {
    ctx.fillStyle = "#24433a";
    ctx.fillRect(x - 96, floor - 48, 192, 9);
    ctx.fillRect(x - 96, floor - 88, 192, 26);
    ctx.fillStyle = "#1a1c20";
    for (const leg of [-82, 74]) ctx.fillRect(x + leg, floor - 42, 8, 44);
    if (hash(station.seed, 6) < 0.6) {
      ctx.fillStyle = "#5a4632";
      ctx.fillRect(x + 32, floor - 82, 44, 34);
      ctx.strokeStyle = "#5a4632";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x + 54, floor - 82, 10, Math.PI, 0);
      ctx.stroke();
    }
  }

  function drawBoard(x, floor, station) {
    ctx.fillStyle = "#33363d";
    ctx.fillRect(x - 56, floor - 206, 112, 128);
    ctx.fillRect(x - 48, floor - 80, 6, 82);
    ctx.fillRect(x + 42, floor - 80, 6, 82);
    ctx.fillStyle = "#dcd8c8";
    ctx.fillRect(x - 49, floor - 199, 98, 114);
    ctx.fillStyle = "rgba(40,44,54,0.6)";
    for (let i = 0; i < 9; i++) ctx.fillRect(x - 40, floor - 176 + i * 9, 30 + hash(station.seed, i, 7) * 50, 2.4);
    ctx.fillStyle = "#0b5a43";
    ctx.fillRect(x - 49, floor - 199, 98, 14);
  }

  /** 傘・かばん・帽子の有無だけが違う人影。scale は px/m。 */
  function drawPerson(x, floor, scale, variant) {
    if (x < -90 || x > W + 90) return;
    const k = scale / 100;
    const sway = Math.sin(view.time * 0.9 + variant * 2) * 0.8;
    const coat = [[30, 32, 44], [58, 42, 38], [36, 50, 48], [70, 60, 46], [44, 36, 54], [26, 30, 34], [50, 54, 66], [32, 36, 46]][variant];
    const lit = mix(coat, [178, 170, 176], view.weather.dawn * 0.22);

    ctx.save();
    ctx.translate(x, floor);
    ctx.scale(k, k);
    ctx.fillStyle = "#14151a";
    ctx.fillRect(-11, -58, 9, 58);
    ctx.fillRect(3, -58, 9, 58);

    ctx.fillStyle = rgb(lit);
    ctx.beginPath();
    ctx.moveTo(-14 + sway, -134);
    ctx.quadraticCurveTo(0 + sway, -142, 14 + sway, -134);
    ctx.lineTo(21, -46);
    ctx.lineTo(-21, -46);
    ctx.fill();
    ctx.fillStyle = "#c9a78c";
    ctx.beginPath();
    ctx.arc(sway, -150, 11, 0, 7);
    ctx.fill();
    ctx.fillStyle = "#17151a";
    ctx.beginPath();
    ctx.arc(sway, -153, 11.6, Math.PI * 0.94, Math.PI * 2.06);
    ctx.fill();

    if (variant % 3 === 0) {
      ctx.fillStyle = "#e0741c";
      ctx.fillRect(-12 + sway, -141, 24, 8);
      ctx.fillRect(5 + sway, -138, 7, 32);
    }
    if (variant % 2 === 1) {
      ctx.fillStyle = "#4a3426";
      ctx.fillRect(22, -72, 28, 26);
    }
    if (variant === 4 || variant === 2) {
      ctx.strokeStyle = "#101114";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-22, -98);
      ctx.lineTo(-26, -4);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCat(x, floor) {
    if (x < -40 || x > W + 40) return;
    ctx.fillStyle = "#0e0f13";
    ctx.beginPath();
    ctx.ellipse(x, floor - 13, 12, 14, 0, 0, 7);
    ctx.ellipse(x + 3, floor - 32, 8.5, 8, 0, 0, 7);
    ctx.moveTo(x - 5, floor - 36);
    ctx.lineTo(x - 3, floor - 47);
    ctx.lineTo(x + 3, floor - 39);
    ctx.lineTo(x + 9, floor - 47);
    ctx.lineTo(x + 11, floor - 35);
    ctx.fill();
    ctx.strokeStyle = "#0e0f13";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x - 9, floor - 4);
    ctx.quadraticCurveTo(x - 27, floor - 2, x - 24 + Math.sin(view.time * 1.3) * 5, floor - 17);
    ctx.stroke();
    ctx.lineCap = "butt";
    ctx.fillStyle = "#d9e08a";
    ctx.fillRect(x, floor - 34, 2.4, 2.8);
    ctx.fillRect(x + 6, floor - 34, 2.4, 2.8);
  }

  /* ------------------------------------------------------------ 雨と雪 */

  function drawPrecipitation() {
    const { rain, snow, dawn } = view.weather;
    if (world.regionAt(view.s).kind === "tunnel") return;

    if (rain > 0.02) {
      ctx.strokeStyle = `rgba(170,190,220,${0.2 * rain})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < 110; i++) {
        const x = hash(i, Math.floor(view.time * 24)) * (W + 200) - 60;
        const y = hash(i, Math.floor(view.time * 24), 1) * H;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4 - view.v * 1.7, y + 30);
      }
      ctx.stroke();
    }

    if (snow > 0.02) {
      ctx.fillStyle = rgb(mix([214, 224, 242], [255, 246, 240], dawn));
      const count = flakes.length * snow;
      for (let i = 0; i < count; i++) {
        const flake = flakes[i];
        const f = 3 + flake.depth * 46;
        const span = W + 160;
        const x = (((flake.x * span * 4 - view.s * f - view.time * 18) % span) + span) % span - 80;
        const y = (flake.y * H * 2 + view.time * (26 + flake.depth * 120) + Math.sin(view.time + i) * 9) % (H + 20) - 10;
        const size = 1.2 + flake.depth * 3.4;
        ctx.globalAlpha = 0.85 - flake.depth * 0.45;
        ctx.beginPath();
        ctx.ellipse(x, y, size * 0.6 + view.v * f * 0.005, size * 0.6, 0.12, 0, 7);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ------------------------------------------------------------ */

  return {
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      // 縦長の画面でも、駅名標が収まる幅は残す。
      unit = Math.min(height / 720, width / 620);
      W = width / unit;
      H = height / unit;
      horizon = H * 0.6;
    },

    draw(s, v, time) {
      const weather = world.weatherAt(s);
      const glowOf = (at) => REGION_GLOW[world.regionAt(at).kind] ?? [40, 52, 82];
      const sky = skyColors(weather.dawn);

      view = {
        s,
        v,
        time,
        weather,
        sky,
        // 地区の境目で空の色が跳ねないよう、前後を均す。
        glow: mix(mix(glowOf(s - 160), glowOf(s), 0.5), mix(glowOf(s + 60), glowOf(s + 240), 0.5), 0.5),
        snowColor: mix([92, 108, 142], [238, 214, 216], weather.dawn),
        halo: 1 + weather.snow * 0.55 + weather.rain * 0.3,
      };

      ctx.setTransform(unit, 0, 0, unit, 0, 0);
      drawSky();
      drawMountains();
      drawGround();
      drawLighthouses();
      drawFar();
      drawMid();
      drawNear();
      drawRoad();
      drawCrossings();
      drawTrackside();
      drawRoofs();
      drawPoles();
      drawBridge();
      drawStations();
      drawPrecipitation();
      drawTunnel();
      return view;
    },
  };
}
