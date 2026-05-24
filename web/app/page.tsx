"use client";

import { useState } from "react";
import { supabase, SearchResult } from "@/lib/supabase";

// YouTube へのディープリンク。2秒前から再生して聴き始めの文脈を補う
function toYouTubeUrl(youtubeId: string, startSec: number): string {
  const t = Math.max(0, Math.floor(startSec) - 2);
  return `https://www.youtube.com/watch?v=${youtubeId}&t=${t}`;
}

function toXShareUrl(text: string, epNum: number, youtubeUrl: string | null): string {
  const body = `#うなげろりん #${epNum}\n「${text.slice(0, 60)}${text.length > 60 ? "…" : ""}」`;
  const params = new URLSearchParams({ text: body + (youtubeUrl ? `\n${youtubeUrl}` : "") });
  return `https://twitter.com/intent/tweet?${params}`;
}

function toLineShareUrl(text: string, epNum: number, youtubeUrl: string | null): string {
  const body = `#うなげろりん #${epNum}「${text.slice(0, 60)}${text.length > 60 ? "…" : ""}」${youtubeUrl ? ` ${youtubeUrl}` : ""}`;
  return `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(youtubeUrl ?? "https://unagerorin.vercel.app")}&text=${encodeURIComponent(body)}`;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// ひらがな → カタカナ（U+3041–U+3096 → U+30A1–U+30F6）
function toKatakana(str: string): string {
  return str.replace(/[ぁ-ゖ]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) + 0x60)
  );
}

