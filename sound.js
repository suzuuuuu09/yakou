"use strict";

/* 音。samples.js の素材を、旋律の高さと列車の速さに合わせて鳴らす。残響だけは計算で作る。 */

/** 音が立ち上がる秒。MP3 の頭の無音は長さがブラウザごとに違い、低く鳴らすほど延びて拍から遅れる。 */
function findOnset(buffer) {
  const wave = buffer.getChannelData(0);
  const peak = wave.reduce((loudest, value) => Math.max(loudest, Math.abs(value)), 0);
  const first = wave.findIndex((value) => Math.abs(value) > peak * 0.1);
  return Math.max(0, first / buffer.sampleRate - 0.003);
}

/** 素材を展開する。乗る操作より前に始められるよう、再生用の AudioContext は使わない。 */
async function loadSamples() {
  const decoder = new OfflineAudioContext(1, 1, 44100);
  const decode = async ([name, { midi, loop, mp3 }]) => {
    const bytes = Uint8Array.from(atob(mp3), (letter) => letter.charCodeAt(0));
    const buffer = await decoder.decodeAudioData(bytes.buffer);
    return [name, { midi, loop, buffer, onset: findOnset(buffer) }];
  };
  return Object.fromEntries(await Promise.all(Object.entries(SAMPLES).map(decode)));
}

function hallImpulse(context, seconds) {
  const length = context.sampleRate * seconds;
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let dull = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // 残響は後ろほど高い音から消える。
      dull += (Math.random() * 2 - 1 - dull) * lerp(0.6, 0.08, t);
      data[i] = dull * (1 - t) ** 2.6;
    }
  }
  return buffer;
}

