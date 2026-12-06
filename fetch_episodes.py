"""RSSフィードからマユリカのうなげろりんの全エピソードを取得する。

出力: data/episodes.json
フォーマット:
[
  {
    "episode_number": 1,
    "title": "エピソードタイトル",
    "published_at": "2023-01-01",
    "audio_url": "https://...",
    "spotify_url": "https://open.spotify.com/episode/...",
    "youtube_id": null
  }
]
"""

import json
import re
import sys
from pathlib import Path

import feedparser
import yt_dlp
from dotenv import load_dotenv
import os

load_dotenv()

DATA_DIR = Path("data")
OUTPUT_FILE = DATA_DIR / "episodes.json"
SPOTIFY_SHOW_ID = "223Rj9cjUGjcCY1CUP4ahP"
YOUTUBE_CHANNEL_VIDEOS_URL = "https://www.youtube.com/channel/UCUi00Bia46ldMzwEqniEZRQ/videos"
# 「【動画版】#274 …」の番号部分
YOUTUBE_TITLE_PATTERN = re.compile(r"【動画版】\s*#(\d+)")

# #63 以降は YouTube にアーカイブあり（設計書より）
YOUTUBE_START_EPISODE = 63


def fetch_from_rss(rss_url: str) -> list[dict]:
    """RSSフィードからエピソードメタデータを取得する。

    Args:
        rss_url: RSSフィードのURL

    Returns:
        エピソード情報のリスト（episode_number昇順）
    """
    print(f"RSS取得中: {rss_url}")
    feed = feedparser.parse(rss_url)

    if feed.bozo:
        raise ValueError(f"RSSパースエラー: {feed.bozo_exception}")

    print(f"フィード名: {feed.feed.get('title', '不明')}")
    print(f"エピソード数: {len(feed.entries)}")

    episodes = []
    for entry in feed.entries:
        ep = _parse_entry(entry)
        if ep:
            episodes.append(ep)

    episodes.sort(key=lambda x: x["episode_number"])
    return episodes


def _parse_entry(entry: feedparser.FeedParserDict) -> dict | None:
    """feedparserのentryからエピソード情報を抽出する。"""
    title: str = entry.get("title", "")
    ep_number = _extract_episode_number(title)
    if ep_number is None:
        print(f"  [SKIP] エピソード番号が取得できません: {title!r}")
        return None

    # 音声URL (enclosure)
    audio_url: str | None = None
    for enc in entry.get("enclosures", []):
        if enc.get("type", "").startswith("audio"):
            audio_url = enc.get("href")
            break

    # Spotify URL (itunes:episode が無い場合はSpotify show URLで代用)
    spotify_url: str | None = entry.get("link")

    # 公開日
    published_at: str | None = None
    if entry.get("published_parsed"):
        import time
        t = entry.published_parsed
        published_at = f"{t.tm_year:04d}-{t.tm_mon:02d}-{t.tm_mday:02d}"

    return {
        "episode_number": ep_number,
        "title": title,
        "published_at": published_at,
        "audio_url": audio_url,
        "spotify_url": spotify_url,
        "youtube_id": None,  # 後工程で付与
    }


def _extract_episode_number(title: str) -> int | None:
    """タイトル文字列からエピソード番号を抽出する。

    対応パターン例:
      "#123"、"第123回"、"ep.123"、"123"（先頭数字）
    """
    patterns = [
        r"#(\d+)",
        r"第\s*(\d+)\s*回",
        r"[Ee]p\.?\s*(\d+)",
        r"^\s*(\d+)\s*[.\s、。]",
    ]
    for pat in patterns:
        m = re.search(pat, title)
        if m:
            return int(m.group(1))
    return None


def fetch_channel_video_ids() -> dict[int, str]:
    """公式チャンネルの動画一覧から {話数: 動画ID} を作る。

    公式チャンネルは「【動画版】#274 …」の形式でポッドキャストと同じ番号を使っている。
    キーワード検索の1件目を採ると別の回を拾うことがあるため、タイトルの番号で照合する。
    """
    ydl_opts = {"quiet": True, "extract_flat": True, "no_warnings": True}
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(YOUTUBE_CHANNEL_VIDEOS_URL, download=False)

    video_ids: dict[int, str] = {}
    for entry in (info or {}).get("entries") or []:
        m = YOUTUBE_TITLE_PATTERN.search(entry.get("title") or "")
        if m:
            # 一覧は新しい順。同じ番号が複数あれば新しい方（再アップロード）を優先する
            video_ids.setdefault(int(m.group(1)), entry["id"])
    return video_ids


def fetch_youtube_ids(episodes: list[dict]) -> list[dict]:
    """#YOUTUBE_START_EPISODE 以降のエピソードにYouTube IDを付与する。

    Args:
        episodes: fetch_from_rss の返り値

    Returns:
        youtube_id が更新されたエピソードリスト
    """
    targets = [ep for ep in episodes if ep["episode_number"] >= YOUTUBE_START_EPISODE]
    print(f"\nYouTube ID取得対象: {len(targets)} 件 (#{YOUTUBE_START_EPISODE}〜)")

    try:
        video_ids = fetch_channel_video_ids()
    except Exception as exc:
        print(f"  YouTube 動画一覧の取得に失敗: {exc}")
        return episodes
    print(f"  チャンネル動画（番号付き）: {len(video_ids)} 件")

    for ep in targets:
        video_id = video_ids.get(ep["episode_number"])
        ep["youtube_id"] = video_id
        print(f"  #{ep['episode_number']}: {video_id or '見つからず'}")

    return episodes


def save(episodes: list[dict], path: Path = OUTPUT_FILE) -> None:
    """エピソードリストをJSONファイルに保存する。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(episodes, f, ensure_ascii=False, indent=2)
    print(f"\n保存完了: {path} ({len(episodes)} 件)")


def main() -> None:
    rss_url = os.getenv("RSS_FEED_URL")
    if not rss_url:
        print("エラー: .env に RSS_FEED_URL が設定されていません。")
        print("  .env.example を参考に .env を作成してください。")
        sys.exit(1)

    episodes = fetch_from_rss(rss_url)

    # YouTube ID は時間がかかるため --no-youtube フラグで省略可能
    if "--no-youtube" not in sys.argv:
        episodes = fetch_youtube_ids(episodes)
    else:
        print("\n[--no-youtube] YouTube ID取得をスキップします")

    save(episodes)


if __name__ == "__main__":
    main()