// カタカナ → ひらがな（U+30A1–U+30F6 → U+3041–U+3096）
function toHiragana(str: string): string {
  return str.replace(/[ァ-ヶ]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

/**
 * 検索バリアントを生成する。
 * NFKC 正規化（全角英数→半角、互換漢字の統一）＋ひらがな・カタカナ両形。
 */
function getSearchVariants(query: string): string[] {
  const base = query.normalize("NFKC");
  const variants = new Set([base, toKatakana(base), toHiragana(base)]);
  return [...variants].filter(Boolean);
}

function highlight(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const variants = getSearchVariants(query);
  const escaped = variants.map(v => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  const matchRe = new RegExp(`^(${escaped.join("|")})$`, "i");
  return parts.map((part, i) =>
    matchRe.test(part) ? (
      <mark key={i} className="bg-yellow-300 rounded-sm px-0.5 text-gray-900">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

// NSKR と同手法: WebkitTextStroke + paintOrder: "stroke fill"
// paintOrder により縁が文字の裏に回り、クリーンな輪郭になる
// 色指定: マユリカの=ピンク / う・な=水色 / げ・ろ=黄緑 / り・ん=オレンジ / !!=濃いピンク
function Logo() {
  const STROKE      = "3px";
  const STROKE_COLOR = "#1a1a1a";
  const FONT         = "var(--font-dela), sans-serif";

  const chars: { char: string; color: string; rotate: number; scale?: number }[] = [
    { char: "う", color: "#40C8FF", rotate: -4 },
    { char: "な", color: "#40C8FF", rotate:  2 },
    { char: "げ", color: "#AAEE00", rotate: -2 },
    { char: "ろ", color: "#AAEE00", rotate:  3 },
    { char: "り", color: "#FF8C00", rotate: -3 },
    { char: "ん", color: "#FF8C00", rotate:  2 },
    { char: "!!", color: "#FF1493", rotate: -2, scale: 0.78 },
  ];

  return (
    <div className="flex flex-col items-center select-none">
      {/* マユリカの（ピンク） */}
      <div className="flex items-center gap-0 mb-1">
        {"マユリカの".split("").map((ch, i) => (
          <span
            key={i}
            style={{
              fontFamily: FONT,
              fontSize: 20,
              color: "#FF6BAE",
              WebkitTextStroke: `2px ${STROKE_COLOR}`,
              paintOrder: "stroke fill",
              lineHeight: 1.2,
            }}
          >
            {ch}
          </span>
        ))}
      </div>

      {/* うなげろりん!! */}
      <div className="flex items-end" style={{ gap: 2 }}>
        {chars.map(({ char, color, rotate, scale = 1 }, i) => (
          <span
            key={i}
            style={{
              fontFamily: FONT,
              display: "inline-block",
              fontSize: `${Math.round(52 * scale)}px`,
              color,
              WebkitTextStroke: `${STROKE} ${STROKE_COLOR}`,
              paintOrder: "stroke fill",
              transform: `rotate(${rotate}deg)`,
              lineHeight: 1.05,
              letterSpacing: "-1px",
            }}
          >
            {char}
          </span>
        ))}
      </div>
    </div>
  );
}

function ExampleChip({ label, onClick }: { label: string; onClick: (v: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onClick(label)}
      className="inline-block bg-orange-50 text-orange-600 border border-orange-200 rounded-full px-2 py-0.5 font-mono text-xs hover:bg-orange-100 transition-colors cursor-pointer"
    >
      {label}
    </button>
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

/**
 * クエリから話数を抽出する。
 * 対応パターン: "#5", "5話", "第5回", "第5話", "ep5", "5" (単独数字)
 * 返り値: { epNum: number | null, keyword: string } — epNum は検出した話数、keyword は残りのテキスト
 */
function parseQuery(raw: string): { epNum: number | null; keyword: string } {
  const s = raw.trim();

  // "#5", "ep5", "EP.5" など
  const m1 = s.match(/^(?:#|[Ee][Pp]\.?\s*)(\d+)\s*(.*)/);
  if (m1) return { epNum: parseInt(m1[1]), keyword: m1[2].trim() };

  // "第5回", "第5話"
  const m2 = s.match(/^第\s*(\d+)\s*[回話]\s*(.*)/);
  if (m2) return { epNum: parseInt(m2[1]), keyword: m2[2].trim() };

  // "5話"
  const m3 = s.match(/^(\d+)\s*話\s*(.*)/);
  if (m3) return { epNum: parseInt(m3[1]), keyword: m3[2].trim() };

  // 単独の数字のみ（前後に文字なし）
  const m4 = s.match(/^(\d+)$/);
  if (m4) return { epNum: parseInt(m4[1]), keyword: "" };

  return { epNum: null, keyword: s };
}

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

    const { epNum, keyword } = parseQuery(query.trim());

    let q = supabase.from("search_results").select("*");

    if (epNum !== null) {
      // 話数フィルタ
      q = q.eq("episode_number", epNum);
    }

    if (keyword) {
      // キーワードフィルタ（ひらがな・カタカナ両対応）
      const variants = getSearchVariants(keyword);
      const orFilter = variants.map(v => `text.ilike.%${v}%`).join(",");
      q = q.or(orFilter);
    }

    const { data, error } = await q
      .order("episode_number")
      .order("start_sec")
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
        <div className="flex flex-col items-center mb-8">
          <Logo />
          <p className="text-gray-500 text-sm tracking-wide mt-2">キーワード検索</p>
        </div>

        {/* 検索フォーム */}
        <form onSubmit={handleSearch} className="flex gap-2 mb-2">
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!e.target.value.trim()) { setResults([]); setSearched(false); }
            }}
            placeholder="キーワード、話数、または「#100 誕生日」"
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

        {/* 使い方ヒント */}
        {!searched && (
          <div className="mb-6 text-xs text-gray-400 space-y-1.5 px-1">
            <p className="font-semibold text-gray-500">使い方</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>🔍 キーワードで検索 → <ExampleChip label="イギギギ" onClick={setQuery} /></span>
              <span>📺 話数で検索 → <ExampleChip label="#100" onClick={setQuery} /> <ExampleChip label="100話" onClick={setQuery} /></span>
              <span>🎯 絞り込み → <ExampleChip label="#5 ビキニ" onClick={setQuery} /></span>
            </div>
            <p className="text-gray-400">ひらがな・カタカナはどちらで入力しても検索できます</p>
          </div>
        )}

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
                    {highlight(r.text, parseQuery(query).keyword || query)}
                  </p>
                </div>

                {/* リンク・共有 */}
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
                  {/* SNS 共有 */}
                  <a
                    href={toXShareUrl(r.text, r.episode_number, r.youtube_id ? toYouTubeUrl(r.youtube_id, r.start_sec) : null)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs px-3 py-1.5 bg-black text-white rounded-lg hover:bg-gray-800 transition-colors text-center whitespace-nowrap font-medium shadow-sm"
                  >
                    𝕏 シェア
                  </a>
                  <a
                    href={toLineShareUrl(r.text, r.episode_number, r.youtube_id ? toYouTubeUrl(r.youtube_id, r.start_sec) : null)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs px-3 py-1.5 bg-[#06C755] text-white rounded-lg hover:bg-[#05a847] transition-colors text-center whitespace-nowrap font-medium shadow-sm"
                  >
                    LINE
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* フッター */}
      <footer className="relative z-10 text-center py-6 text-xs text-gray-400 border-t border-gray-100 space-y-1">
        <p>このサイトはファンが個人で作成した非公式・無料サービスです。収益化は一切行っておりません。</p>
        <p>ラジオ関西・マユリカさん・吉本興業とは一切提携・関係ありません。</p>
      </footer>
    </main>
  );
}
