import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { must, supabase } from './client';
import type { Customer, Profile } from './types';

interface AuthContextValue {
  session: Session | null;
  loading: boolean;
  profile: Profile | null;
  customer: Customer | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

/** Rascunho da Nova venda: guardado na aba e apagado ao sair. */
export const SALE_DRAFT_KEY = 'alta:nova-venda';

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;
  const identity = useQuery({
    queryKey: ['identity', userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const profile = must(await supabase.from('profiles').select('id, role, full_name, active').eq('id', userId!).maybeSingle()) as Profile | null;
      const customer = must(await supabase.from('customers').select('*').eq('user_id', userId!).maybeSingle()) as Customer | null;
      return { profile, customer };
    },
  });

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      loading: !ready || (Boolean(userId) && identity.isLoading),
      profile: identity.data?.profile ?? null,
      customer: identity.data?.customer ?? null,
      refresh: async () => {
        await queryClient.invalidateQueries({ queryKey: ['identity'] });
      },
      signOut: async () => {
        await supabase.auth.signOut();
        sessionStorage.removeItem(SALE_DRAFT_KEY);
        queryClient.clear();
      },
    }),
    [session, ready, userId, identity.isLoading, identity.data, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth precisa estar dentro de AuthProvider');
  return context;
}

export function homeFor(role: string | undefined) {
  if (role === 'admin') return '/admin';
  if (role === 'operator') return '/operacao';
  return '/portal';
}
