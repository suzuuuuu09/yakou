"use strict";

/*
 * 旅程と楽譜を作る。
 *
 * 位置はすべて線路上の距離 s（m）で持つ。灯り n は s === n.s のとき窓の中央を通り、その瞬間に鳴る。
 * 灯りを STEP の倍数にだけ置くので、レールの継ぎ目（JOINT ごと）と自然に拍が合う。
 */
const JOINT = 25;
const STEP = JOINT / 4;
const BAR = STEP * 16;

/** 奥行きごとの縮尺（px/m）。小さいほど遠い。 */
const DEPTH = { far: 4.5, mid: 9, near: 17 };

function createRandom(seed) {
  let state = seed >>> 0;

  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    random,
    chance: (p) => random() < p,
    range: (a, b) => a + (b - a) * random(),
    int: (a, b) => a + Math.floor((b - a + 1) * random()),
    pick: (list) => list[Math.floor(random() * list.length)],
    take: (list, count) => {
      const rest = [...list];
      return Array.from({ length: count }, () => rest.splice(Math.floor(random() * rest.length), 1)[0]);
    },
  };
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => t * t * (3 - 2 * t);

/** [位置, 値] の折れ線を、角を丸めて読む。 */
function follow(keys, x) {
  if (x <= keys[0][0]) return keys[0][1];

  for (let i = 1; i < keys.length; i++) {
    const [x1, y1] = keys[i];
    if (x <= x1) {
      const [x0, y0] = keys[i - 1];
      return lerp(y0, y1, smooth((x - x0) / (x1 - x0)));
    }
  }
  return keys[keys.length - 1][1];
}

/* ---------------------------------------------------------------- 駅 */

// 夜が更けるほど、地名らしさが薄れていく。
const STATIONS = {
  evening: [
    { name: "灯守", kana: "ひもり", roman: "Himori", line: "駅員がひとり、灯りをひとつずつ確かめている。" },
    { name: "綴坂", kana: "つづりざか", roman: "Tsuzurizaka", line: "坂の途中で、だれかが靴ひもを結んでいる。" },
    { name: "栞崎", kana: "しおりざき", roman: "Shiorizaki", line: "読みかけの本を閉じて、ひとり降りた。" },
    { name: "墨流", kana: "すみながし", roman: "Suminagashi", line: "雨のにおいが、ドアから少し入ってきた。" },
    { name: "鯨見", kana: "くじらみ", roman: "Kujirami", line: "見えた人は、まだいないらしい。" },
  ],
  midnight: [
    { name: "眠り木", kana: "ねむりぎ", roman: "Nemurigi", line: "ベンチの上で、かばんだけが起きている。" },
    { name: "雪待", kana: "ゆきまち", roman: "Yukimachi", line: "待っていたものが、もう降っている。" },
    { name: "薄氷", kana: "うすらい", roman: "Usurai", line: "割らないように、そっと停まる。" },
    { name: "北極星前", kana: "ほっきょくせいまえ", roman: "Hokkyokusei-mae", line: "降りてから、だいぶ歩くそうだ。" },
    { name: "狐火口", kana: "きつねびぐち", roman: "Kitsunebiguchi", line: "改札の向こうの灯りは、数えるたびに違う。" },
  ],
  late: [
    { name: "行間", kana: "ぎょうかん", roman: "Gyōkan", line: "ここは、急いでいると通り過ぎてしまう。" },
    { name: "余白", kana: "よはく", roman: "Yohaku", line: "何もないので、よく見える。" },
    { name: "言外", kana: "げんがい", roman: "Gengai", line: "降りた人は、何も言わなかった。" },
    { name: "未明", kana: "みめい", roman: "Mimei", line: "「まだ」と「もう」のあいだに、ホームがある。" },
  ],
  last: { name: "朝", kana: "あさ", roman: "Asa", line: "終点です。どなたさまも、お忘れ物のないように。" },
};

