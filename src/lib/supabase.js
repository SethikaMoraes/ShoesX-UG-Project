import { createClient } from '@supabase/supabase-js';

// VIVA-SHOW: Supabase external API setup. This one client is used for database tables,
// authentication sessions, row-level-security-aware queries, and storage access.
const supabaseUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const hasSupabaseConfig = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = hasSupabaseConfig
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        // VIVA-SHOW: Supabase Auth keeps the logged-in user alive across refreshes.
        // Persist browser sessions so auth survives refresh/navigation.
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const requireSupabase = () => {
  if (!supabase) {
    throw new Error('Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
  }

  return supabase;
};
