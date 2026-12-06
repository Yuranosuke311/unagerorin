-- =====================================================
-- 02: 公開キー（anon）からテーブルへの直接アクセスを止める
-- =====================================================
-- 新しい画面（/api/search 経由で search_segments を呼ぶ版）が本番にデプロイされてから実行する。
-- 先に実行すると、古い画面の検索（search_results ビューを直接読む）が動かなくなる。
--
-- 実行後の状態:
--   anon / authenticated : search_segments と log_search_error の実行だけできる
--   service_role         : これまでどおり全操作できる（取り込みスクリプトが使用）

begin;

-- 行レベルセキュリティを有効にする。anon 向けのポリシーは作らない＝直接は 1 行も読めない
alter table public.episodes enable row level security;
alter table public.segments enable row level security;

-- 書き込み・削除を含む権限をすべて外す（RLS と二重の守り）
revoke all on table public.episodes from anon, authenticated;
revoke all on table public.segments from anon, authenticated;
revoke all on sequence public.segments_id_seq from anon, authenticated;

-- 内部用の正規化関数。01 で外したはずの実行権限が anon に残っていたので、ここで確実に外す
revoke execute on function public.normalize_for_search(text) from public, anon, authenticated;

-- 旧画面用のビュー。作成者の権限で動き RLS を素通りするので削除する
drop view if exists public.search_results;

-- 旧画面用の索引（正規化前の text 用・話数単独）。01 で作った索引に置き換わったので削除する
drop index if exists public.segments_text_trgm_idx;
drop index if exists public.segments_episode_idx;

-- 今後 public に作るテーブル・関数に、anon への権限が自動で付かないようにする
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated, public;

commit;

-- -----------------------------------------------------
-- 確認用（すべて「書き込み不可・直接読み取り不可」になっていること）
-- -----------------------------------------------------
-- select table_name, privilege_type from information_schema.role_table_grants
--  where grantee in ('anon', 'authenticated') and table_schema = 'public';   -- 0 行になる
-- select relname, relrowsecurity from pg_class
--  where relname in ('episodes', 'segments', 'search_logs');                   -- すべて true
-- select grantee, privilege_type from information_schema.routine_privileges
--  where routine_schema = 'public' and routine_name = 'normalize_for_search';  -- anon / authenticated が出ない
