import { describe, expect, it } from 'vitest';
import { formatCpf, isLocalAddress, isValidCpf, maskCpf, orderStatusLabel, orderTimeline, parseMoneyToCents, signupSchema, splitFreight, suggestMapping } from './index';

describe('CPF', () => {
  it('valida dígitos verificadores', () => {
    expect(isValidCpf('529.982.247-25')).toBe(true);
    expect(isValidCpf('52998224725')).toBe(true);
    expect(isValidCpf('529.982.247-24')).toBe(false);
    expect(isValidCpf('111.111.111-11')).toBe(false);
    expect(isValidCpf('123')).toBe(false);
  });

  it('formata e mascara', () => {
    expect(formatCpf('52998224725')).toBe('529.982.247-25');
    expect(maskCpf('52998224725')).toBe('***.982.247-**');
  });
});

describe('frete', () => {
  it('aplica 30/70 conforme os exemplos do projeto', () => {
    expect(splitFreight(5000)).toEqual({ company: 1500, customer: 3500 });
    expect(splitFreight(4000)).toEqual({ company: 1200, customer: 2800 });
  });

  it('nunca perde centavos', () => {
    for (const total of [1, 33, 3333, 9999, 12345]) {
      const { company, customer } = splitFreight(total);
      expect(company + customer).toBe(total);
    }
  });
});

describe('dinheiro', () => {
  it('interpreta formatos brasileiros', () => {
    expect(parseMoneyToCents('R$ 1.234,56')).toBe(123456);
    expect(parseMoneyToCents('50')).toBe(5000);
    expect(parseMoneyToCents('49.9')).toBe(4990);
    expect(parseMoneyToCents('abc')).toBeNull();
  });
});

describe('cadastro', () => {
  const valid = {
    full_name: 'Maria da Silva',
    cpf: '529.982.247-25',
    email: 'Maria@Exemplo.com',
    phone: '(45) 99999-0000',
    password: 'senhaforte1',
    accept_terms: true,
    address: { cep: '85851-000', street: 'Av. Brasil', number: '100', neighborhood: 'Centro', city: 'Foz do Iguaçu', state: 'pr' },
  };

  it('normaliza dados válidos', () => {
    const parsed = signupSchema.parse(valid);
    expect(parsed.cpf).toBe('52998224725');
    expect(parsed.email).toBe('maria@exemplo.com');
    expect(parsed.address.cep).toBe('85851000');
    expect(parsed.address.state).toBe('PR');
  });

  it('rejeita CPF inválido, senha fraca e falta de aceite', () => {
    expect(signupSchema.safeParse({ ...valid, cpf: '111.111.111-11' }).success).toBe(false);
    expect(signupSchema.safeParse({ ...valid, password: 'curta' }).success).toBe(false);
    expect(signupSchema.safeParse({ ...valid, accept_terms: false }).success).toBe(false);
  });
});

describe('importador', () => {
  it('sugere colunas da planilha de vendas descrita na documentação', () => {
    const mapping = suggestMapping('sales', ['Data', 'Cliente', 'Perfume', 'Valor por ml', 'Quantidade', 'Valor total', 'Pagamento', 'Status']);
    expect(mapping).toMatchObject({
      sale_date: 'Data',
      customer_name: 'Cliente',
      product_name: 'Perfume',
      price_per_ml: 'Valor por ml',
      quantity: 'Quantidade',
      amount_paid: 'Valor total',
      payment_status: 'Pagamento',
      production_status: 'Status',
    });
  });
});

describe('entrega em Foz do Iguaçu', () => {
  it('reconhece a cidade com ou sem acento, só no PR', () => {
    expect(isLocalAddress({ city: 'Foz do Iguaçu', state: 'PR' })).toBe(true);
    expect(isLocalAddress({ city: ' FOZ  do iguacu ', state: 'pr' })).toBe(true);
    expect(isLocalAddress({ city: 'Foz do Iguaçu', state: 'SP' })).toBe(false);
    expect(isLocalAddress({ city: 'Cascavel', state: 'PR' })).toBe(false);
    expect(isLocalAddress(null)).toBe(false);
  });

  it('usa nomes próprios nas etapas sem etiqueta', () => {
    expect(orderStatusLabel('posted', 'local_delivery')).toBe('Saiu para entrega');
    expect(orderStatusLabel('label_issued', 'pickup')).toBe('Pronto para retirada');
    expect(orderStatusLabel('posted')).toBe('Postado');
    expect(orderTimeline('pickup')).not.toContain('awaiting_payment');
  });
});
