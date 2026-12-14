import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { createSuperFreteClient } from '../src/lib/superfrete';

const config = (extra: Record<string, string> = {}) =>
  loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'x',
    SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_ANON_KEY: 'x',
    SUPABASE_SERVICE_ROLE_KEY: 'x',
    SUPERFRETE_TOKEN: 'token-de-teste',
    ...extra,
  } as NodeJS.ProcessEnv);

const input = { fromCep: '85851-000', toCep: '01153000', weightGrams: 300, lengthCm: 24, widthCm: 16, heightCm: 4 };

function fakeFetch(status: number, body: unknown, calls: { url: string; init: RequestInit }[] = []) {
  return (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
}

describe('cliente SuperFrete', () => {
  it('envia peso em kg e CEPs só com dígitos, e devolve as opções em centavos do mais barato ao mais caro', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createSuperFreteClient(
      config(),
      fakeFetch(
        200,
        [
          { id: 2, name: 'SEDEX', price: 44.17, delivery_time: 2, delivery_range: { min: 2, max: 2 }, company: { name: 'Correios' }, has_error: false },
          { id: 17, name: 'Mini Envios', price: 17.1, delivery_time: 8, delivery_range: { min: 8, max: 8 }, company: { name: 'Correios' }, has_error: false },
          { id: 3, name: '.Package', error: 'Sem ponto de coleta próximo', company: { name: 'Jadlog' } },
        ],
        calls,
      ),
    );
    const result = await client.quote(input);

    expect(calls[0]!.url).toBe('https://sandbox.superfrete.com/api/v0/calculator');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-de-teste');
    expect(headers['User-Agent']).toBeTruthy();
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.from.postal_code).toBe('85851000');
    expect(body.package).toEqual({ weight: 0.3, length: 24, width: 16, height: 4 });

    expect(result.options.map((o) => [o.service_name, o.total_cents])).toEqual([
      ['Mini Envios', 1710],
      ['SEDEX', 4417],
    ]);
    expect(result.unavailable).toEqual([{ service_id: 3, service_name: '.Package', reason: 'Sem ponto de coleta próximo' }]);
  });

  it('usa a URL de produção quando configurado', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    await createSuperFreteClient(config({ SUPERFRETE_ENV: 'production' }), fakeFetch(200, [], calls)).quote(input);
    expect(calls[0]!.url).toBe('https://api.superfrete.com/api/v0/calculator');
  });

  it('explica os erros: sem token, sem CEP de origem, token recusado e validação', async () => {
    const noToken = createSuperFreteClient(config({ SUPERFRETE_TOKEN: '' }), fakeFetch(200, []));
    await expect(noToken.quote(input)).rejects.toMatchObject({ code: 'SUPERFRETE_UNAVAILABLE' });

    const client = createSuperFreteClient(config(), fakeFetch(200, []));
    await expect(client.quote({ ...input, fromCep: '' })).rejects.toMatchObject({ code: 'ORIGIN_CEP_REQUIRED' });

    const refused = createSuperFreteClient(config(), fakeFetch(401, { message: 'Token inválida!' }));
    await expect(refused.quote(input)).rejects.toMatchObject({ code: 'SUPERFRETE_TOKEN' });

    const invalid = createSuperFreteClient(config(), fakeFetch(400, { message: 'Ocorreu um ou mais erros.', errors: { package: ['Peso acima do limite'] } }));
    await expect(invalid.quote(input)).rejects.toMatchObject({ code: 'SUPERFRETE_ERROR', message: 'SuperFrete: Peso acima do limite' });
  });

  it('cria a etiqueta com remetente, destinatário, declaração de conteúdo e caixa', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = createSuperFreteClient(config(), fakeFetch(200, { id: 'SF1', price: 21.79, status: 'pending' }, calls));
    const label = await client.createLabel({
      serviceId: 1,
      from: { name: 'Alta Decants', street: 'Avenida Brasil', number: '100', district: 'Centro', city: 'Foz do Iguaçu', state: 'pr', cep: '85851-000' },
      to: { name: 'Cliente com um nome muito comprido demais aqui', street: 'Rua Sergipe', number: '10', district: 'Consolação', city: 'São Paulo', state: 'SP', cep: '01243-000', phone: '5545999998888', document: '529.982.247-25' },
      products: [{ name: 'Decant Sauvage 10ml', quantity: 2, unitaryValueCents: 2500 }],
      weightGrams: 300,
      lengthCm: 24,
      widthCm: 16,
      heightCm: 4,
      tag: '1042',
    });
    expect(label).toEqual({ id: 'SF1', status: 'pending', price_cents: 2179, tracking: null });
    expect(calls[0]!.url).toBe('https://sandbox.superfrete.com/api/v0/cart');
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body.from).toMatchObject({ state_abbr: 'PR', postal_code: '85851000' });
    expect(body.from.document).toBeUndefined();
    expect(body.to).toMatchObject({ document: '52998224725', phone: '45999998888', postal_code: '01243000' });
    expect(body.to.name.length).toBeLessThanOrEqual(32);
    expect(body.products).toEqual([{ name: 'Decant Sauvage 10ml', quantity: 2, unitary_value: 25 }]);
    expect(body.volumes).toEqual({ weight: 0.3, length: 24, width: 16, height: 4 });
    expect(body.options.tags).toEqual([{ tag: '1042' }]);
  });

  it('sem saldo, o pagamento da etiqueta volta como pendente com o motivo', async () => {
    const client = createSuperFreteClient(config(), fakeFetch(409, { message: 'Sem saldo na carteira!', error: 'Sem saldo na carteira!' }));
    await expect(client.payLabel('SF1')).resolves.toEqual({ paid: false, message: 'Sem saldo na carteira!' });
  });
});
