"use strict";

const TOP_SPEED = 21;
const ACCELERATION = 0.95;
const BRAKING = 1.05;
const DWELL = 12;
const BELL = 0.46;

// 継ぎ目1つにつき、台車2つ・車軸4本ぶん鳴る。[継ぎ目からの距離, 強さ]
const AXLES = [[0, 1], [2.1, 0.82], [12.5, 0.42], [14.6, 0.34]];

const $ = (selector) => document.querySelector(selector);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

const sceneCanvas = document.createElement("canvas");
const glassCanvas = $("#glass");
let glass = createGlass(glassCanvas, sceneCanvas);
if (!glass) glassCanvas.replaceWith(sceneCanvas);
const pane = glass ? glassCanvas : sceneCanvas;

let world;
let scene;
const samples = loadSamples();
let sound = null;
let muted = false;
let quality = 1;

const trip = { phase: "ticket", s: 0, v: 0, time: 0, next: 0, dwell: 0, heard: 0, thought: 0, rung: 0, slept: 0, dozing: false };
const mikan = { peeled: false, left: 10 };

/* ---------------------------------------------------------------- 表示 */

let captionTimer;
function say(line, seconds = 7) {
  const caption = $("#caption");
  caption.textContent = line;
  caption.classList.add("shown");
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => caption.classList.remove("shown"), seconds * 1000);
}

function showRoute() {
  const at = trip.phase === "running" ? trip.next - 0.5 : trip.next;
  $("#route").replaceChildren(
    ...world.stations.map((station, i) => {
      const item = document.createElement("li");
      item.className = i < at ? "passed" : i === Math.ceil(at) ? "next" : "";
      // まだ先の駅は、名前を伏せておく。
      if (i <= Math.ceil(at)) item.textContent = station.name;
      else item.setAttribute("aria-label", "まだ知らない駅");
      return item;
    }),
  );
  const station = world.stations[Math.ceil(at)];
  $("#next").textContent = trip.phase === "running" ? `つぎは ${station.name}` : station.name;
}

function drawMikan() {
  const parts = [];
  if (!mikan.peeled) {
    parts.push(
      '<circle cx="50" cy="52" r="33" fill="#ee8412"/><circle cx="40" cy="42" r="17" fill="#ffad3d" opacity=".55"/>',
      '<path d="M50 24q-3-8 1-12" stroke="#3c5a2a" stroke-width="3.4" fill="none"/><path d="M51 17q15-9 21 1-11 8-21-1z" fill="#4d7a35"/>',
      '<g fill="#fff" opacity=".6"><circle cx="30" cy="60" r="1.6"/><circle cx="62" cy="68" r="1.4"/><circle cx="66" cy="46" r="1.8"/><circle cx="45" cy="74" r="1.2"/><circle cx="55" cy="36" r="1.3"/></g>',
    );
  } else {
    for (let i = 0; i < 5; i++) {
      parts.push(`<path transform="rotate(${i * 72 + 12} 50 54)" d="M50 54Q28 34 40 14Q52 4 62 16Q70 36 50 54z" fill="#f7ddb0" stroke="#e8830f" stroke-width="3"/>`);
    }
    for (let i = 0; i < mikan.left; i++) {
      parts.push(`<path transform="rotate(${i * 36} 50 54)" d="M50 52Q41 40 44 31Q50 26 56 31Q59 40 50 52z" fill="#f79a24" stroke="#fbd9a0" stroke-width="1.4"/>`);
    }
  }
  $("#mikan svg").innerHTML = parts.join("");
  $("#mikan").setAttribute("aria-label", !mikan.peeled ? "冷凍みかんをむく" : mikan.left ? `みかんをひとつ食べる。残り${mikan.left}` : "みかんの皮");
}

/* ---------------------------------------------------------------- 走行 */

