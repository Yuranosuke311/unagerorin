"""音声を複数チャンクに分割して文字起こし・マージする。

使い方:
    python split_transcribe.py <episode_number> [--chunk=700] [--overlap=40]

Gemini は長い音声の後半を切り捨てることがある。
このスクリプトは音声を CHUNK_SEC 秒ごとに分割し、
各チャンクを個別に文字起こしして結果をマージする。
"""

import json
import math
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import google.genai as genai
from google.genai import types
from dotenv import load_dotenv
import json_repair

load_dotenv()

MODEL = "gemini-2.5-flash"

API_KEYS = [
    v for k, v in sorted(os.environ.items())
    if k.startswith("GEMINI_API_KEY_") and v
]
if not API_KEYS and os.getenv("GEMINI_API_KEY"):
    API_KEYS = [os.environ["GEMINI_API_KEY"]]

DATA_DIR = Path("data")
AUDIO_DIR = DATA_DIR / "audio"
TRANSCRIPTION_DIR = DATA_DIR / "transcriptions"

# 最初のチャンク用プロンプト（冒頭25秒の広告を除外）
PROMPT_FIRST = """この音声はお笑いコンビ「マユリカ」のポッドキャストです。

以下の形式のJSONのみを出力してください。他のテキストは一切含めないこと。

[
  {
    "start": 開始秒数(数値),
    "end": 終了秒数(数値),
    "text": "発言テキスト。"
  }
]

ルール:
- 話者ラベルは不要。誰の発言かに関わらず時系列順に出力する
- 句読点（。）で必ず区切り、1セグメント = 1文とする
- 相槌（「うん」「そうそう」等）も含める
- 冒頭約25秒のイベント告知・広告は除外する（start が 25.0 以上のセグメントのみ出力）
- 広告・BGMは無視する
- 同じテキストを連続して繰り返さない。同じ発言が続く場合は1つにまとめる
- 聞き取れない・不明瞭な箇所は推測せず省略する
- JSONのみ出力、前後の説明文は不要"""

# 続きチャンク用プロンプト（冒頭除外なし）
PROMPT_CONTINUATION = """この音声はお笑いコンビ「マユリカ」のポッドキャストの途中部分です。

以下の形式のJSONのみを出力してください。他のテキストは一切含めないこと。

[
  {
    "start": 開始秒数(数値),
    "end": 終了秒数(数値),
    "text": "発言テキスト。"
  }
]

ルール:
- 話者ラベルは不要。誰の発言かに関わらず時系列順に出力する
- 句読点（。）で必ず区切り、1セグメント = 1文とする
- 相槌（「うん」「そうそう」等）も含める
- 広告・BGMは無視する
- 同じテキストを連続して繰り返さない。同じ発言が続く場合は1つにまとめる
- 聞き取れない・不明瞭な箇所は推測せず省略する
- JSONのみ出力、前後の説明文は不要"""


def split_audio(src: Path, dest: Path, start: float = 0.0, duration: float | None = None) -> None:
    """ffmpeg で音声を切り出す。"""
    cmd = ["ffmpeg", "-y", "-i", str(src)]
    if start > 0:
        cmd += ["-ss", str(start)]
    if duration is not None:
        cmd += ["-t", str(duration)]
    cmd += ["-c", "copy", str(dest)]
    subprocess.run(cmd, check=True, capture_output=True)


def transcribe_chunk(audio_path: Path, api_key: str, prompt: str, min_start: float = 0.0) -> list[dict]:
    """1チャンクを文字起こしする。"""
    for attempt in range(4):
        client = genai.Client(api_key=api_key)
        uploaded = client.files.upload(
            file=audio_path,
            config=types.UploadFileConfig(mime_type="audio/mpeg"),
        )
        try:
            response = client.models.generate_content(
                model=MODEL,
                contents=[uploaded, prompt],
                config=types.GenerateContentConfig(
                    temperature=0.2,
                    response_mime_type="application/json",
                    thinking_config=types.ThinkingConfig(thinking_budget=0),
                ),
            )
            break
        except Exception as e:
            err = str(e)
            client.files.delete(name=uploaded.name)
            if "503" in err:
                wait = 30 * (attempt + 1)
                print(f"    -> 503 busy, retry in {wait}s...")
                time.sleep(wait)
                continue
            raise
        finally:
            try:
                client.files.delete(name=uploaded.name)
            except Exception:
                pass

    text = response.text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        end_idx = -1 if lines[-1].strip() == "```" else len(lines)
        text = "\n".join(lines[1:end_idx])
    start_idx = text.find("[")
    end_idx = text.rfind("]") + 1
    if start_idx >= 0 and end_idx > start_idx:
        text = text[start_idx:end_idx]

    segments = json_repair.loads(text)
    valid = []
    for s in _iter_dicts(segments):
        try:
            # start / end / text が揃っていないセグメントは、後のマージで KeyError になるので捨てる
            start = float(s["start"])
            float(s["end"])
            if not isinstance(s["text"], str):
                continue
        except (KeyError, ValueError, TypeError):
            continue
        if start >= min_start:
            valid.append(s)
    return valid


