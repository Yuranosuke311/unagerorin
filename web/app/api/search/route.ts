import { NextRequest } from "next/server";
import { MAX_QUERY_LENGTH, parseQuery, parseSortOrder, type SearchResult } from "@/lib/query";
import { createServerSupabase } from "@/lib/supabase-server";

// 同じ検索語の結果は Vercel の CDN にキャッシュする。
// 新しい回は週 1 回しか増えないので、半日は使い回し、その後 1 日は裏で更新しながら古い結果を返す
const CACHE_CONTROL_OK = "public, s-maxage=43200, stale-while-revalidate=86400";
const CACHE_CONTROL_ERROR = "no-store";

function errorResponse(status: number, message: string) {
  return Response.json(
    { error: message },
    { status, headers: { "Cache-Control": CACHE_CONTROL_ERROR } },
  );
}

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("q") ?? "";
  if (raw.length > MAX_QUERY_LENGTH * 2) {
    return errorResponse(400, `検索語は ${MAX_QUERY_LENGTH} 文字以内で入力してください`);
  }

  const { epNum, keyword } = parseQuery(raw);
  // 未指定・不正な値は既定（新しい順）にそろえる。CDN のキャッシュは URL ごとなので並び順ごとに別に持つ
  const sort = parseSortOrder(request.nextUrl.searchParams.get("sort"));
  if (!keyword && epNum === null) {
    return errorResponse(400, "検索語を入力してください");
  }

  const supabase = createServerSupabase();
  const startedAt = performance.now();
  const { data, error } = await supabase.rpc("search_segments", {
    keyword,
    ep_num: epNum,
    newest_first: sort === "new",
  });
  const dbMs = Math.round(performance.now() - startedAt);

  if (error) {
    // 検索語そのものはログに残さない
    console.error(JSON.stringify({ event: "search_error", code: error.code, message: error.message, dbMs }));
    await supabase
      .rpc("log_search_error", {
        keyword_length: keyword.length,
        has_episode: epNum !== null,
        error: `${error.code ?? ""} ${error.message}`,
      })
      .then(({ error: logError }) => {
        if (logError) console.error(JSON.stringify({ event: "log_search_error_failed", message: logError.message }));
      });
    return errorResponse(502, "検索に失敗しました。時間をおいてもう一度お試しください");
  }

  const results = (data ?? []) as SearchResult[];
  return Response.json(
    { results },
    {
      headers: {
        "Cache-Control": CACHE_CONTROL_OK,
        "Server-Timing": `db;dur=${dbMs}`,
      },
    },
  );
}
