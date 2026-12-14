import { createClient as createSupabaseClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * DocSign-style Supabase browser client.
 * Uses only the publishable key (safe for frontend code).
 * When the env vars are missing (offline mode) the app keeps working
 * with local IndexedDB storage and getSupabase() returns null.
 */

let browserClient: SupabaseClient | null = null;
let initFailed = false;

/** Returns the shared Supabase client, or null when Supabase is not configured. */
export function getSupabase(): SupabaseClient | null {
  if (browserClient) return browserClient;
  if (initFailed) return null;

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

  if (!supabaseUrl?.trim() || !publishableKey?.trim()) {
    initFailed = true;
    return null;
  }

  try {
    new URL(supabaseUrl.trim());
  } catch {
    initFailed = true;
    return null;
  }

  browserClient = createSupabaseClient(supabaseUrl.trim(), publishableKey.trim());
  return browserClient;
}