def _iter_dicts(value):
    """Gemini が [[{...}, ...]] のように入れ子で返すことがあるので、辞書だけを平らに取り出す。"""
    if isinstance(value, dict):
        yield value
    elif isinstance(value, list):
        for item in value:
            yield from _iter_dicts(item)


def dedupe(segments: list[dict]) -> list[dict]:
    """連続する同一テキストを除去する。"""
    if not segments:
        return segments
    result = [segments[0]]
    for seg in segments[1:]:
        if seg.get("text") == result[-1].get("text"):
            result[-1]["end"] = seg.get("end", result[-1]["end"])
        else:
            result.append(seg)
    return result


def merge_chunks(chunks: list[tuple[list[dict], float]]) -> list[dict]:
    """チャンクを結合する。各チャンクの (segments, offset) タプルを受け取る。

    重複区間はオフセットの大きいチャンク（後続チャンク）を優先する。
    """
    if not chunks:
        return []

    # チャンク0はそのまま使用
    merged = list(chunks[0][0])

    for segs, offset in chunks[1:]:
        # オフセットを加算（start/end は float に統一）
        adjusted = [
            {"start": float(s["start"]) + offset, "end": float(s["end"]) + offset, "text": s["text"]}
            for s in segs
        ]
        if not adjusted:
            continue
        # 重複区間（後続チャンクの開始点以前）を前チャンクから除去
        cutoff = adjusted[0]["start"] - 5  # 5秒のバッファ
        merged = [s for s in merged if s["start"] < cutoff]
        merged.extend(adjusted)

    merged.sort(key=lambda s: s["start"])
    return dedupe(merged)


def get_audio_duration(path: Path) -> float:
    """mutagen で音声の長さを取得する。"""
    from mutagen.mp3 import MP3
    return MP3(str(path)).info.length


def main() -> None:
    # 引数パース
    ep_num = None
    chunk_sec = 700
    overlap_sec = 40

    for arg in sys.argv[1:]:
        if arg.startswith("--chunk="):
            chunk_sec = int(arg.split("=")[1])
        elif arg.startswith("--overlap="):
            overlap_sec = int(arg.split("=")[1])
        elif arg.isdigit():
            ep_num = int(arg)

    if ep_num is None:
        print("使い方: python split_transcribe.py <episode_number> [--chunk=700] [--overlap=40]")
        sys.exit(1)

    audio_path = AUDIO_DIR / f"{ep_num}.mp3"
    if not audio_path.exists():
        print(f"音声ファイルが見つかりません: {audio_path}")
        sys.exit(1)

    duration = get_audio_duration(audio_path)
    n_chunks = math.ceil(duration / chunk_sec)
    print(f"エピソード #{ep_num}: 音声 {duration:.1f}s → {n_chunks} チャンクに分割 (各 {chunk_sec}s, 重複 {overlap_sec}s)")
    print(f"使用 API キー: {len(API_KEYS)} 個")

    api_key = API_KEYS[0]
    collected: list[tuple[list[dict], float]] = []

    with tempfile.TemporaryDirectory() as tmpdir:
        for i in range(n_chunks):
            start = max(0.0, i * chunk_sec - overlap_sec) if i > 0 else 0.0
            # 実際のオフセット（マージ時に加算する値）
            offset = i * chunk_sec - overlap_sec if i > 0 else 0.0
            chunk_path = Path(tmpdir) / f"chunk_{i}.mp3"

            # 切り出し長さ（最後のチャンクは残り全部）
            cut_duration = chunk_sec + overlap_sec if i < n_chunks - 1 else None

            print(f"\n[チャンク {i+1}/{n_chunks}] {start:.0f}s〜 を切り出し中...")
            split_audio(audio_path, chunk_path, start=start, duration=cut_duration)

            prompt = PROMPT_FIRST if i == 0 else PROMPT_CONTINUATION
            min_start = 25.0 if i == 0 else 0.0

            print(f"  Gemini に送信中...")
            segs = transcribe_chunk(chunk_path, api_key, prompt, min_start=min_start)
            print(f"  → {len(segs)} セグメント (最終: {float(segs[-1]['end']) + offset:.1f}s)" if segs else "  → 0 セグメント")

            collected.append((segs, offset))

    print("\nチャンクをマージ中...")
    merged = merge_chunks(collected)
    print(f"マージ結果: {len(merged)} セグメント (最終: {merged[-1]['end']:.1f}s)")

    TRANSCRIPTION_DIR.mkdir(parents=True, exist_ok=True)
    out_path = TRANSCRIPTION_DIR / f"{ep_num}.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)
    print(f"保存完了 → {out_path}")


if __name__ == "__main__":
    main()
