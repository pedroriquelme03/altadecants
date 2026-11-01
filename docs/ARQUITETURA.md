# Arquitetura

## Visão geral

```
Navegador ──(supabase-js + RLS)──────────▶ Supabase (PostgREST / Auth / Storage)
    │                                            │
    └──(HTTPS /api)──▶ API Node (Fastify) ──(pg)─▶ PostgreSQL
                          │  ├─ InfinitePay (links e consulta de pagamento)
                          │  ├─ Resend (e-mails)
                          │  └─ Agendador (prazos e fila de e-mails)
InfinitePay ──webhook────▶┘
```

- **Leituras e ações comuns** vão direto ao Supabase com o token do usuário. As políticas RLS filtram as linhas e as funções do banco validam cada ação.
- **A API Node** cuida do que exige segredo: login por CPF, criptografia de CPF, InfinitePay, webhooks, leitura de Excel e tarefas agendadas.

## Onde as regras moram

Reservas, mudanças de status, pagamentos, cancelamentos e aprovações são funções PL/pgSQL em `supabase/migrations/20261031000300_business_rules.sql`, em transação. O frontend não tem permissão de escrever nessas tabelas: `INSERT`, `UPDATE` e `DELETE` estão revogados para os papéis públicos. A exceção é o catálogo, com escrita limitada a administradores por RLS.

| Garantia | Como é assegurada |
| --- | --- |
| Unidade reservada só uma vez | `SELECT ... FOR UPDATE` em ordem fixa + índice único parcial `reservations_one_active_uq` |
| Transições válidas de pedido | Tabela `order_status_transitions` por perfil, aplicada em `_set_order_status`, o único ponto que altera o status |
| Cliente vê só o que é dele | RLS com `approved_customer_id()`, derivado do token, nunca de parâmetro enviado pelo frontend |
| Sem dupla cobrança | Índice único de uma cobrança pendente e uma paga por pedido; bloqueio consultivo ao gerar o link |
| Webhook idempotente | `payment_events.event_key` único e `apply_verified_payment` reentrante |
| E-mail junto com a regra | Fila `email_outbox` gravada na mesma transação (padrão outbox), com `dedupe_key` |
| Trilha de auditoria | Gatilho `audit_row` nas tabelas sensíveis, `order_events` e `stock_movements` |

## Status dos pedidos

```
requested → picking → awaiting_quote → awaiting_payment → paid → label_issued → posted → delivered
                                            │      ▲
                                            ▼      │ (admin)
                                      payment_review
Qualquer etapa até `posted` → cancelled (admin); awaiting_payment → cancelled (sistema, no vencimento)
```

`payment_review` ("Pagamento em análise") foi acrescentado aos nove status pedidos: o requisito de pagamentos tardios, divergentes ou em processamento precisa de um estado que não seja nem pago nem cancelado.

## Decisões a confirmar

Foram tomadas para o sistema funcionar agora e podem ser ajustadas com pouco esforço:

1. **Prazo de 48 horas** corridas, lembrete 24 horas após a publicação. Tudo em Configurações.
2. **Tolerância de 15 minutos** após o vencimento antes de cancelar, para aguardar confirmações em trânsito.
3. **Pagamento tardio** nunca reativa pedido sozinho: vai para Exceções. O administrador aprova se os itens ainda estiverem livres, ou recusa e marca o estorno.
4. **Linha de venda = unidade reservável.** Uma linha com quantidade 2 é enviada inteira. Para dividir, o administrador edita o estoque. Revisar ao mapear as planilhas.
5. **Coluna "quantidade"**: os documentos sugerem que pode significar ml (valor por ml × quantidade). O importador tem a opção "A coluna de quantidade representa os ml".
6. **Endereço de planilha não é importado**: o documento de fluxo pede que o próprio cliente informe e confirme o endereço.
7. **Cliente importado por nome** nunca alcança uma conta existente, para evitar entregar estoque a um homônimo. O vínculo é feito pelo administrador na aprovação, com sugestão por CPF, e-mail ou nome.
8. **Fragrância no filtro do catálogo** é interpretada como nota olfativa. A busca textual cobre o nome do perfume.
9. **Login da equipe** é por e-mail, pois operadores e administradores não têm CPF cadastrado. Clientes entram apenas com CPF.

## Componentes de interface

`apps/web/src/components/ui` contém shadcn/ui e componentes adaptados do 21st.dev (`product-card`, `stepper`), com a origem indicada no topo do arquivo. O rodapé segue `shadcnui-blocks/footer-01`, e o hero parte da estrutura de `hero-08`.

## Identidade visual

Tokens em `apps/web/src/index.css`: preto ônix `#0A0908`, carvão `#14120F`, ouro `#C9A24A`, champanhe `#E8D9B0`, marfim `#F3EEE3`. Tipografia: Italiana (títulos), Hanken Grotesk (texto), DM Mono (medidas e códigos). A assinatura é a régua de ml que sobe em dourado conforme a home é percorrida, e os frascos graduados que mostram cada volume.

O logotipo em `apps/web/public/logo.svg` é uma recriação vetorial a partir da foto do Instagram e deve ser trocado pelo arquivo original.