/** context を外から渡せるので、OfflineAudioContext でも同じ音を作れる。 */
function createSound(context, samples) {
  const node = (type, settings = {}) => {
    const made = context[`create${type}`]();
    for (const [name, value] of Object.entries(settings)) {
      if (made[name] instanceof AudioParam) made[name].value = value;
      else made[name] = value;
    }
    return made;
  };
  const chain = (...nodes) => {
    nodes.reduce((from, to) => (from.connect(to), to));
    return nodes[0];
  };

  const master = node("Gain", { gain: 0 });
  const limiter = node("DynamicsCompressor", { threshold: -14, ratio: 5, attack: 0.004, release: 0.22 });
  chain(master, limiter, context.destination);

  // 音楽は窓の外で鳴っている。トンネルに入ると壁の向こうへ遠ざかる。
  const outside = node("BiquadFilter", { type: "lowpass", frequency: 16000, Q: 0.3 });
  const music = node("Gain", { gain: 0.9 });
  const echo = node("Gain", { gain: 0.55 });
  const hall = node("Convolver", { buffer: hallImpulse(context, 3.4) });
  chain(music, outside, master);
  chain(echo, hall, outside);

  const padLevel = node("Gain", { gain: 0 });
  const padFilter = node("BiquadFilter", { type: "lowpass", frequency: 900, Q: 0.4 });
  chain(padFilter, padLevel, music);
  chain(padLevel, echo);

  /** 素材を midi の高さで鳴らすための再生速度。 */
  const rateFor = (name, midi) => 2 ** ((midi - samples[name].midi) / 12);

  function strike(target, name, { start, level, rate = 1 }) {
    const { buffer, onset } = samples[name];
    const source = node("BufferSource", { buffer, playbackRate: rate });
    chain(source, node("Gain", { gain: level }), target);
    source.start(start, onset);
  }

  function sustain(target, name, { start = 0, rate = 1 } = {}) {
    const { buffer, loop } = samples[name];
    const loopStart = 0.1;
    const source = node("BufferSource", { buffer, playbackRate: rate, loop: true, loopStart, loopEnd: loopStart + loop });
    source.connect(target);
    // 同じ素材を重ねても波が揃わないよう、別々の場所から始める。
    source.start(start, loopStart + Math.random() * loop);
    return source;
  }

  const ambience = (...names) => {
    const level = node("Gain", { gain: 0 });
    // 聞こえないほど低い揺れは、音量の上限だけを使うので切る。
    chain(level, node("BiquadFilter", { type: "highpass", frequency: 45 }), master);
    return { level: level.gain, sources: names.map((name) => sustain(level, name)) };
  };
  const running = ambience("running");
  const tunnelRoar = ambience("tunnel");
  const girder = ambience("bridge");
  const rainfall = ambience("rain", "drops");
  const idle = ambience("idle");

  const ease = (param, value, seconds) => param.setTargetAtTime(value, context.currentTime, seconds);

  const LIGHTS = {
    window: { level: 0.3, send: 0.5 },
    distant: { level: 0.24, send: 1 },
    boat: { level: 0.17, send: 1 },
    street: { level: 0.3, send: 0.25 },
    beacon: { level: 0.32, send: 0.7 },
    lamp: { level: 0.3, send: 0.5 },
  };

  let ringingPad = null;

  return {
    context,

    setMuted(muted) {
      ease(master.gain, muted ? 0 : 0.95, 0.25);
    },

    ring({ kind, midi, accent }, delay) {
      const { level, send } = LIGHTS[kind];
      const start = context.currentTime + delay;
      const pan = node("StereoPanner");
      // 灯りは鳴ったあと、進行方向の後ろへ流れていく。
      pan.pan.setValueAtTime(0, start);
      pan.pan.linearRampToValueAtTime(-0.75, start + 2.4);
      pan.connect(music);
      chain(pan, node("Gain", { gain: send }), echo);

      strike(pan, kind, { start, rate: rateFor(kind, midi), level: level * accent * clamp(1.25 - (midi - 60) / 70, 0.5, 1.2) });
    },

    chord({ bass, pad }, delay) {
      const start = context.currentTime + delay;
      ringingPad?.forEach(({ gain, sources }) => {
        gain.gain.setTargetAtTime(0, start, 0.9);
        sources.forEach((source) => source.stop(start + 6));
      });

      const hold = (name, midi, level, detunes) => {
        const gain = node("Gain", { gain: 0 });
        gain.gain.setTargetAtTime(level, start, 0.9);
        gain.connect(padFilter);
        return { gain, sources: detunes.map((cents) => sustain(gain, name, { start, rate: rateFor(name, midi + cents / 100) })) };
      };
      ringingPad = [...pad.map((midi) => hold("organ", midi, 0.025, [-7, 6])), hold("cello", bass, 0.1, [0]), hold("cello", bass + 12, 0.03, [3])];
    },

    clack(strength, delay, onBridge) {
      const start = context.currentTime + delay;
      // 同じ素材の連打に聞こえないよう、1回ごとに少しだけ高さを変える。
      const rate = lerp(0.95, 1.05, Math.random());
      strike(master, onBridge ? "clank" : "clack", { start, rate, level: 0.24 * strength });
    },

    /** ドアの開く音。 */
    chime() {
      const start = context.currentTime + 0.5;
      [[76, 0], [72, 0.42], [76, 1.1], [72, 1.52]].forEach(([midi, at]) => {
        const rate = rateFor("chime", midi);
        strike(master, "chime", { start: start + at, rate, level: 0.07 });
        strike(echo, "chime", { start: start + at, rate, level: 0.035 });
      });
    },

    /** 発車メロディ。次の区間の和音を先取りする。 */
    departure(chords) {
      const speaker = node("BiquadFilter", { type: "bandpass", frequency: 1500, Q: 0.7 });
      speaker.connect(master);
      speaker.connect(echo);
      const start = context.currentTime + 0.05;
      const melody = chords.slice(0, 4).flatMap(({ pad }) => [pad[0], pad[2], pad[3], pad[1] + 12]);
      melody.forEach((midi, i) => {
        strike(speaker, "musicbox", { start: start + i * 0.19, rate: rateFor("musicbox", midi + 12), level: 0.5 });
      });
    },

    /** 踏切の鐘。approach は +1 で近づき、−1 で遠ざかる。 */
    crossing(distance, approach) {
      const level = 0.2 / (1 + (distance / 34) ** 2);
      strike(master, "crossing", { start: context.currentTime + 0.01, level, rate: 0.7 * (1 + 0.055 * approach) });
    },

    breath() {
      strike(master, "breath", { start: context.currentTime, level: 0.16 });
    },

    update({ speed, tunnel, bridge, rain, dawn }) {
      ease(running.level, 0.3 * speed ** 1.3 * (1 - tunnel * 0.4), 0.2);
      for (const source of running.sources) ease(source.playbackRate, lerp(0.6, 1, speed), 0.2);
      ease(tunnelRoar.level, 0.2 * tunnel * speed, 0.2);
      ease(girder.level, 0.16 * bridge * speed, 0.12);
      ease(rainfall.level, 0.05 * rain * (1 - tunnel), 0.4);
      ease(idle.level, 0.05 * (1 - clamp(speed * 3, 0, 1)), 0.5);
      ease(outside.frequency, lerp(16000, 620, tunnel), 0.3);
      ease(padLevel.gain, clamp(speed * 1.5, 0, 1) * 0.95, 0.9);
      ease(padFilter.frequency, 620 + 700 * dawn + 260 * speed, 0.8);
    },
  };
}