/* ---------------------------------------------------------------- 窓の外で思うこと */

const THOUGHTS = {
  city: ["3階の窓だけ、まだ起きている。", "非常階段に、だれかの傘が干してある。", "ビルは、残業の数だけ背が高い。"],
  suburb: ["台所の灯りは、だいたい低いところにある。", "坂の上の家ほど、高い音がする。", "お風呂の窓は、すこしだけ白い。"],
  factory: ["赤い灯りが、順番を守って光っている。", "だれもいないようで、だれかが見張っている。"],
  sea: ["沖の灯りは、あれで働いている。", "海には家がないので、静かだ。", "いま、波がひとつ、こちらを見た。"],
  paddies: ["田んぼが、空を1枚ずつ持っている。", "水の中の月のほうが、すこし速い。"],
  mountain: ["あの家の人は、毎晩この音を聞いている。", "山は、黒いというより、いる。"],
  snowfield: ["雪が積もると、灯りがすこし大きくなる。", "足あとが、とちゅうで終わっている。"],
  tunnel: ["窓が鏡になる。向かいの席には、だれも映っていない。"],
  bridge: ["川の上だけ、音が変わる。"],
};

const DAWN_THOUGHTS = ["灯りが、ひとつずつ先に帰っていく。", "空のほうが、家より早く起きた。"];

/* ---------------------------------------------------------------- 天気と時刻（0〜7、整数が駅） */

const WEATHER = {
  rain: [[1, 0], [1.2, 0.5], [1.6, 1], [2.25, 0.8], [2.6, 0]],
  snow: [[3.35, 0], [3.7, 0.4], [4.2, 1], [4.9, 0.7], [5.25, 0]],
  cover: [[3.5, 0], [4, 0.55], [4.4, 1], [7, 1]],
  cloud: [[0, 0.15], [1, 0.85], [2.5, 0.75], [2.95, 0.08], [3.4, 0.5], [4, 0.95], [4.9, 0.7], [5.35, 0], [7, 0.1]],
  dawn: [[5.85, 0], [6.2, 0.2], [6.6, 0.55], [7, 1]],
  mist: [[0, 0.16], [1.5, 0.3], [2.8, 0.2], [4, 0.62], [5, 0.5], [6, 0.34], [7, 0.12]],
  awake: [[0, 1], [2, 0.85], [3.5, 0.55], [5, 0.45], [6, 0.6], [6.6, 0.95], [7, 0.6]],
};

/* ---------------------------------------------------------------- 和声 */

const MAJOR9 = [4, 7, 11, 14];
const MINOR9 = [3, 7, 10, 14];
const SUS = [5, 7, 10, 14];
const DOMINANT = [4, 10, 14, 21];
const MINOR6 = [3, 7, 9, 14];

// chords は [主音からの根音, 根音を除いた構成音]。根音はベースが弾く。
const HARMONY = [
  { root: 2, scale: [0, 2, 4, 7, 9], chords: [[0, MAJOR9], [9, MINOR9], [5, MAJOR9], [7, SUS]] },
  { root: 11, scale: [0, 3, 5, 7, 10], chords: [[0, MINOR9], [8, MAJOR9], [3, MAJOR9], [10, SUS]] },
  { root: 7, scale: [0, 2, 4, 7, 9], chords: [[0, MAJOR9], [2, DOMINANT], [0, MAJOR9], [9, MINOR9]] },
  { root: 4, scale: [0, 3, 5, 7, 10], chords: [[0, MINOR9], [5, DOMINANT], [0, MINOR9], [8, MAJOR9]] },
  { root: 8, scale: [0, 2, 4, 7, 9], chords: [[0, MAJOR9], [4, MINOR9], [5, MAJOR9], [5, MINOR6]] },
  { root: 5, scale: [0, 2, 4, 7, 9], chords: [[0, MAJOR9], [7, SUS], [9, MINOR9], [5, MAJOR9]] },
  { root: 2, scale: [0, 2, 4, 7, 9], chords: [[5, MAJOR9], [7, SUS], [4, MINOR9], [0, MAJOR9]] },
];

