# 夜行

夜汽車の窓辺に座り、朝まで揺られる音の作品。片道は約16分。

流れていく灯りが窓の中央を通ると、音が1つ鳴る。先に旋律を作り、その高さに合わせて家やビルを建てるので、街の形がそのまま楽譜になる。

## 開き方

[index.html](index.html) をブラウザで直接開く。インストールもサーバーもいらない。フォントの読み込みだけネット接続を使い、つながらなければ手元のフォントで表示する。

- 券番（4桁）が同じなら、同じ街と同じ曲になる
- 曇った窓は指で拭ける。「息をかける」でまた曇る
- 「うたた寝」で次の駅の手前まで進む
- 別のタブを見ている間も走り続ける

テスト: `node world.test.cjs`

## 構成

| ファイル | 役割 |
| --- | --- |
| [world.js](world.js) | 券番から旅程・旋律・街・天気を作る |
| [scene.js](scene.js) | 窓の外の風景（Canvas 2D） |
| [glass.js](glass.js) | 曇り・水滴・車内の映り込み（WebGL2） |
| [sound.js](sound.js) | 素材を旋律の高さと列車の速さに合わせて鳴らす（Web Audio） |
| [samples.js](samples.js) | 音の素材（MP3、約2.3MB）。`sfx/make.py` が作る |
| [sfx/catalog.json](sfx/catalog.json) | 素材20種の指示文、シード、切り出し位置、音の高さ |
| [main.js](main.js) | 列車の走行と操作 |

位置はすべて線路上の距離（m）で持つ。灯りはレールの継ぎ目25mを4等分した位置だけに置くため、車輪の音と旋律の拍がずれない。

## 音を作り直す

素材は [audio-studio-mcp](https://github.com/kanaworksai-hue/audio-studio-mcp)（Stable Audio 3 `sm-sfx`）を使い、手元の GPU で作った。旋律と和音は生成していない。`world.js` が決めた高さに、1打ずつの素材を再生速度で合わせている。

事前に `audio-studio-mcp setup --model sm-sfx` でモデルの重みを取得し、`ffmpeg` を用意したうえで `sfx/catalog.json` を直し、リポジトリの直下で次を実行する（約1分で `samples.js` ができる）。

```bash
uv run -q sfx/make.py
```

NixOS で GPU ライブラリを認識させる場合は、`LD_LIBRARY_PATH="/run/opengl-driver/lib:${NIX_LD_LIBRARY_PATH:-}" uv run -q sfx/make.py` とする。

- 同じ GPU なら同じ中身ができる（2026-12-25 に2回作って確認）
- `midi` は素材の実際の高さ。シードや指示文を変えたら測り直さないと、曲の音程がずれる
- カリンバと弦の合奏は2音以上が混ざり、使えなかった。「単独の1打」と楽器名を書くと、1音だけの素材が出やすい
