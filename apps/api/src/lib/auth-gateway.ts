import { createClient } from '@supabase/supabase-js';
import type { Config } from '../config';
import { AppError } from './db';

export interface AuthSession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
}

export type SignInResult = { ok: true; session: AuthSession; userId: string } | { ok: false; reason: 'invalid' | 'email_not_confirmed' };

/** Contrato com o provedor de autenticação; permite testar as rotas sem o Supabase Auth. */
export interface AuthGateway {
  createUnconfirmedUser(input: { email: string; password: string; fullName: string }): Promise<{ userId: string; tokenHash: string }>;
  createConfirmedUser(input: { email: string; fullName: string }): Promise<{ userId: string }>;
  /** Marca o e-mail como confirmado (usado quando a confirmação por e-mail está desligada). */
  confirmEmail(userId: string): Promise<void>;
  deleteUser(userId: string): Promise<void>;
  signIn(email: string, password: string): Promise<SignInResult>;
  verificationToken(email: string): Promise<string | null>;
  recoveryToken(email: string): Promise<string | null>;
  getUserId(accessToken: string): Promise<string | null>;
}

export function createSupabaseGateway(config: Config): AuthGateway {
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, options);
  const publicClient = () => createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY, options);

  return {
    async createUnconfirmedUser({ email, password, fullName }) {
      // createUser funciona com o cadastro público desligado, o que impede contas criadas fora da API.
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: false,
        user_metadata: { full_name: fullName },
      });
      if (error || !data.user) {
        const conflict = error?.status === 422 || /already/i.test(error?.message ?? '');
        if (conflict) throw new AppError(409, 'SIGNUP_CONFLICT', 'Não foi possível concluir o cadastro.');
        throw new AppError(502, 'AUTH_PROVIDER', 'Serviço de autenticação indisponível.');
      }
      const link = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      if (link.error) {
        await admin.auth.admin.deleteUser(data.user.id);
        throw new AppError(502, 'AUTH_PROVIDER', 'Serviço de autenticação indisponível.');
      }
      return { userId: data.user.id, tokenHash: link.data.properties.hashed_token };
    },
    async createConfirmedUser({ email, fullName }) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });
      if (error || !data.user) {
        throw new AppError(409, 'USER_CONFLICT', 'Não foi possível criar o usuário. Verifique se o e-mail já está em uso.');
      }
      return { userId: data.user.id };
    },
    async confirmEmail(userId) {
      const { error } = await admin.auth.admin.updateUserById(userId, { email_confirm: true });
      if (error) throw new AppError(502, 'AUTH_PROVIDER', 'Serviço de autenticação indisponível.');
    },
    async deleteUser(userId) {
      await admin.auth.admin.deleteUser(userId);
    },
    async signIn(email, password) {
      const { data, error } = await publicClient().auth.signInWithPassword({ email, password });
      if (error || !data.session || !data.user) {
        const unconfirmed = error?.code === 'email_not_confirmed' || /not confirmed/i.test(error?.message ?? '');
        return { ok: false, reason: unconfirmed ? 'email_not_confirmed' : 'invalid' };
      }
      return {
        ok: true,
        userId: data.user.id,
        session: {
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
          expires_at: data.session.expires_at,
        },
      };
    },
    async verificationToken(email) {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      return error ? null : data.properties.hashed_token;
    },
    async recoveryToken(email) {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
      return error ? null : data.properties.hashed_token;
    },
    async getUserId(accessToken) {
      const { data, error } = await admin.auth.getUser(accessToken);
      return error || !data.user ? null : data.user.id;
    },
  };
}
