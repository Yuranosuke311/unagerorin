"""Gemini API で音声ファイルを文字起こし・話者分離する。

入力: data/audio/<episode_number>.mp3
      data/episodes.json
出力: data/transcriptions/<episode_number>.json

出力フォーマット:
[
  {"start": 32.4, "end": 38.1, "speaker": "SPEAKER_00", "text": "今日もよろしくお願いします"},
  ...
]
"""

import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import google.genai as genai
from google.genai import types
from dotenv import load_dotenv
import json_repair

load_dotenv()

MODEL = "gemini-2.5-flash"

# GEMINI_API_KEY_1〜GEMINI_API_KEY_N をすべて読み込む
API_KEYS = [
    v for k, v in sorted(os.environ.items())
    if k.startswith("GEMINI_API_KEY_") and v
]
if not API_KEYS and os.getenv("GEMINI_API_KEY"):
    API_KEYS = [os.environ["GEMINI_API_KEY"]]

DATA_DIR = Path("data")
AUDIO_DIR = DATA_DIR / "audio"
TRANSCRIPTION_DIR = DATA_DIR / "transcriptions"
EPISODES_FILE = DATA_DIR / "episodes.json"

PROMPT = """この音声はお笑いコンビ「マユリカ」のポッドキャストです。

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


def transcribe_episode(audio_path: Path, api_key: str) -> list[dict]:
    """Gemini Files API で音声をアップロードして文字起こし・話者分離する。

    Args:
        audio_path: ローカルのMP3ファイルパス
        api_key: 使用するGemini APIキー

    Returns:
        発言セグメントのリスト
    """
    response = None
    for attempt in range(4):
        client = genai.Client(api_key=api_key)
        mime = "audio/mp4" if audio_path.suffix == ".m4a" else "audio/mpeg"
        uploaded = client.files.upload(
            file=audio_path,
            config=types.UploadFileConfig(mime_type=mime),
        )
        try:
            response = client.models.generate_content(
                model=MODEL,
                contents=[uploaded, PROMPT],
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
                print(f"    -> 503 busy, retry in {wait}s... (detail: {err[:120]})")
                time.sleep(wait)
                continue
            raise
        finally:
            try:
                client.files.delete(name=uploaded.name)
            except Exception:
                pass

    if response is None:
        raise RuntimeError("503 が4回続きリトライ上限に達しました")
    if not response.text:
        raise ValueError(f"空のレスポンス: finish_reason={response.candidates[0].finish_reason if response.candidates else 'unknown'}")
    text = response.text.strip()

    if text.startswith("```"):
        lines = text.splitlines()
        end = -1 if lines[-1].strip() == "```" else len(lines)
        text = "\n".join(lines[1:end])

    start = text.find("[")
    end = text.rfind("]") + 1
    if start >= 0 and end > start:
        text = text[start:end]

    segments = json_repair.loads(text)
    segments = [s for s in _iter_valid_segments(segments) if float(s["start"]) >= 25]
    return _dedupe_segments(segments)


def _iter_valid_segments(value):
    """start / end / text が揃った辞書だけを返す。

    Gemini は [[{...}, ...]] のように入れ子で返したり、キーを欠いたりすることがある。
    """
    if isinstance(value, list):
        for item in value:
            yield from _iter_valid_segments(item)
        return
    if not isinstance(value, dict) or not isinstance(value.get("text"), str):
        return
    try:
        float(value["start"])
        float(value["end"])
    except (KeyError, ValueError, TypeError):
        return
    yield value


def _dedupe_segments(segments: list[dict]) -> list[dict]:
    """同一テキストの連続重複を除去する。"""
    if not segments:
        return segments
    result = [segments[0]]
    for seg in segments[1:]:
        prev = result[-1]
        if seg.get("text") == prev.get("text"):
            prev["end"] = seg.get("end", prev["end"])
        else:
            result.append(seg)
    return result


def save_transcription(ep_num: int, segments: list[dict]) -> None:
    TRANSCRIPTION_DIR.mkdir(parents=True, exist_ok=True)
    path = TRANSCRIPTION_DIR / f"{ep_num}.json"
    with open(path, "w", encoding="utf-8") as f:
        json.dump(segments, f, ensure_ascii=False, indent=2)
    print(f"  #{ep_num}: 保存完了 ({len(segments)} セグメント) → {path}")


def process_episode(ep_num: int, api_key: str) -> bool:
    """1エピソードを処理する。"""
    out_path = TRANSCRIPTION_DIR / f"{ep_num}.json"
    if out_path.exists():
        print(f"  #{ep_num}: skip (already done)")
        return True

    # .m4a → .mp3 の順で探す（m4a を優先）
    audio_path = AUDIO_DIR / f"{ep_num}.m4a"
    if not audio_path.exists():
        audio_path = AUDIO_DIR / f"{ep_num}.mp3"
    if not audio_path.exists():
        print(f"  #{ep_num}: 音声ファイルなし — スキップ")
        return False

    try:
        print(f"  #{ep_num}: アップロード＆Gemini処理中... (key #{API_KEYS.index(api_key) + 1})")
        segments = transcribe_episode(audio_path, api_key)
        save_transcription(ep_num, segments)
        return True
    except Exception as exc:
        print(f"  #{ep_num}: error: {exc}")
        return False


def main() -> None:
    episodes = json.loads(EPISODES_FILE.read_text(encoding="utf-8"))

    start = 1
    end = 9999
    for arg in sys.argv[1:]:
        if arg.startswith("--from="):
            start = int(arg.split("=")[1])
        elif arg.startswith("--to="):
            end = int(arg.split("=")[1])

    targets = [
        ep for ep in episodes
        if start <= ep["episode_number"] <= end
    ]
    print(f"文字起こし対象: {len(targets)} 件 (#{start}〜#{end})")
    print(f"使用APIキー: {len(API_KEYS)} 個")

    success = fail = 0
    with ThreadPoolExecutor(max_workers=len(API_KEYS)) as executor:
        futures = {
            executor.submit(
                process_episode,
                ep["episode_number"],
                API_KEYS[i % len(API_KEYS)],
            ): ep["episode_number"]
            for i, ep in enumerate(targets)
        }
        for future in as_completed(futures):
            if future.result():
                success += 1
            else:
                fail += 1

    print(f"\n完了: 成功 {success} / 失敗 {fail}")


if __name__ == "__main__":
    main()
