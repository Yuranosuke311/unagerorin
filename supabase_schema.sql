-- 初期構築用のスキーマ。2026-12 以降の変更（検索関数・RLS など）は db/migrations/ を順に適用する。
-- =====================================================
-- うなげろりん キーワード検索アプリ スキーマ
-- =====================================================

-- 日本語部分一致検索用の拡張
create extension if not exists pg_trgm;

-- =====================================================
-- episodes テーブル
-- =====================================================
create table episodes (
  episode_number integer primary key,
  title          text not null,
  published_at   date,
  spotify_url    text,
  youtube_id     text
);

-- =====================================================
-- segments テーブル
-- =====================================================
create table segments (
  id             bigserial primary key,
  episode_number integer not null references episodes(episode_number) on delete cascade,
  start_sec      real not null,
  end_sec        real not null,
  text           text not null
);

-- 日本語キーワード検索用インデックス（LIKE '%...%' を高速化）
create index segments_text_trgm_idx on segments using gin (text gin_trgm_ops);

-- エピソード番号でのフィルタリング用
create index segments_episode_idx on segments (episode_number);

-- =====================================================
-- 検索用ビュー（フロントから使いやすい形で結合）
-- =====================================================
create view search_results as
select
  s.id,
  s.episode_number,
  s.start_sec,
  s.end_sec,
  s.text,
  e.title,
  e.published_at,
  e.spotify_url,
  e.youtube_id
from segments s
join episodes e using (episode_number);