const RHYTHMS = {
  city: ["x..x..x.x..x..x.", "x.x..x..x.x..x..", "x..x.x..x...x.x."],
  suburb: ["x...x.x...x.....", "x..x....x..x..x.", "x.....x.x...x..."],
  factory: ["x.......x..x....", "x...x...x.......", "x..x..x........."],
  sea: ["x.......x.......", "x.........x.....", "....x.......x..."],
  paddies: ["x.......x...x...", "x...x...........", "x.....x........."],
  mountain: ["x...............", "x.......x.......", "x...x..........."],
  snowfield: ["x...........x...", "x.......x.......", "x..............."],
  tunnel: ["................"],
  bridge: ["x.......x......."],
};

/** 半音1つを何mの高さにするか。音の高い灯りほど高い場所に置く。 */
const SLOPE = { city: 1.15, suburb: 0.6, factory: 1.35, sea: 0, paddies: 0.35, mountain: 1.25, snowfield: 0.35 };
const LOWEST = 62;
const HIGHEST = 91;

const nearest = (list, x) => list.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));

function chordAt(harmony, bar) {
  const [offset, tones] = harmony.chords[bar % harmony.chords.length];
  const root = (harmony.root + offset) % 12;
  const pitches = tones.map((tone) => (root + tone) % 12);

  return {
    pitches: [...pitches, root],
    bass: 36 + ((root - 36 + 120) % 12),
    // 1オクターブの同じ窓に収めると、和音が変わっても各声部が近くの音へ動く。
    pad: pitches.map((pitch) => 53 + ((pitch - 53 + 120) % 12)).sort((a, b) => a - b),
  };
}

function composeMelody(region, harmony, r, awakeAt) {
  const pool = [];
  for (let midi = LOWEST; midi <= HIGHEST; midi++) {
    if (harmony.scale.includes((midi - harmony.root + 120) % 12)) pool.push(midi);
  }

  const motif = () => {
    const rhythm = r.pick(RHYTHMS[region.kind]);
    let degree = r.int(-1, 2);
    return [...rhythm].map((mark) => {
      if (mark !== "x") return null;
      degree = clamp(degree + r.pick([-2, -1, -1, 1, 1, 2, 3]), -4, 6);
      return degree;
    });
  };

  const a = motif();
  const b = motif();
  const center = r.int(3, 5);
  const notes = [];

  for (let bar = 0; bar < region.bars; bar++) {
    const chord = chordAt(harmony, region.firstBar + bar);
    const phrase = bar % 4 === 2 ? b : a;
    const arch = Math.round(2.4 * Math.sin((Math.PI * bar) / region.bars));

    phrase.forEach((degree, step) => {
      if (degree === null) return;
      if (bar % 4 === 3 && step > 10) return;

      const s = region.s0 + bar * BAR + step * STEP;
      if (r.random() > awakeAt(s)) return;

      const wished = pool[clamp(center + arch + degree, 0, pool.length - 1)];
      const chordTones = [];
      for (let midi = LOWEST; midi <= HIGHEST; midi++) {
        if (chord.pitches.includes(midi % 12)) chordTones.push(midi);
      }
      const midi = step % 4 === 0 ? nearest(chordTones, wished) : wished;
      notes.push({ s, midi, accent: step % 8 === 0 ? 1 : 0.72 });
    });
  }
  return notes;
}

/* ---------------------------------------------------------------- 旋律から街を建てる */

const FLOOR = 3;

