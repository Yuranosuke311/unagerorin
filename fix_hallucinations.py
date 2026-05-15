"""ハルシネーション・途中終了エピソードを検出して再文字起こしする。

検出する問題:
  1. ループ (ハルシネーション): 同一テキストが全体の40%以上を占める
  2. セグメント数不足: 30件未満は実質的な失敗
  3. 途中終了: 音声の実際の長さに対して最終セグメントが120秒以上早く終わっている

使い方:
  python fix_hallucinations.py            # 検出のみ（ドライラン）
  python fix_hallucinations.py --fix      # 削除して再文字起こし実行
"""

import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

from mutagen.mp3 import MP3

DATA_DIR = Path("data")
AUDIO_DIR = DATA_DIR / "audio"
TRANSCRIPTION_DIR = DATA_DIR / "transcriptions"

# ハルシネーション判定の閾値
TOP_REPEAT_THRESHOLD = 0.40  # 最頻出テキストがこの割合を超えたらループ
MIN_SEGMENTS = 30            # これ未満は実質的な失敗
MAX_MISSING_TAIL_SEC = 180   # 音声末尾からこの秒数以上未文字起こしなら途中終了


def get_audio_duration(ep_num: int) -> float | None:
    """MP3ファイルの長さを秒で返す。ファイルがなければ None。

    Args:
        ep_num: エピソード番号

    Returns:
        音声の長さ（秒）、取得できなければ None
    """
    audio_path = AUDIO_DIR / f"{ep_num}.mp3"
    if not audio_path.exists():
        return None
    try:
        return MP3(str(audio_path)).info.length
    except Exception:
        return None


def check(path: Path) -> tuple[bool, str]:
    """文字起こしファイルを検査して問題があるか判定する。

    Args:
        path: 検査する JSON ファイルのパス

    Returns:
        (is_bad, reason): 問題ありなら True とその理由
    """
    segs = json.loads(path.read_text(encoding="utf-8"))
    n = len(segs)

    # セグメント数チェック
    if n < MIN_SEGMENTS:
        return True, f"セグメント数が少なすぎる ({n} < {MIN_SEGMENTS})"

    # ループ（繰り返し）チェック
    texts = [s.get("text", "").strip() for s in segs]
    top_text, top_count = Counter(texts).most_common(1)[0]
    ratio = top_count / n
    if ratio >= TOP_REPEAT_THRESHOLD:
        preview = top_text[:20].replace("\n", " ")
        return True, f"ループ検出: '{preview}' が {ratio:.0%} ({top_count}/{n} セグメント)"

    # 途中終了チェック（音声の実長と最終セグメントを比較）
    ep_num = int(path.stem)
    duration = get_audio_duration(ep_num)
    if duration is not None:
        last_end = max((float(s.get("end", 0) or 0) for s in segs), default=0.0)
        gap = duration - last_end
        if gap > MAX_MISSING_TAIL_SEC:
            return True, (
                f"途中終了: 音声 {duration:.0f}s に対して"
                f" 最終セグメント {last_end:.0f}s"
                f" (末尾 {gap:.0f}s 未文字起こし)"
            )

    return False, "OK"


def main() -> None:
    do_fix = "--fix" in sys.argv

    start = 1
    end = 9999
    for arg in sys.argv[1:]:
        if arg.startswith("--from="):
            start = int(arg.split("=")[1])
        elif arg.startswith("--to="):
            end = int(arg.split("=")[1])

    files = sorted(
        (f for f in TRANSCRIPTION_DIR.glob("*.json") if start <= int(f.stem) <= end),
        key=lambda f: int(f.stem),
    )
    if not files:
        print("文字起こしファイルが見つかりません。")
        return

    bad: list[int] = []
    ok: list[int] = []

    for f in files:
        ep = int(f.stem)
        is_bad, reason = check(f)
        if is_bad:
            bad.append(ep)
            print(f"  [NG] #{ep:>4}  {reason}")
        else:
            ok.append(ep)

    print(f"\n検出結果: {len(bad)} 件 NG / {len(ok)} 件 OK")

    if not bad:
        print("問題なし。終了します。")
        return

    if not do_fix:
        print("\n--fix を付けて実行すると削除して再文字起こしします。")
        print(f"  python fix_hallucinations.py --fix")
        return

    # NG ファイルを削除して再文字起こし
    print(f"\n{len(bad)} 件のファイルを削除します...")
    for ep in bad:
        path = TRANSCRIPTION_DIR / f"{ep}.json"
        path.unlink()
        print(f"  削除: {path.name}")

    bad_sorted = sorted(bad)
    print(f"\ntranscribe.py を実行します (対象: {bad_sorted})...")
    cmd = [
        sys.executable, "transcribe.py",
        f"--from={bad_sorted[0]}",
        f"--to={bad_sorted[-1]}",
    ]
    print(f"  実行コマンド: {' '.join(cmd)}")
    subprocess.run(cmd, check=True)


if __name__ == "__main__":
    main()
