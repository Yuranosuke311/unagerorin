"""文字起こしデータをSupabaseにインポートする。

入力: data/episodes.json
      data/transcriptions/<episode_number>.json
対象: data/transcriptions/ に存在するエピソードのみ
"""

import json
import sys
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client
import os

load_dotenv()

SUPABASE_URL = os.environ["SUPABASE_URL"]
SUPABASE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]

DATA_DIR = Path("data")
EPISODES_FILE = DATA_DIR / "episodes.json"
TRANSCRIPTION_DIR = DATA_DIR / "transcriptions"

BATCH_SIZE = 500


def import_episodes(client, episodes: list[dict]) -> None:
    """episodesテーブルにupsertする。"""
    rows = [
        {
            "episode_number": ep["episode_number"],
            "title": ep["title"],
            "published_at": ep.get("published_at"),
            "spotify_url": ep.get("spotify_url"),
            "youtube_id": ep.get("youtube_id"),
        }
        for ep in episodes
    ]
    client.table("episodes").upsert(rows, on_conflict="episode_number").execute()
    print(f"episodes: {len(rows)} 件 upsert 完了")


def import_segments(client, ep_num: int, segments: list[dict]) -> None:
    """segmentsテーブルに投入する（既存データは削除して再投入）。"""
    client.table("segments").delete().eq("episode_number", ep_num).execute()

    rows = [
        {
            "episode_number": ep_num,
            "start_sec": float(seg.get("start", 0)),
            "end_sec": float(seg.get("end", 0)),
            "text": seg.get("text", ""),
        }
        for seg in segments
        if seg.get("text", "").strip()
    ]

    for i in range(0, len(rows), BATCH_SIZE):
        client.table("segments").insert(rows[i:i + BATCH_SIZE]).execute()

    print(f"  #{ep_num}: {len(rows)} セグメント投入完了")


def main() -> None:
    client = create_client(SUPABASE_URL, SUPABASE_KEY)

    episodes = json.loads(EPISODES_FILE.read_text(encoding="utf-8"))
    ep_map = {ep["episode_number"]: ep for ep in episodes}

    # 対象エピソードの絞り込み
    start = 1
    end = 9999
    for arg in sys.argv[1:]:
        if arg.startswith("--from="):
            start = int(arg.split("=")[1])
        elif arg.startswith("--to="):
            end = int(arg.split("=")[1])

    transcription_files = sorted(
        TRANSCRIPTION_DIR.glob("*.json"),
        key=lambda f: int(f.stem),
    )
    targets = [
        f for f in transcription_files
        if start <= int(f.stem) <= end
    ]
    print(f"インポート対象: {len(targets)} 件")
    if not targets:
        # 空のまま upsert すると PostgREST がエラーを返すので、何もせず終える
        return

    # episodes を先に upsert
    target_eps = [ep_map[int(f.stem)] for f in targets if int(f.stem) in ep_map]
    import_episodes(client, target_eps)

    # segments を投入
    success = fail = 0
    for f in targets:
        ep_num = int(f.stem)
        try:
            segments = json.loads(f.read_text(encoding="utf-8"))
            import_segments(client, ep_num, segments)
            success += 1
        except Exception as e:
            print(f"  #{ep_num}: エラー — {e}")
            fail += 1

    print(f"\n完了: 成功 {success} / 失敗 {fail}")


if __name__ == "__main__":
    main()
