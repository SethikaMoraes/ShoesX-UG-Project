import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { hasSupabaseConfig, requireSupabase } from '../lib/supabase';
import { useAuth } from './AuthContext';

const FavouritesContext = createContext(null);

const normalizeId = (value) => String(value ?? '').trim();

export function FavouritesProvider({ children }) {
  const { user } = useAuth();
  const [favourites, setFavourites] = useState([]);
  const [pendingIds, setPendingIds] = useState([]);
  const favouritesRef = useRef(favourites);

  useEffect(() => {
    favouritesRef.current = favourites;
  }, [favourites]);

  useEffect(() => {
    let active = true;

    const loadRemoteFavourites = async () => {
      if (!user?.uid || !hasSupabaseConfig) {
        if (active) {
          setFavourites([]);
          setPendingIds([]);
        }
        return;
      }

      try {
        const client = requireSupabase();
        const { data, error } = await client
          .from('user_favourites')
          .select('product_id')
          .eq('user_id', user.uid);

        if (error) {
          throw error;
        }

        if (!active) return;
        const ids = Array.from(
          new Set((data || []).map((entry) => normalizeId(entry.product_id)).filter(Boolean)),
        );
        setFavourites(ids);
      } catch {
        if (!active) return;
        setFavourites([]);
      }
    };

    loadRemoteFavourites();
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const toggleFavourite = async (productId) => {
    if (!user?.uid) return false;

    const id = normalizeId(productId);
    if (!id || pendingIds.includes(id)) return false;

    const current = favouritesRef.current;
    const exists = current.includes(id);
    const next = exists ? current.filter((item) => item !== id) : [...current, id];

    setPendingIds((items) => [...items, id]);
    setFavourites(next);

    try {
      if (user?.uid && hasSupabaseConfig) {
        const client = requireSupabase();
        const response = exists
          ? await client
              .from('user_favourites')
              .delete()
              .eq('user_id', user.uid)
              .eq('product_id', id)
          : await client
              .from('user_favourites')
              .upsert({ user_id: user.uid, product_id: id }, { onConflict: 'user_id,product_id' });

        if (response.error) {
          throw response.error;
        }
      }
    } catch {
      setFavourites(current);
      setPendingIds((items) => items.filter((item) => item !== id));
      return false;
    }

    setPendingIds((items) => items.filter((item) => item !== id));
    return true;
  };

  const isFavourite = (productId) => {
    const id = normalizeId(productId);
    return favourites.includes(id);
  };

  const clearFavourites = () => {
    setFavourites([]);
    setPendingIds([]);

    if (user?.uid && hasSupabaseConfig) {
      const client = requireSupabase();
      client
        .from('user_favourites')
        .delete()
        .eq('user_id', user.uid)
        .catch(() => {});
    }
  };

  const isFavouritePending = (productId) => pendingIds.includes(normalizeId(productId));

  const value = useMemo(
    () => ({
      favourites,
      favouritesCount: favourites.length,
      toggleFavourite,
      isFavourite,
      isFavouritePending,
      clearFavourites,
    }),
    [favourites, pendingIds],
  );

  return <FavouritesContext.Provider value={value}>{children}</FavouritesContext.Provider>;
}

export function useFavourites() {
  const context = useContext(FavouritesContext);
  if (!context) {
    throw new Error('useFavourites must be used inside FavouritesProvider.');
  }
  return context;
}
