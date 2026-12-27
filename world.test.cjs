"use strict";

// 実行: node world.test.cjs
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { createWorld, slice, STEP, BAR } = require("./world.js");
const SAMPLES = new Function(`${readFileSync(`${__dirname}/samples.js`, "utf8")}; return SAMPLES;`)();

const seeds = Array.from({ length: 200 }, (_, i) => i * 53);

test("同じ券番なら、同じ旅になる", () => {
  assert.equal(JSON.stringify(createWorld(1224)), JSON.stringify(createWorld(1224)));
  assert.notEqual(JSON.stringify(createWorld(1224)), JSON.stringify(createWorld(1225)));
});

test("すべての灯りが拍の上で鳴る", () => {
  for (const seed of seeds) {
    const { lights } = createWorld(seed);
    for (const light of Object.values(lights).flat()) {
      assert.equal(light.s % STEP, 0);
      assert.ok(light.midi >= 36 && light.midi <= 100, `midi ${light.midi}`);
    }
  }
});

test("どの灯りにも、高さの分かる音の素材がある", () => {
  for (const seed of seeds) {
    for (const { kind } of Object.values(createWorld(seed).lights).flat()) {
      assert.equal(typeof SAMPLES[kind]?.midi, "number", kind);
    }
  }
});

test("同じ地区では、高い音の灯りほど高い場所にある", () => {
  for (const seed of seeds) {
    const world = createWorld(seed);
    for (const region of world.regions.filter(({ kind }) => kind === "suburb" || kind === "mountain")) {
      const [from, to] = slice(world.lights.mid, region.s0, region.s1 - 1);
      const lights = world.lights.mid.slice(from, to).sort((a, b) => a.midi - b.midi);
      for (let i = 1; i < lights.length; i++) assert.ok(lights[i].height >= lights[i - 1].height);
    }
  }
});

test("8駅を重複なく通り、終点は朝になる", () => {
  for (const seed of seeds) {
    const world = createWorld(seed);
    const names = world.stations.map(({ name }) => name);

    assert.equal(new Set(names).size, 8);
    assert.equal(names[7], "朝");
    assert.equal(world.stations[7].s, world.length);
    assert.ok(world.stations.every(({ s }) => s % BAR === 0));
    assert.equal(world.weatherAt(world.length).dawn, 1);
  }
});
