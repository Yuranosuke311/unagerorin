"use client";

import { useRef, useState } from "react";
import {
  DEFAULT_SORT_ORDER,
  getHighlightVariants,
  MAX_RESULTS,
  parseQuery,
  type SearchResult,
  type SortOrder,
} from "@/lib/query";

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

// DB の値をそのまま href に入れるので、https 以外（javascript: など）は表示しない
function isHttpsUrl(url: string | null): url is string {
  return !!url && url.startsWith("https://");
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function highlight(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const variants = getHighlightVariants(query);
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

const SORT_OPTIONS: { key: SortOrder; label: string; icon: string }[] = [
  { key: "new", label: "新しい順", icon: "↓" },
  { key: "old", label: "古い順", icon: "↑" },
];

function SortToggle({ value, onChange }: { value: SortOrder; onChange: (v: SortOrder) => void }) {
  return (
    <div className="flex items-center gap-3 mb-3">
      <span id="sort-label" className="text-sm font-bold text-gray-700 shrink-0 whitespace-nowrap">並び順</span>
      <div
        role="group"
        aria-labelledby="sort-label"
        className="flex flex-1 sm:flex-none rounded-xl border-2 border-orange-300 bg-white p-1 shadow-sm"
      >
        {SORT_OPTIONS.map(({ key, label, icon }) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            onClick={() => onChange(key)}
            className={`flex-1 sm:flex-none sm:min-w-28 px-3 py-2 rounded-lg whitespace-nowrap text-sm font-bold transition-colors ${
              value === key ? "bg-orange-500 text-white shadow" : "text-gray-600 hover:bg-orange-50"
            }`}
          >
            <span aria-hidden="true" className="mr-1">{icon}</span>
            {label}
          </button>
        ))}
      </div>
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
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // 結果を出した時点の検索語。入力欄を書き換えてもハイライトがずれないよう分けて持つ
  const [highlightTerm, setHighlightTerm] = useState("");
  const [sortOrder, setSortOrder] = useState<SortOrder>(DEFAULT_SORT_ORDER);
  // 結果を出した時点の検索語。並び順を切り替えたとき、入力欄ではなくこの語で検索し直す
  const [lastQuery, setLastQuery] = useState("");
  // 連続で検索したとき、前の検索の遅れた応答で結果が上書きされないようにする
  const inFlight = useRef<AbortController | null>(null);

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    runSearch(trimmed, sortOrder);
  }

  function handleSortChange(next: SortOrder) {
    if (next === sortOrder) return;
    setSortOrder(next);
    if (lastQuery) runSearch(lastQuery, next);
  }

  async function runSearch(trimmed: string, sort: SortOrder) {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

    setLoading(true);
    setSearched(true);
    setErrorMessage(null);

    try {
      const params = new URLSearchParams({ q: trimmed, sort });
      const res = await fetch(`/api/search?${params}`, {
        signal: controller.signal,
      });
      // サーバーが落ちたときは JSON でない応答が返ることがあるので、読めなくても止まらないようにする
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(body.results)) {
        throw new Error(body.error ?? "検索に失敗しました。時間をおいてもう一度お試しください");
      }
      setResults(body.results);
      setHighlightTerm(parseQuery(trimmed).keyword);
      setLastQuery(trimmed);
    } catch (err) {
      if (controller.signal.aborted) return;
      // 失敗したときに前回の結果が残ると「検索できた」ように見えるので消す
      setResults([]);
      setErrorMessage(err instanceof Error ? err.message : "検索に失敗しました");
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
      }
    }
  }

  // 並び順は「回の順番」を入れ替えるもので、同じ回の中は常に発言時刻順。
  // そのため結果が 1 つの回だけのとき（話数を指定した検索も含む）は、切り替えても並びが変わらないので出さない。
  // ただし件数が上限に達していれば、表示しきれていない別の回があるかもしれないので出す
  const spansEpisodes = new Set(results.map(r => r.episode_number)).size > 1;
  const mayHaveMore = results.length >= MAX_RESULTS && parseQuery(lastQuery).epNum === null;
  const canSort = spansEpisodes || mayHaveMore;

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
              if (!e.target.value.trim()) { inFlight.current?.abort(); setResults([]); setSearched(false); setErrorMessage(null); }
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

        {/* 並び順。切り替えて検索し直している間も消さない（消えると押せたのか分からなくなる） */}
        {searched && !errorMessage && canSort && (
          <SortToggle value={sortOrder} onChange={handleSortChange} />
        )}

        {/* 件数 */}
        {searched && !loading && (
          errorMessage ? (
            <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-4 font-medium">
              {errorMessage}
            </p>
          ) : (
            <p className="text-sm text-gray-500 font-medium mb-4">
              {results.length > 0
                ? `${results.length} 件見つかりました`
                : "該当する発言が見つかりませんでした"}
            </p>
          )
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
                    {highlight(r.text, highlightTerm)}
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
                  {isHttpsUrl(r.spotify_url) && (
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
