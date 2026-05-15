"use client";

import { useState } from "react";
import { supabase, SearchResult } from "@/lib/supabase";

function toYouTubeUrl(youtubeId: string, startSec: number): string {
  return `https://www.youtube.com/watch?v=${youtubeId}&t=${Math.floor(startSec)}`;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function highlight(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((part, i) =>
    part.toLowerCase() === query.toLowerCase() ? (
      <mark key={i} className="bg-yellow-300 rounded-sm px-0.5 text-gray-900">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

function Deco() {
  const c = "absolute pointer-events-none";
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none z-0" aria-hidden>
      {/* 円 */}
      <div className={`${c} rounded-full`} style={{ top: -32, left: -32, width: 160, height: 160, background: "rgba(253,224,71,0.55)" }} />
      <div className={`${c} rounded-full`} style={{ top: 96, right: -40, width: 128, height: 128, background: "rgba(125,211,252,0.50)" }} />
      <div className={`${c} rounded-full`} style={{ top: 260, left: 16, width: 64, height: 64, background: "rgba(74,222,128,0.50)" }} />
      <div className={`${c} rounded-full`} style={{ bottom: 192, left: -24, width: 96, height: 96, background: "rgba(249,168,212,0.55)" }} />
      <div className={`${c} rounded-full`} style={{ bottom: 64, right: 40, width: 80, height: 80, background: "rgba(216,180,254,0.50)" }} />
      <div className={`${c} rounded-full`} style={{ bottom: 320, right: 8, width: 40, height: 40, background: "rgba(251,146,60,0.60)" }} />
      {/* 四角 */}
      <div className={`${c} rounded-lg`} style={{ top: 64, right: 96, width: 56, height: 56, background: "rgba(253,186,116,0.55)", transform: "rotate(12deg)" }} />
      <div className={`${c} rounded-md`} style={{ top: 192, left: 8, width: 40, height: 40, background: "rgba(45,212,191,0.50)", transform: "rotate(45deg)" }} />
      <div className={`${c} rounded-lg`} style={{ top: 384, right: 24, width: 64, height: 64, background: "rgba(244,114,182,0.45)", transform: "rotate(-12deg)" }} />
      <div className={`${c} rounded-lg`} style={{ bottom: 128, left: 48, width: 48, height: 48, background: "rgba(96,165,250,0.50)", transform: "rotate(12deg)" }} />
      <div className={`${c} rounded-sm`} style={{ bottom: 40, right: 128, width: 32, height: 32, background: "rgba(250,204,21,0.60)", transform: "rotate(45deg)" }} />
      <div className={`${c} rounded-sm`} style={{ top: 320, left: 64, width: 24, height: 24, background: "rgba(34,197,94,0.55)", transform: "rotate(12deg)" }} />
    </div>
  );
}

const CARD_ACCENTS = [
  "border-l-sky-400",
  "border-l-green-400",
  "border-l-orange-400",
  "border-l-purple-400",
  "border-l-pink-400",
  "border-l-teal-400",
];

export default function Home() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;

    setLoading(true);
    setSearched(true);

    const { data, error } = await supabase
      .from("search_results")
      .select("*")
      .ilike("text", `%${query.trim()}%`)
      .order("episode_number")
      .limit(100);

    if (error) console.error(error);
    else setResults(data ?? []);

    setLoading(false);
  }

  return (
    <main className="min-h-screen bg-white text-gray-800 relative overflow-hidden">
      <Deco />
      <div className="max-w-2xl mx-auto px-4 py-10 relative z-10">

        {/* ロゴ */}
        <div className="flex flex-col items-center mb-10">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt="マユリカのうなげろりん"
            style={{ width: 320, mixBlendMode: "multiply" }}
          />
          <p className="text-gray-500 text-sm tracking-wide">キーワード検索</p>
        </div>

        {/* 検索フォーム */}
        <form onSubmit={handleSearch} className="flex gap-2 mb-6">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="キーワードを入力..."
            className="flex-1 px-4 py-3 rounded-xl bg-white border-2 border-gray-200 focus:outline-none focus:border-orange-400 text-gray-800 placeholder-gray-400 shadow-sm"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-6 py-3 bg-orange-500 text-white rounded-xl font-bold hover:bg-orange-600 disabled:opacity-50 transition-colors shadow-sm"
          >
            {loading ? "検索中..." : "検索"}
          </button>
        </form>

        {/* 件数 */}
        {searched && !loading && (
          <p className="text-sm text-gray-500 mb-4 font-medium">
            {results.length > 0
              ? `${results.length} 件見つかりました`
              : "該当する発言が見つかりませんでした"}
          </p>
        )}

        {/* 検索結果 */}
        <div className="space-y-3">
          {results.map((r, i) => (
            <div
              key={r.id}
              className={`bg-white rounded-xl border border-gray-100 border-l-4 ${CARD_ACCENTS[i % CARD_ACCENTS.length]} p-4 shadow-sm hover:shadow-md transition-shadow`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="text-xs font-bold text-white bg-orange-500 px-2 py-0.5 rounded-full">
                      #{r.episode_number}
                    </span>
                    <span className="text-xs text-gray-400 font-mono">
                      {formatTime(r.start_sec)}
                    </span>
                  </div>
                  <p className="text-xs text-gray-400 mb-1.5 truncate">
                    {r.title}
                  </p>
                  <p className="text-gray-700 text-sm leading-relaxed">
                    {highlight(r.text, query)}
                  </p>
                </div>

                {/* リンク */}
                <div className="flex flex-col gap-1.5 shrink-0">
                  {r.youtube_id && (
                    <a
                      href={toYouTubeUrl(r.youtube_id, r.start_sec)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs px-3 py-1.5 bg-red-500 text-white rounded-lg hover:bg-red-600 transition-colors text-center whitespace-nowrap font-medium shadow-sm"
                    >
                      ▶ YouTube
                    </a>
                  )}
                  {r.spotify_url && (
                    <a
                      href={r.spotify_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs px-3 py-1.5 bg-green-500 text-white rounded-lg hover:bg-green-600 transition-colors text-center whitespace-nowrap font-medium shadow-sm"
                    >
                      ♪ Spotify
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* フッター */}
      <footer className="relative z-10 text-center py-6 text-xs text-gray-400 border-t border-gray-100">
        このサイトはファンが個人で作成した非公式サービスです。マユリカ・吉本興業とは一切関係ありません。
      </footer>
    </main>
  );
}
