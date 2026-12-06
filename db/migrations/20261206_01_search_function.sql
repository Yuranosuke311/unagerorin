-- =====================================================
-- 01: 検索用の関数・列・インデックスと、計測用テーブルを追加する
-- =====================================================
-- 既存の検索（search_results ビュー）は壊さないので、新しい画面のデプロイ前に実行してよい。
-- Supabase の SQL Editor で、このファイルの中身をまとめて実行する。
-- 何度実行しても同じ状態になるように書いてある。

begin;

-- -----------------------------------------------------
-- pg_trgm を public から extensions スキーマへ移す
-- public にあると show_limit() などの関数が API から呼べてしまうため
-- （既存のインデックスは移動後もそのまま使える）
-- -----------------------------------------------------
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
do $$
begin
  if exists (
    select 1 from pg_extension x join pg_namespace n on n.oid = x.extnamespace
    where x.extname = 'pg_trgm' and n.nspname <> 'extensions'
  ) then
    alter extension pg_trgm set schema extensions;
  end if;
end;
$$;

-- -----------------------------------------------------
-- 表記ゆれを揃える関数
--   NFKC: 全角英数→半角、半角カナ→全角カナ など
--   translate: カタカナ→ひらがな
--   lower: 英字の大文字・小文字を区別しない
-- 検索語とセグメント本文の両方にこれをかけ、1 回の LIKE で比較できるようにする
-- -----------------------------------------------------
create or replace function public.normalize_for_search(input text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(
    translate(
      normalize(input, NFKC),
      'ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶ',
      'ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖ'
    )
  );
$$;

-- -----------------------------------------------------
-- segments に正規化済みテキスト列とインデックスを追加
-- -----------------------------------------------------
alter table public.segments
  add column if not exists text_norm text
  generated always as (public.normalize_for_search(text)) stored;

-- 3 文字以上の検索語はこのトライグラム索引で候補を絞る
create index if not exists segments_text_norm_trgm_idx
  on public.segments using gin (text_norm extensions.gin_trgm_ops);

-- 結果を「話数 → 時刻」順に並べて先頭 100 件で打ち切るための索引
-- （話数だけの検索もこれで速くなる）
create index if not exists segments_episode_start_idx
  on public.segments (episode_number, start_sec);

-- -----------------------------------------------------
-- 計測用: 検索ログ
-- 検索語そのものは保存しない（長さと結果だけ）
-- -----------------------------------------------------
create table if not exists public.search_logs (
  id             bigint generated always as identity primary key,
  created_at     timestamptz not null default now(),
  keyword_length integer not null,
  has_episode    boolean not null,
  hit_count      integer,
  db_ms          integer,
  error          text
);
alter table public.search_logs enable row level security;
revoke all on table public.search_logs from anon, authenticated;

-- -----------------------------------------------------
-- 検索関数
--   keyword : 検索語（空なら話数だけで絞る）
--   ep_num  : 話数（null なら全話）
-- 結果は最大 100 件、話数 → 時刻の順。
-- security definer なので、テーブルを直接読めない anon キーからでも検索だけはできる。
-- -----------------------------------------------------
create or replace function public.search_segments(
  keyword text default '',
  ep_num  integer default null
)
returns table (
  id             bigint,
  episode_number integer,
  start_sec      real,
  end_sec        real,
  text           text,
  title          text,
  published_at   date,
  spotify_url    text,
  youtube_id     text
)
language plpgsql
volatile          -- search_logs へ書き込むため
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- ↑ 戻り値の列名（id, text など）とテーブルの列名が衝突したら列名として扱う
  max_keyword_length constant integer := 100;
  max_results        constant integer := 100;
  -- これ未満の長さだとトライグラム索引が使えない
  trigram_min_length constant integer := 3;

  started_at timestamptz := clock_timestamp();
  norm       text := public.normalize_for_search(left(coalesce(keyword, ''), max_keyword_length));
  -- LIKE の特殊文字（\ % _）を文字として扱う
  pattern    text := '%' || replace(replace(replace(norm, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  hits       integer;
begin
  if norm = '' and ep_num is null then
    return;
  end if;

  if char_length(norm) >= trigram_min_length then
    -- 索引で該当行を先に集めてから並べる。
    -- ヒットが少ない語でも全件を順に舐めずに済む
    return query
      with matched as materialized (
        select s.id, s.episode_number, s.start_sec, s.end_sec, s.text
        from public.segments s
        where s.text_norm like pattern
          and (ep_num is null or s.episode_number = ep_num)
      )
      select m.id, m.episode_number, m.start_sec, m.end_sec, m.text,
             e.title, e.published_at, e.spotify_url, e.youtube_id
      from matched m
      join public.episodes e on e.episode_number = m.episode_number
      order by m.episode_number, m.start_sec
      limit max_results;
  else
    -- 1〜2 文字や話数のみの検索は、話数 → 時刻の索引順に読み、100 件で打ち切る
    return query
      select s.id, s.episode_number, s.start_sec, s.end_sec, s.text,
             e.title, e.published_at, e.spotify_url, e.youtube_id
      from public.segments s
      join public.episodes e on e.episode_number = s.episode_number
      where (norm = '' or s.text_norm like pattern)
        and (ep_num is null or s.episode_number = ep_num)
      order by s.episode_number, s.start_sec
      limit max_results;
  end if;

  get diagnostics hits = row_count;
  insert into public.search_logs (keyword_length, has_episode, hit_count, db_ms)
  values (
    char_length(norm),
    ep_num is not null,
    hits,
    (extract(epoch from clock_timestamp() - started_at) * 1000)::integer
  );
end;
$$;

-- 失敗した検索を記録する（API 側から呼ぶ）
create or replace function public.log_search_error(
  keyword_length integer,
  has_episode    boolean,
  error          text
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.search_logs (keyword_length, has_episode, error)
  values (greatest(0, least(keyword_length, 1000)), coalesce(has_episode, false), left(error, 200));
$$;

-- 関数は既定で誰でも実行できるので、一度外してから必要な分だけ付け直す
revoke all on function public.normalize_for_search(text) from public, anon, authenticated;
grant execute on function public.normalize_for_search(text) to service_role;
revoke all on function public.search_segments(text, integer) from public;
revoke all on function public.log_search_error(integer, boolean, text) from public;
grant execute on function public.search_segments(text, integer) to anon, authenticated, service_role;
grant execute on function public.log_search_error(integer, boolean, text) to anon, authenticated, service_role;

commit;

-- -----------------------------------------------------
-- 確認用（実行後に 1 つずつ流す）
-- -----------------------------------------------------
-- select count(*) from public.search_segments('イギギギ', null);      -- ひらがな「いぎぎぎ」でも同じ件数になる
-- select count(*) from public.search_segments('', 100);              -- #100 の先頭 100 件
-- explain analyze select * from public.search_segments('ズンドコベロンチョ', null);
-- select * from public.search_logs order by id desc limit 5;