function buildCity(world, region, notes, r) {
  const bySlot = new Map(notes.map((note) => [Math.round(note.s / STEP), note]));
  let slot = Math.round(region.s0 / STEP);
  const last = Math.round(region.s1 / STEP);

  while (slot < last) {
    const width = r.int(2, 5);
    const lit = [];
    let floors = r.int(2, 6);

    for (let i = slot; i < Math.min(last, slot + width); i++) {
      const note = bySlot.get(i);
      if (!note) continue;
      const floor = Math.round(((note.midi - LOWEST) * SLOPE.city) / FLOOR);
      floors = Math.max(floors, floor + r.int(1, 3));
      lit.push({ ...note, kind: "window", height: floor * FLOOR + 1.7 });
    }

    // 窓が建物の端に掛からないよう、左右へ半スロットずつ広げる。
    world.buildings.push({
      s0: (slot - 0.5) * STEP + 0.4,
      s1: (slot + width - 0.5) * STEP - 0.4,
      floors,
      seed: r.int(1, 1e6),
      shop: r.chance(0.22),
      tank: r.chance(0.35),
      sign: r.chance(0.2) ? r.pick(["喫茶", "質", "旅館", "薬", "歯科", "麻雀", "写真"]) : null,
    });
    world.lights.mid.push(...lit);
    slot += width;
  }
}

function buildHillside(world, region, notes, r) {
  const slope = SLOPE[region.kind];
  const rocky = region.kind === "mountain";
  const base = (note) => (note.midi - LOWEST) * slope + (rocky ? 2 : 0.4);

  for (const note of notes) {
    world.houses.push({ s: note.s, base: base(note), width: r.range(7, 9.5), seed: r.int(1, 1e6), lit: true });
    world.lights.mid.push({ ...note, kind: "window", height: base(note) + 1.8 });
  }

  // 地面は灯りの足元を結ぶ。坂の形がそのまま旋律の形になる。
  world.ridge.push([region.s0, rocky ? 4 : 0]);
  for (const note of notes) {
    if (note.s > region.s0 && note.s < region.s1) world.ridge.push([note.s, base(note)]);
  }
  world.ridge.push([region.s1, rocky ? 4 : 0]);

  const taken = new Set(notes.map((note) => Math.round(note.s / STEP)));
  const first = Math.round(region.s0 / STEP) + 1;
  const houses = { suburb: 0.42, paddies: 0.05, mountain: 0, snowfield: 0.02 }[region.kind];
  const trees = { suburb: 0.24, paddies: 0.08, mountain: 0.95, snowfield: 0.16 }[region.kind];

  for (let slot = first; slot < Math.round(region.s1 / STEP); slot++) {
    if (taken.has(slot)) continue;
    const s = slot * STEP + r.range(-1.6, 1.6);

    if (r.chance(houses)) {
      world.houses.push({ s, base: null, width: r.range(6, 9), seed: r.int(1, 1e6), lit: false });
    } else if (r.chance(trees)) {
      const conifer = rocky || region.kind === "snowfield" || r.chance(0.2);
      world.trees.mid.push({ s, height: conifer ? r.range(7, 15) : r.range(4, 7), conifer });
    }
  }
}

function buildFactory(world, region, notes, r) {
  for (const note of notes) {
    const height = 5 + (note.midi - LOWEST) * SLOPE.factory;
    const kind = height > 24 ? r.pick(["chimney", "tower"]) : r.pick(["tank", "tower", "crane"]);
    world.works.push({ s: note.s, height, kind, seed: r.int(1, 1e6) });
    world.lights.mid.push({ ...note, midi: note.midi - 12, kind: height > 24 ? "beacon" : "lamp", height });
  }
  for (let s = region.s0 + 10; s < region.s1; s += r.range(14, 30)) {
    world.works.push({ s, height: r.range(6, 12), kind: "shed", seed: r.int(1, 1e6) });
  }
}

function buildSea(world, region, notes, r) {
  for (const note of notes) world.lights.far.push({ ...note, kind: "boat", height: (note.midi - HIGHEST) * 0.24 });
  if (region.bars > 9) {
    world.lighthouses.push({ s: region.s0 + BAR * r.range(0.45, 0.6) * region.bars, seed: r.random() });
  }
}

