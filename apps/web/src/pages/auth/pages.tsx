import { formatCpf, formatPhone, onlyDigits, passwordSchema, type SignupInput, signupSchema } from '@alta/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AddressFields } from '@/components/address-fields';
import { Logo } from '@/components/brand';
import { LoadingState, SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ApiError, api, supabase } from '@/lib/client';
import { homeFor, useAuth } from '@/lib/auth';

function AuthShell({ title, description, children, wide }: { title: string; description?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="site flex min-h-svh flex-col items-center px-4 py-10">
      <Logo variant="stacked" className="mb-10" />
      <div className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
        <h1 className="display text-4xl">{title}</h1>
        {description && <p className="mt-2 text-sm text-muted-foreground">{description}</p>}
        <div className="mt-8">{children}</div>
      </div>
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="border border-destructive/40 p-3 text-sm text-destructive" role="alert">
      {message}
    </p>
  );
}

export function LoginPage() {
  const { session, profile, loading } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [staffMode, setStaffMode] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);

  if (!loading && session && profile) return <Navigate to={homeFor(profile.role)} replace />;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setNeedsVerification(false);
    try {
      const result = await api<{ session: { access_token: string; refresh_token: string }; role: string }>('/api/auth/login', { body: { identifier: identifier.trim(), password } });
      await supabase.auth.setSession(result.session);
      navigate(homeFor(result.role), { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setNeedsVerification(e instanceof ApiError && e.code === 'EMAIL_NOT_CONFIRMED');
    } finally {
      setPending(false);
    }
  }

  async function resend() {
    await api('/api/auth/resend-verification', { body: { identifier: identifier.trim() } }).catch(() => {});
    toast.success('Se houver um cadastro pendente, enviamos um novo link para o e-mail informado.');
  }

  return (
    <AuthShell title="Entrar" description={staffMode ? 'Acesso da equipe Alta Decants.' : 'Use seu CPF e senha para acessar o portal.'}>
      <form onSubmit={submit} className="space-y-4">
        {staffMode ? (
          <TextField label="E-mail" name="identifier" type="email" autoComplete="username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
        ) : (
          <TextField label="CPF" name="identifier" inputMode="numeric" autoComplete="username" required value={formatCpf(identifier)} onChange={(e) => setIdentifier(onlyDigits(e.target.value))} />
        )}
        <TextField label="Senha" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <FormError message={error} />
        {needsVerification && (
          <Button type="button" variant="outline" className="w-full" onClick={resend}>
            Reenviar confirmação de e-mail
          </Button>
        )}
        <SubmitButton type="submit" pending={pending} className="w-full" size="lg">
          Entrar
        </SubmitButton>
      </form>
      <div className="mt-6 flex flex-col gap-2 text-sm">
        <Link to="/recuperar-senha" className="text-primary hover:underline">
          Esqueci minha senha
        </Link>
        <p className="text-muted-foreground">
          Ainda não tem conta?{' '}
          <Link to="/criar-conta" className="text-primary hover:underline">
            Criar minha conta
          </Link>
        </p>
        <button
          type="button"
          className="mt-4 text-left text-xs text-muted-foreground hover:text-foreground"
          onClick={() => {
            setStaffMode(!staffMode);
            setIdentifier('');
            setError(null);
          }}
        >
          {staffMode ? 'Sou cliente: entrar com CPF' : 'Sou da equipe: entrar com e-mail'}
        </button>
      </div>
    </AuthShell>
  );
}

