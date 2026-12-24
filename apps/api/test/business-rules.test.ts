import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asUser, createCustomer, createStock, createUser, errorCode, startTestDb, type TestDb } from './support/db';

let db: TestDb;
let pool: pg.Pool;
let admin: string;
let operator: string;

beforeAll(async () => {
  db = await startTestDb(54330);
  pool = db.pool;
  admin = (await createUser(pool, 'admin')).id;
  operator = (await createUser(pool, 'operator')).id;
}, 180_000);

afterAll(async () => {
  await db?.stop();
});

async function requestShipment(userId: string, items: string[], coverage = false, key: string = randomUUID()) {
  return asUser(pool, userId, async (c) => {
    const { rows } = await c.query(`select * from public.request_shipment($1::uuid[], true, $2, $3)`, [items, coverage, key]);
    return rows[0];
  });
}

const shippingAddress = {
  recipient_name: 'Cliente Teste',
  cep: '01001000',
  street: 'Praça da Sé',
  number: '1',
  neighborhood: 'Sé',
  city: 'São Paulo',
  state: 'SP',
};

async function prepareForPayment(orderId: string, totalCents = 5000) {
  const { rows } = await pool.query(`select c.user_id from public.orders o join public.customers c on c.id = o.customer_id where o.id = $1`, [orderId]);
  const userId = rows[0].user_id as string;
  await asUser(pool, operator, (c) => c.query(`select public.present_shipment($1)`, [orderId]));
  await asUser(pool, userId, async (c) => {
    await c.query(`select public.confirm_shipment_items($1)`, [orderId]);
    await c.query(`select public.accept_shipment_rules($1, true)`, [orderId]);
    await c.query(`select public.confirm_shipping_data($1, $2)`, [orderId, shippingAddress]);
  });
  await asUser(pool, operator, async (c) => {
    await c.query(`select public.transition_order($1, 'picking')`, [orderId]);
    await c.query(`select public.register_box($1, 500, 20, 15, 10)`, [orderId]);
    await c.query(`select public.publish_quote($1, $2, 'PAC')`, [orderId, totalCents]);
  });
  await asUser(pool, userId, (c) => c.query(`select public.approve_freight($1)`, [orderId]));
}

async function charge(orderId: string) {
  const { rows } = await pool.query(`select * from public.get_or_create_charge($1, 'sandbox')`, [orderId]);
  return rows[0];
}

async function statusOf(orderId: string): Promise<string> {
  const { rows } = await pool.query(`select status from public.orders where id = $1`, [orderId]);
  return rows[0].status;
}

const pay = (chargeId: string, amount: number, paid = amount, tx: string = randomUUID()) =>
  pool
    .query(`select public.apply_verified_payment($1, $2, 'slug', $3, $4, 1, 'pix', 'https://r') as outcome`, [chargeId, tx, amount, paid])
    .then((r) => r.rows[0].outcome as string);