function ringAhead(lookahead) {
  if (!sound || trip.v < 0.4) {
    trip.heard = Math.max(trip.heard, trip.s);
    return;
  }

  const until = trip.s + trip.v * lookahead;
  if (until <= trip.heard) return;
  const delay = (s) => Math.max(0, (s - trip.s) / trip.v);
  const within = (list) => list.slice(...slice(list, trip.heard + 1e-6, until));

  for (const list of Object.values(world.lights)) within(list).forEach((light) => sound.ring(light, delay(light.s)));
  within(world.chords).forEach((chord) => sound.chord(chord, delay(chord.s)));

  const onBridge = world.regionAt(trip.s).kind === "bridge";
  for (const [offset, strength] of AXLES) {
    for (let s = Math.floor((trip.heard - offset) / JOINT + 1) * JOINT + offset; s <= until; s += JOINT) {
      sound.clack(strength * clamp(0.35 + trip.v / 32, 0, 1), delay(s), onBridge);
    }
  }
  trip.heard = until;
}

function lightUp(from, to) {
  for (const list of Object.values(world.lights)) {
    const [first, end] = slice(list, from + 1e-6, to);
    for (let i = first; i < end; i++) {
      list[i].rungAt = trip.time;
      trip.rung++;
    }
  }
}

function arrive() {
  const station = world.stations[trip.next];
  // 停まる直前は遅すぎて先読みが届かない。駅の正面の灯りはここで鳴らす。
  for (const list of Object.values(world.lights)) {
    list.slice(...slice(list, trip.heard + 1e-6, station.s)).forEach((light) => sound?.ring(light, 0));
  }
  lightUp(trip.s, station.s);
  trip.s = trip.heard = station.s;
  trip.v = 0;
  trip.dwell = DWELL;
  trip.phase = "dwell";
  sound?.chime();
  say(station.line, 9);
  showRoute();
  if (trip.next === world.stations.length - 1) finish();
}

/** いまの小節の和音を鳴らす。発車や居眠りの直後は、小節の頭を通らないため。 */
function strikeChord() {
  const chord = world.chords.findLast(({ s }) => s <= trip.s);
  if (chord) sound?.chord(chord, 0);
}

function depart() {
  trip.phase = "running";
  trip.next++;
  strikeChord();
  showRoute();
}

function step(dt, lookahead) {
  trip.time += dt;

  if (trip.phase === "dwell") {
    const before = trip.dwell;
    trip.dwell -= dt;
    if (before > 3.6 && trip.dwell <= 3.6) sound?.departure(world.chords.filter((chord) => chord.s >= trip.s));
    if (trip.dwell <= 0) depart();
  }

  if (trip.phase === "running") {
    const rest = world.stations[trip.next].s - trip.s;
    const allowed = Math.min(TOP_SPEED, Math.sqrt(2 * BRAKING * Math.max(0, rest)) + 0.04);
    trip.v = Math.min(allowed, trip.v + ACCELERATION * dt);

    const before = trip.s;
    trip.s = Math.min(world.stations[trip.next].s, trip.s + trip.v * dt);
    lightUp(before, trip.s);
    ringAhead(lookahead);
    if (world.stations[trip.next].s - trip.s < 0.03) arrive();

    while (world.thoughts[trip.thought]?.s < trip.s) say(world.thoughts[trip.thought++].line);
  }

  if (sound) soundAround(dt);
}

/** トンネルや鉄橋の中にいる度合い。出入り口で滑らかに変わる。 */
function inside(kind) {
  const region = world.regionAt(trip.s);
  if (region.kind !== kind) return 0;
  return smooth(clamp(Math.min(trip.s - region.s0, region.s1 - trip.s) / 14, 0, 1));
}

function soundAround(dt) {
  const { rain, dawn } = world.weatherAt(trip.s);
  sound.update({ speed: trip.v / TOP_SPEED, tunnel: inside("tunnel"), bridge: inside("bridge"), rain, dawn });

  if (Math.floor(trip.time / BELL) === Math.floor((trip.time - dt) / BELL)) return;
  for (const crossing of world.crossings) {
    const distance = crossing.s - trip.s;
    if (Math.abs(distance) < 260) sound.crossing(Math.abs(distance), Math.sign(distance) * (trip.v / TOP_SPEED));
  }
}

/* ---------------------------------------------------------------- 描画 */

function resizeScene() {
  const { clientWidth, clientHeight } = $("#window");
  const scale = Math.min(devicePixelRatio || 1, 1000 / clientHeight, 1700 / clientWidth);
  const width = clientWidth * scale;
  const height = clientHeight * scale;
  scene.resize(Math.round(width * quality), Math.round(height * quality));
  return [Math.round(width), Math.round(height)];
}