export function SignupPage() {
  const form = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
    defaultValues: { full_name: '', cpf: '', email: '', phone: '', password: '', accept_terms: false as unknown as true, address: { cep: '', street: '', number: '', complement: '', neighborhood: '', city: '', state: '' } },
  });
  const { register, watch, setValue, formState } = form;
  const [serverError, setServerError] = useState<string | null>(null);
  const [done, setDone] = useState<{ email: string; status: string } | null>(null);

  const onSubmit = form.handleSubmit(async (values) => {
    setServerError(null);
    try {
      const result = await api<{ status: string }>('/api/auth/signup', { body: signupSchema.parse(values) });
      setDone({ email: values.email, status: result.status });
    } catch (e) {
      setServerError((e as Error).message);
    }
  });

  if (done?.status === 'pending_approval') {
    return (
      <AuthShell title="Cadastro recebido">
        <div className="space-y-4 border bg-card p-6">
          <CheckCircle2 className="size-7 text-primary" />
          <p>Seu cadastro foi enviado para a Alta Decants.</p>
          <p className="text-sm text-muted-foreground">Assim que ele for aprovado, você já pode entrar no portal com seu CPF e a senha que criou.</p>
          <Button asChild variant="outline">
            <Link to="/entrar">Ir para o login</Link>
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Confirme seu e-mail">
        <div className="space-y-4 border bg-card p-6">
          <MailCheck className="size-7 text-primary" />
          <p>
            Enviamos um link de confirmação para <strong>{done.email}</strong>.
          </p>
          <p className="text-sm text-muted-foreground">Depois de confirmar, seu cadastro segue para aprovação da Alta Decants. Avisaremos por e-mail assim que o acesso for liberado.</p>
          <Button asChild variant="outline">
            <Link to="/entrar">Ir para o login</Link>
          </Button>
        </div>
      </AuthShell>
    );
  }

  const e = formState.errors;
  return (
    <AuthShell wide title="Criar minha conta" description="O portal é exclusivo para acompanhar seus decants e envios. Todo cadastro passa por aprovação da Alta Decants.">
      <FormProvider {...form}>
        <form onSubmit={onSubmit} className="space-y-8" noValidate>
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="eyebrow mb-4">Seus dados</legend>
            <TextField className="sm:col-span-2" label="Nome completo" autoComplete="name" {...register('full_name')} error={e.full_name?.message} />
            <TextField label="CPF" inputMode="numeric" value={formatCpf(watch('cpf') ?? '')} onChange={(ev) => setValue('cpf', onlyDigits(ev.target.value), { shouldValidate: formState.isSubmitted })} error={e.cpf?.message} name="cpf" />
            <TextField label="WhatsApp" inputMode="tel" autoComplete="tel" value={formatPhone(watch('phone') ?? '')} onChange={(ev) => setValue('phone', onlyDigits(ev.target.value), { shouldValidate: formState.isSubmitted })} error={e.phone?.message} name="phone" />
            <TextField label="E-mail" type="email" autoComplete="email" {...register('email')} error={e.email?.message} />
            <TextField label="Senha" type="password" autoComplete="new-password" hint="Ao menos 8 caracteres, com letras e números." {...register('password')} error={e.password?.message} />
          </fieldset>
          <fieldset>
            <legend className="eyebrow mb-4">Endereço de entrega</legend>
            <AddressFields />
          </fieldset>
          <div>
            <label className="flex items-start gap-3 text-sm">
              <Checkbox checked={Boolean(watch('accept_terms'))} onCheckedChange={(checked) => setValue('accept_terms', (checked === true) as true, { shouldValidate: formState.isSubmitted })} className="mt-0.5" />
              <span>
                Li e aceito os{' '}
                <Link to="/termos" target="_blank" className="text-primary underline">
                  termos de uso
                </Link>{' '}
                e a{' '}
                <Link to="/privacidade" target="_blank" className="text-primary underline">
                  política de privacidade
                </Link>
                .
              </span>
            </label>
            {e.accept_terms && <p className="mt-1 text-xs text-destructive">{e.accept_terms.message}</p>}
          </div>
          <FormError message={serverError} />
          <SubmitButton type="submit" pending={formState.isSubmitting} size="lg" className="w-full">
            Criar minha conta
          </SubmitButton>
          <p className="text-sm text-muted-foreground">
            Já tem conta?{' '}
            <Link to="/entrar" className="text-primary hover:underline">
              Entrar
            </Link>
          </p>
        </form>
      </FormProvider>
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [state, setState] = useState<'pending' | 'ok' | 'error'>('pending');
  const tokenHash = params.get('token_hash');
  const type = params.get('type');
  const attempted = useRef(false);

  useEffect(() => {
    // O token é de uso único: uma segunda chamada falharia mesmo com a confirmação concluída.
    if (attempted.current) return;
    attempted.current = true;
    if (!tokenHash) {
      setState('error');
      return;
    }
    supabase.auth.verifyOtp({ token_hash: tokenHash, type: type === 'signup' ? 'signup' : 'magiclink' }).then(({ error }) => {
      setState(error ? 'error' : 'ok');
    });
  }, [tokenHash, type]);

  if (state === 'pending') return <AuthShell title="Confirmando seu e-mail"><LoadingState rows={1} /></AuthShell>;
  if (state === 'error') {
    return (
      <AuthShell title="Este link já foi usado ou expirou" description="Se você já confirmou seu e-mail, é só entrar. Se ainda não, entre com seu CPF e senha para receber um novo link.">
        <Button asChild>
          <Link to="/entrar">Ir para o login</Link>
        </Button>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="E-mail confirmado">
      <div className="space-y-4 border bg-card p-6">
        <CheckCircle2 className="size-7 text-primary" />
        <p>Cadastro recebido. Seu acesso está aguardando aprovação da Alta Decants.</p>
        <p className="text-sm text-muted-foreground">Avisaremos por e-mail quando estiver liberado.</p>
        <Button asChild variant="outline">
          <Link to="/portal">Acompanhar meu cadastro</Link>
        </Button>
      </div>
    </AuthShell>
  );
}

export function RecoverPage() {
  const [identifier, setIdentifier] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const isEmail = identifier.includes('@');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    await api('/api/auth/recover', { body: { identifier: identifier.trim() } }).catch(() => {});
    setPending(false);
    setSent(true);
  }

  return (
    <AuthShell title="Recuperar senha" description="Informe seu CPF. Se você for da equipe, use seu e-mail.">
      {sent ? (
        <div className="space-y-4 border bg-card p-6">
          <p>Se houver uma conta com estes dados, enviamos um link para o e-mail cadastrado.</p>
          <Button asChild variant="outline">
            <Link to="/entrar">Voltar ao login</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <TextField label="CPF ou e-mail da equipe" name="identifier" required value={isEmail || /[a-z]/i.test(identifier) ? identifier : formatCpf(identifier)} onChange={(e) => setIdentifier(e.target.value)} />
          <SubmitButton type="submit" pending={pending} className="w-full">
            Enviar link
          </SubmitButton>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [verified, setVerified] = useState<boolean | null>(null);
  const tokenHash = params.get('token_hash');
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    if (!tokenHash) {
      setVerified(false);
      return;
    }
    supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' }).then(({ error: e }) => setVerified(!e));
  }, [tokenHash]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const check = passwordSchema.safeParse(password);
    if (!check.success) {
      setError(check.error.issues[0]?.message ?? 'Senha inválida.');
      return;
    }
    setPending(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setPending(false);
    if (updateError) {
      setError('Não foi possível salvar a nova senha. Tente uma senha diferente da anterior.');
      return;
    }
    toast.success('Senha redefinida.');
    navigate('/portal', { replace: true });
  }

  if (verified === null) return <AuthShell title="Redefinir senha"><LoadingState rows={1} /></AuthShell>;
  if (!verified) {
    return (
      <AuthShell title="Link inválido ou expirado" description="Solicite um novo link de recuperação.">
        <Button asChild>
          <Link to="/recuperar-senha">Recuperar senha</Link>
        </Button>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Defina sua nova senha">
      <form onSubmit={submit} className="space-y-4">
        <TextField label="Nova senha" name="password" type="password" autoComplete="new-password" hint="Ao menos 8 caracteres, com letras e números." required value={password} onChange={(e) => setPassword(e.target.value)} error={error ?? undefined} />
        <SubmitButton type="submit" pending={pending} className="w-full">
          Salvar nova senha
        </SubmitButton>
      </form>
    </AuthShell>
  );
}