function addDistantLights(world, region, notes, harmony, r, awakeAt) {
  const density = { city: 0.2, suburb: 0.12, factory: 0.08, paddies: 0.07, mountain: 0.02, snowfield: 0.03, bridge: 0.3 }[region.kind] ?? 0;
  const taken = new Set(notes.map((note) => note.s));

  for (let bar = 0; bar < region.bars; bar++) {
    const chord = chordAt(harmony, region.firstBar + bar);
    for (let step = 0; step < 16; step += 2) {
      const s = region.s0 + bar * BAR + step * STEP;
      if (taken.has(s) || !r.chance(density * awakeAt(s))) continue;

      const midi = nearest([72, 84].flatMap((octave) => chord.pitches.map((pitch) => octave + pitch)), r.int(74, 94));
      world.lights.far.push({ s, midi, accent: 0.5, kind: "distant", height: 2 + (midi - 72) * 0.75 });
    }
  }
}

function addStreetLamps(world, region, harmony, r) {
  const spacing = { city: 8, suburb: 16, factory: 16, paddies: 32, snowfield: 48 }[region.kind];
  if (!spacing) return;

  for (let step = spacing / 2; step < region.bars * 16; step += spacing) {
    const s = region.s0 + step * STEP;
    const chord = chordAt(harmony, region.firstBar + Math.floor(step / 16));
    const midi = 48 + ((r.pick([chord.bass, chord.pitches[1]]) - 48 + 120) % 12);
    world.lights.near.push({ s, midi, accent: 0.6, kind: "street", height: 6.2 });
  }
}

function addNearTrees(world, region, r) {
  const density = { suburb: 0.1, paddies: 0.03, mountain: 0.55, snowfield: 0.1, city: 0.05 }[region.kind] ?? 0;
  for (let s = region.s0 + 20; s < region.s1 - 20; s += 5) {
    if (!r.chance(density)) continue;
    const conifer = region.kind === "mountain" || region.kind === "snowfield";
    world.trees.near.push({ s: s + r.range(-2, 2), height: conifer ? r.range(5, 11) : r.range(2, 4), conifer });
  }
}

/* ---------------------------------------------------------------- 旅程 */

function planLegs(r) {
  const vary = (bars) => bars + r.pick([-1, 0, 0, 1]);

  return [
    [["city", 13], ["suburb", vary(9)]],
    [["factory", vary(9)], ["bridge", 3], ["suburb", vary(9)]],
    [["sea", vary(14)], ["tunnel", 3], r.pick([["suburb", 6], ["paddies", 6]])],
    [["paddies", vary(11)], ["mountain", vary(9)]],
    [["tunnel", 4], ["mountain", vary(7)], ["snowfield", vary(9)]],
    r.pick([
      [["snowfield", 6], ["sea", vary(13)], ["bridge", 3]],
      [["suburb", 6], ["sea", vary(14)], ["bridge", 3]],
    ]),
    [["tunnel", 4], [r.pick(["snowfield", "mountain"]), 5], ["suburb", 6], ["sea", 8]],
  ];
}