function resize() {
  glass?.resize(...resizeScene());
  if (!glass) resizeScene();
  if (trip.phase === "ticket") writeTitle();
}

function writeTitle() {
  const { clientWidth, clientHeight } = $("#window");
  glass?.write("夜行", { size: clientWidth < clientHeight ? 0.32 : 0.2, y: 0.27, density: 0.92 });
}

function draw(dt) {
  const { weather } = scene.draw(trip.s, trip.v, trip.time);
  const tunnel = inside("tunnel");
  glass?.render(dt, trip.time, {
    mist: weather.mist,
    exposure: lerp(1.2, 0.96, weather.dawn),
    mirror: lerp(0.012 * (1 - weather.dawn), 0.5, tunnel),
    rain: weather.rain,
    snow: weather.snow,
    wind: trip.v,
    indoors: tunnel > 0.5,
  });
  document.documentElement.style.setProperty("--dawn", weather.dawn.toFixed(2));
}

let last = performance.now();
let slowness = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = (now - last) / 1000;
  last = now;
  if (elapsed > 0.5) return;

  step(elapsed, 0.12);
  draw(elapsed);

  // 描画が追いつかない端末では、解像度を下げて走りの滑らかさを守る。
  slowness = lerp(slowness, elapsed, 0.03);
  if (slowness > 0.026 && quality > 0.5) {
    quality *= 0.8;
    slowness = 0;
    resizeScene();
  }
}

// タブを隠している間も走り続ける。作業中の音として流しておけるように。
let hiddenAt = 0;
setInterval(() => {
  if (!document.hidden) return;
  const now = performance.now();
  if (hiddenAt) step(Math.min(1.5, (now - hiddenAt) / 1000), 1.6);
  hiddenAt = now;
}, 200);
document.addEventListener("visibilitychange", () => {
  hiddenAt = document.hidden ? performance.now() : 0;
  last = performance.now();
});

/* ---------------------------------------------------------------- 乗る・眠る・着く */

function load(number) {
  world = createWorld(number);
  scene = createScene(sceneCanvas, world, { calm });
  $("#from").textContent = world.stations[0].name;
  resize();
  showRoute();
}

function readNumber() {
  return clamp(Math.floor(Number($("#number").value) || 0), 0, 9999);
}

function today() {
  const now = new Date();
  return `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}.${String(now.getDate()).padStart(2, "0")}`;
}

async function startSound() {
  // 押した直後に作らないと、ブラウザが再生を許さない。素材は待ってからでよい。
  const context = new AudioContext();
  context.resume();
  sound = createSound(context, await samples);
  sound.setMuted(muted);
}

function board() {
  if (sound) sound.context.resume();
  else startSound();

  $("#ticket").classList.add("punched");
  setTimeout(() => ($("#ticket").hidden = true), 900);
  document.body.classList.add("riding");
  trip.phase = "dwell";
  trip.dwell = 7;
  say(world.stations[0].line, 6);
  showRoute();
}

const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

/** 目を閉じている間に、となりのだれかが窓へ書いていく。 */
function noteLeftBehind() {
  const { rain, snow, dawn } = world.weatherAt(trip.s);
  if (mikan.peeled && mikan.left > 1 && trip.slept % 2 === 1) {
    mikan.left--;
    drawMikan();
    return "ひとつもらった";
  }
  if (dawn > 0.2) return "もうすぐ朝";
  if (snow > 0.4) return "ゆきだよ";
  if (rain > 0.4) return "あめ";
  if (world.regionAt(trip.s).kind === "sea") return "うみ";
  return trip.slept > 2 ? "またねてる" : "よくねてた";
}

async function doze() {
  if (trip.dozing || trip.phase === "ticket" || trip.phase === "ended") return;
  trip.dozing = true;
  document.body.classList.add("asleep");
  await wait(1.5);

  if (trip.phase === "dwell") depart();
  const rest = world.stations[trip.next].s - trip.s;
  if (rest < 520 && trip.next < world.stations.length - 1) trip.next++;
  trip.s = Math.max(trip.s, world.stations[trip.next].s - 480);
  trip.v = TOP_SPEED;
  trip.heard = trip.s;
  while (world.thoughts[trip.thought]?.s < trip.s) trip.thought++;
  trip.slept++;
  strikeChord();
  showRoute();
  await glass?.write(noteLeftBehind(), { size: 0.085, y: 0.36, density: 0.94 });
  await wait(0.9);

  document.body.classList.remove("asleep");
  trip.dozing = false;
}

