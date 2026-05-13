# 設計書 — マユリカのうなげろりん 発言検索アプリ

最終更新: 2026-05-14

---

## 1. システム構成

```
[データパイプライン]
RSSフィード / YouTube
  → fetch_episodes.py      # エピソードリスト取得
  → download_audio.py      # 音声ダウンロード（#1〜#62）
  → fetch_transcripts.py   # YouTube字幕取得（#63〜#245）
  → transcribe.py          # WhisperX + pyannote で文字起こし・話者分離
  → import_to_supabase.py  # Supabaseに一括インポート
  → sync_new_episodes.py   # 新着エピソードの自動処理（週次）

[Webアプリ]
Next.js (web/)
  → Supabase クライアント
  → 検索UI
  → Vercel でホスティング
```

---

## 2. データパイプライン詳細

### 2.1 エピソードリスト取得（fetch_episodes.py）
- RSSフィードから全エピソードのメタデータを取得
- 取得項目: エピソード番号・タイトル・公開日・音声URL・Spotify URL
- YouTube IDは別途yt-dlpで取得（#63以降）
- 保存先: `data/episodes.json`

### 2.2 音声ダウンロード（download_audio.py）
- 対象: #1〜#62（YouTubeにない回）
- RSSの音声URLからmp3を直接ダウンロード
- 保存先: `data/audio/<episode_number>.mp3`

### 2.3 YouTube字幕取得（fetch_transcripts.py）
- 対象: #63〜#245
- youtube-transcript-api で字幕を取得（無料）
- 字幕がない回は音声ダウンロードにフォールバック
- 保存先: `data/transcripts/<episode_number>.json`

### 2.4 文字起こし・話者分離（transcribe.py）
- 使用ライブラリ: WhisperX + pyannote.audio
- モデル: `whisper large-v3`（精度重視）or `medium`（速度重視）
- 話者分離: SPEAKER_00 / SPEAKER_01 / SPEAKER_02... → 手動で中谷/阪本/ゲストにマッピング
- 出力: `data/transcriptions/<episode_number>.json`
- 出力フォーマット:
```json
[
  {
    "start": 32.4,
    "end": 38.1,
    "speaker": "SPEAKER_00",
    "text": "今日もよろしくお願いします"
  }
]
```

### 2.5 話者マッピング
- 各エピソードごとに発言を確認して SPEAKER_XX を名前に対応づける
- レギュラー回（2人）: SPEAKER_00/01 → 中谷/阪本
- ゲスト回（3人以上）: SPEAKER_02以降 → ゲスト名（エピソードタイトルから判断）
- `data/speaker_mapping.json` にエピソードごとに保存して自動適用
- ゲスト名が不明な場合は「ゲスト」として保存

### 2.6 Supabaseインポート（import_to_supabase.py）
- 500件/バッチでインポート
- 既存データとの重複は `episode_number + timestamp` で除外

---

## 3. データベーススキーマ（Supabase）

### テーブル: `utterances`

| カラム | 型 | 制約 | 説明 |
|--------|-----|------|------|
| id | bigint | PK, auto | 主キー |
| episode_number | int | NOT NULL | エピソード番号 |
| title | text | NOT NULL | エピソードタイトル |
| published_at | date | | 公開日 |
| youtube_id | text | | YouTube動画ID（nullあり） |
| spotify_url | text | | SpotifyエピソードURL |
| timestamp | int | NOT NULL | 発言開始秒数 |
| speaker | text | NOT NULL | 話者名 |
| text | text | NOT NULL | 発言テキスト |
| created_at | timestamptz | default now() | 作成日時 |

### インデックス
```sql
-- 全文検索用
create index on utterances using gin(to_tsvector('japanese', text));
-- フィルター用
create index on utterances(episode_number);
create index on utterances(speaker);
```

### Row Level Security
- 読み取り: 全員許可
- 書き込み: サービスロールのみ

---

## 4. フロントエンド設計

### 4.1 技術スタック
- Next.js 14（App Router）
- Tailwind CSS
- Supabase JS Client
- Vercel（ホスティング）

### 4.2 ページ構成
```
/          # 検索トップページ
```

### 4.3 検索UIコンポーネント
```
SearchBox        # キーワード入力
SpeakerFilter    # 中谷 / 阪本 / ゲスト / 全員
ResultCard       # 検索結果1件
  - 話者名バッジ
  - 発言テキスト
  - エピソード番号 + タイトル
  - タイムスタンプ（mm:ss）
  - 配信リンク（YouTube or Spotify）
LoadMoreButton   # ページネーション
```

### 4.4 検索ロジック
```typescript
// テキスト・タイトル・エピソード番号の複合検索
req.or(`text.ilike.%${q}%,title.ilike.%${q}%,episode_number.eq.${num}`)

// 話者フィルター
req.eq("speaker", speaker)
```

### 4.5 配信リンクの生成
```typescript
// YouTube（タイムスタンプ付き）
`https://www.youtube.com/watch?v=${youtube_id}&t=${timestamp}`

// Spotify（タイムスタンプ指定は非対応のためエピソードトップ）
spotify_url
```

---

## 5. 技術スタック一覧

| レイヤー | 技術 | 理由 |
|---------|------|------|
| 文字起こし | WhisperX (large-v3) | 無料・高精度 |
| 話者分離 | pyannote.audio | 無料・WhisperXと統合可能 |
| データ取得 | yt-dlp / RSS | 無料 |
| DB | Supabase | 無料プランで十分 |
| フロント | Next.js + Tailwind | nishikoriと同構成で流用可能 |
| ホスティング | Vercel | 無料 |
| スケジューラ | Windows タスクスケジューラ | 既存環境を流用 |

---

## 6. ディレクトリ構成（予定）

```
unagerorин/
├── data/
│   ├── episodes.json          # エピソードリスト
│   ├── speaker_mapping.json   # SPEAKER_00/01 → 名前マッピング
│   ├── audio/                 # ダウンロードした音声（gitignore）
│   ├── transcripts/           # YouTube字幕（gitignore）
│   └── transcriptions/        # WhisperX出力（gitignore）
├── fetch_episodes.py
├── download_audio.py
├── fetch_transcripts.py
├── transcribe.py
├── import_to_supabase.py
├── sync_new_episodes.py
├── requirements.txt
├── .env.example
└── web/                       # Next.jsアプリ
    ├── app/
    ├── lib/
    └── .env.local             # gitignore
```

---

## 7. 初期構築手順

1. RSSフィードからエピソードリスト取得
2. YouTube字幕を取得できる回を確認・取得
3. 残りの回を音声ダウンロード
4. WhisperXで文字起こし・話者分離（数日かかる可能性あり）
5. 話者マッピングを手動確認・設定
6. Supabaseにインポート
7. Next.jsアプリ構築・Vercelデプロイ
8. 週次スケジューラ設定

---

## 8. コスト試算

| 項目 | コスト |
|------|--------|
| 文字起こし（WhisperX） | 無料（ローカル実行） |
| 話者分離（pyannote） | 無料（ローカル実行） |
| Supabase | 無料 |
| Vercel | 無料 |
| **初期構築の実費** | **¥0** |
| ※Gemini Audioに切り替えた場合 | 最大¥450 |