describe('isolamento por RLS', () => {
  it('um cliente nunca vê estoque, pedidos ou dados de outro', async () => {
    const a = await createCustomer(pool);
    const b = await createCustomer(pool);
    const itemA = await createStock(pool, a.customerId);
    await createStock(pool, b.customerId);
    const order = await requestShipment(a.userId, [itemA]);

    await asUser(pool, b.userId, async (c) => {
      const stock = await c.query(`select id from public.stock_items where customer_id = $1`, [a.customerId]);
      expect(stock.rowCount).toBe(0);
      expect((await c.query(`select id from public.orders where id = $1`, [order.id])).rowCount).toBe(0);
      expect((await c.query(`select id from public.customers where id = $1`, [a.customerId])).rowCount).toBe(0);
      expect((await c.query(`select id from public.customer_addresses where customer_id = $1`, [a.customerId])).rowCount).toBe(0);
      expect((await c.query(`select id from public.v_orders where id = $1`, [order.id])).rowCount).toBe(0);
    });
  });

  it('papéis públicos não têm TRUNCATE nem leem configurações privadas por RPC', async () => {
    const { rows } = await pool.query(
      `select table_name, grantee from information_schema.table_privileges
       where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type = 'TRUNCATE'`,
    );
    expect(rows).toEqual([]);

    const { userId } = await createCustomer(pool);
    await asUser(pool, userId, async (c) => {
      await expect(c.query(`select public.setting_text('payment.grace_minutes')`)).rejects.toSatisfy((e) => (e as { code: string }).code === '42501');
    });
  });

  it('cliente de outra conta não reserva item alheio', async () => {
    const a = await createCustomer(pool);
    const b = await createCustomer(pool);
    const itemA = await createStock(pool, a.customerId);
    await expect(requestShipment(b.userId, [itemA])).rejects.toSatisfy((e) => errorCode(e) === 'ITEM_NOT_ELIGIBLE');
  });

  it('cliente sem aprovação não acessa o próprio estoque', async () => {
    const pending = await createCustomer(pool, 'pending_approval');
    const item = await createStock(pool, pending.customerId);
    await asUser(pool, pending.userId, async (c) => {
      expect((await c.query(`select id from public.stock_items where id = $1`, [item])).rowCount).toBe(0);
    });
    await expect(requestShipment(pending.userId, [item])).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');
  });

  it('cliente bloqueado perde o acesso imediatamente', async () => {
    const c1 = await createCustomer(pool);
    const item = await createStock(pool, c1.customerId);
    await asUser(pool, admin, (c) => c.query(`select public.review_customer($1, 'block', 'Teste')`, [c1.customerId]));
    await asUser(pool, c1.userId, async (c) => {
      expect((await c.query(`select id from public.stock_items where id = $1`, [item])).rowCount).toBe(0);
    });
  });

  it('visitante só vê catálogo publicado; nenhuma tabela de clientes', async () => {
    await pool.query(`insert into public.products (name, slug, status) values ('Publicado', 'publicado', 'published'), ('Rascunho', 'rascunho', 'draft')`);
    await asUser(pool, null, async (c) => {
      const { rows } = await c.query(`select slug from public.products`);
      expect(rows.map((r) => r.slug)).toEqual(['publicado']);
      expect((await c.query(`select id from public.customers`)).rowCount).toBe(0);
    });
    await expect(asUser(pool, null, (c) => c.query(`select * from public.customer_secrets`))).rejects.toThrow(/permission denied/);
  });

  it('segredos de CPF são inacessíveis até para administradores via API', async () => {
    await expect(asUser(pool, admin, (c) => c.query(`select * from public.customer_secrets`))).rejects.toThrow(/permission denied/);
  });

  it('cliente não altera tabelas diretamente nem executa funções do backend', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    await expect(
      asUser(pool, a.userId, (c) => c.query(`update public.stock_items set production_status = 'stock' where id = $1`, [item])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(pool, a.userId, (c) => c.query(`insert into public.orders (customer_id, address_snapshot, items_total_cents, coverage_limit_cents, idempotency_key) values ($1, '{}', 0, 0, 'x')`, [a.customerId])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(pool, a.userId, (c) => c.query(`select public.apply_verified_payment($1, 'x', 'x', 1, 1, 1, 'pix', 'x')`, [randomUUID()])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asUser(pool, a.userId, (c) => c.query(`select public.cancel_unpaid_order($1)`, [randomUUID()])),
    ).rejects.toThrow(/permission denied/);
  });

  it('cliente e operador não executam ações de administrador', async () => {
    const a = await createCustomer(pool, 'pending_approval');
    for (const user of [a.userId, operator]) {
      await expect(
        asUser(pool, user, (c) => c.query(`select public.approve_customer($1)`, [a.customerId])),
      ).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');
    }
    await expect(
      asUser(pool, operator, (c) => c.query(`select public.update_setting('freight.subsidy_pct', '10')`)),
    ).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');
  });
});

describe('elegibilidade e reservas', () => {
  it('só permite itens pagos em estoque', async () => {
    const a = await createCustomer(pool);
    const cases: [string, string][] = [
      ['pending', 'stock'],
      ['paid', 'to_decant'],
      ['paid', 'to_label'],
      ['paid', 'delivered'],
    ];
    for (const [payment, production] of cases) {
      const item = await createStock(pool, a.customerId, { payment, production });
      await expect(requestShipment(a.userId, [item])).rejects.toSatisfy((e) => errorCode(e) === 'ITEM_NOT_ELIGIBLE');
    }
  });

  it('solicitações simultâneas não reservam a mesma unidade', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => requestShipment(a.userId, [item])));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) {
      if (r.status === 'rejected') expect(errorCode(r.reason)).toBe('ITEM_RESERVED');
    }
    const { rows } = await pool.query(`select count(*)::int as n from public.reservations where stock_item_id = $1 and status = 'active'`, [item]);
    expect(rows[0].n).toBe(1);
  });

  it('solicitação sobreposta com ordens invertidas não causa deadlock', async () => {
    const a = await createCustomer(pool);
    const i1 = await createStock(pool, a.customerId);
    const i2 = await createStock(pool, a.customerId);
    const results = await Promise.allSettled([requestShipment(a.userId, [i1, i2]), requestShipment(a.userId, [i2, i1])]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('índice único é a última barreira contra dupla reserva', async () => {
    const a = await createCustomer(pool);
    const i1 = await createStock(pool, a.customerId);
    const order = await requestShipment(a.userId, [i1]);
    await expect(pool.query(`insert into public.reservations (stock_item_id, order_id) values ($1, $2)`, [i1, order.id])).rejects.toThrow(/reservations_one_active_uq/);
  });

  it('a mesma chave de idempotência devolve o mesmo pedido', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const key = randomUUID();
    const first = await requestShipment(a.userId, [item], false, key);
    const second = await requestShipment(a.userId, [item], false, key);
    expect(second.id).toBe(first.id);
  });

  it('itens não selecionados permanecem no saldo', async () => {
    const a = await createCustomer(pool);
    const i1 = await createStock(pool, a.customerId);
    const i2 = await createStock(pool, a.customerId);
    await requestShipment(a.userId, [i1]);
    await asUser(pool, a.userId, async (c) => {
      const { rows } = await c.query(`select id, selectable from public.v_stock_items where customer_id = $1`, [a.customerId]);
      expect(rows.find((r) => r.id === i1).selectable).toBe(false);
      expect(rows.find((r) => r.id === i2).selectable).toBe(true);
    });
  });

  it('endereço em análise bloqueia a confirmação dos dados de envio', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    await asUser(pool, a.userId, (c) =>
      c.query(`select public.request_address_change($1)`, [
        { recipient_name: 'X', cep: '01001000', street: 'Rua', number: '1', neighborhood: 'B', city: 'SP', state: 'SP' },
      ]),
    );
    const order = await requestShipment(a.userId, [item]);
    await asUser(pool, operator, (c) => c.query(`select public.present_shipment($1)`, [order.id]));
    await asUser(pool, a.userId, async (c) => {
      await c.query(`select public.confirm_shipment_items($1)`, [order.id]);
      await c.query(`select public.accept_shipment_rules($1, true)`, [order.id]);
    });
    await expect(
      asUser(pool, a.userId, (c) => c.query(`select public.confirm_shipping_data($1, $2)`, [order.id, shippingAddress])),
    ).rejects.toSatisfy((e) => errorCode(e) === 'ADDRESS_PENDING');
  });
});

describe('cobertura, análise de valor e regras', () => {
  async function request(amount: number, coverage = false) {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId, { amount });
    const order = await requestShipment(a.userId, [item], coverage);
    return { a, order };
  }

  it('até R$ 1.000 segue sem aceite de cobertura nem análise', async () => {
    const { order } = await request(98000);
    expect(order.coverage_exceeded).toBe(false);
    expect(order.review_required).toBe(false);
    const { rows } = await pool.query(`select * from public.rule_acceptances where order_id = $1`, [order.id]);
    expect(rows).toHaveLength(0);
  });

  it('acima de R$ 1.000 exige o aceite já na solicitação e registra no histórico', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId, { amount: 108000 });
    await expect(requestShipment(a.userId, [item], false)).rejects.toSatisfy((e) => errorCode(e) === 'COVERAGE_NOT_ACCEPTED');
    const order = await requestShipment(a.userId, [item], true);
    expect(order.coverage_exceeded).toBe(true);
    expect(order.coverage_accepted_at).not.toBeNull();
    expect(order.coverage_text_version).toBe('2026-12-22');
    expect(order.review_required).toBe(false);
    const { rows } = await pool.query(`select kind, text from public.rule_acceptances where order_id = $1`, [order.id]);
    expect(rows.map((r) => r.kind)).toEqual(['coverage']);
    expect(rows[0].text).toContain('R$ 1.000');
    expect(rows[0].text).toContain('O seguro oferecido pela Alta Decants é limitado');
    expect(rows[0].text).not.toMatch(/cobertura/i);
  });

  it('acima de R$ 2.000 o pedido fica travado até a produção liberar', async () => {
    const { a, order } = await request(250000, true);
    expect(order.review_required).toBe(true);
    const { rows: kinds } = await pool.query(`select kind from public.rule_acceptances where order_id = $1 order by kind`, [order.id]);
    expect(kinds.map((r) => r.kind)).toEqual(['coverage', 'high_value']);

    await expect(asUser(pool, operator, (c) => c.query(`select public.present_shipment($1)`, [order.id]))).rejects.toSatisfy((e) => errorCode(e) === 'REVIEW_PENDING');
    await expect(asUser(pool, a.userId, (c) => c.query(`select public.approve_order_review($1)`, [order.id]))).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');

    const approved = await asUser(pool, operator, async (c) => (await c.query(`select * from public.approve_order_review($1)`, [order.id])).rows[0]);
    expect(approved.review_approved_at).not.toBeNull();
    const { rows: view } = await pool.query(`select review_pending from public.v_orders where id = $1`, [order.id]);
    expect(view[0].review_pending).toBe(false);
    await asUser(pool, operator, (c) => c.query(`select public.present_shipment($1)`, [order.id]));
  });

  it('as regras podem ser aceitas a qualquer momento e cada aceite fica registrado', async () => {
    const { a, order } = await request(5000);
    await expect(asUser(pool, a.userId, (c) => c.query(`select public.accept_shipment_rules($1, false)`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'RULES_NOT_ACCEPTED',
    );
    const first = await asUser(pool, a.userId, async (c) => (await c.query(`select * from public.accept_shipment_rules($1, true)`, [order.id])).rows[0]);
    expect(first.rules_accepted_at).not.toBeNull();
    const second = await asUser(pool, a.userId, async (c) => (await c.query(`select * from public.accept_shipment_rules($1, true)`, [order.id])).rows[0]);
    expect(second.rules_accepted_at).toEqual(first.rules_accepted_at);

    const { rows } = await pool.query(`select kind, text, text_version, user_id from public.rule_acceptances where order_id = $1`, [order.id]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kind: 'shipment_rules', text_version: '2026-12-24.2', user_id: a.userId });
    expect(rows[0].text).toContain('custeia');

    const own = await asUser(pool, a.userId, async (c) => (await c.query(`select count(*)::int as n from public.rule_acceptances`)).rows[0].n);
    expect(own).toBe(2);
    const other = await createCustomer(pool);
    const foreign = await asUser(pool, other.userId, async (c) => (await c.query(`select count(*)::int as n from public.rule_acceptances`)).rows[0].n);
    expect(foreign).toBe(0);
  });
});