function finish() {
  trip.phase = "ended";
  document.body.classList.remove("riding");
  setTimeout(() => glass?.write("おはよう", { size: 0.12, y: 0.2, density: 0.85 }), 5000);
  setTimeout(() => {
    $("#stops").replaceChildren(
      ...world.stations.map((station) => Object.assign(document.createElement("span"), { textContent: station.name })),
    );
    $("#count").textContent = trip.rung.toLocaleString("ja-JP");
    $("#arrival").hidden = false;
    $("#again").focus({ preventScroll: true });
  }, 11000);
}

function rideAgain() {
  Object.assign(trip, { phase: "ticket", s: 0, v: 0, next: 0, heard: 0, thought: 0, rung: 0, slept: 0 });
  Object.assign(mikan, { peeled: false, left: 10 });
  drawMikan();
  $("#number").value = String((readNumber() + 1) % 10000).padStart(4, "0");
  load(readNumber());
  $("#arrival").hidden = true;
  $("#ticket").hidden = false;
  $("#ticket").classList.remove("punched");
}

function eatMikan() {
  if (!mikan.peeled) {
    mikan.peeled = true;
    say("冷凍みかんの皮をむいた。", 4);
  } else if (mikan.left > 0) {
    mikan.left--;
    const { clock } = world.weatherAt(trip.s);
    const taste = clock < 2 ? "まだ凍っている。" : clock < 4.5 ? "しゃりしゃりしている。" : "もう溶けて、あまい。";
    say(mikan.left ? taste : "ごちそうさま。皮だけ残った。", 4);
  }
  drawMikan();
}

/* ---------------------------------------------------------------- 操作 */

let finger = null;
let lastTouch = { x: 0.5, y: 0.45 };

function pointOnPane(event) {
  const box = pane.getBoundingClientRect();
  return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
}

pane.addEventListener("pointerdown", (event) => {
  finger = lastTouch = pointOnPane(event);
  pane.setPointerCapture(event.pointerId);
  glass?.wipe(finger, finger);
});
pane.addEventListener("pointermove", (event) => {
  if (!finger) return;
  for (const move of event.getCoalescedEvents?.() ?? [event]) {
    const point = pointOnPane(move);
    glass?.wipe(finger, point);
    finger = lastTouch = point;
  }
});
for (const type of ["pointerup", "pointercancel"]) pane.addEventListener(type, () => (finger = null));

$("#breathe").addEventListener("click", () => {
  glass?.breathe(lastTouch.x, lastTouch.y);
  sound?.breath();
});
$("#doze").addEventListener("click", doze);
$("#mikan").addEventListener("click", eatMikan);
$("#again").addEventListener("click", rideAgain);
$("#mute").addEventListener("click", () => {
  muted = !muted;
  sound?.setMuted(muted);
  $("#mute").setAttribute("aria-pressed", String(!muted));
  $("#mute").textContent = muted ? "音を出す" : "音を消す";
});
$("#ticket").addEventListener("submit", (event) => {
  event.preventDefault();
  if (trip.phase === "ticket") board();
});
$("#number").addEventListener("change", () => {
  $("#number").value = String(readNumber()).padStart(4, "0");
  load(readNumber());
});
addEventListener("resize", resize);

/* ---------------------------------------------------------------- 開演 */

function start(saved) {
  $("#number").value = saved?.number ?? String(Math.floor(Math.random() * 10000)).padStart(4, "0");
  $("#date").textContent = today();
  drawMikan();
  load(readNumber());
  document.fonts.load('900 40px "Zen Maru Gothic"', "あ朝").catch(() => {});
  say("曇った窓は、指で拭ける。", 600);
  requestAnimationFrame(frame);
}

window.claude?.hot?.snapshot(() => ({ number: $("#number").value }));
if (window.claude?.hot?.ready) window.claude.hot.ready(start);
else start();
