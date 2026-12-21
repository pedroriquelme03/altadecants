import { type AdminCustomerInput, adminCustomerSchema, formatCpf, formatPhone, onlyDigits } from '@alta/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AddressFields } from '@/components/address-fields';
import { SubmitButton, TextField } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api, rpc } from '@/lib/client';

/** Senha provisória fácil de ditar: sem letras e números que se confundem. */
function provisionalPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz';
  const random = crypto.getRandomValues(new Uint32Array(10));
  return [...random].map((n, i) => (i < 6 ? alphabet[n % alphabet.length] : String(2 + (n % 8)))).join('');
}

export function NewCustomerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" onInteractOutside={(e) => e.preventDefault()}>
        {open && <NewCustomerForm onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function NewCustomerForm({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; cpf: string; password: string } | null>(null);
  const [initialPassword] = useState(provisionalPassword);
  const form = useForm<AdminCustomerInput>({
    resolver: zodResolver(adminCustomerSchema),
    defaultValues: { full_name: '', cpf: '', email: '', phone: '', password: initialPassword, address: { cep: '', street: '', number: '', complement: '', neighborhood: '', city: '', state: '' } },
  });
  const { register, watch, setValue, formState } = form;
  const e = formState.errors;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    let id: string;
    try {
      ({ id } = await api<{ id: string }>('/api/admin/customers', { body: adminCustomerSchema.parse(values) }));
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    // A conta já existe: daqui em diante, uma falha não pode pedir para cadastrar de novo.
    setCreated({ name: values.full_name, cpf: values.cpf, password: values.password });
    try {
      const { suggestions } = await api<{ suggestions: unknown[] }>(`/api/admin/customers/${id}/link-suggestions`, { method: 'GET' });
      if (suggestions.length) {
        toast.info('Já existe um registro parecido vindo da planilha. Confira e aprove na ficha.');
        navigate(`/admin/clientes/${id}`);
      } else {
        await rpc('approve_customer', { p_customer: id, p_link_imported: null });
      }
    } catch (err) {
      toast.error(`Conta criada, mas falta aprovar na lista de clientes: ${(err as Error).message}`);
    }
    await client.invalidateQueries({ queryKey: ['customers'] });
  });

  if (created) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Cliente cadastrado</DialogTitle>
          <DialogDescription>Envie estes dados para {created.name}. A senha não aparece de novo.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border p-4 text-sm">
          <dt className="text-muted-foreground">Endereço</dt>
          <dd className="break-all">{window.location.origin}</dd>
          <dt className="text-muted-foreground">CPF</dt>
          <dd className="tabular">{formatCpf(created.cpf)}</dd>
          <dt className="text-muted-foreground">Senha provisória</dt>
          <dd className="tabular">{created.password}</dd>
        </dl>
        <p className="text-sm text-muted-foreground">No primeiro acesso, o cliente lê e aceita as regras.</p>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(`Seu acesso à Alta Decants:\n${window.location.origin}\nCPF: ${formatCpf(created.cpf)}\nSenha provisória: ${created.password}`);
                toast.success('Dados copiados.');
              } catch {
                toast.error('Não foi possível copiar. Selecione o texto e copie manualmente.');
              }
            }}
          >
            Copiar dados
          </Button>
          <Button onClick={onClose}>Concluir</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className="space-y-6">
        <DialogHeader>
          <DialogTitle>Cadastrar cliente</DialogTitle>
          <DialogDescription>A conta já sai aprovada. O cliente entra com o CPF e a senha provisória.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField className="sm:col-span-2" label="Nome completo" {...register('full_name')} error={e.full_name?.message} />
          <TextField label="CPF" inputMode="numeric" name="cpf" value={formatCpf(watch('cpf') ?? '')} onChange={(ev) => setValue('cpf', onlyDigits(ev.target.value), { shouldValidate: formState.isSubmitted })} error={e.cpf?.message} />
          <TextField label="WhatsApp" inputMode="tel" name="phone" value={formatPhone(watch('phone') ?? '')} onChange={(ev) => setValue('phone', onlyDigits(ev.target.value), { shouldValidate: formState.isSubmitted })} error={e.phone?.message} />
          <TextField label="E-mail" type="email" {...register('email')} error={e.email?.message} />
          <TextField label="Senha provisória" autoComplete="off" hint="Pode trocar. Ao menos 8 caracteres, com letras e números." {...register('password')} error={e.password?.message} />
        </div>
        <AddressFields />
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <SubmitButton type="submit" pending={formState.isSubmitting}>
            Cadastrar cliente
          </SubmitButton>
        </DialogFooter>
      </form>
    </FormProvider>
  );
}