function createWorld(seed) {
  const r = createRandom(seed * 7919 + 17);

  const stations = [
    ...r.take(STATIONS.evening, 3),
    ...r.take(STATIONS.midnight, 2),
    ...r.take(STATIONS.late, 2),
    STATIONS.last,
  ].map((station) => ({ ...station, seed: r.int(1, 1e6) }));

  const world = {
    seed,
    stations,
    regions: [],
    lights: { far: [], mid: [], near: [] },
    trees: { mid: [], near: [] },
    buildings: [],
    houses: [],
    works: [],
    lighthouses: [],
    crossings: [],
    ridge: [],
    chords: [],
    thoughts: [],
  };

  let bar = 0;
  planLegs(r).forEach((plan, leg) => {
    stations[leg].s = bar * BAR;
    for (const [kind, bars] of plan) {
      world.regions.push({ kind, leg, bars, firstBar: bar, s0: bar * BAR, s1: (bar + bars) * BAR });
      bar += bars;
    }
  });
  stations[stations.length - 1].s = bar * BAR;
  world.length = bar * BAR;

  /** 駅を整数とする通し位置。天気と時刻はこの値で決まる。 */
  world.clock = (s) => {
    const next = stations.findIndex((station) => station.s > s);
    if (next < 1) return next === 0 ? 0 : stations.length - 1;
    const from = stations[next - 1];
    return next - 1 + (s - from.s) / (stations[next].s - from.s);
  };

  const awakeAt = (s) => follow(WEATHER.awake, world.clock(s));

  for (const region of world.regions) {
    const harmony = HARMONY[region.leg];
    const notes = composeMelody(region, harmony, r, awakeAt);

    if (region.kind === "city") buildCity(world, region, notes, r);
    else if (region.kind === "factory") buildFactory(world, region, notes, r);
    else if (region.kind === "sea") buildSea(world, region, notes, r);
    else if (region.kind === "bridge") buildSea(world, region, notes, r);
    else if (region.kind !== "tunnel") buildHillside(world, region, notes, r);

    addDistantLights(world, region, notes, harmony, r, awakeAt);
    addStreetLamps(world, region, harmony, r);
    addNearTrees(world, region, r);

    for (let i = 0; i < region.bars; i++) {
      world.chords.push({ s: region.s0 + i * BAR, ...chordAt(harmony, region.firstBar + i) });
    }

    if ((region.kind === "suburb" || region.kind === "paddies") && region.bars > 7) {
      world.crossings.push({ s: region.s0 + BAR * Math.floor(region.bars * 0.55) + STEP * 6 });
    }

    const dawn = follow(WEATHER.dawn, world.clock(region.s0)) > 0.15;
    const line = r.pick(dawn && region.kind !== "tunnel" ? DAWN_THOUGHTS : THOUGHTS[region.kind]);
    const said = world.thoughts.some((thought) => thought.line === line);
    if (!said) world.thoughts.push({ s: region.s0 + Math.min(region.bars * 0.45, 5) * BAR, line });
  }

  // 始発駅より手前と終点の先は、鳴らない風景だけを続ける。
  const margin = BAR * 3;
  buildCity(world, { s0: -margin, s1: 0 }, [], r);
  world.regions[0].s0 -= margin;
  world.regions[world.regions.length - 1].s1 += margin;

  // 種明かしは乗ってすぐに1度だけ。
  world.thoughts.unshift({ s: 60, line: "窓の灯りがまんなかを通ると、音が鳴る。" });

  const byDistance = (a, b) => a.s - b.s;
  for (const list of [...Object.values(world.lights), ...Object.values(world.trees), world.houses, world.works, world.thoughts]) {
    list.sort(byDistance);
  }
  world.ridge.sort((a, b) => a[0] - b[0]);

  world.regionAt = (s) => world.regions.find((region) => s < region.s1) ?? world.regions[world.regions.length - 1];

  world.weatherAt = (s) => {
    const clock = world.clock(s);
    const weather = { clock };
    for (const [name, keys] of Object.entries(WEATHER)) weather[name] = follow(keys, clock);
    return weather;
  };

  return world;
}

/** s で並んだ list から、[from, to] に入る範囲の先頭と末尾の次を返す。 */
function slice(list, from, to) {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle].s < from) low = middle + 1;
    else high = middle;
  }
  let end = low;
  while (end < list.length && list[end].s <= to) end++;
  return [low, end];
}

if (typeof module !== "undefined") module.exports = { createWorld, slice, STEP, BAR, JOINT, LOWEST, HIGHEST };