describe('fluxo principal e transições', () => {
  it('percorre todo o caminho até a entrega', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const order = await requestShipment(a.userId, [item]);
    expect(order.number).toMatch(/^AD-\d+$/);

    await prepareForPayment(order.id, 5000);
    const { rows: quotes } = await pool.query(`select * from public.quotes where order_id = $1 and status = 'published'`, [order.id]);
    expect(quotes[0].company_share_cents).toBe(1500);
    expect(quotes[0].customer_share_cents).toBe(3500);
    expect(await statusOf(order.id)).toBe('awaiting_payment');

    const { rows: due } = await pool.query(`select payment_due_at, payment_published_at from public.orders where id = $1`, [order.id]);
    expect(due[0].payment_published_at).not.toBeNull();
    expect(due[0].payment_due_at).toBeNull();

    const ch = await charge(order.id);
    expect(ch.amount_cents).toBe(3500);
    expect((await charge(order.id)).id).toBe(ch.id);

    expect(await pay(ch.id, 3500)).toBe('paid');
    expect(await statusOf(order.id)).toBe('paid');

    await asUser(pool, operator, async (c) => {
      await c.query(`select public.register_label($1, 'SF-123')`, [order.id]);
      await c.query(`select public.register_posting($1, 'AA123456789BR')`, [order.id]);
    });
    expect(await statusOf(order.id)).toBe('posted');
    const { rows: stock } = await pool.query(`select production_status from public.stock_items where id = $1`, [item]);
    expect(stock[0].production_status).toBe('shipped');

    await asUser(pool, operator, (c) => c.query(`select public.mark_delivered($1)`, [order.id]));
    expect(await statusOf(order.id)).toBe('delivered');

    const { rows: emails } = await pool.query(`select template from public.email_outbox where order_id = $1 order by created_at`, [order.id]);
    expect(emails.map((e) => e.template)).toEqual(['freight_available', 'payment_confirmed', 'order_posted']);

    await asUser(pool, a.userId, async (c) => {
      const { rows } = await c.query(`select event_type from public.order_events where order_id = $1`, [order.id]);
      expect(rows.length).toBeGreaterThan(4);
      expect(rows.some((r) => r.event_type === 'box_registered')).toBe(false);
      const { rows: tracking } = await c.query(`select code, tracking_url from public.trackings where order_id = $1`, [order.id]);
      expect(tracking[0].code).toBe('AA123456789BR');
    });
  });

  it('regra 30/70 com arredondamento exato', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await prepareForPayment(order.id, 3333);
    const { rows } = await pool.query(`select company_share_cents c, customer_share_cents k from public.quotes where order_id = $1`, [order.id]);
    expect(rows[0].c + rows[0].k).toBe(3333);
    expect(rows[0].c).toBe(1000);
  });

  it('bloqueia transições inválidas', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await expect(asUser(pool, operator, (c) => c.query(`select public.register_label($1, 'X')`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'PAYMENT_REQUIRED',
    );
    await expect(asUser(pool, operator, (c) => c.query(`select public.publish_quote($1, 5000, 'PAC')`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'INVALID_STATE',
    );
    await expect(asUser(pool, operator, (c) => c.query(`select public.transition_order($1, 'paid')`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'INVALID_TRANSITION',
    );
    await expect(asUser(pool, operator, (c) => c.query(`select public.transition_order($1, 'awaiting_quote')`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'INVALID_TRANSITION',
    );
    await expect(asUser(pool, a.userId, (c) => c.query(`select public.transition_order($1, 'picking')`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'FORBIDDEN',
    );
  });

  it('cotação exige embalagem registrada', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await asUser(pool, operator, async (c) => {
      await c.query(`select public.transition_order($1, 'picking')`, [order.id]);
      await c.query(`select public.transition_order($1, 'awaiting_quote')`, [order.id]);
    });
    await expect(asUser(pool, operator, (c) => c.query(`select public.publish_quote($1, 5000, 'PAC')`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'BOX_REQUIRED',
    );
  });

  it('não publica cobrança abaixo do mínimo de R$ 1,00', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await expect(prepareForPayment(order.id, 100)).rejects.toSatisfy((e) => errorCode(e) === 'AMOUNT_TOO_LOW');
  });

  it('registra quem executou cada mudança', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await asUser(pool, operator, (c) => c.query(`select public.transition_order($1, 'picking')`, [order.id]));
    const { rows } = await pool.query(`select actor_id, actor_role from public.order_events where order_id = $1 and to_status = 'picking'`, [order.id]);
    expect(rows[0]).toEqual({ actor_id: operator, actor_role: 'operator' });
  });
});

describe('pagamentos', () => {
  async function awaitingPayment() {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const order = await requestShipment(a.userId, [item]);
    await prepareForPayment(order.id);
    return { order, item, customer: a, charge: await charge(order.id) };
  }

  it('confirmação repetida é idempotente', async () => {
    const { order, charge: ch } = await awaitingPayment();
    const tx = randomUUID();
    expect(await pay(ch.id, 3500, 3500, tx)).toBe('paid');
    expect(await pay(ch.id, 3500, 3500, tx)).toBe('already_paid');
    const { rows } = await pool.query(`select count(*)::int n from public.order_events where order_id = $1 and to_status = 'paid'`, [order.id]);
    expect(rows[0].n).toBe(1);
  });

  it('confirmações simultâneas baixam uma única vez', async () => {
    const { order, charge: ch } = await awaitingPayment();
    const tx = randomUUID();
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => pay(ch.id, 3500, 3500, tx)));
    expect(outcomes.filter((o) => o === 'paid')).toHaveLength(1);
    const { rows } = await pool.query(`select count(*)::int n from public.order_events where order_id = $1 and to_status = 'paid'`, [order.id]);
    expect(rows[0].n).toBe(1);
  });

  it('não duplica cobrança pendente', async () => {
    const { order } = await awaitingPayment();
    const results = await Promise.all(Array.from({ length: 5 }, () => charge(order.id)));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
  });

  it('valor pago maior por taxa de cartão baixa e separa a taxa', async () => {
    const { order, charge: ch } = await awaitingPayment();
    expect(await pay(ch.id, 3500, 3710)).toBe('paid');
    const { rows } = await pool.query(`select fee_cents, paid_amount_cents from public.charges where id = $1`, [ch.id]);
    expect(rows[0]).toEqual({ fee_cents: 210, paid_amount_cents: 3710 });
    expect(await statusOf(order.id)).toBe('paid');
  });

  it('valor divergente vai para análise sem baixar', async () => {
    const { order, charge: ch } = await awaitingPayment();
    expect(await pay(ch.id, 3500, 1000)).toBe('review_divergent');
    expect(await statusOf(order.id)).toBe('payment_review');
    const { rows } = await pool.query(`select reason from public.payment_reviews where order_id = $1`, [order.id]);
    expect(rows[0].reason).toBe('divergent');
  });

  it('segundo pagamento não baixa novamente e pede estorno', async () => {
    const { order, charge: ch } = await awaitingPayment();
    await pay(ch.id, 3500);
    expect(await pay(ch.id, 3500)).toBe('review_duplicate');
    const { rows } = await pool.query(`select reason, refund_required from public.payment_reviews where order_id = $1`, [order.id]);
    expect(rows[0]).toEqual({ reason: 'duplicate', refund_required: true });
    expect(await statusOf(order.id)).toBe('paid');
  });

  it('lembrete sai uma única vez após 24h', async () => {
    const { order } = await awaitingPayment();
    expect((await pool.query(`select public.enqueue_payment_reminders() n`)).rows[0].n).toBe(0);
    await pool.query(`update public.orders set payment_published_at = now() - interval '25 hours' where id = $1`, [order.id]);
    expect((await pool.query(`select public.enqueue_payment_reminders() n`)).rows[0].n).toBe(1);
    expect((await pool.query(`select public.enqueue_payment_reminders() n`)).rows[0].n).toBe(0);
    const { rows } = await pool.query(`select count(*)::int n from public.email_outbox where order_id = $1 and template = 'payment_reminder'`, [order.id]);
    expect(rows[0].n).toBe(1);
  });

  it('sem prazo: nunca cancela sozinho, e o link vencido é renovado', async () => {
    const { order, charge: ch } = await awaitingPayment();
    await pool.query(`update public.orders set payment_published_at = now() - interval '90 days' where id = $1`, [order.id]);
    expect((await pool.query(`select public.cancel_unpaid_order($1) ok`, [order.id])).rows[0].ok).toBe(false);
    expect(await statusOf(order.id)).toBe('awaiting_payment');
    await pool.query(`update public.charges set expires_at = now() - interval '1 minute' where id = $1`, [ch.id]);
    const renewed = await charge(order.id);
    expect(renewed.id).not.toBe(ch.id);
    expect(await pay(renewed.id, 3500)).toBe('paid');
  });

  it('prazo vencido cancela e devolve os itens; antes do vencimento não', async () => {
    const { order, item, customer } = await awaitingPayment();
    expect((await pool.query(`select public.cancel_unpaid_order($1) ok`, [order.id])).rows[0].ok).toBe(false);
    await pool.query(`update public.orders set payment_due_at = now() - interval '1 hour' where id = $1`, [order.id]);
    expect((await pool.query(`select public.cancel_unpaid_order($1) ok`, [order.id])).rows[0].ok).toBe(true);
    expect(await statusOf(order.id)).toBe('cancelled');
    await asUser(pool, customer.userId, async (c) => {
      const { rows } = await c.query(`select selectable from public.v_stock_items where id = $1`, [item]);
      expect(rows[0].selectable).toBe(true);
    });
    const { rows } = await pool.query(`select template from public.email_outbox where order_id = $1 and template = 'order_cancelled_unpaid'`, [order.id]);
    expect(rows).toHaveLength(1);
  });

  it('pagamento tardio entra em análise sem baixa nem reserva indevida', async () => {
    const { order, item, charge: ch, customer } = await awaitingPayment();
    await pool.query(`update public.orders set payment_due_at = now() - interval '1 hour' where id = $1`, [order.id]);
    await pool.query(`select public.cancel_unpaid_order($1)`, [order.id]);

    expect(await pay(ch.id, 3500)).toBe('review_late');
    expect(await statusOf(order.id)).toBe('cancelled');
    const { rows: reviews } = await pool.query(`select id from public.payment_reviews where order_id = $1 and status = 'open'`, [order.id]);

    // Enquanto o item está livre, o administrador pode aprovar e reativar.
    await asUser(pool, admin, (c) => c.query(`select public.resolve_payment_review($1, true, 'Pago 1h após o prazo; autorizado')`, [reviews[0].id]));
    expect(await statusOf(order.id)).toBe('paid');
    await asUser(pool, customer.userId, async (c) => {
      const { rows } = await c.query(`select selectable from public.v_stock_items where id = $1`, [item]);
      expect(rows[0].selectable).toBe(false);
    });
  });

  it('pagamento tardio não reativa pedido se o item já foi para outro envio', async () => {
    const { order, item, charge: ch, customer } = await awaitingPayment();
    await pool.query(`update public.orders set payment_due_at = now() - interval '1 hour' where id = $1`, [order.id]);
    await pool.query(`select public.cancel_unpaid_order($1)`, [order.id]);
    await requestShipment(customer.userId, [item]);
    await pay(ch.id, 3500);
    const { rows: reviews } = await pool.query(`select id from public.payment_reviews where order_id = $1 and status = 'open'`, [order.id]);
    await expect(
      asUser(pool, admin, (c) => c.query(`select public.resolve_payment_review($1, true, 'tentativa')`, [reviews[0].id])),
    ).rejects.toSatisfy((e) => errorCode(e) === 'ITEM_RESERVED');
    await asUser(pool, admin, (c) => c.query(`select public.resolve_payment_review($1, false, 'Estornar', true)`, [reviews[0].id]));
    const { rows } = await pool.query(`select status from public.charges where id = $1`, [ch.id]);
    expect(rows[0].status).toBe('refund_pending');
    await asUser(pool, admin, (c) => c.query(`select public.mark_charge_refunded($1, 'Estornado no app')`, [ch.id]));
    expect((await pool.query(`select status from public.charges where id = $1`, [ch.id])).rows[0].status).toBe('refunded');
  });

  it('análise recusada em pedido ativo cancela e libera os itens', async () => {
    const { order, item, charge: ch, customer } = await awaitingPayment();
    await pay(ch.id, 3500, 100);
    const { rows: reviews } = await pool.query(`select id from public.payment_reviews where order_id = $1`, [order.id]);
    await asUser(pool, admin, (c) => c.query(`select public.resolve_payment_review($1, false, 'Valor incorreto', true)`, [reviews[0].id]));
    expect(await statusOf(order.id)).toBe('cancelled');
    await asUser(pool, customer.userId, async (c) => {
      expect((await c.query(`select selectable from public.v_stock_items where id = $1`, [item])).rows[0].selectable).toBe(true);
    });
  });
});

describe('ajustes da reunião', () => {
  it('admin troca situação e pagamento na lista; item reservado e cliente são barrados', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const set = (user: string, payment: string | null, production: string | null) =>
      asUser(pool, user, async (c) => (await c.query(`select * from public.admin_set_stock_status($1, $2, $3)`, [item, payment, production])).rows[0]);
    expect(await set(admin, null, 'to_arrive')).toMatchObject({ production_status: 'to_arrive', payment_status: 'paid' });
    const charged = await set(admin, 'charged', null);
    expect(charged).toMatchObject({ production_status: 'to_arrive', payment_status: 'charged' });
    expect(charged.charged_on).not.toBeNull();
    expect((await set(admin, 'paid', 'stock')).charged_on).toBeNull();
    await expect(set(a.userId, 'paid', null)).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');
    await expect(set(operator, 'paid', null)).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');
    const order = await requestShipment(a.userId, [item]);
    await expect(set(admin, null, 'to_decant')).rejects.toSatisfy((e) => errorCode(e) === 'ITEM_RESERVED');
    const { rows } = await pool.query(`select item_names, item_situations from public.v_orders where id = $1`, [order.id]);
    expect(rows[0].item_names).toHaveLength(1);
    expect(rows[0].item_situations).toEqual(['stock']);
  });

  it('regras da conta: visitante lê; quem foi cadastrado pela equipe aceita uma vez só', async () => {
    const { rows: rules } = await pool.query(`select public.account_rules() r`);
    const texts = (rules[0].r as { text: string }[]).map((r) => r.text).join(' ');
    expect(texts).toContain('2 dias úteis');
    expect(texts).toContain('R$ 1.000,00');
    expect(texts).toContain('R$ 2.000,00');
    expect(texts).not.toMatch(/48 horas|cobertura/i);
    const { rows: grants } = await pool.query(
      `select has_function_privilege('anon', 'public.account_rules()', 'execute') a, has_function_privilege('anon', 'public.accept_account_rules(boolean)', 'execute') b,
              has_function_privilege('authenticated', 'public._log_account_rules(uuid, uuid)', 'execute') c`,
    );
    expect(grants[0]).toEqual({ a: true, b: false, c: false });

    const a = await createCustomer(pool);
    await pool.query(`update public.customers set terms_accepted_at = null where id = $1`, [a.customerId]);
    await expect(asUser(pool, a.userId, (c) => c.query(`select public.accept_account_rules(false)`))).rejects.toSatisfy((e) => errorCode(e) === 'VALIDATION');
    await asUser(pool, a.userId, (c) => c.query(`select public.accept_account_rules(true)`));
    await asUser(pool, a.userId, (c) => c.query(`select public.accept_account_rules(true)`));
    const { rows } = await pool.query(`select kind from public.rule_acceptances where customer_id = $1 order by kind`, [a.customerId]);
    expect(rows.map((r) => r.kind)).toEqual(['coverage', 'high_value', 'shipment_rules']);
  });
});

describe('retirada em Foz do Iguaçu', () => {
  const foz = { recipient_name: 'Cliente Foz', cep: '85851000', street: 'Av. Brasil', number: '100', neighborhood: 'Centro', city: 'foz do iguacu', state: 'pr' };
  const row = async (id: string) => (await pool.query(`select status, delivery_method from public.orders where id = $1`, [id])).rows[0];
  const stockStatus = async (id: string) => (await pool.query(`select production_status from public.stock_items where id = $1`, [id])).rows[0].production_status;
  const staff = (sql: string, params: unknown[]) => asUser(pool, operator, (c) => c.query(sql, params));

  async function localOrder(method: string | null, address: object = foz) {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const order = await requestShipment(a.userId, [item]);
    await staff(`select public.present_shipment($1)`, [order.id]);
    await asUser(pool, a.userId, async (c) => {
      await c.query(`select public.confirm_shipment_items($1)`, [order.id]);
      await c.query(`select public.accept_shipment_rules($1, true)`, [order.id]);
      await c.query(`select public.confirm_shipping_data($1, $2, $3)`, [order.id, address, method]);
    });
    return { id: order.id as string, item, userId: a.userId };
  }

  it('receber em casa em Foz segue com frete, sem atalho', async () => {
    const o = await localOrder('shipping');
    await staff(`select public.transition_order($1, 'picking')`, [o.id]);
    await expect(staff(`select public.transition_order($1, 'posted')`, [o.id])).rejects.toSatisfy((e) => errorCode(e) === 'INVALID_TRANSITION');
    await staff(`select public.register_box($1, 500, 20, 15, 10)`, [o.id]);
    expect(await row(o.id)).toEqual({ status: 'awaiting_quote', delivery_method: 'shipping' });
    await expect(localOrder('local_delivery')).rejects.toSatisfy((e) => errorCode(e) === 'VALIDATION');
  });

  it('retirada: reserva continua até o cliente buscar', async () => {
    const o = await localOrder('pickup');
    await staff(`select public.transition_order($1, 'picking')`, [o.id]);
    await expect(staff(`select public.register_box($1, 500, 20, 15, 10)`, [o.id])).rejects.toSatisfy((e) => errorCode(e) === 'INVALID_TRANSITION');
    await staff(`select public.finish_local_order($1)`, [o.id]);
    expect((await row(o.id)).status).toBe('label_issued');
    expect(await stockStatus(o.item)).toBe('stock');
    await expect(staff(`select public.register_posting($1, 'AA123456789BR')`, [o.id])).rejects.toSatisfy((e) => errorCode(e) === 'INVALID_TRANSITION');
    await staff(`select public.mark_delivered($1)`, [o.id]);
    expect(await stockStatus(o.item)).toBe('delivered');
    const { rows } = await pool.query(`select status from public.reservations where order_id = $1`, [o.id]);
    expect(rows.map((r) => r.status)).toEqual(['consumed']);
    const { rows: mails } = await pool.query(`select template from public.email_outbox where order_id = $1`, [o.id]);
    expect(mails.map((m) => m.template)).toEqual(['order_ready_pickup']);
  });

  it('fora de Foz não tem retirada, nem pela escolha posterior', async () => {
    await expect(localOrder('pickup', shippingAddress)).rejects.toSatisfy((e) => errorCode(e) === 'VALIDATION');
    await expect(localOrder('pickup', { ...foz, state: 'SP' })).rejects.toSatisfy((e) => errorCode(e) === 'VALIDATION');
    const o = await localOrder(null, shippingAddress);
    await expect(asUser(pool, o.userId, (c) => c.query(`select public.choose_delivery_method($1, 'pickup')`, [o.id]))).rejects.toSatisfy((e) => errorCode(e) === 'VALIDATION');
  });

  it('envio com frete não pula o pagamento', async () => {
    const o = await localOrder(null, shippingAddress);
    await staff(`select public.transition_order($1, 'picking')`, [o.id]);
    await expect(staff(`select public.finish_local_order($1)`, [o.id])).rejects.toSatisfy((e) => errorCode(e) === 'INVALID_STATE');
    await expect(staff(`select public.mark_delivered($1)`, [o.id])).rejects.toSatisfy((e) => errorCode(e) === 'INVALID_TRANSITION');
  });

  it('pedido de Foz já cotado pode virar retirada e voltar ao frete; outro cliente não mexe', async () => {
    const o = await localOrder(null);
    await staff(`select public.transition_order($1, 'picking')`, [o.id]);
    await staff(`select public.register_box($1, 500, 20, 15, 10)`, [o.id]);
    await staff(`select public.publish_quote($1, 5000, 'PAC')`, [o.id]);
    const other = await createCustomer(pool);
    await expect(asUser(pool, other.userId, (c) => c.query(`select public.choose_delivery_method($1, 'pickup')`, [o.id]))).rejects.toSatisfy((e) => errorCode(e) === 'NOT_FOUND');
    await asUser(pool, o.userId, (c) => c.query(`select public.choose_delivery_method($1, 'pickup')`, [o.id]));
    expect(await row(o.id)).toEqual({ status: 'picking', delivery_method: 'pickup' });
    await expect(asUser(pool, o.userId, (c) => c.query(`select public.approve_freight($1)`, [o.id]))).rejects.toSatisfy((e) => errorCode(e) === 'INVALID_STATE');
    await expect(asUser(pool, o.userId, (c) => c.query(`select public.finish_local_order($1)`, [o.id]))).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');
    await asUser(pool, o.userId, (c) => c.query(`select public.choose_delivery_method($1, 'shipping')`, [o.id]));
    expect(await row(o.id)).toEqual({ status: 'picking', delivery_method: 'shipping' });
  });

  it('endereço novo fora de Foz devolve o pedido ao frete', async () => {
    const o = await localOrder('pickup');
    await staff(`select public.transition_order($1, 'picking')`, [o.id]);
    const req = await asUser(pool, o.userId, async (c) => (await c.query(`select * from public.request_address_change($1)`, [shippingAddress])).rows[0]);
    await expect(staff(`select public.finish_local_order($1)`, [o.id])).rejects.toSatisfy((e) => errorCode(e) === 'ADDRESS_HOLD');
    await asUser(pool, admin, (c) => c.query(`select public.decide_address_change($1, true, 'Ok')`, [req.id]));
    expect(await row(o.id)).toEqual({ status: 'picking', delivery_method: 'shipping' });
  });
});

describe('exceções administrativas', () => {
  it('endereço em análise bloqueia etiqueta; aprovado atualiza a remessa e exige nova cotação', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await prepareForPayment(order.id);
    const newAddress = { recipient_name: 'Novo', cep: '01001-000', street: 'Praça da Sé', number: '1', neighborhood: 'Sé', city: 'São Paulo', state: 'sp' };
    const req = await asUser(pool, a.userId, async (c) => (await c.query(`select * from public.request_address_change($1)`, [newAddress])).rows[0]);
    expect(req.new_address.cep).toBe('01001000');
    expect(req.new_address.state).toBe('SP');
    await expect(charge(order.id)).rejects.toSatisfy((e) => errorCode(e) === 'ADDRESS_HOLD');

    await asUser(pool, admin, (c) => c.query(`select public.decide_address_change($1, true, 'Ok')`, [req.id]));
    expect(await statusOf(order.id)).toBe('awaiting_quote');
    const { rows } = await pool.query(`select address_snapshot, address_hold from public.orders where id = $1`, [order.id]);
    expect(rows[0].address_snapshot.city).toBe('São Paulo');
    expect(rows[0].address_hold).toBe(false);
  });

  it('endereço retido impede a etiqueta de pedido pago', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await prepareForPayment(order.id);
    await pay((await charge(order.id)).id, 3500);
    await asUser(pool, a.userId, (c) =>
      c.query(`select public.request_address_change($1)`, [{ recipient_name: 'N', cep: '01001000', street: 'R', number: '1', neighborhood: 'B', city: 'C', state: 'SP' }]),
    );
    await expect(asUser(pool, operator, (c) => c.query(`select public.register_label($1, 'X')`, [order.id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'ADDRESS_HOLD',
    );
  });

  it('cancelamento pedido pelo cliente mantém reserva até a decisão', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const order = await requestShipment(a.userId, [item]);
    const req = await asUser(pool, a.userId, async (c) => (await c.query(`select * from public.request_cancellation($1, 'Desisti')`, [order.id])).rows[0]);
    expect(await statusOf(order.id)).toBe('requested');
    const activeBefore = await pool.query(`select 1 from public.reservations where stock_item_id = $1 and status = 'active'`, [item]);
    expect(activeBefore.rowCount).toBe(1);
    await asUser(pool, admin, (c) => c.query(`select public.decide_cancellation($1, true)`, [req.id]));
    expect(await statusOf(order.id)).toBe('cancelled');
    const activeAfter = await pool.query(`select 1 from public.reservations where stock_item_id = $1 and status = 'active'`, [item]);
    expect(activeAfter.rowCount).toBe(0);
  });

  it('cancelamento com retenção mantém o item indisponível até liberação manual', async () => {
    const a = await createCustomer(pool);
    const item = await createStock(pool, a.customerId);
    const order = await requestShipment(a.userId, [item]);
    await asUser(pool, admin, (c) => c.query(`select public.admin_cancel_order($1, 'Divergência física', false)`, [order.id]));
    const { rows } = await pool.query(`select id from public.reservations where stock_item_id = $1 and status = 'active'`, [item]);
    expect(rows).toHaveLength(1);
    await asUser(pool, admin, (c) => c.query(`select public.admin_release_reservation($1, 'Conferido')`, [rows[0].id]));
    expect((await pool.query(`select 1 from public.reservations where stock_item_id = $1 and status = 'active'`, [item])).rowCount).toBe(0);
  });

  it('admin não edita item reservado; toda edição fica registrada e protegida', async () => {
    const a = await createCustomer(pool);
    const i1 = await createStock(pool, a.customerId);
    const i2 = await createStock(pool, a.customerId);
    await requestShipment(a.userId, [i1]);
    const data = { product_name: 'Novo', production_status: 'to_label' };
    await expect(asUser(pool, admin, (c) => c.query(`select public.admin_save_stock_item($1, $2, 'Ajuste')`, [i1, data]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'ITEM_RESERVED',
    );
    await asUser(pool, admin, (c) => c.query(`select public.admin_save_stock_item($1, $2, 'Ajuste')`, [i2, data]));
    const { rows } = await pool.query(`select system_managed, production_status from public.stock_items where id = $1`, [i2]);
    expect(rows[0]).toEqual({ system_managed: true, production_status: 'to_label' });
    const { rows: mv } = await pool.query(`select type, actor_id, reason from public.stock_movements where stock_item_id = $1`, [i2]);
    expect(mv[0]).toEqual({ type: 'admin_updated', actor_id: admin, reason: 'Ajuste' });
  });
});

describe('aprovação e vínculo com importados', () => {
  it('aprovação transfere o estoque importado para a conta e envia e-mail', async () => {
    const a = await createCustomer(pool, 'pending_approval');
    const { rows } = await pool.query(
      `insert into public.customers (full_name, normalized_name, status, source) values ('Importado', 'importado', 'imported', 'import') returning id`,
    );
    const imported = rows[0].id;
    const item = await createStock(pool, imported);
    await asUser(pool, admin, (c) => c.query(`select public.approve_customer($1, $2)`, [a.customerId, imported]));
    expect((await pool.query(`select customer_id from public.stock_items where id = $1`, [item])).rows[0].customer_id).toBe(a.customerId);
    expect((await pool.query(`select status, merged_into_id from public.customers where id = $1`, [imported])).rows[0]).toEqual({
      status: 'merged',
      merged_into_id: a.customerId,
    });
    const { rows: emails } = await pool.query(`select template from public.email_outbox where customer_id = $1`, [a.customerId]);
    expect(emails.map((e) => e.template)).toContain('account_approved');
    await asUser(pool, a.userId, async (c) => {
      expect((await c.query(`select id from public.stock_items where id = $1`, [item])).rowCount).toBe(1);
    });
  });

  it('confirmação do e-mail move o cadastro para a fila de aprovação', async () => {
    const { rows } = await pool.query(`insert into auth.users (email) values ('novo@teste.local') returning id`);
    const { rows: cu } = await pool.query(
      `insert into public.customers (user_id, full_name, normalized_name, email, status, source) values ($1, 'Novo', 'novo', 'novo@teste.local', 'pending_email', 'signup') returning id`,
      [rows[0].id],
    );
    await expect(asUser(pool, admin, (c) => c.query(`select public.approve_customer($1)`, [cu[0].id]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'INVALID_STATE',
    );
    await pool.query(`update auth.users set email_confirmed_at = now() where id = $1`, [rows[0].id]);
    expect((await pool.query(`select status from public.customers where id = $1`, [cu[0].id])).rows[0].status).toBe('pending_approval');
  });
});

describe('auditoria e relatórios', () => {
  it('alterações administrativas geram log com autor', async () => {
    await asUser(pool, admin, (c) => c.query(`select public.update_setting('payment.grace_minutes', '20')`));
    const { rows } = await pool.query(`select actor_id, actor_role, before_data, after_data from public.audit_logs where entity = 'settings' and entity_id = 'payment.grace_minutes' order by id desc limit 1`);
    expect(rows[0].actor_id).toBe(admin);
    expect(rows[0].actor_role).toBe('admin');
    expect(rows[0].before_data.value).toBe(15);
    expect(rows[0].after_data.value).toBe(20);
    await pool.query(`update public.settings set value = '15' where key = 'payment.grace_minutes'`);
  });

  it('prazo operacional soma dias úteis e pula fim de semana e feriado', async () => {
    const friday = '2026-11-06 12:00:00-03';
    const { rows } = await pool.query(`select public.add_business_days($1::timestamptz, 1) d`, [friday]);
    expect(new Date(rows[0].d).toISOString()).toBe(new Date('2026-11-09T12:00:00-03:00').toISOString());
    await pool.query(`update public.settings set value = '["2026-11-09"]' where key = 'sla.holidays'`);
    const { rows: holiday } = await pool.query(`select public.add_business_days($1::timestamptz, 1) d`, [friday]);
    expect(new Date(holiday[0].d).toISOString()).toBe(new Date('2026-11-10T12:00:00-03:00').toISOString());
    await pool.query(`update public.settings set value = '[]' where key = 'sla.holidays'`);
  });

  it('relatório financeiro separa frete, subsídio e taxas', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await prepareForPayment(order.id);
    await pay((await charge(order.id)).id, 3500, 3600);
    const today = new Date().toISOString().slice(0, 10);
    const report = await asUser(pool, admin, async (c) => (await c.query(`select public.finance_report($1, $2) r`, [today, today])).rows[0].r);
    expect(report.freight_total_cents).toBeGreaterThanOrEqual(5000);
    expect(report.card_fees_cents).toBeGreaterThanOrEqual(100);
    expect(report.subsidy_paid_cents).toBeGreaterThanOrEqual(1500);
    await expect(asUser(pool, operator, (c) => c.query(`select public.finance_report($1, $2)`, [today, today]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'FORBIDDEN',
    );
    const overview = await asUser(pool, operator, async (c) => (await c.query(`select public.admin_overview() r`)).rows[0].r);
    expect(overview.orders_by_status).toBeTypeOf('object');
  });
});

describe('frete pela SuperFrete: opções e escolha do cliente', () => {
  async function untilBox(orderId: string, userId: string) {
    await asUser(pool, operator, (c) => c.query(`select public.present_shipment($1)`, [orderId]));
    await asUser(pool, userId, async (c) => {
      await c.query(`select public.confirm_shipment_items($1)`, [orderId]);
      await c.query(`select public.accept_shipment_rules($1, true)`, [orderId]);
      await c.query(`select public.confirm_shipping_data($1, $2)`, [orderId, shippingAddress]);
    });
    await asUser(pool, operator, async (c) => {
      await c.query(`select public.transition_order($1, 'picking')`, [orderId]);
      await c.query(`select public.register_box($1, 300, 24, 16, 4)`, [orderId]);
    });
  }
  const options = [
    { service_id: 1, service_name: 'PAC', company_name: 'Correios', total_cents: 2179, delivery_min_days: 6, delivery_max_days: 6 },
    { service_id: 2, service_name: 'SEDEX', company_name: 'Correios', total_cents: 4417, delivery_min_days: 2, delivery_max_days: 2 },
  ];

  it('equipe envia opções, só o dono vê, e a escolha cria a cotação e libera o pagamento', async () => {
    const a = await createCustomer(pool);
    const b = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await untilBox(order.id, a.userId);

    await expect(asUser(pool, a.userId, (c) => c.query(`select public.publish_freight_options($1, $2)`, [order.id, JSON.stringify(options)]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'FORBIDDEN',
    );
    const published = await asUser(pool, operator, (c) => c.query(`select * from public.publish_freight_options($1, $2)`, [order.id, JSON.stringify(options)]));
    expect(published.rows).toHaveLength(2);
    expect(published.rows[0].customer_share_cents).toBe(2179 - Math.round(2179 * 0.3));
    expect(await statusOf(order.id)).toBe('awaiting_quote');

    const seenByB = await asUser(pool, b.userId, (c) => c.query(`select id from public.freight_options where order_id = $1`, [order.id]));
    expect(seenByB.rows).toHaveLength(0);
    const seenByA = await asUser(pool, a.userId, (c) => c.query(`select id, service_name from public.freight_options where order_id = $1 order by total_cents`, [order.id]));
    expect(seenByA.rows.map((r) => r.service_name)).toEqual(['PAC', 'SEDEX']);

    const sedex = seenByA.rows[1].id;
    await expect(asUser(pool, b.userId, (c) => c.query(`select public.choose_freight_option($1)`, [sedex]))).rejects.toSatisfy((e) => errorCode(e) === 'NOT_FOUND');
    await asUser(pool, a.userId, (c) => c.query(`select public.choose_freight_option($1)`, [sedex]));

    expect(await statusOf(order.id)).toBe('awaiting_payment');
    const { rows: quote } = await pool.query(`select carrier_service, total_cents, customer_share_cents from public.quotes where order_id = $1 and status = 'published'`, [order.id]);
    expect(quote[0]).toMatchObject({ carrier_service: 'Correios SEDEX', total_cents: 4417, customer_share_cents: 4417 - Math.round(4417 * 0.3) });
    const { rows: statuses } = await pool.query(`select service_name, status from public.freight_options where order_id = $1 order by total_cents`, [order.id]);
    expect(statuses.map((r) => r.status)).toEqual(['discarded', 'chosen']);
    const pac = seenByA.rows[0].id;
    const again = await asUser(pool, a.userId, (c) => c.query(`select status from public.choose_freight_option($1)`, [pac]));
    expect(again.rows[0].status).toBe('awaiting_payment');
  });

  it('nova cotação descarta as opções anteriores e exige caixa registrada', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await asUser(pool, operator, (c) => c.query(`select public.present_shipment($1)`, [order.id]));
    await expect(asUser(pool, operator, (c) => c.query(`select public.publish_freight_options($1, $2)`, [order.id, JSON.stringify(options)]))).rejects.toSatisfy(
      (e) => errorCode(e) === 'INVALID_STATE',
    );
    await asUser(pool, a.userId, async (c) => {
      await c.query(`select public.confirm_shipment_items($1)`, [order.id]);
      await c.query(`select public.accept_shipment_rules($1, true)`, [order.id]);
      await c.query(`select public.confirm_shipping_data($1, $2)`, [order.id, shippingAddress]);
    });
    await asUser(pool, operator, async (c) => {
      await c.query(`select public.transition_order($1, 'picking')`, [order.id]);
      await c.query(`select public.register_box($1, 300, 24, 16, 4)`, [order.id]);
      await c.query(`select public.publish_freight_options($1, $2)`, [order.id, JSON.stringify(options)]);
      await c.query(`select public.publish_freight_options($1, $2)`, [order.id, JSON.stringify(options.slice(0, 1))]);
    });
    const { rows } = await pool.query(`select status, count(*)::int as n from public.freight_options where order_id = $1 group by status order by status`, [order.id]);
    expect(rows).toEqual([
      { status: 'discarded', n: 2 },
      { status: 'offered', n: 1 },
    ]);
  });
  it('cliente recusa com motivo e a equipe reenvia com desconto maior', async () => {
    const a = await createCustomer(pool);
    const order = await requestShipment(a.userId, [await createStock(pool, a.customerId)]);
    await untilBox(order.id, a.userId);
    await asUser(pool, operator, (c) => c.query(`select public.publish_freight_options($1, $2)`, [order.id, JSON.stringify(options)]));

    await expect(asUser(pool, a.userId, (c) => c.query(`select public.reject_freight($1, 'other', null)`, [order.id]))).rejects.toSatisfy((e) => errorCode(e) === 'VALIDATION');
    await expect(asUser(pool, operator, (c) => c.query(`select public.reject_freight($1, 'price_high', null)`, [order.id]))).rejects.toSatisfy((e) => errorCode(e) === 'FORBIDDEN');
    await asUser(pool, a.userId, (c) => c.query(`select public.reject_freight($1, 'price_high', null)`, [order.id]));

    const { rows: statuses } = await pool.query(`select distinct status from public.freight_options where order_id = $1`, [order.id]);
    expect(statuses.map((r) => r.status)).toEqual(['rejected']);
    const seen = await asUser(pool, a.userId, (c) => c.query(`select reason from public.freight_rejections where order_id = $1`, [order.id]));
    expect(seen.rows).toEqual([{ reason: 'price_high' }]);
    await expect(asUser(pool, a.userId, (c) => c.query(`select public.reject_freight($1, 'price_high', null)`, [order.id]))).rejects.toSatisfy((e) => errorCode(e) === 'INVALID_STATE');

    await expect(asUser(pool, operator, (c) => c.query(`select public.publish_freight_options($1, $2, 120)`, [order.id, JSON.stringify(options)]))).rejects.toSatisfy((e) => errorCode(e) === 'VALIDATION');
    const again = await asUser(pool, operator, (c) => c.query(`select * from public.publish_freight_options($1, $2, 60)`, [order.id, JSON.stringify(options)]));
    expect(again.rows[0]).toMatchObject({ subsidy_pct: '60.00', customer_share_cents: 2179 - Math.round(2179 * 0.6) });
    expect(await statusOf(order.id)).toBe('awaiting_quote');
  });
});
