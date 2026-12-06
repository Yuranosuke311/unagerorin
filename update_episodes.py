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
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv
from supabase import create_client

# 既存モジュールを再利用
sys.path.insert(0, str(Path(__file__).parent))
from fetch_episodes import fetch_channel_video_ids, fetch_from_rss, fetch_youtube_ids
from download_audio import download_episode
from fix_hallucinations import check as check_transcription

load_dotenv()

DATA_DIR = Path("data")
EPISODES_FILE = DATA_DIR / "episodes.json"
AUDIO_DIR = DATA_DIR / "audio"
TRANSCRIPTION_DIR = DATA_DIR / "transcriptions"
LOG_DIR = Path("logs")
# 1 実行 1 行のサマリー。「公開から何日で DB に入ったか」を後から集計するために残す
SUMMARY_LOG = LOG_DIR / "update_summary.tsv"
YOUTUBE_START_EPISODE = 63
# 傑作選は 1001 以降の番号で管理しており、YouTube の動画版とは対応しない
SPECIAL_EPISODE_START = 1000


# ────────────────────────────────────────────
# ユーティリティ
# ────────────────────────────────────────────

def get_client():
    return create_client(
        os.environ["SUPABASE_URL"],
        os.environ["SUPABASE_SERVICE_ROLE_KEY"],
    )


def get_db_episode_numbers() -> set[int]:
    """Supabase の episodes テーブルにある episode_number の集合を返す。"""
    result = get_client().table("episodes").select("episode_number").execute()
    return {row["episode_number"] for row in result.data}


def refresh_youtube_ids() -> list[int]:
    """DB の youtube_id を公式チャンネルの番号付き動画と突き合わせて補完・訂正する。

    動画版は音声より遅れて公開されることがあるため、新エピソード以外も毎回見直す。
    チャンネル側に同じ番号の動画がない回は、既存の値をそのまま残す。

    Returns:
        youtube_id を更新した話数のリスト
    """
    video_ids = fetch_channel_video_ids()
    client = get_client()
    rows = client.table("episodes").select("episode_number, youtube_id").execute().data

    updated = []
    for row in rows:
        ep_num = row["episode_number"]
        if not YOUTUBE_START_EPISODE <= ep_num < SPECIAL_EPISODE_START:
            continue
        video_id = video_ids.get(ep_num)
        if video_id and video_id != row["youtube_id"]:
            client.table("episodes").update({"youtube_id": video_id}).eq("episode_number", ep_num).execute()
            print(f"  #{ep_num}: {row['youtube_id']} → {video_id}")
            updated.append(ep_num)

    if updated and EPISODES_FILE.exists():
        episodes = json.loads(EPISODES_FILE.read_text(encoding="utf-8"))
        for ep in episodes:
            if ep["episode_number"] in updated:
                ep["youtube_id"] = video_ids[ep["episode_number"]]
        EPISODES_FILE.write_text(json.dumps(episodes, ensure_ascii=False, indent=2), encoding="utf-8")
    return updated


def write_summary(rss_latest: int, new_nums: list[int], youtube_updated: list[int]) -> None:
    """実行結果を 1 行で update_summary.tsv に追記する。"""
    db_nums = get_db_episode_numbers()
    imported = [n for n in new_nums if n in db_nums]
    failed = [n for n in new_nums if n not in db_nums]
    db_latest = max(n for n in db_nums if n < SPECIAL_EPISODE_START)

    is_new_file = not SUMMARY_LOG.exists()
    with open(SUMMARY_LOG, "a", encoding="utf-8") as f:
        if is_new_file:
            f.write("run_at\trss_latest\tdb_latest\timported\tfailed\tyoutube_updated\n")
        f.write(
            f"{datetime.now().isoformat(timespec='seconds')}\t{rss_latest}\t{db_latest}\t"
            f"{','.join(map(str, imported))}\t{','.join(map(str, failed))}\t"
            f"{','.join(map(str, youtube_updated))}\n"
        )
    print(f"\n[summary] RSS最新 #{rss_latest} / DB最新 #{db_latest} / 投入 {imported} / 失敗 {failed}")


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
    print("\n[1/7] RSS フィード取得中...")
    rss_episodes = fetch_from_rss(rss_url)
    rss_map = {ep["episode_number"]: ep for ep in rss_episodes}
    print(f"  RSS: {len(rss_episodes)} 件")

    # ── 2. DB と差分比較 ────────────────────
    print("\n[2/7] Supabase と差分確認中...")
    db_nums = get_db_episode_numbers()
    print(f"  DB: {len(db_nums)} 件")

    new_nums = sorted(rss_map.keys() - db_nums)
    if new_nums:
        print(f"\n  新エピソード {len(new_nums)} 件: {new_nums}")
        process_new_episodes([rss_map[n] for n in new_nums])
    else:
        print("\n新しいエピソードはありません。")

    # ── 7. YouTube ID の補完・訂正 ──────────
    # 動画版が後から公開された回もここで拾う
    print("\n[7/7] YouTube ID 補完・訂正中...")
    try:
        youtube_updated = refresh_youtube_ids()
    except Exception as exc:
        print(f"  YouTube ID の補完に失敗: {exc}")
        youtube_updated = []
    print(f"  更新: {youtube_updated or 'なし'}")

    write_summary(max(n for n in rss_map if n < SPECIAL_EPISODE_START), new_nums, youtube_updated)

    print("\n" + "=" * 50)
    print("完了")
    print("=" * 50)


def process_new_episodes(new_episodes: list[dict]) -> None:
    """新エピソードを YouTube ID 付与 → 音声取得 → 文字起こし → DB 投入まで進める。"""
    new_nums = [ep["episode_number"] for ep in new_episodes]

    # ── 3. YouTube ID 付与 ──────────────────
    yt_targets = [ep for ep in new_episodes if ep["episode_number"] >= YOUTUBE_START_EPISODE]
    if yt_targets:
        print(f"\n[3/7] YouTube ID 取得中 ({len(yt_targets)} 件)...")
        new_episodes = fetch_youtube_ids(new_episodes)
    else:
        print("\n[3/7] YouTube ID 取得: 対象なし（#63 未満）")

    # ── 4. episodes.json 更新 ───────────────
    print("\n[4/7] episodes.json 更新中...")
    update_episodes_json(new_episodes)

    # ── 5. 音声ダウンロード ─────────────────
    print(f"\n[5/7] 音声ダウンロード中...")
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
    print(f"\n[6/7] 文字起こし〜DB 投入 (#{start}〜#{end})...")

    run(["transcribe.py", f"--from={start}", f"--to={end}"])
    run(["fix_hallucinations.py", "--fix", f"--from={start}", f"--to={end}"])
    # Gemini は 30 分前後の音声だと後半を落とすことが多い。
    # 再文字起こしでも直らない回（失敗してファイルがない回を含む）は、音声を分割して文字起こしし直す
    for ep_num in new_nums:
        path = TRANSCRIPTION_DIR / f"{ep_num}.json"
        if not path.exists() or check_transcription(path)[0]:
            print(f"  #{ep_num}: 分割して再文字起こし")
            run(["split_transcribe.py", str(ep_num)])
    run(["import_to_supabase.py", f"--from={start}", f"--to={end}"])


if __name__ == "__main__":
    main()
