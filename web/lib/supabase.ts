import { createClient } from "@supabase/supabase-js";

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export type SearchResult = {
  id: number;
  episode_number: number;
  start_sec: number;
  end_sec: number;
  text: string;
  title: string;
  published_at: string;
  spotify_url: string | null;
  youtube_id: string | null;
};
