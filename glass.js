"use strict";

/*
 * 窓ガラス。曇り・水滴・車内の映り込みを、風景の手前に重ねる。
 *
 * 曇りは CPU 側の格子で持ち、指で拭くとその格子が晴れる。水滴は法線を色で描いた画像にして、
 * シェーダーで風景を屈折させる。
 */
const FOG_WIDTH = 480;

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 uv;
void main() {
  uv = vec2(corner.x, 1.0 - corner.y);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform sampler2D scene, water, fog, room;
uniform float mirror, aspect, time, exposure;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

// 明るい点ほど重く数えると、ぼけた灯りが丸い玉になる。
vec3 blurred(vec2 p, float radius) {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  // 点の間隔に合う粗さの縮小画像を読み、少ない点数でも玉に隙間を作らない。
  float level = log2(max(1.0, radius * float(textureSize(scene, 0).x) * 0.44)) + 0.7;
  for (int i = 0; i < 24; i++) {
    float angle = float(i) * 2.399963;
    float reach = sqrt((float(i) + 0.5) / 24.0) * radius;
    vec3 c = textureLod(scene, p + vec2(cos(angle), sin(angle) * aspect) * reach, level).rgb;
    float weight = 1.0 + 9.0 * pow(max(c.r, max(c.g, c.b)), 2.0);
    sum += c * weight;
    total += weight;
  }
  return sum / total;
}

void main() {
  vec4 drop = texture(water, uv);
  vec2 normal = (drop.rg - 0.5) * 2.0;
  float wet = smoothstep(0.25, 0.75, drop.b);

  vec3 clear = texture(scene, uv).rgb;
  float mist = texture(fog, uv).r;
  if (mist > 0.004) {
    vec3 soft = blurred(uv, 0.006 + mist * 0.03);
    // 濃い曇りほど、車内と外の明かりを受けて白く見える。
    float daylight = dot(soft, vec3(0.33));
    vec3 cloudy = soft * (1.0 - 0.45 * daylight) * 0.8 + vec3(0.42 * daylight * daylight) * mist + vec3(0.052, 0.058, 0.068) + vec3(0.17, 0.185, 0.2) * mist * mist;
    clear = mix(clear, cloudy, smoothstep(0.0, 1.0, mist));
  }

  if (wet > 0.0) {
    // 水滴の中では、風景が上下左右とも逆さに映る。
    vec3 bent = textureLod(scene, uv - normal * vec2(0.085, 0.085 * aspect), 1.0).rgb;
    float rim = dot(normal, normal);
    bent = bent * (1.5 - 0.75 * rim) + vec3(0.03, 0.035, 0.05) * (1.0 - rim);
    bent += 0.22 * pow(max(0.0, dot(normal, normalize(vec2(-0.5, -0.75)))), 5.0);
    clear = mix(clear, bent, wet);
  }

  vec3 inside = texture(room, uv).rgb;
  clear += inside * mirror * (1.0 - 0.5 * wet);

  vec2 edge = uv - 0.5;
  clear *= exposure - 0.5 * pow(dot(edge, edge) * 1.7, 1.5);
  clear += (hash(uv * 917.0 + fract(time)) - 0.5) / 160.0;
  color = vec4(clear, 1.0);
}`;

/** 明滅のない車内。トンネルに入ると、窓が鏡になってこれが見える。 */
function drawRoom(canvas) {
  const ctx = canvas.getContext("2d");
  const W = (canvas.width = 1024);
  const H = (canvas.height = 576);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);

  const wall = ctx.createLinearGradient(0, 0, 0, H);
  wall.addColorStop(0, "#6f6656");
  wall.addColorStop(0.5, "#4a4437");
  wall.addColorStop(1, "#1d1a16");
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, W, H);

  // 向かい側の窓。外は暗い。
  for (const x of [120, 640]) {
    ctx.fillStyle = "#26282b";
    ctx.fillRect(x - 10, 150, 284, 206);
    ctx.fillStyle = "#07090d";
    ctx.fillRect(x, 160, 264, 186);
  }

  ctx.fillStyle = "#8a8372";
  ctx.fillRect(0, 96, W, 7);
  ctx.strokeStyle = "rgba(150,140,120,0.5)";
  ctx.lineWidth = 2;
  for (let x = 0; x < W; x += 15) {
    ctx.beginPath();
    ctx.moveTo(x, 98);
    ctx.lineTo(x + 22, 122);
    ctx.stroke();
  }
  ctx.fillStyle = "#6b4a30";
  ctx.fillRect(700, 58, 96, 40);

  // 座席の背。だれも座っていない。
  for (const x of [-60, 232, 524, 816]) {
    ctx.fillStyle = "#1f4a3c";
    ctx.beginPath();
    ctx.roundRect(x, 330, 250, 300, [34, 34, 0, 0]);
    ctx.fill();
    ctx.fillStyle = "#c9c1ab";
    ctx.beginPath();
    ctx.roundRect(x + 52, 330, 146, 54, [22, 22, 8, 8]);
    ctx.fill();
  }

  const lamp = ctx.createLinearGradient(0, 0, 0, 90);
  lamp.addColorStop(0, "rgba(255,240,206,0)");
  lamp.addColorStop(0.35, "rgba(255,240,206,0.95)");
  lamp.addColorStop(1, "rgba(255,240,206,0)");
  ctx.fillStyle = lamp;
  for (const x of [60, 560]) ctx.fillRect(x, 10, 380, 60);
  return canvas;
}

function dropSprite() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / 32 - 1;
      const ny = (y + 0.5) / 32 - 1;
      const reach = Math.hypot(nx, ny);
      const i = (y * size + x) * 4;
      image.data[i] = 127.5 + clamp(nx, -1, 1) * 127;
      image.data[i + 1] = 127.5 + clamp(ny, -1, 1) * 127;
      image.data[i + 2] = 255;
      image.data[i + 3] = 255 * clamp((1 - reach) * 9, 0, 1);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function createGlass(canvas, sceneCanvas) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl) return null;

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

  const uniform = (name) => gl.getUniformLocation(program, name);
  const uniforms = { mirror: uniform("mirror"), aspect: uniform("aspect"), time: uniform("time"), exposure: uniform("exposure") };

  const textures = ["scene", "water", "fog", "room"].map((name, unit) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const filter = name === "scene" ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(uniform(name), unit);
    return texture;
  });
  const [SCENE, WATER, FOG, ROOM] = textures.keys();
  const upload = (unit, source) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
  };
  upload(ROOM, drawRoom(document.createElement("canvas")));

  const waterCanvas = document.createElement("canvas");
  const wctx = waterCanvas.getContext("2d", { alpha: false });
  const sprite = dropSprite();

  let aspect = 16 / 9;
  let rows = 270;
  let fog = new Float32Array(FOG_WIDTH * rows);
  let settle = new Float32Array(FOG_WIDTH * rows);
  let bytes = new Uint8Array(FOG_WIDTH * rows);

  let beads = [];
  let runners = [];
  const breaths = [];

  const patches = (x, y) => lerp(noise(x, 80 + Math.floor(y)), noise(x, 81 + Math.floor(y)), smooth(y - Math.floor(y)));

  /** 何もしないときに曇りが落ち着く形。冷える下側と四隅から曇る。 */
  function shapeFog() {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < FOG_WIDTH; x++) {
        const u = x / FOG_WIDTH - 0.5;
        const v = y / rows;
        const cold = 0.3 + 1.15 * v ** 2.6 + 2.1 * Math.abs(u) ** 3 * 2;
        const patch = 0.8 + 0.4 * patches(x / 44, y / 30);
        settle[y * FOG_WIDTH + x] = cold * patch;
      }
    }
  }

  function brush(px, py, radius, change) {
    const cx = px * FOG_WIDTH;
    const cy = py * rows;
    const r = radius * FOG_WIDTH;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(rows - 1, cy + r); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(FOG_WIDTH - 1, cx + r); x++) {
        const reach = Math.hypot(x - cx, y - cy) / r;
        if (reach < 1) fog[y * FOG_WIDTH + x] = change(fog[y * FOG_WIDTH + x], reach);
      }
    }
  }

  const wipeAt = (x, y, radius) => brush(x, y, radius, (now, reach) => now * smooth(clamp((reach - 0.62) / 0.38, 0, 1)));

  function addRunner(x, y, size) {
    if (runners.length < 46) runners.push({ x, y, size, pause: 0, trail: 0 });
  }

  /** 水滴の位置は、窓の幅を1とする座標で持つ。 */
  function stepWater(dt, { rain, snow, wind, indoors }) {
    const height = 1 / aspect;
    const falling = indoors ? 0 : rain;

    const arriving = falling * 95 * dt + (indoors ? 0 : snow * 3 * dt);
    for (let i = Math.random() < arriving % 1 ? Math.ceil(arriving) : Math.floor(arriving); i > 0; i--) {
      beads.push({ x: Math.random(), y: Math.random() * height, size: 0.0013 + Math.random() ** 3 * 0.0056, age: 0 });
    }
    if (Math.random() < falling * 5 * dt) addRunner(0.1 + Math.random(), Math.random() * height * 0.5, 0.0036 + Math.random() * 0.0034);

    const life = falling > 0.1 ? 26 : 34;
    beads = beads.filter((bead) => (bead.age += dt) < life);
    if (beads.length > 620) beads.splice(0, beads.length - 620);

    for (const drop of runners) {
      if ((drop.pause -= dt) > 0) continue;
      if (Math.random() < dt * 0.9) drop.pause = Math.random() * 0.5;

      const speed = (0.05 + drop.size * 26) * (0.6 + 0.4 * Math.sin(drop.y * 60 + drop.size * 900));
      drop.y += speed * dt;
      drop.x += (-wind * 0.011 * (0.7 + drop.size * 40) + Math.sin(drop.y * 90) * 0.01) * dt;
      wipeAt(drop.x, drop.y * aspect, drop.size * 1.35);

      drop.trail -= speed * dt;
      if (drop.trail < 0) {
        beads.push({ x: drop.x + (Math.random() - 0.5) * 0.002, y: drop.y - drop.size, size: drop.size * (0.16 + Math.random() * 0.24), age: 0 });
        drop.trail = 0.008 + Math.random() * 0.02;
        drop.size *= 0.985;
      }
      for (const bead of beads) {
        if (bead.age > 0.8 && Math.hypot(bead.x - drop.x, bead.y - drop.y) < drop.size + bead.size) {
          drop.size = Math.min(0.0095, Math.sqrt(drop.size ** 2 + bead.size ** 2 * 0.6));
          bead.age = 1e9;
        }
      }
    }
    runners = runners.filter((drop) => drop.y < height + 0.02 && drop.x > -0.02 && drop.size > 0.0016);
  }

  function paintWater() {
    const w = waterCanvas.width;
    wctx.fillStyle = "rgb(127,127,0)";
    wctx.fillRect(0, 0, w, waterCanvas.height);
    for (const bead of beads) {
      const r = bead.size * w * clamp(3 - bead.age / 12, 0.4, 1);
      wctx.drawImage(sprite, bead.x * w - r, bead.y * w - r, r * 2, r * 2.1);
    }
    for (const drop of runners) {
      const r = drop.size * w;
      wctx.drawImage(sprite, drop.x * w - r, drop.y * w - r * 1.5, r * 2, r * 2.7);
    }
  }

  function stepFog(dt, mist) {
    for (const breath of breaths) {
      breath.age += dt;
      const grown = smooth(clamp(breath.age / 0.9, 0, 1));
      brush(breath.x, breath.y, 0.05 + 0.13 * grown, (now, reach) => Math.max(now, 0.97 * grown * (1 - reach ** 2.4)));
    }
    while (breaths.length && breaths[0].age > 0.95) breaths.shift();

    // 曇るのは遅く、息が消えるのは少し速い。拭いた跡は1分ほど残る。
    const gather = 1 - Math.exp(-dt / 42);
    const vanish = 1 - Math.exp(-dt / 20);
    for (let i = 0; i < fog.length; i++) {
      const goal = settle[i] * mist;
      fog[i] += (goal - fog[i]) * (goal > fog[i] ? gather : vanish);
      bytes[i] = fog[i] > 1 ? 255 : fog[i] * 255;
    }
    gl.activeTexture(gl.TEXTURE0 + FOG);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, FOG_WIDTH, rows, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  return {
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      waterCanvas.width = Math.min(width, 1280);
      waterCanvas.height = Math.round((waterCanvas.width * height) / width);

      aspect = width / height;
      rows = Math.round(FOG_WIDTH / aspect);
      fog = new Float32Array(FOG_WIDTH * rows);
      settle = new Float32Array(FOG_WIDTH * rows);
      bytes = new Uint8Array(FOG_WIDTH * rows);
      shapeFog();
    },

    /** 点 a から b まで、指の幅で拭く。座標は窓の左上を0、右下を1とする。 */
    wipe(a, b) {
      const steps = Math.ceil((Math.hypot(b.x - a.x, (b.y - a.y) / aspect) / 0.004) || 1);
      for (let i = 0; i <= steps; i++) wipeAt(lerp(a.x, b.x, i / steps), lerp(a.y, b.y, i / steps), Math.max(0.0125, 9 / canvas.clientWidth));
      if (Math.random() < 0.035) addRunner(b.x, b.y / aspect + 0.012, 0.0028);
    },

    breathe(x, y) {
      breaths.push({ x, y, age: 0 });
    },

    /** 窓全体を曇らせ、そこへ指で書いたような文字を残す。 */
    async write(text, { size, y, density }) {
      const font = `${size * FOG_WIDTH}px "Yomogi", "Hiragino Maru Gothic ProN", cursive`;
      await document.fonts.load(font, text).catch(() => {});
      const paper = document.createElement("canvas");
      paper.width = FOG_WIDTH;
      paper.height = rows;
      const ctx = paper.getContext("2d", { willReadFrequently: true });
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = size * FOG_WIDTH * 0.055;
      ctx.lineJoin = "round";
      ctx.strokeText(text, FOG_WIDTH / 2, rows * y);
      ctx.fillText(text, FOG_WIDTH / 2, rows * y);

      const { data } = ctx.getImageData(0, 0, FOG_WIDTH, rows);
      for (let i = 0; i < fog.length; i++) {
        const cloudy = Math.max(fog[i], density * (0.72 + 0.28 * Math.min(1, settle[i])));
        fog[i] = cloudy * (1 - data[i * 4 + 3] / 255);
      }
    },

    render(dt, time, { mist, mirror, exposure, ...air }) {
      stepWater(dt, air);
      paintWater();
      stepFog(dt, mist);

      upload(SCENE, sceneCanvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      upload(WATER, waterCanvas);
      gl.uniform1f(uniforms.mirror, mirror);
      gl.uniform1f(uniforms.aspect, aspect);
      gl.uniform1f(uniforms.time, time);
      gl.uniform1f(uniforms.exposure, exposure);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}
