-- =====================================================
-- 03: 検索結果の並び順（新しい順 / 古い順）を選べるようにする
-- =====================================================
-- 新しい画面のデプロイ前に実行してよい。
-- 引数を省略したときは従来どおり古い順なので、今の画面の動きは変わらない。
--
-- 並び順の基準は公開日 → 話数 → 発言時刻。
-- 傑作選（#1001 以降）は元の回と同じ公開日なので、話数順のときのように最後には来ず、元の回の隣に並ぶ。
-- 新しい順でも、同じ回の中は発言時刻の早い順のまま。

begin;

-- 計測用: どちらの並び順で検索されたか
alter table public.search_logs add column if not exists newest_first boolean;

-- 引数が変わるので作り直す（同名で引数違いの関数が並ぶと API から呼ぶときに曖昧になるため）
drop function if exists public.search_segments(text, integer);

create function public.search_segments(
  keyword      text    default '',
  ep_num       integer default null,
  newest_first boolean default false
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
  newest     boolean := coalesce(newest_first, false);
  hits       integer;
begin
  if norm = '' and ep_num is null then
    return;
  end if;

  -- 並び順の指定は 2 つの分岐で共通。
  -- CASE の片側は常に NULL になるので、newest の真偽で「降順のキー」と「昇順のキー」のどちらかだけが効く
  if char_length(norm) >= trigram_min_length then
    -- 索引で該当行を先に集めてから並べる。ヒットが少ない語でも全件を順に舐めずに済む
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
      order by
        case when newest then e.published_at end desc nulls last,
        case when newest then m.episode_number end desc,
        case when not newest then e.published_at end asc nulls last,
        case when not newest then m.episode_number end asc,
        m.start_sec
      limit max_results;
  else
    -- 1〜2 文字や話数のみの検索
    return query
      select s.id, s.episode_number, s.start_sec, s.end_sec, s.text,
             e.title, e.published_at, e.spotify_url, e.youtube_id
      from public.segments s
      join public.episodes e on e.episode_number = s.episode_number
      where (norm = '' or s.text_norm like pattern)
        and (ep_num is null or s.episode_number = ep_num)
      order by
        case when newest then e.published_at end desc nulls last,
        case when newest then s.episode_number end desc,
        case when not newest then e.published_at end asc nulls last,
        case when not newest then s.episode_number end asc,
        s.start_sec
      limit max_results;
  end if;

  get diagnostics hits = row_count;
  insert into public.search_logs (keyword_length, has_episode, hit_count, db_ms, newest_first)
  values (
    char_length(norm),
    ep_num is not null,
    hits,
    (extract(epoch from clock_timestamp() - started_at) * 1000)::integer,
    newest
  );
end;
$$;

-- 02 で「今後作る関数は anon から実行できない」既定にしたので、必要な分を明示的に付ける
revoke all on function public.search_segments(text, integer, boolean) from public;
grant execute on function public.search_segments(text, integer, boolean) to anon, authenticated, service_role;

commit;

-- -----------------------------------------------------
-- 確認用（実行後に 1 つずつ流す）
-- -----------------------------------------------------
-- select episode_number, text from public.search_segments('誕生日', null, true) limit 3;   -- 最近の回が先頭
-- select episode_number, text from public.search_segments('誕生日', null, false) limit 3;  -- #1 に近い回が先頭
-- select episode_number from public.search_segments('', 100, true) limit 3;               -- #100 の冒頭から時刻順
-- explain analyze select * from public.search_segments('笑', null, true);
-- select newest_first, count(*) from public.search_logs group by 1;
