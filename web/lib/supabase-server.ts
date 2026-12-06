// サーバー側（Route Handler）専用の Supabase クライアント。
// ブラウザから import しないこと: キーをクライアントのバンドルに含めないため、
// 検索はすべて /api/search 経由で行う。
import { createClient } from "@supabase/supabase-js";

/** Supabase への 1 リクエストの上限。超えたら打ち切ってエラーを返す */
const SUPABASE_TIMEOUT_MS = 8000;

function requireEnv(...names: string[]): string {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  throw new Error(`環境変数 ${names.join(" / ")} が未設定です`);
}

export function createServerSupabase() {
  // NEXT_PUBLIC_* は旧構成（ブラウザから直接検索していた頃）の名前。移行期間のため両方受け付ける
  const url = requireEnv("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL");
  const key = requireEnv("SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY");

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS) }),
    },
  });
}
