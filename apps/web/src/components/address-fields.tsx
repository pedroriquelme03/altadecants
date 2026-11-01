import { BR_STATES, formatCep, onlyDigits } from '@alta/shared';
import { useFormContext } from 'react-hook-form';
import { Field, NativeSelect, TextField } from '@/components/common';

/** Campos de endereço com preenchimento pelo CEP (ViaCEP). */
export function AddressFields({ prefix = 'address', withRecipient }: { prefix?: string; withRecipient?: boolean }) {
  const { register, setValue, watch, formState } = useFormContext();
  const errors = ((prefix ? formState.errors[prefix] : formState.errors) ?? {}) as Record<string, { message?: string }>;
  const name = (field: string) => (prefix ? `${prefix}.${field}` : field);

  async function lookup(cep: string) {
    const digits = onlyDigits(cep);
    if (digits.length !== 8) return;
    try {
      const response = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = await response.json();
      if (data.erro) return;
      setValue(name('street'), data.logradouro ?? '', { shouldValidate: true });
      setValue(name('neighborhood'), data.bairro ?? '', { shouldValidate: true });
      setValue(name('city'), data.localidade ?? '', { shouldValidate: true });
      setValue(name('state'), data.uf ?? '', { shouldValidate: true });
    } catch {
      // A consulta só agiliza o preenchimento: o cliente pode digitar manualmente.
    }
  }

  const cepField = register(name('cep'));
  return (
    <div className="grid gap-4 sm:grid-cols-6">
      {withRecipient && <TextField className="sm:col-span-6" label="Destinatário" {...register(name('recipient_name'))} error={errors.recipient_name?.message} />}
      <TextField
        className="sm:col-span-2"
        label="CEP"
        inputMode="numeric"
        autoComplete="postal-code"
        {...cepField}
        value={formatCep(watch(name('cep')) ?? '')}
        onChange={(e) => {
          void cepField.onChange(e);
          void lookup(e.target.value);
        }}
        error={errors.cep?.message}
      />
      <TextField className="sm:col-span-4" label="Logradouro" autoComplete="address-line1" {...register(name('street'))} error={errors.street?.message} />
      <TextField className="sm:col-span-2" label="Número" {...register(name('number'))} error={errors.number?.message} />
      <TextField className="sm:col-span-4" label="Complemento (se houver)" {...register(name('complement'))} error={errors.complement?.message} />
      <TextField className="sm:col-span-3" label="Bairro" {...register(name('neighborhood'))} error={errors.neighborhood?.message} />
      <TextField className="sm:col-span-2" label="Cidade" autoComplete="address-level2" {...register(name('city'))} error={errors.city?.message} />
      <Field className="sm:col-span-1" label="UF" id={name('state')} error={errors.state?.message}>
        <NativeSelect id={name('state')} {...register(name('state'))}>
          <option value=""></option>
          {BR_STATES.map((uf) => (
            <option key={uf}>{uf}</option>
          ))}
        </NativeSelect>
      </Field>
    </div>
  );
}
