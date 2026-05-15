"""RSSの音声URLから全エピソードの音声ファイルをダウンロードする。

入力: data/episodes.json
出力: data/audio/<episode_number>.mp3
"""

import json
import sys
import time
from pathlib import Path

import requests
from dotenv import load_dotenv

load_dotenv()

DATA_DIR = Path("data")
EPISODES_FILE = DATA_DIR / "episodes.json"
AUDIO_DIR = DATA_DIR / "audio"
CHUNK_SIZE = 1024 * 1024  # 1MB
RETRY_LIMIT = 3
RETRY_WAIT = 5  # seconds


def load_episodes() -> list[dict]:
    with open(EPISODES_FILE, encoding="utf-8") as f:
        return json.load(f)


def download_episode(ep: dict) -> bool:
    """1エピソードの音声をダウンロードする。

    Args:
        ep: episodes.json の1エピソード

    Returns:
        成功したら True
    """
    ep_num = ep["episode_number"]
    url = ep.get("audio_url")
    if not url:
        print(f"  #{ep_num}: audio_url なし — スキップ")
        return False

    dest = AUDIO_DIR / f"{ep_num}.mp3"
    if dest.exists():
        print(f"  #{ep_num}: 既存ファイルあり — スキップ")
        return True

    for attempt in range(1, RETRY_LIMIT + 1):
        try:
            resp = requests.get(url, stream=True, timeout=60)
            resp.raise_for_status()
            with open(dest, "wb") as f:
                for chunk in resp.iter_content(chunk_size=CHUNK_SIZE):
                    f.write(chunk)
            size_mb = dest.stat().st_size / 1024 / 1024
            print(f"  #{ep_num}: ダウンロード完了 ({size_mb:.1f} MB)")
            return True
        except Exception as exc:
            print(f"  #{ep_num}: 試行 {attempt}/{RETRY_LIMIT} 失敗 — {exc}")
            if attempt < RETRY_LIMIT:
                time.sleep(RETRY_WAIT)

    print(f"  #{ep_num}: ダウンロード失敗")
    return False


def main() -> None:
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    episodes = load_episodes()

    # --from N で途中から再開可能
    start = 1
    for arg in sys.argv[1:]:
        if arg.startswith("--from="):
            start = int(arg.split("=")[1])

    targets = [ep for ep in episodes if ep["episode_number"] >= start]
    print(f"ダウンロード対象: {len(targets)} 件 (#{start}〜)")

    success = fail = skip = 0
    for ep in targets:
        dest = AUDIO_DIR / f"{ep['episode_number']}.mp3"
        if dest.exists():
            skip += 1
            print(f"  #{ep['episode_number']}: 既存ファイルあり — スキップ")
            continue
        if download_episode(ep):
            success += 1
        else:
            fail += 1

    print(f"\n完了: 成功 {success} / スキップ {skip} / 失敗 {fail}")


if __name__ == "__main__":
    main()
