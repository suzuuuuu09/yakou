# /// script
# requires-python = ">=3.11"
# dependencies = ["mcp==2.3.0", "soundfile"]
# ///
"""catalog.json の音を audio-studio-mcp で作り、samples.js に書き出す。

usage: README.md の「音を作り直す」
"""
import asyncio
import base64
import json
import os
import subprocess
import tempfile
from pathlib import Path

import soundfile
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

HERE = Path(__file__).parent
SERVER = ["uvx", "--python", "3.11", "--torch-backend", "cu126",
          "--from", "audio-studio-mcp[cuda]==1.3.1", "audio-studio-mcp"]
SOUND_FIELDS = ("source", "action", "material", "space")
RATE = 44100


async def call(session, tool, **arguments):
    result = await session.call_tool(tool, arguments)
    text = "\n".join(getattr(part, "text", "") for part in result.content)
    if result.is_error:
        raise SystemExit(f"{tool}: {text}")
    return result.structured_content or json.loads(text)


async def make(session, sound):
    """1つの音を作り、切って音量をそろえた WAV のパスを返す。"""
    made = await call(session, "generate_audio", audio_type=sound["type"], prompt=sound["prompt"],
                      **{f"sound_{key}": sound[key] for key in SOUND_FIELDS if key in sound},
                      duration_seconds=sound["seconds"], cfg=sound.get("cfg", 1), seed=sound["seed"])
    looped = "loop_ms" in sound
    done = await call(session, "process_audio", input_audio=made["candidates"][0]["path"],
                      start_seconds=sound.get("start", 0), end_seconds=sound.get("end"),
                      trim_silence=not looped, loop=looped, loop_crossfade_ms=sound.get("loop_ms", 200),
                      fade_in_ms=sound.get("fade_in_ms", 0), fade_out_ms=0 if looped else 40,
                      mono="midi" in sound, normalize="peak", sample_rate=RATE)
    return done["path"]


def encode(wav, looped):
    # MP3 は頭に無音が入り、長さも変わる。くり返す音は頭の0.3秒を後ろに足しておき、途中から途中へ戻す。
    extend = ["-filter_complex", "asplit[a][b];[b]atrim=0:0.3[c];[a][c]concat=v=0:a=1"] if looped else []
    return subprocess.run(["ffmpeg", "-v", "error", "-i", wav, *extend, "-c:a", "libmp3lame", "-q:a", "4",
                           "-map_metadata", "-1", "-f", "mp3", "-"], check=True, capture_output=True).stdout


async def main():
    lines = []
    with tempfile.TemporaryDirectory(prefix="yakou-") as work:
        env = {**os.environ, "AUDIO_STUDIO_SA3_MODEL": "sm-sfx", "AUDIO_STUDIO_OUTPUT_DIR": work, "HF_HUB_OFFLINE": "1"}
        server = StdioServerParameters(command=SERVER[0], args=SERVER[1:], env=env)

        async with stdio_client(server) as (read, write), ClientSession(read, write) as session:
            await session.initialize()

            for sound in json.loads((HERE / "catalog.json").read_text()):
                looped = "loop_ms" in sound
                wav = await make(session, sound)
                mp3 = encode(wav, looped)
                entry = {"midi": sound.get("midi"), "loop": soundfile.info(wav).frames / RATE if looped else None,
                         "mp3": base64.b64encode(mp3).decode()}
                lines.append(f"  {sound['name']}: {json.dumps(entry)},\n")
                print(f"{sound['name']}: {len(mp3) // 1024} KB")

    (HERE.parent / "samples.js").write_text(
        '"use strict";\n\n/* sfx/make.py が作る。手で書き換えない。 */\n\nconst SAMPLES = {\n' + "".join(lines) + "};\n")


asyncio.run(main())
