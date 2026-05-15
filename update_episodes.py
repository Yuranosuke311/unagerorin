"""毎週日曜日に新エピソードを自動取得・文字起こし・DB保存する。

処理フロー:
  1. RSS から最新エピソード一覧を取得
  2. Supabase の episodes テーブルと差分を比較
  3. 新しいエピソードについて:
     a. YouTube ID を付与（#63 以降）
     b. episodes.json を更新
     c. 音声を Megaphone からダウンロード（mp3）
     d. Gemini で文字起こし
     e. 品質チェック・再文字起こし
     f. Supabase へ投入

手動実行:
  python update_episodes.py
"""

import json
import os
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

# 既存モジュールを再利用
sys.path.insert(0, str(Path(__file__).parent))
from fetch_episodes import fetch_from_rss, fetch_youtube_ids
from download_audio import download_episode

load_dotenv()

DATA_DIR = Path("data")
EPISODES_FILE = DATA_DIR / "episodes.json"
AUDIO_DIR = DATA_DIR / "audio"
TRANSCRIPTION_DIR = DATA_DIR / "transcriptions"
LOG_DIR = Path("logs")
YOUTUBE_START_EPISODE = 63


# ────────────────────────────────────────────
# ユーティリティ
# ────────────────────────────────────────────

def get_db_episode_numbers() -> set[int]:
    """Supabase の episodes テーブルにある episode_number の集合を返す。"""
    client = create_client(
        os.environ["SUPABASE_URL"],
        os.environ["SUPABASE_SERVICE_ROLE_KEY"],
    )
    result = client.table("episodes").select("episode_number").execute()
    return {row["episode_number"] for row in result.data}


def update_episodes_json(new_episodes: list[dict]) -> None:
    """episodes.json に新エピソードをマージして保存する。"""
    existing = json.loads(EPISODES_FILE.read_text(encoding="utf-8")) if EPISODES_FILE.exists() else []
    ep_map = {ep["episode_number"]: ep for ep in existing}
    for ep in new_episodes:
        ep_map[ep["episode_number"]] = ep
    updated = sorted(ep_map.values(), key=lambda e: e["episode_number"])
    EPISODES_FILE.write_text(json.dumps(updated, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"  episodes.json 更新: {len(updated)} 件")


def run(cmd: list[str]) -> None:
    """サブプロセスを実行してログを流す。"""
    subprocess.run([sys.executable] + cmd, check=False)


# ────────────────────────────────────────────
# メイン処理
# ────────────────────────────────────────────

def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    LOG_DIR.mkdir(exist_ok=True)

    print("=" * 50)
    print("うなげろりん 週次自動更新")
    print("=" * 50)

    rss_url = os.getenv("RSS_FEED_URL")
    if not rss_url:
        print("エラー: .env に RSS_FEED_URL が未設定")
        sys.exit(1)

    # ── 1. RSS 取得 ──────────────────────────
    print("\n[1/6] RSS フィード取得中...")
    rss_episodes = fetch_from_rss(rss_url)
    rss_map = {ep["episode_number"]: ep for ep in rss_episodes}
    print(f"  RSS: {len(rss_episodes)} 件")

    # ── 2. DB と差分比較 ────────────────────
    print("\n[2/6] Supabase と差分確認中...")
    db_nums = get_db_episode_numbers()
    print(f"  DB: {len(db_nums)} 件")

    new_nums = sorted(rss_map.keys() - db_nums)
    if not new_nums:
        print("\n新しいエピソードはありません。終了します。")
        return

    print(f"\n  新エピソード {len(new_nums)} 件: {new_nums}")
    new_episodes = [rss_map[n] for n in new_nums]

    # ── 3. YouTube ID 付与 ──────────────────
    yt_targets = [ep for ep in new_episodes if ep["episode_number"] >= YOUTUBE_START_EPISODE]
    if yt_targets:
        print(f"\n[3/6] YouTube ID 取得中 ({len(yt_targets)} 件)...")
        new_episodes = fetch_youtube_ids(new_episodes)
    else:
        print("\n[3/6] YouTube ID 取得: 対象なし（#63 未満）")

    # ── 4. episodes.json 更新 ───────────────
    print("\n[4/6] episodes.json 更新中...")
    update_episodes_json(new_episodes)

    # ── 5. 音声ダウンロード ─────────────────
    print(f"\n[5/6] 音声ダウンロード中...")
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    for ep in new_episodes:
        ep_num = ep["episode_number"]
        dest = AUDIO_DIR / f"{ep_num}.mp3"
        if dest.exists():
            print(f"  #{ep_num}: 既存 — スキップ")
            continue
        if not ep.get("audio_url"):
            print(f"  #{ep_num}: audio_url なし — スキップ")
            continue
        download_episode(ep)

    # ── 6. 文字起こし → 品質チェック → DB 投入 ──
    start, end = min(new_nums), max(new_nums)
    print(f"\n[6/6] 文字起こし〜DB 投入 (#{start}〜#{end})...")

    run(["transcribe.py", f"--from={start}", f"--to={end}"])
    run(["fix_hallucinations.py", "--fix", f"--from={start}", f"--to={end}"])
    run(["import_to_supabase.py", f"--from={start}", f"--to={end}"])

    print("\n" + "=" * 50)
    print("完了")
    print("=" * 50)


if __name__ == "__main__":
    main()
