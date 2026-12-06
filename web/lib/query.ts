// 画面と検索 API の両方で使う、検索語の解析ロジック

/** 検索語の最大文字数。DB 側の search_segments も同じ値で切り詰める */
export const MAX_QUERY_LENGTH = 100;

/** 1 回の検索で返す最大件数。DB 側の search_segments の max_results（現在 100）と同じ値にする */
export const MAX_RESULTS = 100;

/** 話数として受け付ける上限（傑作選は 1001 以降の番号を使っている） */
const MAX_EPISODE_NUMBER = 9999;

export type SearchResult = {
  id: number;
  episode_number: number;
  start_sec: number;
  end_sec: number;
  text: string;
  title: string;
  published_at: string | null;
  spotify_url: string | null;
  youtube_id: string | null;
};

/** 検索結果の並び順。new = 公開日の新しい回から、old = 古い回から */
export type SortOrder = "new" | "old";
export const DEFAULT_SORT_ORDER: SortOrder = "new";

export function parseSortOrder(value: string | null): SortOrder {
  return value === "old" ? "old" : DEFAULT_SORT_ORDER;
}

export type ParsedQuery = { epNum: number | null; keyword: string };

function toEpisodeNumber(digits: string): number | null {
  const n = parseInt(digits, 10);
  return n >= 1 && n <= MAX_EPISODE_NUMBER ? n : null;
}

/**
 * クエリから話数を抽出する。
 * 対応パターン: "#5", "5話", "第5回", "第5話", "ep5", "5" (単独数字)
 * 返り値: epNum は検出した話数、keyword は残りのテキスト
 */
export function parseQuery(raw: string): ParsedQuery {
  const s = raw.normalize("NFKC").trim().slice(0, MAX_QUERY_LENGTH);

  const patterns = [
    /^(?:#|[Ee][Pp]\.?\s*)(\d+)\s*(.*)$/, // "#5", "ep5", "EP.5"
    /^第\s*(\d+)\s*[回話]\s*(.*)$/,        // "第5回", "第5話"
    /^(\d+)\s*話\s*(.*)$/,                // "5話"
    /^(\d+)()$/,                          // 単独の数字のみ
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (!m) continue;
    const epNum = toEpisodeNumber(m[1]);
    // 範囲外の数字は話数とみなさず、そのままキーワードとして扱う
    if (epNum === null) break;
    return { epNum, keyword: m[2].trim() };
  }
  return { epNum: null, keyword: s };
}

// ひらがな → カタカナ（U+3041–U+3096 → U+30A1–U+30F6）
function toKatakana(str: string): string {
  return str.replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

// カタカナ → ひらがな（U+30A1–U+30F6 → U+3041–U+3096）
function toHiragana(str: string): string {
  return str.replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

/**
 * ハイライト用に、検索語のひらがな形・カタカナ形をそろえて返す。
 * 検索そのものは DB 側（normalize_for_search）で表記ゆれを吸収している。
 */
export function getHighlightVariants(keyword: string): string[] {
  const base = keyword.normalize("NFKC");
  return [...new Set([base, toKatakana(base), toHiragana(base)])].filter(Boolean);
}
