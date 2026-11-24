# Plano de execução — alterações da reunião com o cliente

> Documento de planejamento. Nenhuma linha de código foi alterada para produzi-lo.
> Data da análise: 19/11/2026.
> Base analisada: branch remoto `feat/painel-layout-moderno` (commit `c3b5361`), que é o único que contém as telas citadas pelo cliente (coluna APC, Frete, Programação Nicho, Vendas, Controles). O `main` (`14cbb7c`) está 5 commits atrás.

Legenda usada em todo o documento:

- **[REAPROVEITAR]** já existe e atende, total ou parcialmente.
- **[CRIAR]**, **[MODIFICAR]**, **[REMOVER]** indicam o tipo de trabalho.
- **[VALIDAR]** é uma regra ou decisão que depende do cliente. Nada marcado assim deve ir para produção sem confirmação.
- Complexidade: **B** (baixa), **M** (média), **A** (alta). Esforço em horas de desenvolvimento (h), sem contar revisão do cliente.

---

## Sumário

1. [Diagnóstico do sistema atual](#1-diagnóstico-do-sistema-atual)
2. [Levantamento de funcionalidades existentes](#2-levantamento-de-funcionalidades-existentes)
3. [Mapa de cada pedido do cliente contra o código](#3-mapa-de-cada-pedido-do-cliente-contra-o-código)
4. [Funcionalidades a criar, modificar e remover](#4-funcionalidades-a-criar-modificar-e-remover)
5. [Regras de negócio](#5-regras-de-negócio)
6. [Fluxo operacional e status](#6-fluxo-operacional-e-status)
7. [Banco de dados e migrações](#7-banco-de-dados-e-migrações)
8. [Políticas de segurança](#8-políticas-de-segurança)
9. [Backend](#9-backend)
10. [Frontend](#10-frontend)
11. [Arquivos e componentes impactados](#11-arquivos-e-componentes-impactados)
12. [Fases, dependências, ordem, complexidade e esforço](#12-fases-dependências-ordem-complexidade-e-esforço)
13. [Riscos técnicos](#13-riscos-técnicos)
14. [Estratégia de rollback](#14-estratégia-de-rollback)
15. [Critérios de aceite](#15-critérios-de-aceite)
16. [Plano de testes](#16-plano-de-testes)
17. [Pendências de validação com o cliente](#17-pendências-de-validação-com-o-cliente)
18. [Checklist completo de implementação](#18-checklist-completo-de-implementação)

---

## 1. Diagnóstico do sistema atual

### 1.1 Estado do repositório (precisa ser resolvido antes de qualquer implementação)

| Item | Situação encontrada | Ação proposta |
| --- | --- | --- |
| Índice do git | Estava corrompido (`.git/index`, "bad signature"), o que bloqueava `fetch`/`status`. Foi recriado a partir do `HEAD`; o original está em `.git/index.corrupt.bak`. | Nenhuma. Apagar o `.bak` depois de confirmar que está tudo certo. |
| `main` local × remoto | Iguais (`14cbb7c`). | — |
| Branch `feat/painel-layout-moderno` | 5 commits à frente do `main`: guia "Como usar", fluxo de confirmação de envio, temas do painel, cadastro direto de vendas/controles e importação de controles. | Usar como base. Integrar ao `main` (PR) na Fase 1. |
| Alterações locais não commitadas no `main` | 11 arquivos modificados e 4 novos (`panel-shell.tsx`, `panel-layout.ts`, `guide.tsx`, migration `20261110190000`). São uma versão anterior do mesmo trabalho do branch, incluindo o layout "Moderno" que o próprio branch depois substituiu por "temas". Nenhum arquivo é idêntico ao do branch. | Guardar em um branch de arquivo (`arquivo/alteracoes-locais-2026-11`) antes de integrar, sem descartar. Não reaproveitar `panel-shell`/`panel-layout` (o cliente quer um único layout). |
| Pastas `node_modules.corrompido/` e `node_modules.old/` | Sobras de instalação, não versionadas. | Remover manualmente (não fazem parte do sistema). |
| Migrations aplicadas em produção | **Desconhecido.** As migrations `20261110190000`, `20261111120000` e `20261111150000` só existem no branch; a primeira estava não versionada no `main`. | Conferir `supabase_migrations.schema_migrations` em produção na Fase 1. Isso afeta diretamente o bug do "continuar para o envio" (ver 3.5). |

### 1.1.1 Andamento da Fase 1 (19/11/2026)

| Tarefa | Resultado |
| --- | --- |
| Arquivar alterações locais | Feito: branch local `arquivo/alteracoes-locais-2026-11` (commit `61685cb`), não publicado. `main` local ficou limpo. |
| `node_modules` | **Corrompido** (`@types/node/wasi.d.ts` com bytes binários). Reinstalado do zero. Com o índice do git corrompido e a pasta `node_modules.corrompido`, esta é a terceira corrupção de arquivos: **verificar o disco** (`chkdsk`, SMART) antes de seguir. |
| Lockfile | O `package-lock.json` do branch não batia com o `package.json`, e o `npm ci` dos Dockerfiles falharia. Corrigido em `fase-1/integracao-painel` (`cdb349d`). |
| Validação do branch | `typecheck` sem erros, 8 + 66 testes passando, `build` ok. |
| Integração ao `main` | PR aberto: https://github.com/pedroriquelme03/altadecants/pull/1 (aguardando revisão e merge). O repositório não tem CI. |
| Banco (projeto Supabase "Sistema", `kvxuartkafnnukyzrogd`, 24/11) | Estavam aplicadas até `20261110190000`. **Em 24/11 foram aplicadas `20261111120000_planilha_cadastro_direto` e `20261111150000_import_controles`** (conteúdo idêntico ao PR #1, registradas com a mesma versão em `schema_migrations`). Conferido: `sheet_records` com RLS, colunas APC/tipo/custo, enums novos, `v_stock_items` recriada. |
| Privilégios após as migrations | `sheet_records` e `v_stock_items` herdaram dos privilégios padrão do Supabase `INSERT/UPDATE/DELETE` para `anon` (e `authenticated` na view). **Não é explorável**: o RLS de `sheet_records` exige `is_admin()` e a view, por ter joins, não aceita escrita. Mesmo assim, fugia do padrão do projeto. **Corrigido em 24/11** com `20261124120000_restringe_privilegios_controles.sql` (aplicada e registrada). Verificado: `anon` sem acesso aos dois objetos; `authenticated` só `SELECT` na view; admin lê tudo; cliente vê só o próprio estoque e nenhum controle. |
| Dados do banco | **Só há dados de validação**, todos de 01/11: 5 clientes ("Cliente Validacao A/B/C", "Conta Resend Validacao", e a conta do Pedro pendente), 7 contas no Auth (4 com e-mail `@altadecants.test`), 3 itens de estoque, 1 pedido (`AD-1001`, entregue, pago em sandbox), 1 produto ("Perfume Validacao"). Nenhuma importação de planilha. Ou seja: não há dados reais do cliente neste banco, e ele funciona hoje como homologação. |
| Bug "continuar" (H1) | Reproduzível com os dados atuais: o "Cliente Validacao A" está aprovado, mas seus 2 itens são "Pago + Entregue" e "Pendente + Estoque", e nenhum é selecionável. Para ele, a barra "Solicitar envio" nunca aparece. H3 não ocorre (o único pedido está entregue). H2 não ocorre (a migration do fluxo está aplicada). |
| Registros de teste | Praticamente todo o banco. Antes da carga real, a decisão mais simples pode ser limpar tudo (exceto as contas de equipe reais) em vez de apagar registro por registro. **[VALIDAR]** com o cliente. |
| Anomalia | A conta `admin@…` tem perfil admin e também um registro de cliente "aguardando aprovação". Avaliar na limpeza. |

### 1.2 Arquitetura

```
Navegador (React/Vite) ──supabase-js + RLS──▶ Supabase (PostgREST / Auth / Storage)
        │                                            │
        └──HTTPS /api──▶ API Node (Fastify) ──pg──▶ PostgreSQL
                             ├─ InfinitePay (cobrança do frete)
                             ├─ Resend (e-mails, fila email_outbox)
                             └─ Agendador interno (prazos, lembretes, fila)
```

- **Monorepo npm workspaces**: `apps/web` (frontend), `apps/api` (backend), `packages/shared` (validações zod, rótulos, cálculo de frete), `supabase/migrations` (esquema, RLS e regras).
- **As regras de negócio moram no banco**: funções PL/pgSQL `SECURITY DEFINER` em transação (`20261031000300_business_rules.sql` e seguintes). O frontend não tem `INSERT/UPDATE/DELETE` nas tabelas de negócio; só chama RPCs. Exceções: catálogo (admin, por RLS) e `sheet_records` (admin, por RLS).
- **A API Node** só faz o que exige segredo: cadastro e login por CPF (CPF com HMAC + AES-GCM em `customer_secrets`), pagamentos e webhooks, importador de Excel, e-mails e tarefas agendadas.
- **Leituras** vão direto ao Supabase pelas views `v_orders` e `v_stock_items` (`security_invoker`), filtradas por RLS.

### 1.3 Tecnologias e dependências

| Camada | Tecnologias |
| --- | --- |
| Frontend | React 19, Vite 7, TypeScript 5.9, Tailwind 4, shadcn/ui (Radix), TanStack Query 5, react-hook-form + zod 4, react-router 7, sonner, framer-motion, recharts, lucide-react. `next-themes` está instalado mas **não é usado**. |
| Backend | Node 22, Fastify 5 (helmet, cors, rate-limit, multipart), pg, @supabase/supabase-js (admin), exceljs, resend, jose, zod 4. |
| Banco | PostgreSQL (Supabase), RLS em todas as tabelas, `unaccent`. |
| Testes | Vitest. API: 25 testes de fluxo HTTP + 46 de regras de negócio contra um PostgreSQL embutido real (`embedded-postgres`). Shared: 8. **Frontend não tem testes.** |
| Implantação | VPS com Docker Compose + Caddy (`deploy/`), Supabase gerenciado. |

### 1.4 Banco de dados — tabelas e relacionamentos

```
auth.users 1─1 profiles (role: admin | operator | customer, active)
auth.users 1─0..1 customers (status, source) 1─1 customer_secrets (CPF)
customers 1─N customer_addresses   (hoje: no máximo 1 ativo — índice único parcial)
customers 1─N address_change_requests (no máximo 1 pendente)
customers 1─N stock_items ─N─1 products (product_id opcional) 1─N product_images / product_volumes
customers 1─N orders 1─N order_items ─N─1 stock_items
orders 1─N reservations ─N─1 stock_items (no máximo 1 reserva ativa por item)
orders 1─N order_events | cancellation_requests | quotes | charges | payment_reviews
orders 1─0..1 boxes (peso e medidas) | shipping_labels | trackings
customers 1─N notifications (somente cliente; não há notificação para a equipe)
email_outbox, audit_logs, settings, import_batches/import_rows, sheet_records (controles da planilha)
stock_movements (histórico de cada item), order_status_transitions (matriz de transições por perfil)
```

Enums relevantes:

- `customer_status`: `imported, pending_email, pending_approval, correction_requested, approved, rejected, blocked, merged`.
- `order_status`: `requested, picking, awaiting_quote, awaiting_payment, payment_review, paid, label_issued, posted, delivered, cancelled`.
- `stock_payment_status`: `paid, pending, cancelled, partner, house_stock, charged`.
- `stock_production_status`: `to_decant, to_label, stock, shipped, delivered, unavailable, to_buy, customs, stolen`.

### 1.5 Autenticação e permissões

- **Cadastro** (`POST /api/auth/signup`, [app.ts:101](apps/api/src/app.ts)): cria o usuário no Supabase Auth com `email_confirm: false`, grava `customers` com status `pending_email`, CPF em `customer_secrets`, endereço em `customer_addresses` e envia o e-mail de verificação.
- **Confirmação**: o gatilho `handle_auth_email_confirmed` move `pending_email → pending_approval` e grava `email_verified_at`.
- **Login**: cliente entra por CPF; equipe por e-mail. O Supabase recusa login de e-mail não confirmado (`EMAIL_NOT_CONFIRMED`).
- **Aprovação manual já existe**: `approve_customer` (com vínculo opcional a cliente importado), `review_customer` (recusar, pedir correção, bloquear, desbloquear), tela em Admin → Clientes. Hoje `approve_customer` **exige `email_verified_at`**.
- **Controle por status já existe**: `approved_customer_id()` só devolve o id de clientes `approved`. Todas as RLS de estoque, pedidos, cobranças e notificações e todas as RPCs do cliente dependem dela. O `PortalLayout` mostra o `AccountGate` para quem não está aprovado.
- **Papéis**: `is_admin()`, `is_staff()` (admin ou operador). Transições de status validadas por perfil em `order_status_transitions`.

### 1.6 Painel administrativo e operação

- Rotas `/admin/*` (somente admin) e `/operacao/*` (operador e admin), ambas sobre `PanelLayout`.
- Menu da administração definido em [admin-menu.ts](apps/web/src/lib/admin-menu.ts) (seções Clientes e vendas, Pedidos, Operação, Financeiro, Extras, Sistema). Badges de pendências vêm de `admin_overview()`.
- Admin tem seletor de tema (Clássico, Marfim, Sálvia, Chumbo), salvo em `localStorage`.
- "Controles" (Envios, Compras, Frete, Programação Nicho, Caixa TRW/C6, Fluxo de caixa, Strikes, Créditos, Descontos, Ponto) são "livros" genéricos em `sheet_records`, definidos em [sheet-books.ts](apps/web/src/lib/sheet-books.ts).
- Fila de pedidos ([ops/orders.tsx](apps/web/src/pages/ops/orders.tsx)) com filtro por status, busca e "somente atrasados"; bancada do pedido com as ações de cada etapa (mostrar itens, separar, registrar caixa com peso e medidas, cotar frete, etiqueta, postagem, rastreio, entrega).

### 1.7 Portal do cliente

- Rotas `/portal`: Meu estoque (seleção e "Solicitar envio"), Solicitar envio, Meus envios, Detalhe do envio (etapas, pagamento, rastreio, histórico), Meus dados (endereço ativo e pedido de alteração), Notificações, Como usar.
- Portal sempre no tema escuro "Clássico", sem escolha de tema.
- Itens do estoque aparecem com o ícone de frasco (`Vial`), **sem imagem do perfume**.

### 1.8 Estoque

- Cada linha de `stock_items` é uma unidade reservável de um cliente. `v_stock_items.selectable = payment_status = 'paid' and production_status = 'stock' and sem reserva ativa`.
- Reserva atômica: `SELECT ... FOR NO KEY UPDATE` em ordem fixa + índice único `reservations_one_active_uq`. Histórico em `stock_movements`.
- `stock_items.product_id` é opcional e, na prática, **não é preenchido** pela tela de Vendas (`SaleDialog`) nem pelo importador quando o nome não bate com o catálogo. Isso impede mostrar a imagem do perfume sem um trabalho de vínculo.

### 1.9 Fluxo atual de pedidos (após a migration `20261110190000`)

```
Cliente seleciona itens → request_shipment (reserva; status requested)
Equipe: present_shipment ("Mostrar itens e status")
Cliente: confirm_shipment_items → accept_shipment_rules (aviso de cobertura > R$ 1.000) → confirm_shipping_data (endereço)
Equipe: transition_order(picking) → register_box (peso/medidas; vai para awaiting_quote) → publish_quote
Cliente: approve_freight (vai para awaiting_payment) → paga (InfinitePay) → paid
Equipe: register_label (label_issued) → register_posting (posted) → mark_delivered (delivered)
```

### 1.10 Notificações

- **Cliente**: tabela `notifications` (in-app, consulta a cada 60 s) e fila `email_outbox` (padrão outbox, `dedupe_key`), processada a cada 30 s.
- **Equipe**: **não existe** notificação. A equipe só descobre uma nova solicitação abrindo a fila. O badge do menu cobre clientes pendentes e exceções, não pedidos novos.

### 1.11 Segurança e controle de acesso (pontos fortes a preservar)

- RLS em todas as tabelas; escrita só por funções; `EXECUTE` revogado por padrão e concedido função a função.
- CPF nunca exposto (HMAC para busca, AES-256-GCM em repouso, revelação auditada).
- Gatilho `audit_row` nas tabelas sensíveis; `order_events` e `stock_movements` como trilha de negócio.
- Idempotência (`orders.idempotency_key`), cobranças únicas, webhook reentrante, rate limit nas rotas de autenticação.

### 1.12 Listagens, paginação e modais (situação atual)

| Tela | Fonte | Limite atual | Paginação | Seleção |
| --- | --- | --- | --- | --- |
| Admin → Clientes | `customers` | 5.000 | não | não |
| Admin → Vendas | `v_stock_items` | 5.000 | não | não |
| Admin → Estoque | `v_stock_items` | 5.000 | não | não |
| Admin/Operação → Pedidos | `v_orders` | 1.000 | não | não |
| Admin → Controles (todos os livros) | `sheet_records` | 10.000 | não | não |
| Admin → Financeiro | `charges` | 500 | não | não |
| Admin → E-mails / Auditoria | `email_outbox` / `audit_logs` | 300 | não | não |
| Admin → Importar (lotes e linhas) | `import_batches` | 50 | não | não |
| Admin → Catálogo | `products` | sem limite | não | não |
| Portal → Meu estoque | `v_stock_items` | sem limite | não | **sim** (própria, só nesta tela) |
| Portal → Meus envios / Notificações | `v_orders` / `notifications` | 1.000 / 100 | não | não |

- Todas as listas carregam tudo e filtram no navegador. Acima dos limites, registros **somem sem aviso**.
- Modais: o `DialogContent` base ([dialog.tsx](apps/web/src/components/ui/dialog.tsx)) é `grid` sem `min-w-0`/`overflow-x-hidden`. Filhos com conteúdo largo (tabelas, grids `sm:col-span-*`, textos longos sem quebra) estouram a largura e geram **scroll horizontal**. Seis modais repetem `max-h-[..svh] overflow-y-auto` à mão.

---

## 2. Levantamento de funcionalidades existentes

Funcionalidades que o pedido do cliente cita e **já existem** (não recriar):

| Pedido | O que já existe | Onde |
| --- | --- | --- |
| Aprovação manual de clientes | Fila, aprovação, recusa, correção, bloqueio, vínculo com importado | `approve_customer`, `review_customer`, [customers.tsx](apps/web/src/pages/admin/customers.tsx) |
| Bloquear não aprovados | RLS + RPCs via `approved_customer_id()`, `AccountGate` no portal | `20261031000200_helpers_rls.sql`, [portal/pages.tsx](apps/web/src/pages/portal/pages.tsx) |
| Coluna APC | Campo `stock_items.apc`, checkbox na Venda e coluna na tela Vendas | `20261111120000`, [sales.tsx](apps/web/src/pages/admin/sales.tsx) |
| Registrar peso e dados do envio | `register_box` (peso, medidas, embalagem, observações), `register_label`, `register_posting` | bancada em [ops/orders.tsx](apps/web/src/pages/ops/orders.tsx) |
| Só itens disponíveis podem ser enviados | `selectable` na view + validação em `request_shipment` | banco e portal |
| Aviso acima de R$ 1.000 | `coverage.limit_cents = 100000`, `coverage.text`, aceite registrado com versão | `accept_shipment_rules` |
| Acompanhamento do status | Linha do tempo, histórico de eventos visíveis ao cliente, notificações | `OrderTimeline`, `OrderHistory` |
| Reserva de estoque e concorrência | Reserva atômica, bloqueio ordenado, índice único | `request_shipment` |
| Prevenção de duplicidade | `idempotency_key` por cliente; reserva única por item | `request_shipment` |
| Histórico de alterações | `order_events`, `stock_movements`, `audit_logs` | banco |
| Validação no backend | Todas as regras em funções do banco | banco |
| Tema claro | Temas claros já desenhados (Marfim, Sálvia, Chumbo) | [index.css](apps/web/src/index.css), [panel-theme.ts](apps/web/src/lib/panel-theme.ts) |
| Seleção com "Selecionar todos" | Implementação própria no Meu estoque | `StockPage` |
| Endereço com busca de CEP | `AddressFields` | [address-fields.tsx](apps/web/src/components/address-fields.tsx) |
| Modal de ação genérico | `ActionDialog` | [common.tsx](apps/web/src/components/common.tsx) |

---

## 3. Mapa de cada pedido do cliente contra o código

### 3.1 Alterações gerais

| Pedido | Situação | Trabalho |
| --- | --- | --- |
| Seleção individual e coletiva em todas as tabelas | Só existe no Meu estoque | **[CRIAR]** hook `useRowSelection` + `SelectionCheckbox`/`SelectAllCheckbox` + `BulkActionBar`. **[VALIDAR]** quais ações em lote cada tela terá (ver 17). Seleção sem ação não entrega valor. |
| Paginação em todas as listagens | Não existe | **[CRIAR]** paginação no servidor (`.range()` + `count: 'exact'`) com hook `usePagedQuery` e componente `DataTablePagination`. Filtros e busca passam para a consulta. |
| Componentes reutilizáveis | — | Os dois itens acima em `apps/web/src/components/data-table/`. |
| Scroll horizontal dos modais | Defeito confirmado na base do `DialogContent` | **[MODIFICAR]** `dialog.tsx` e `alert-dialog.tsx`: `min-w-0`, `overflow-x-hidden`, altura máxima e rolagem vertical padrão. Remover as classes repetidas dos seis modais. Tabelas dentro de modal ganham contêiner próprio de rolagem. |
| Responsividade | Layout responsivo existe; tabelas largas rolam na horizontal | **[MODIFICAR]** tabelas viram lista de cartões abaixo de `md` (variante no `DataTable`). Revisar a barra fixa do Meu estoque e os formulários dos modais em 360 px. |

### 3.2 Autenticação e clientes

| Pedido | Situação | Trabalho |
| --- | --- | --- |
| Remover confirmação de e-mail | Obrigatória hoje (login bloqueado e aprovação bloqueada) | **[MODIFICAR]** signup cria usuário com `email_confirm: true` e status `pending_approval`; remover `EMAIL_NOT_VERIFIED` de `approve_customer`; migrar quem está em `pending_email`; confirmar no Auth os usuários antigos não confirmados. |
| Aprovação manual pelo painel | **Já existe** | **[MODIFICAR]** a tela abre na aba "Aguardando aprovação"; badge no menu já existe; notificação à equipe (novo). |
| Equipe visualiza e aprova | Somente admin aprova hoje | **[VALIDAR]** se operadores também podem aprovar. |
| Controle por status | **Já existe** | **[REAPROVEITAR]**. Ajustar mensagens do `AccountGate` (remover "confirme seu e-mail"). |
| Não aprovados não solicitam | **Já existe** (banco e tela) | Testes de regressão. |
| Impacto na segurança | — | Ver 8.2. |

### 3.3 Painel administrativo

| Pedido | Situação | Trabalho |
| --- | --- | --- |
| Coluna APC | Existe só em Vendas | **[MODIFICAR]** adicionar em Estoque (admin), itens do pedido (bancada), lista de Pedidos (se algum item do pedido é APC) e detalhe do cliente. **[VALIDAR]** em quais telas exatamente e o que significa "se aplica" (hoje é a marcação manual `apc = true`). |
| Seleção múltipla em "Pedidos para enviar" | Não há tela com esse nome. A mais próxima é Pedidos/Operação com filtro "Em andamento" | **[VALIDAR]** qual tela é. Proposta: aba "Para enviar" na fila (status prontos para separar/postar) com seleção e ações em lote (iniciar separação, exportar lista de separação, imprimir). |
| Notificação de novas solicitações | Não existe para a equipe | **[CRIAR]** `staff_notifications` + sino no painel + e-mail opcional para a equipe. |
| Registrar peso e demais dados | Existe (`register_box`, etiqueta, postagem) | **[MODIFICAR]** reorganizar no novo fluxo (etapa "Em pesagem") e permitir edição até o envio. **[VALIDAR]** "demais dados" (transportadora, serviço, valor declarado, nota/declaração de conteúdo?). |
| Remover Frete e Programação Nicho | Livros em `sheet-books.ts`, itens no menu, importação em `imports/controls.ts`, meta no `controls.tsx` | **[REMOVER]** do menu, das rotas válidas e da importação. **Dados preservados** em `sheet_records` (sem `DELETE`). Exportar CSV antes como cópia. |
| Registros de teste | Desconhecidos em produção | **[CRIAR]** consulta somente leitura para levantar candidatos; lista revisada pelo cliente; exclusão por função transacional com backup prévio. Ver 7.4. |

### 3.4 Portal do cliente

| Pedido | Situação | Trabalho |
| --- | --- | --- |
| Um único padrão de layout | Portal já usa um layout só; quem escolhe tema é o admin | **[MODIFICAR]** portal ganha só a escolha claro/escuro. **[VALIDAR]** se a equipe (admin) também deve perder os 4 temas e ficar só com claro/escuro. |
| Só claro e escuro | Não há modo claro no portal | **[CRIAR]** alternador claro/escuro (reaproveitar o mecanismo `data-panel-theme` e uma das paletas claras). **[VALIDAR]** qual paleta clara (proposta: Marfim, que mantém o ouro da marca). |
| Revisar "Meus envios" | Lista simples sem filtro | **[MODIFICAR]** filtros por status, paginação, etapa atual com barra de progresso, valor e rastreio na linha. |
| Revisar "Lista de produtos" | Não existe página com esse nome; é o "Meu estoque" | **[VALIDAR]** confirmar. **[MODIFICAR]** abas Disponíveis / Em preparação / Enviados, busca, paginação, imagem. |
| Imagem antes do nome | Não há imagem; `product_id` raramente preenchido | **[MODIFICAR]** view com `product_image_url`; **[CRIAR]** vínculo item ↔ produto do catálogo (na Venda e em lote para os antigos). Sem imagem: mantém o frasco atual. |
| Mostrar disponíveis em estoque | Existe (seção principal) | Reorganização acima. |
| Só solicitar disponíveis | **Já existe** | Regressão. |
| Acompanhamento do status | Existe, mas com status internos | **[MODIFICAR]** rótulos para o cliente conforme o novo mapa de status (6). |
| Bug "continuar para o envio" não aparece | Ver 3.5 | **[CORRIGIR]** |

### 3.5 Bug: a opção de continuar para o envio não aparece

O código tem quatro caminhos que produzem exatamente esse sintoma. É preciso reproduzir com os dados de produção para saber qual (ou quais) acontecem:

| # | Hipótese | Evidência no código | Como confirmar |
| --- | --- | --- | --- |
| H1 | **Nenhum item é "selecionável"**, então a barra "Solicitar envio" nunca aparece no Meu estoque. | `selectable` exige `payment_status = 'paid'` e `production_status = 'stock'`. A importação e a tela de Vendas criam itens como `charged` (Cobrado), `partner`, `house_stock`, `to_decant`, `to_label`. Esses itens vão para "Ainda não disponíveis". | `select payment_status, production_status, count(*) from stock_items group by 1,2` em produção. |
| H2 | **Migration `20261110190000` não aplicada em produção** com o frontend novo publicado. | O portal lê `items_presented_at`, `rules_accepted_at` etc. Sem as colunas, o valor é `undefined`, o cliente fica preso em "A equipe está conferindo" e o botão "Mostrar itens" da equipe falha (`present_shipment` não existe). | Consultar `schema_migrations` e as colunas de `orders`. |
| H3 | **Equipe avançou o pedido sem "Mostrar itens"**. | `transition_order` permite `requested → picking` sem `items_presented_at`. Aí `legacy = true` e `CustomerShipmentSteps` retorna `null`: o cliente não vê nenhuma etapa. E `register_box` recusa com `DATA_REQUIRED` se o pedido não tem destinatário (`address_snapshot = '{}'` quando o cliente não tinha endereço). O pedido trava dos dois lados. | Pedidos com `status <> 'requested'` e `items_presented_at is null`. |
| H4 | **Botão "Continuar" desabilitado** na etapa de regras até marcar a caixa de concordância; e a tela "Solicitar envio" volta ao estoque se a página for recarregada (os itens vêm só do `location.state`). | [portal/pages.tsx](apps/web/src/pages/portal/pages.tsx), `RequestShipmentPage` e `CustomerShipmentSteps`. | Reproduzir no navegador. |

Correção proposta: o novo fluxo (seção 6) **remove as etapas intermediárias do cliente** (mostrar itens, confirmar itens, regras e dados em passos separados) e faz a escolha de endereço e os avisos na própria solicitação. Isso elimina H2–H4 por construção. H1 depende de regra de negócio: **[VALIDAR]** quais combinações de pagamento/produção contam como "disponível em estoque" (por exemplo, `charged` pode ou não contar). Até lá, nada muda na regra, e o portal passa a explicar por que cada item não está disponível.

---

## 4. Funcionalidades a criar, modificar e remover

### 4.1 Criar

1. Componentes de tabela: `DataTable` (cabeçalho, linhas, versão em cartões no celular), `DataTablePagination`, `useRowSelection`, `SelectAllCheckbox`, `BulkActionBar`, hook `usePagedQuery` (PostgREST `.range()` + contagem).
2. Notificações da equipe: tabela `staff_notifications` + leitura por usuário, gatilhos nas funções de negócio, sino com contador no `PanelLayout`, página "Notificações" da equipe, e-mail opcional para uma lista de endereços configurável.
3. Endereços múltiplos por cliente com escolha na solicitação e cadastro de novo endereço no próprio fluxo.
4. Regras de valor da solicitação (faixas configuráveis em `settings`) e status "Em análise" com aprovação/recusa pela administração.
5. Mensagem de confirmação pós-solicitação com o prazo de separação (configurável).
6. Alternador claro/escuro do portal.
7. Vínculo item do estoque ↔ produto do catálogo (na Venda e ferramenta de vínculo em lote com sugestões por nome) e imagem na view.
8. Levantamento e exclusão confirmada de registros de teste.
9. Aba/visão "Para enviar" com seleção múltipla e ações em lote.

### 4.2 Modificar

1. Cadastro sem confirmação de e-mail; `approve_customer` sem exigência de e-mail verificado; `AccountGate` e textos.
2. `request_shipment`: recebe o endereço escolhido, aplica as faixas de valor, define o status inicial (`requested` ou `under_review`), notifica a equipe.
3. Matriz `order_status_transitions` e funções da equipe para os novos status.
4. Bancada do pedido: etapas Separação → Pesagem → Dados do envio → Envio.
5. Portal: Meu estoque, Solicitar envio, Meus envios, Detalhe do envio.
6. Listas do admin: Clientes, Vendas, Estoque, Pedidos, Controles, Financeiro, E-mails, Auditoria, Catálogo, Importar — paginação e seleção.
7. Coluna APC nas telas adicionais.
8. Modais (base `Dialog`/`AlertDialog`).
9. Guia "Como usar" (texto lido de `ADMIN_MENU` e de `guide.tsx`).

### 4.3 Remover (sem apagar dados)

1. Livros **Frete** e **Programação Nicho**: menu, rota `/admin/controles/frete` e `/admin/controles/programacao_nicho`, definições em `BOOKS`/`BOOK_GROUPS`, botão de meta, importação dessas abas. Os registros em `sheet_records` e a configuração `controles.nicho_meta_cents` permanecem no banco.
2. Etapas do cliente "confirmar itens", "aceitar regras" e "dados do envio" em passos separados (substituídas pela solicitação única). **As colunas e funções no banco permanecem** para pedidos antigos em andamento.
3. Rota e e-mail de verificação no cadastro (a rota `/verificar-email` fica ativa por um tempo para links antigos, sem efeito obrigatório).
4. Seletor de 4 temas do admin — **somente se [VALIDAR] confirmar** que vale para a equipe.
5. Arquivos locais não versionados `panel-shell.tsx` e `panel-layout.ts` (não integrados; ficam no branch de arquivo).

---

## 5. Regras de negócio

### 5.1 Faixas de valor da solicitação

Base de cálculo atual: `orders.items_total_cents` = soma de `stock_items.amount_paid_cents` dos itens escolhidos (o que o cliente pagou pelos decants). **[VALIDAR]** se é este o "valor da solicitação" (alternativas: valor de mercado, valor declarado ao transportador).

| Faixa (proposta, configurável) | Comportamento pedido | Comportamento proposto | Pendências |
| --- | --- | --- | --- |
| Valor **< R$ 1.000,00** | Mostrar endereços cadastrados e permitir novo | Escolha de endereço (ou cadastro de novo) na própria tela; solicitação entra como **Solicitado** | **[VALIDAR]** se novo endereço precisa de aprovação da equipe (hoje toda alteração de endereço passa por aprovação). |
| Valor **> R$ 1.000,00** | Mostrar uma notificação | Mesmo fluxo de endereço + aviso destacado (reaproveita `coverage.text` e o aceite registrado com versão) | **[VALIDAR]** texto do aviso; se exige aceite (caixa de concordância) ou só leitura; se o cliente pode dividir em mais de uma remessa (opção que já existe). Texto atual pendente de revisão jurídica. |
| Valor **> R$ 3.000,00** | Encaminhar para análise | Solicitação entra como **Em análise**, itens **reservados**, equipe notificada, administração aprova (segue para Solicitado/Em separação) ou recusa (cancela e libera reserva) com motivo visível ao cliente | **[VALIDAR]** quem aprova (só admin?), prazo da análise, o que o cliente vê, se a recusa permite nova solicitação, se o aviso de > R$ 1.000 também aparece. |
| **Exatamente R$ 1.000,00** | Não definido | Hoje o código trata `> 1000` (R$ 1.000,00 **não** recebe o aviso) | **[VALIDAR]** |
| **Exatamente R$ 3.000,00** | Não definido | Proposta técnica: comparação configurável; nenhum valor padrão será assumido como regra comercial | **[VALIDAR]** |

Implementação: chaves novas em `settings` (`shipment.notice_threshold_cents` reaproveitando `coverage.limit_cents`, `shipment.review_threshold_cents = 300000`, `shipment.threshold_inclusive` [VALIDAR]). A regra é aplicada **no banco** (`request_shipment`); o frontend só antecipa a mensagem.

### 5.2 Mensagem de confirmação

"Solicitação recebida. A equipe tem um prazo de **3 dias** para separar os produtos."

- **[VALIDAR]** dias úteis ou corridos. Hoje `sla.prep_business_days = 2` (dias úteis, com feriados configuráveis) e é usado para o prazo interno e o alerta de atraso. Proposta: nova chave `shipment.picking_days` exibida ao cliente e usada no `prep_due_at`, para o texto e o alerta de atraso da equipe serem o mesmo número.
- **[VALIDAR]** se a mensagem muda para pedidos "Em análise" (o prazo conta a partir da aprovação?).

### 5.3 Outras regras que já valem e serão mantidas

- Só cliente `approved` solicita; só itens do próprio cliente, pagos e em estoque, sem reserva ativa.
- Uma reserva ativa por item; idempotência por solicitação.
- Cancelamento pelo cliente passa por aprovação; administração pode cancelar liberando ou retendo os itens.
- Alteração de endereço em análise bloqueia nova solicitação (**[VALIDAR]** se continua valendo com endereços múltiplos).

### 5.4 Frete pago pelo cliente — ponto crítico

O fluxo descrito pelo cliente (seção 7 do pedido) **não menciona** cotação, aprovação e pagamento do frete pelo cliente, que hoje existem e estão integrados à InfinitePay (subsídio de 30 % pela Alta Decants). **[VALIDAR] antes da Fase 7**: o pagamento do frete continua? Se continuar, as etapas "Aguardando cotação / Aguardando pagamento / Pagamento confirmado" precisam aparecer na lista de status do cliente. Este plano mantém o pagamento do frete funcionando até a resposta e trata a lista de status como camada de exibição (6.2), para que nenhuma das duas respostas exija refazer o trabalho.

---

## 6. Fluxo operacional e status

### 6.1 Fluxo proposto

```
1  Cliente vê os itens disponíveis (Meu estoque, com imagem)
2  Seleciona os itens
3  Sistema valida disponibilidade (banco) e faixa de valor
4  Cliente escolhe/cadastra endereço, lê o aviso (> R$ 1.000) e solicita
   ├─ até o limite de análise ──▶ status Solicitado
   └─ acima do limite ─────────▶ status Em análise ──(admin aprova)──▶ Solicitado
                                                  └─(admin recusa)──▶ Cancelado + reserva liberada
5  Equipe é notificada (sino + e-mail opcional)
6  Equipe inicia a separação ───────────────────────▶ Em separação
7  Equipe pesa e mede a caixa ──────────────────────▶ Em pesagem → (pesagem registrada)
8  Equipe preenche os dados do envio (serviço, etiqueta, valor declarado...)
   [se o frete continuar sendo cobrado: cotação → aprovação → pagamento]   [VALIDAR]
9  Equipe posta e informa o rastreio ───────────────▶ Aguardando envio → Enviado
10 Cliente acompanha tudo pelo portal ─────────────▶ Entregue
   Qualquer etapa até Enviado ─(admin)──────────────▶ Cancelado
```

### 6.2 Status pedidos × status existentes

Princípio: **não renomear nem apagar valores do enum `order_status`** (Postgres não remove valores de enum, e pedidos antigos, relatórios e e-mails dependem deles). Acrescentar só o que falta e criar um mapa de exibição para o cliente em `packages/shared`.

| Status pedido | Necessário? | Valor no banco | Observação |
| --- | --- | --- | --- |
| Solicitado | Sim | `requested` (existe) | — |
| Em análise | Sim, para > R$ 3.000 | **`under_review` (novo)** | Reserva ativa durante a análise. |
| Em separação | Sim | `picking` (existe) | — |
| Em pesagem | Recomendado (visibilidade pedida pelo cliente) | **`weighing` (novo)** | Hoje a pesagem acontece dentro de `picking` e leva a `awaiting_quote`. Alternativa sem enum novo: tratar como subetapa exibida. **[VALIDAR]** se o cliente quer vê-lo. |
| Aguardando envio | Sim | Exibição de `paid` e `label_issued` (existentes); se o frete deixar de ser cobrado, **`ready_to_ship` (novo)** | Depende de 5.4. |
| Enviado | Sim | `posted` (existe, hoje rotulado "Postado") | Trocar o rótulo. |
| Entregue | Sim | `delivered` (existe) | — |
| Cancelado | Sim | `cancelled` (existe) | — |
| (fora da lista) | Se o frete continuar | `awaiting_quote`, `awaiting_payment`, `payment_review` | Mantidos. **[VALIDAR]** como aparecem ao cliente. |

Transições novas (tabela `order_status_transitions`, por perfil):

| De → Para | Admin | Operador | Sistema |
| --- | --- | --- | --- |
| `under_review → requested` (aprovar) | sim | **[VALIDAR]** | não |
| `under_review → cancelled` (recusar) | sim | **[VALIDAR]** | não |
| `requested → picking` | sim | sim | não (existe) |
| `picking → weighing` | sim | sim | não |
| `weighing → picking` (voltar) | sim | sim | não |
| `weighing → awaiting_quote` ou `→ ready_to_ship` | sim | sim | não — depende de 5.4 |
| `ready_to_ship → posted` | sim | sim | não — só se 5.4 = sem cobrança |
| `weighing/ready_to_ship → cancelled` | sim | não | não |

### 6.3 Reserva, concorrência, duplicidade, histórico e validações

| Tema | Hoje | Proposta |
| --- | --- | --- |
| Reserva de estoque | Reserva na solicitação; liberada no cancelamento | **[REAPROVEITAR]**. Reservar também em "Em análise". Liberação automática na recusa. |
| Concorrência | Bloqueio `FOR NO KEY UPDATE` em ordem fixa + índice único | **[REAPROVEITAR]**. Novas funções seguem o mesmo padrão. Teste com duas transações simultâneas. |
| Solicitações duplicadas | `idempotency_key` gerada uma vez por tela; reserva impede item em dois pedidos | **[REAPROVEITAR]**. Persistir a chave e os itens selecionados na sessão (`sessionStorage`) para sobreviver a recarga (corrige H4); botão desabilitado durante o envio. |
| Histórico | `order_events` (visível/invisível ao cliente), `stock_movements`, `audit_logs` | **[REAPROVEITAR]**. Eventos novos: `review_requested`, `review_approved`, `review_rejected`, `weighing_started`, `shipping_data_saved`. Tabelas novas entram no gatilho `audit_row`. |
| Validações no backend | Todas no banco | Faixas de valor, endereço pertencente ao cliente, status e perfil validados no banco. O frontend nunca envia valores calculados. |

---

## 7. Banco de dados e migrações

Todas as migrations são **aditivas**: nenhuma `DROP TABLE`, nenhuma `DROP COLUMN`, nenhum `DELETE` de dados de negócio. Exceções explicitadas: troca de um índice (7.2-M3) e recriação de views/funções (`create or replace`, `drop view` + `create view` como já é feito no projeto).

### 7.1 Pré-requisito

- **M0 — conferência** (sem migration): listar o que está aplicado em produção; gerar backup (`pg_dump`) e registrar o horário. Se `20261110190000`, `20261111120000`, `20261111150000` não estiverem aplicadas, aplicá-las primeiro, em homologação e depois em produção.

### 7.2 Migrations novas (nomes indicativos)

| # | Arquivo | Conteúdo | Fase |
| --- | --- | --- | --- |
| M1 | `2026112xxx0100_signup_sem_confirmacao.sql` | `approve_customer` sem exigir `email_verified_at` (mantém o registro quando existir); `review_customer` aceita `pending_approval` vindo direto do cadastro; `update customers set status = 'pending_approval' where status = 'pending_email' and user_id is not null` (mudança de estado, não de dado; registrada em `audit_logs` pelo gatilho). | 2/4 |
| M2 | `..._staff_notifications.sql` | Tabelas `staff_notifications (id, kind, title, body, order_id, customer_id, created_at)` e `staff_notification_reads (notification_id, user_id, read_at, pk composta)`; RLS `is_staff()` para leitura; função `_notify_staff(...)`; RPC `mark_staff_notifications_read(uuid[])`; setting `notifications.staff_emails` (lista, privada); índice por `created_at desc`. | 2 |
| M3 | `..._enderecos_multiplos.sql` | `customer_addresses`: novas colunas `is_default boolean`, `label text`, `archived_at timestamptz`; **troca** do índice único `customer_addresses_active_uq` (um ativo) por `customer_addresses_default_uq` (um padrão); backfill `is_default = is_active`. RPCs `add_customer_address(jsonb)`, `set_default_address(uuid)`, `archive_customer_address(uuid)` com regra de aprovação conforme **[VALIDAR]**. `orders.address_id uuid` (referência) mantendo `address_snapshot`. | 2/7 |
| M4 | `..._status_envio.sql` | `alter type order_status add value 'under_review'`, `'weighing'` e, se 5.4 permitir, `'ready_to_ship'` (cada `ADD VALUE` em migration própria antes do uso, regra do Postgres já seguida no projeto). | 2 |
| M5 | `..._fluxo_solicitacao.sql` | Linhas novas em `order_status_transitions`; settings `shipment.review_threshold_cents`, `shipment.threshold_inclusive`, `shipment.picking_days`, `shipment.confirmation_text`; nova versão de `request_shipment(p_stock_item_ids, p_address_id, p_new_address, p_notice_accepted, p_idempotency_key)` (assinatura nova; a antiga continua para compatibilidade durante a publicação); `review_shipment(p_order, p_approve, p_note)`; `start_weighing`, `register_box` aceitando `weighing`; `save_shipping_data` da equipe; `_notify_staff` nas funções. `v_orders` recriada com `has_apc`, `address_is_new`, `review_*`. | 2/7 |
| M6 | `..._estoque_imagem.sql` | `v_stock_items` recriada com `product_image_url` (primeira imagem por `sort_order`, só produtos publicados para clientes) e `product_slug`; RPC `admin_link_stock_product(p_items uuid[], p_product uuid)` com registro em `stock_movements` (`admin_updated`); `admin_save_stock_item` passa a aceitar `product_id` (hoje ignora o campo), e o `SaleDialog` passa a enviá-lo. | 2/6 |
| M7 | `..._paginacao_indices.sql` | Índices para ordenação/filtro paginado: `stock_items (created_at desc)`, `orders (requested_at desc)`, `customers (created_at desc)`, `sheet_records (book, created_at desc)` (já existe), `audit_logs` (já existe). Avaliar `pg_trgm` para busca por nome **[opcional]**. | 2/3 |
| M8 | `..._registros_teste.sql` | Coluna `is_test boolean default false` em `customers`, `orders`, `stock_items`, `products`, `sheet_records`; função admin `purge_test_records(p_confirm_token text)` que só apaga linhas marcadas, em transação, na ordem das FKs, gravando o resumo em `audit_logs`. Nada é marcado pela migration. | 8 |
| M9 | `..._remover_livros.sql` | **Nenhuma** alteração de dados. Opcional: `comment on` documentando que `frete` e `programacao_nicho` estão descontinuados. | 8 |

### 7.3 Ajustes em funções existentes

| Função | Alteração |
| --- | --- |
| `request_shipment` | Nova assinatura (M5). Valida endereço do próprio cliente ou cria endereço novo; aplica faixas; status inicial; `prep_due_at` com `shipment.picking_days`; evento e notificação ao cliente com o texto de confirmação; `_notify_staff('shipment_requested')`. |
| `approve_customer` | Sem `EMAIL_NOT_VERIFIED` (M1). |
| `transition_order` | Aceita `weighing` (e volta). `under_review` só por `review_shipment`. |
| `register_box` | Aceita `weighing`; remove a dependência de `shipping_data_confirmed_at` para pedidos do fluxo novo (endereço já vem na solicitação). |
| `admin_overview` | Contadores `orders_under_review` e `orders_new` para badges. |
| `present_shipment`, `confirm_shipment_items`, `accept_shipment_rules`, `confirm_shipping_data` | **Mantidas** para concluir pedidos antigos; o frontend novo não as usa em pedidos novos. Revogar `EXECUTE` só numa limpeza futura, quando não houver pedido antigo em andamento. |

### 7.4 Registros de teste — procedimento seguro

1. Consulta **somente leitura** em produção que lista candidatos, sem alterar nada:
   - `auth.users`/`customers` com e-mail em `*.test`, `example.com`, `teste`, `@altadecants.test` (padrão do `seed-dev`);
   - clientes com nome contendo "teste", "demo", "fulano";
   - `charges.provider = 'sandbox'` e os pedidos ligados;
   - produtos com descrição "Texto de demonstração" (padrão do `seed-dev`) ou imagens do Unsplash;
   - `sheet_records` e `stock_items` criados por esses usuários ou em datas de teste informadas pelo cliente.
2. Exportar a lista (CSV) para o cliente revisar linha a linha. **[VALIDAR]** com o cliente.
3. Backup completo e marcação `is_test = true` só das linhas aprovadas (por RPC admin, auditado).
4. Período de quarentena: as telas ocultam `is_test`; nada é apagado.
5. Exclusão definitiva por `purge_test_records` com confirmação explícita (digitar a quantidade e a palavra "EXCLUIR"), apenas por admin, depois de novo backup. Usuários do Auth removidos pela API admin.

---

## 8. Políticas de segurança

### 8.1 Alterações de RLS e privilégios

| Objeto | Política |
| --- | --- |
| `staff_notifications`, `staff_notification_reads` | Leitura `is_staff()`; leitura de "lidas" só do próprio `user_id`; escrita só por função. Entram no `revoke insert/update/delete` padrão. |
| `customer_addresses` | Leitura continua `customer_id = current_customer_id() or is_staff()`. Escrita só pelas RPCs novas, que exigem `approved_customer_id()`. |
| Novas RPCs | `revoke execute ... from public, anon` e `grant` só a `authenticated`; cada função chama `_require_admin`/`_require_staff`/`approved_customer_id()` no início. |
| `v_orders`, `v_stock_items` | Continuam `security_invoker`; `grant select to authenticated`, `revoke from anon` (repetir após recriar). |
| `purge_test_records` | Somente admin, com token de confirmação e limite de linhas. |
| Imagens no estoque | A view só devolve URL de produto `published` para clientes (mesma regra de `product_images_read`). |

### 8.2 Impacto de remover a confirmação de e-mail

| Risco | Efeito | Mitigação proposta |
| --- | --- | --- |
| E-mail de terceiro no cadastro | Alguém cadastra o e-mail de outra pessoa; e-mails do sistema (aprovação, frete, recuperação de senha) chegam a quem não pediu. | Aprovação manual continua obrigatória; a tela de aprovação mostra "e-mail não verificado" e o WhatsApp; **[VALIDAR]** se a equipe confere por WhatsApp antes de aprovar. Opcional: verificação de e-mail não bloqueante depois. |
| Bloqueio de e-mail legítimo | Quem cadastra primeiro "ocupa" o e-mail (índice único de e-mail com conta). | A equipe pode recusar e liberar; recusa remove a conta do Auth (nova rotina). |
| Cadastro em massa (spam) | Sem o atrito do e-mail, robôs podem criar contas pendentes. | Rate limit atual (5/min por IP) + CPF válido e único + fila de aprovação; opcional: limite diário e captcha (**[VALIDAR]**). |
| Recuperação de senha | Vai para um e-mail nunca verificado. | Recuperação só para clientes `approved` (equipe confirmou a identidade). |
| Usuários antigos não confirmados | Supabase continua bloqueando o login deles. | Script administrativo que confirma no Auth os clientes `pending_email` existentes (`auth.admin.updateUserById(..., { email_confirm: true })`), executado uma vez, com log. |
| Configuração do Supabase | "Confirm email" no projeto. | Manter o cadastro público desligado (o cadastro só ocorre pela API). Revisar a opção no painel do Supabase. |

O controle de acesso aos dados **não muda**: tudo continua dependendo de `status = 'approved'`, validado no banco.

---

## 9. Backend

| Arquivo | Alteração |
| --- | --- |
| [app.ts](apps/api/src/app.ts) `POST /api/auth/signup` | Cria usuário confirmado (`createConfirmedUser` com senha, ou novo método `createUser({ confirmed: true })`), status `pending_approval`, sem e-mail de verificação; envia e-mail "cadastro recebido" (template novo) e `_notify_staff('customer_signup')`. Resposta `{ status: 'pending_approval' }`. |
| `POST /api/auth/login` | Remover o ramo `EMAIL_NOT_CONFIRMED` para clientes (fica como defesa). |
| `POST /api/auth/resend-verification` | Desativar (responder `ok` sem ação) ou remover após a transição. |
| `POST /api/auth/recover` | Restringir a clientes `approved` e equipe. |
| [auth-gateway.ts](apps/api/src/lib/auth-gateway.ts) | Método para criar usuário já confirmado com senha; método `confirmUser(id)` para o script de transição; `deleteUser` usado na recusa. |
| Novo `src/scripts/confirm-pending-users.ts` | Confirma no Auth os clientes `pending_email` antigos (idempotente, com saída em log). |
| [email/templates.ts](apps/api/src/email/templates.ts) | Templates `signup_received`, `staff_new_shipment`, `staff_new_signup`, `shipment_under_review`, `shipment_review_approved`, `shipment_review_rejected`. Remover uso de `email_verification` no cadastro. |
| [jobs/runner.ts](apps/api/src/jobs/runner.ts) | Sem mudança estrutural: os e-mails da equipe entram na mesma fila `email_outbox`. |
| [imports/controls.ts](apps/api/src/imports/controls.ts) e `imports/service.ts` | Parar de importar as abas FRETE e Programação Nicho (ignorar com aviso no relatório). |
| `packages/shared` | `ORDER_STATUSES` com os novos valores; `ORDER_STATUS_LABEL` (equipe) e `CUSTOMER_ORDER_STAGE` (cliente: Solicitado, Em análise, Em separação, Em pesagem, Aguardando envio, Enviado, Entregue, Cancelado); `signupSchema` sem mudança; schema do endereço reaproveitado; helpers `shipmentValueTier(totalCents, settings)` usados só para exibição. |

---

## 10. Frontend

### 10.1 Componentes globais (Fase 3)

| Componente | Responsabilidade |
| --- | --- |
| `components/data-table/use-paged-query.ts` | Consulta paginada no servidor (`page`, `pageSize`, ordenação, filtros, busca), sincronizada com a URL (`?pagina=2&por=25`), `count: 'exact'`. |
| `components/data-table/pagination.tsx` | Anterior/próxima, números, tamanho de página (10/25/50/100), "x–y de N", acessível e compacto no celular. |
| `components/data-table/use-row-selection.ts` | Seleção por id (sobrevive a troca de página), "selecionar página", "selecionar todos os N resultados" (com confirmação), limpeza ao mudar filtro. |
| `components/data-table/select-all-checkbox.tsx` | Estado indeterminado. |
| `components/data-table/bulk-action-bar.tsx` | Barra fixa com contagem e ações; reaproveita o visual da barra do Meu estoque. |
| `components/data-table/data-table.tsx` | Tabela com coluna de seleção opcional e variante em cartões abaixo de `md`. Usa `ui/table.tsx`. |
| `ui/dialog.tsx`, `ui/alert-dialog.tsx` | `min-w-0 overflow-x-hidden max-h-[90svh] overflow-y-auto` na base; filhos com `min-w-0`. |
| `lib/panel-theme.ts` | Modo `light`/`dark` do portal (mesmo mecanismo `data-panel-theme`, preferência salva no navegador e respeitando `prefers-color-scheme` na primeira visita). |
| `ThemeToggle` | Botão claro/escuro no rodapé do menu do portal. |

### 10.2 Telas

| Tela | Alterações |
| --- | --- |
| Cadastro ([auth/pages.tsx](apps/web/src/pages/auth/pages.tsx)) | Sucesso mostra "Cadastro recebido, aguardando aprovação" sem pedir confirmação de e-mail. |
| Portal → `AccountGate` | Remover a mensagem de e-mail; manter as demais. |
| Portal → Meu estoque | Abas Disponíveis/Em preparação/Enviados, imagem antes do nome (fallback `Vial`), busca, paginação, seleção com o componente global, motivo de indisponibilidade por item. |
| Portal → Solicitar envio | Itens; total; faixa de valor; endereços cadastrados (rádio) + "cadastrar novo endereço" (`AddressFields`); aviso > R$ 1.000 (com aceite se **[VALIDAR]**); explicação de análise > R$ 3.000; botão único; tela de confirmação com o prazo; itens e chave guardados na sessão. |
| Portal → Meus envios | Filtro por etapa, paginação, etapa atual com barra de progresso, rastreio. |
| Portal → Detalhe do envio | Linha do tempo com as etapas do cliente; remove os passos intermediários para pedidos novos; mantém os antigos. |
| Portal → Meus dados | Lista de endereços (padrão, adicionar, arquivar). |
| Painel → layout | Sino de notificações da equipe com contador (consulta a cada 30 s; Realtime **[opcional]**), toast ao chegar notificação nova. |
| Admin → Clientes | Abre em "Aguardando aprovação"; paginação; seleção; ação em lote (exportar; aprovar em lote só para quem não tem sugestão de vínculo **[VALIDAR]**). |
| Admin → Vendas | Paginação, seleção, vínculo ao catálogo no `SaleDialog` e em lote. |
| Admin → Estoque | Paginação, seleção, coluna APC, vínculo ao catálogo. |
| Admin/Operação → Pedidos | Paginação, seleção, coluna APC, aba "Para enviar", aba "Em análise", ações em lote (iniciar separação; exportar lista de separação). |
| Bancada do pedido | Etapas Separação → Pesagem → Dados do envio → Postagem; aprovação/recusa de análise; APC nos itens. |
| Admin → Controles | Paginação e seleção (ação em lote: exportar e excluir com confirmação, já que estes livros são de livre edição pelo admin). Remoção de Frete e Programação Nicho. |
| Admin → Financeiro, E-mails, Auditoria, Importar, Catálogo | Paginação; seleção onde houver ação (exportar). |
| Admin → Configurações | Novas chaves: limites de valor, prazo de separação, texto de confirmação, e-mails da equipe. |
| Como usar | Atualizar textos (menu, fluxo novo, sem confirmação de e-mail). |

---

## 11. Arquivos e componentes impactados

```
supabase/migrations/                         (novas M1–M9)
packages/shared/src/index.ts                 status, rótulos, estágios do cliente, faixas
packages/shared/src/index.test.ts            testes dos helpers
apps/api/src/app.ts                          signup, login, recover, resend
apps/api/src/lib/auth-gateway.ts             criação confirmada, confirmação de antigos
apps/api/src/email/templates.ts              templates novos
apps/api/src/imports/controls.ts             ignorar FRETE e Programação Nicho
apps/api/src/imports/service.ts              idem (relatório)
apps/api/src/scripts/confirm-pending-users.ts (novo)
apps/api/test/api-flow.test.ts               cadastro sem confirmação
apps/api/test/business-rules.test.ts         faixas, análise, endereços, notificações, concorrência
apps/web/src/components/ui/dialog.tsx        scroll horizontal
apps/web/src/components/ui/alert-dialog.tsx  scroll horizontal
apps/web/src/components/ui/table.tsx         ajuste para a variante em cartões
apps/web/src/components/data-table/*          (novos)
apps/web/src/components/common.tsx          ActionDialog sem classes repetidas
apps/web/src/components/layouts.tsx          sino da equipe, alternador claro/escuro
apps/web/src/components/panel-theme-switcher.tsx  restringir conforme [VALIDAR]
apps/web/src/lib/panel-theme.ts              modo claro/escuro do portal
apps/web/src/index.css                       paleta clara do portal
apps/web/src/lib/admin-menu.ts               remover Frete e Programação Nicho; novos badges
apps/web/src/lib/sheet-books.ts              remover os dois livros de BOOKS/BOOK_GROUPS
apps/web/src/lib/types.ts                    novos campos (imagem, APC no pedido, endereço)
apps/web/src/App.tsx                         rotas de notificações da equipe
apps/web/src/features/orders/api.ts          paginação, novos campos
apps/web/src/features/orders/parts.tsx       linha do tempo do cliente, APC
apps/web/src/features/sales/sale-dialog.tsx  vínculo ao catálogo
apps/web/src/features/admin/overview.ts      novos contadores
apps/web/src/pages/auth/pages.tsx            cadastro
apps/web/src/pages/portal/pages.tsx          estoque, solicitação, envios, detalhe, dados
apps/web/src/pages/ops/orders.tsx            fila, aba Para enviar, bancada
apps/web/src/pages/admin/customers.tsx       aprovação, paginação, seleção
apps/web/src/pages/admin/sales.tsx           paginação, seleção
apps/web/src/pages/admin/operations.tsx      estoque, exceções, financeiro
apps/web/src/pages/admin/controls.tsx        paginação, seleção, remoção da meta
apps/web/src/pages/admin/system.tsx          e-mails, auditoria, configurações
apps/web/src/pages/admin/importer.tsx        paginação
apps/web/src/pages/admin/catalog.tsx         paginação
apps/web/src/pages/guide.tsx                 textos
docs/ARQUITETURA.md, README.md               status e fluxo novos
```

---

## 12. Fases, dependências, ordem, complexidade e esforço

### Fase 1 — Diagnóstico e preparação

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 1.1 Arquivar alterações locais em branch próprio; integrar `feat/painel-layout-moderno` ao `main` por PR | B | 2 h | — |
| 1.2 Conferir migrations aplicadas em produção; aplicar as pendentes em homologação | M | 3 h | acesso ao Supabase |
| 1.3 Ambiente de homologação com cópia anonimizada de produção (ou `dev:stack` com dados reais mascarados) | M | 4 h | 1.2 |
| 1.4 Reproduzir o bug do "continuar" (H1–H4) com dados reais; consultas de diagnóstico | M | 4 h | 1.3 |
| 1.5 Levantamento somente leitura de registros de teste | B | 2 h | 1.2 |
| 1.6 Reunião de validação das pendências (seção 17) | — | (cliente) | 1.4, 1.5 |
| **Subtotal** | | **~15 h** | |

### Fase 2 — Banco de dados e segurança

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 2.1 M1 cadastro sem confirmação | B | 2 h | 1.6 |
| 2.2 M2 notificações da equipe + RLS | M | 5 h | — |
| 2.3 M3 endereços múltiplos + RPCs | M | 6 h | 1.6 (regra de aprovação) |
| 2.4 M4 valores de enum | B | 1 h | 1.6 (lista de status) |
| 2.5 M5 transições, settings, `request_shipment` nova, `review_shipment`, pesagem, dados do envio, `v_orders` | A | 14 h | 2.2, 2.3, 2.4 |
| 2.6 M6 imagem e vínculo ao catálogo | M | 4 h | — |
| 2.7 M7 índices de paginação | B | 1 h | — |
| 2.8 Testes de banco (seção 16.1) | M | 10 h | 2.1–2.7 |
| **Subtotal** | | **~43 h** | |

### Fase 3 — Componentes globais e padronização

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 3.1 `usePagedQuery` + `DataTablePagination` | M | 6 h | 2.7 |
| 3.2 `useRowSelection` + `SelectAllCheckbox` + `BulkActionBar` | M | 5 h | — |
| 3.3 `DataTable` com variante em cartões | M | 5 h | 3.1, 3.2 |
| 3.4 Correção dos modais (base + seis usos) | B | 3 h | — |
| 3.5 Claro/escuro do portal | M | 5 h | 1.6 (paleta) |
| 3.6 Revisão de responsividade (360/768/1280 px) | M | 6 h | 3.3, 3.4 |
| **Subtotal** | | **~30 h** | |

### Fase 4 — Cadastro e aprovação de clientes

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 4.1 API: signup confirmado, login, recover, resend | M | 4 h | 2.1 |
| 4.2 Script de confirmação dos antigos | B | 2 h | 4.1 |
| 4.3 Telas de cadastro e `AccountGate` | B | 2 h | 4.1 |
| 4.4 Admin → Clientes: aba de aprovação, paginação, seleção, ações em lote | M | 6 h | 3.3 |
| 4.5 Notificação à equipe de novo cadastro | B | 2 h | 2.2, 5.3 |
| 4.6 Testes de API | M | 4 h | 4.1 |
| **Subtotal** | | **~20 h** | |

### Fase 5 — Painel administrativo

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 5.1 Coluna APC nas telas definidas | B | 3 h | 2.5, 1.6 |
| 5.2 Pedidos: paginação, seleção, abas "Para enviar" e "Em análise", ações em lote | A | 10 h | 3.3, 2.5 |
| 5.3 Sino e página de notificações da equipe | M | 6 h | 2.2 |
| 5.4 Bancada: pesagem e dados do envio no fluxo novo; aprovar/recusar análise | A | 10 h | 2.5 |
| 5.5 Demais listas (Vendas, Estoque, Controles, Financeiro, E-mails, Auditoria, Importar, Catálogo) com paginação e seleção | A | 14 h | 3.3 |
| 5.6 Vínculo ao catálogo (Venda e em lote) | M | 5 h | 2.6 |
| 5.7 Configurações: novas chaves | B | 2 h | 2.5 |
| **Subtotal** | | **~50 h** | |

### Fase 6 — Portal do cliente

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 6.1 Meu estoque: abas, imagem, busca, paginação, seleção global | M | 6 h | 3.3, 2.6 |
| 6.2 Meus envios: filtros, progresso, paginação | M | 4 h | 3.1, 2.5 |
| 6.3 Detalhe do envio: linha do tempo do cliente; compatibilidade com pedidos antigos | M | 5 h | 2.5 |
| 6.4 Meus dados: endereços múltiplos | M | 4 h | 2.3 |
| 6.5 Alternador claro/escuro no portal | B | 1 h | 3.5 |
| **Subtotal** | | **~20 h** | |

### Fase 7 — Fluxo de solicitações e envios

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 7.1 Tela Solicitar envio: endereços, faixas, aviso, análise, confirmação, sessão | A | 10 h | 2.5, 6.4 |
| 7.2 Notificações e e-mails do fluxo (cliente e equipe) | M | 5 h | 2.2, 2.5 |
| 7.3 Integração com cobrança do frete conforme 5.4 | M–A | 4–12 h | 1.6 |
| 7.4 Testes ponta a ponta do fluxo (manual guiado + banco) | M | 6 h | 7.1–7.3 |
| **Subtotal** | | **~25–33 h** | |

### Fase 8 — Correções e remoção de funcionalidades obsoletas

| Tarefa | Compl. | Esforço | Depende de |
| --- | --- | --- | --- |
| 8.1 Correção do bug "continuar" (resíduos fora do fluxo novo, ex.: H1 e pedidos antigos travados por H3) | M | 4 h | 1.4, 7.1 |
| 8.2 Exportar CSV e remover Frete e Programação Nicho (menu, livros, importação, guia) | B | 3 h | — |
| 8.3 M8 + tela de revisão e exclusão de registros de teste | M | 6 h | 1.5, aprovação do cliente |
| 8.4 Atualizar Como usar, `ARQUITETURA.md`, README | B | 3 h | fases 4–7 |
| **Subtotal** | | **~16 h** | |

### Fase 9 — Testes e validação

| Tarefa | Compl. | Esforço |
| --- | --- | --- |
| 9.1 `npm run typecheck`, `npm test`, `npm run build` sem erros | B | 2 h |
| 9.2 Roteiro manual completo em homologação (seção 16.3), celular e desktop, claro e escuro | M | 8 h |
| 9.3 Validação com o cliente em homologação e ajustes | M | 8 h |
| **Subtotal** | | **~18 h** |

### Fase 10 — Publicação em produção

| Tarefa | Compl. | Esforço |
| --- | --- | --- |
| 10.1 Janela de publicação combinada; backup (`pg_dump`) e registro do horário | B | 1 h |
| 10.2 Migrations na ordem; script de confirmação dos usuários antigos | M | 2 h |
| 10.3 Publicação da API e do frontend (Docker Compose/Caddy) | B | 1 h |
| 10.4 Teste de fumaça em produção (cadastro, aprovação, solicitação < 1.000 / > 1.000 / > 3.000 com conta de teste marcada `is_test`) | M | 2 h |
| 10.5 Acompanhamento de logs e e-mails nas primeiras 48 h | B | 2 h |
| **Subtotal** | | **~8 h** |

**Estimativa total: ~245–255 h de desenvolvimento (≈ 31–32 dias úteis de 8 h)**, sem contar o tempo de resposta do cliente. A faixa de 7.3 depende da resposta sobre o frete.

### Ordem recomendada e caminho crítico

```
Fase 1 ─▶ validação com o cliente (17) ─▶ Fase 2 ─┬─▶ Fase 3 ─┬─▶ Fase 5 ─┐
                                                  │           └─▶ Fase 6 ─┼─▶ Fase 7 ─▶ Fase 8 ─▶ Fase 9 ─▶ Fase 10
                                                  └─▶ Fase 4 ─────────────┘
```

- Podem começar antes da validação (não dependem de regra comercial): 3.1–3.4, 2.2, 2.6, 2.7, 8.2 (exportação) e 1.4/1.5.
- Caminho crítico: validação (17) → M4/M5 → bancada (5.4) e solicitação (7.1) → testes.
- Sugestão de entregas parciais em homologação: (a) componentes globais + modais + remoção de Frete/Nicho; (b) cadastro sem confirmação + notificações da equipe; (c) portal + fluxo novo.

---

## 13. Riscos técnicos

| Risco | Prob. | Impacto | Mitigação |
| --- | --- | --- | --- |
| Produção sem as migrations do branch (estado divergente) | Média | Alto | Fase 1.2 antes de tudo; aplicar em homologação primeiro. |
| Pedidos antigos em andamento no fluxo de etapas | Alta | Médio | Manter funções e telas antigas para pedidos com `items_presented_at` ou status do fluxo antigo; o fluxo novo vale para pedidos criados após a publicação. |
| Valores de enum não podem ser removidos | Certa | Baixo | Rollback = deixar de usar; nada depende de removê-los. |
| Regras comerciais mudarem depois da implementação | Média | Médio | Limites e textos em `settings`; validação antes da Fase 7. |
| Paginação no servidor quebrar filtros e contadores atuais (que contam no navegador) | Média | Médio | Contadores por consulta própria (`count: 'exact', head: true`) ou função agregada; testes por tela. |
| "Selecionar todos os N" com ação destrutiva | Baixa | Alto | Ações destrutivas em lote limitadas à página atual e sempre com confirmação e resumo. |
| Remoção da confirmação de e-mail (8.2) | Média | Médio | Aprovação manual, recuperação de senha só para aprovados, rate limit. |
| Endereço novo sem aprovação usado para desvio de encomendas | Baixa | Alto | Pedido marcado "endereço novo" para conferência da equipe; **[VALIDAR]**. |
| Itens sem vínculo ao catálogo (sem imagem) | Alta | Baixo | Fallback do frasco; ferramenta de vínculo em lote. |
| Exclusão de dados de teste apagar dado real | Baixa | Alto | Marcação + quarentena + backup + confirmação dupla; nada é apagado por migration. |
| Ausência de testes automatizados no frontend | Certa | Médio | Roteiro manual detalhado; testes de banco cobrem as regras. Opcional: Vitest + Testing Library para os componentes de tabela (+6 h). |
| Notificações por consulta periódica atrasarem até 30 s | Certa | Baixo | Aceitável; Realtime opcional. |
| Deploy da API e do frontend fora de sincronia | Média | Médio | `request_shipment` nova com assinatura diferente da antiga; as duas coexistem até o frontend novo estar no ar. |

---

## 14. Estratégia de rollback

1. **Antes de publicar**: `pg_dump` completo, tag git da versão em produção (`prod-AAAAMMDD`) e imagem Docker anterior guardada.
2. **Frontend e API**: voltar para a tag/imagem anterior (minutos). Funciona porque o banco novo mantém as funções antigas (`request_shipment` antiga, funções do fluxo de etapas, colunas existentes).
3. **Banco** (cada migration com um `down` documentado, executado manualmente se necessário):
   - M1: a mudança de status `pending_email → pending_approval` é registrada em `audit_logs`; reversão por script a partir desse registro. A exigência de e-mail volta recriando a função anterior.
   - M2, M6, M7, M8: tabelas, colunas, views e índices novos — remoção segura (não há dado de negócio anterior neles).
   - M3: recriar o índice `customer_addresses_active_uq` só é possível se cada cliente tiver no máximo um endereço ativo; o `down` arquiva os extras (não apaga) antes de recriar.
   - M4: valores de enum ficam; pedidos nesses status são movidos de volta (`under_review → requested`, `weighing → picking`) por script auditado.
   - M5: `create or replace` das versões anteriores das funções (guardadas no próprio arquivo de rollback); transições novas removidas.
4. **Interruptores**: chave `features.new_shipment_flow` em `settings`. Desligada, o portal volta a usar o fluxo de etapas sem novo deploy.
5. **Restauração total** do backup só como último recurso (perde pedidos criados depois da publicação).

---

## 15. Critérios de aceite

**Gerais**
- [ ] Todas as listagens da seção 1.12 têm paginação no servidor, com total correto e tamanho de página ajustável.
- [ ] Todas as listagens com ação em lote têm seleção individual, "selecionar página" e contador; a seleção não se perde ao paginar e é limpa ao mudar filtro.
- [ ] Nenhum modal gera scroll horizontal em 360 px, 768 px e 1280 px.
- [ ] Nenhuma tela gera scroll horizontal da página em 360 px (tabelas viram cartões ou rolam dentro do próprio contêiner).

**Cadastro e aprovação**
- [ ] Cadastro novo não envia e-mail de verificação e permite login logo em seguida, caindo na tela "aguardando aprovação".
- [ ] Clientes antigos em "confirmar e-mail" aparecem como "aguardando aprovação" e conseguem entrar.
- [ ] Admin aprova sem exigência de e-mail confirmado; a equipe recebe notificação de novo cadastro.
- [ ] Cliente não aprovado não vê estoque e recebe `FORBIDDEN` ao chamar `request_shipment` diretamente pela API.

**Painel**
- [ ] Coluna APC visível nas telas definidas, com "APC" quando `apc = true`.
- [ ] Seleção múltipla e ações em lote na tela de pedidos para enviar.
- [ ] Nova solicitação gera notificação para a equipe em até 30 s (sino com contador) e e-mail, se configurado.
- [ ] Equipe registra peso, medidas e dados do envio; o histórico mostra quem e quando.
- [ ] Frete e Programação Nicho não aparecem no menu nem são importados; os registros continuam no banco.
- [ ] Nenhum registro é apagado sem a lista aprovada pelo cliente, backup e confirmação.

**Portal**
- [ ] Um único layout para todos os clientes; alternância claro/escuro lembrada no navegador.
- [ ] Imagem do perfume antes do nome quando o item está vinculado ao catálogo; frasco quando não está.
- [ ] Só itens disponíveis podem ser selecionados, e cada indisponível mostra o motivo.
- [ ] Meus envios mostra a etapa atual de cada pedido com os rótulos do cliente.
- [ ] O cliente sempre vê a próxima ação ou o que está aguardando; nenhum pedido fica sem botão ou explicação (bug corrigido).

**Regras de valor** (com os valores confirmados pelo cliente)
- [ ] Abaixo do primeiro limite: endereços cadastrados + novo endereço.
- [ ] Acima do primeiro limite: aviso exibido (e aceite registrado com versão, se confirmado).
- [ ] Acima do segundo limite: pedido "Em análise", itens reservados, admin aprova ou recusa; recusa libera a reserva e avisa o cliente.
- [ ] Valores exatamente nos limites se comportam como o cliente definir (teste automatizado de cada borda).
- [ ] Após a solicitação: mensagem com o prazo de separação configurado.

---

## 16. Plano de testes

### 16.1 Banco (Vitest + PostgreSQL embutido, `apps/api/test/business-rules.test.ts`)

- Faixas: R$ 999,99 / 1.000,00 / 1.000,01 / 2.999,99 / 3.000,00 / 3.000,01 → status inicial, aviso e aceite.
- Análise: aprovar → `requested`; recusar → `cancelled`, reserva `released`, `stock_movements` e eventos gravados; operador sem permissão (se assim decidido).
- Concorrência: duas transações simultâneas pedindo o mesmo item → uma vence, outra recebe `ITEM_RESERVED`; nenhum deadlock.
- Idempotência: mesma chave duas vezes → mesmo pedido.
- Endereço: cliente não usa endereço de outro cliente; endereço novo vira snapshot; arquivar não afeta pedidos.
- Notificações da equipe: criadas por solicitação e cadastro; cliente não lê; leitura por usuário.
- Cliente não aprovado: todas as RPCs do cliente recusam.
- Transições novas por perfil (admin, operador, sistema).
- `approve_customer` sem e-mail verificado; migração de `pending_email`.
- `v_stock_items.product_image_url` não expõe imagem de produto não publicado.
- `purge_test_records` só remove linhas `is_test` e exige o token.

### 16.2 API (`apps/api/test/api-flow.test.ts`)

- Cadastro: 201 com `pending_approval`, sem e-mail de verificação na fila, login imediato permitido.
- Recuperação de senha só para aprovados e equipe.
- Rate limit do cadastro mantido.
- Importação de controles ignora FRETE e Programação Nicho com aviso.

### 16.3 Roteiro manual (homologação; celular 360 px e desktop; claro e escuro)

1. Cadastrar cliente → ver "aguardando aprovação" → equipe recebe aviso → admin aprova → cliente recebe e-mail e entra.
2. Cliente com itens: abas, imagem, busca, paginação, seleção de todos.
3. Solicitar abaixo de R$ 1.000 com endereço existente → confirmação com prazo → equipe notificada.
4. Solicitar com endereço novo.
5. Solicitar acima de R$ 1.000 → aviso.
6. Solicitar acima de R$ 3.000 → "Em análise" → aprovar; repetir e recusar.
7. Equipe: separação → pesagem → dados → (frete, se mantido) → postagem → entrega; cliente acompanha cada etapa.
8. Recarregar a página no meio da solicitação (não perde itens); clicar duas vezes em enviar (um pedido só).
9. Pedido antigo do fluxo de etapas continua concluível.
10. Todas as listas do admin: paginação, total, seleção, ações em lote, filtros.
11. Todos os modais: sem scroll horizontal.
12. Frete e Programação Nicho ausentes; URLs antigas mostram "não encontrado" ou redirecionam.
13. Cliente bloqueado/recusado não acessa nada.

### 16.4 Não funcionais

- Tempo de carregamento das listas com o volume de produção (meta: < 1 s por página).
- `npm run typecheck`, `npm test`, `npm run build` sem erros em todas as entregas.

---

## 17. Pendências de validação com o cliente

**Regras de valor e fluxo**
1. O "valor da solicitação" é a soma do que o cliente pagou pelos decants (`amount_paid_cents`)? Ou outro valor?
2. Exatamente R$ 1.000,00 recebe o aviso? Exatamente R$ 3.000,00 vai para análise?
3. Acima de R$ 1.000: o aviso exige aceite (caixa de concordância) ou é só informativo? Qual o texto final (o atual está pendente de revisão jurídica)?
4. Acima de R$ 1.000 e acima de R$ 3.000 também mostram os endereços cadastrados e permitem novo endereço?
5. Análise (> R$ 3.000): quem aprova (só admin ou também operador)? Em quanto tempo? O que o cliente vê? Recusa permite nova solicitação dividida?
6. Prazo de 3 dias: úteis ou corridos? Conta a partir da solicitação ou da aprovação da análise? O prazo interno da equipe (hoje 2 dias úteis) passa a ser 3?
7. **O cliente continua pagando parte do frete (cotação, aprovação e pagamento pela InfinitePay)?** O fluxo descrito não cita essa etapa.
8. A etapa atual "equipe mostra os itens e o cliente confirma" deve deixar de existir?
9. "Em pesagem" deve aparecer para o cliente ou é só interna?
10. Quais itens contam como "disponíveis em estoque"? Hoje só `Pago` + `Estoque`. Itens "Cobrado", "Sócio", "Estoque (da casa)" podem ser enviados?

**Endereços e cadastro**
11. Endereço novo cadastrado na solicitação precisa de aprovação da equipe (como hoje ocorre com alteração de endereço)?
12. Sem confirmação de e-mail: a equipe vai conferir o cliente (por exemplo, WhatsApp) antes de aprovar? Quer verificação de e-mail opcional depois?
13. Operadores também aprovam cadastros?
14. Aprovação em lote é desejada? (Recomendado só para cadastros sem sugestão de vínculo com cliente importado.)

**Painel**
15. Qual tela é "Pedidos para enviar"? Quais ações em lote ela precisa (iniciar separação, imprimir lista de separação, exportar)?
16. Em quais telas a coluna APC deve aparecer? "APC" se aplica só quando marcado na venda?
17. Quais "demais dados" a equipe precisa registrar no envio (serviço, transportadora, valor declarado, nota/declaração de conteúdo, observações)?
18. Notificações da equipe: só no painel, ou também por e-mail? Para quais endereços?
19. Ações em lote desejadas em cada lista (exportar, excluir, alterar status).
20. Os registros de Frete e Programação Nicho podem ficar guardados no banco (ocultos) ou devem ser exportados e entregues?
21. Lista de registros de teste: o cliente revisa e aprova a lista antes de qualquer exclusão. Há datas/nomes de testes que ele saiba?

**Portal e visual**
22. "Lista de produtos" é o "Meu estoque"?
23. Paleta do modo claro (proposta: Marfim, com ouro).
24. A equipe (admin) também fica só com claro/escuro, perdendo os temas Sálvia e Chumbo?
25. Produtos sem foto no catálogo: manter o ícone de frasco?

---

## 18. Checklist completo de implementação

### Fase 1 — Diagnóstico e preparação
- [x] Arquivar alterações locais em `arquivo/alteracoes-locais-2026-11`
- [x] Reinstalar `node_modules` corrompido e sincronizar o lockfile
- [x] Validar o branch (typecheck, testes, build)
- [x] PR aberto (`fase-1/integracao-painel → main`, PR #1)
- [ ] PR revisado e integrado
- [ ] Verificar a saúde do disco (corrupções repetidas)
- [ ] Obter acesso ao banco em uso (o projeto Supabase do `.env` não existe mais)
- [ ] Apagar `.git/index.corrupt.bak`, `node_modules.corrompido/`, `node_modules.old/` (manual)
- [ ] Listar migrations aplicadas em produção
- [ ] Homologação com migrations em dia e dados mascarados
- [ ] Reproduzir H1–H4 e registrar qual ocorre
- [ ] Levantamento somente leitura de registros de teste (CSV)
- [ ] Respostas da seção 17 registradas neste arquivo

### Fase 2 — Banco de dados e segurança
- [ ] M1 cadastro sem confirmação
- [ ] M2 notificações da equipe + RLS + grants
- [ ] M3 endereços múltiplos + RPCs
- [ ] M4 valores de enum
- [ ] M5 transições, settings, funções do fluxo, `v_orders`
- [ ] M6 imagem e vínculo ao catálogo
- [ ] M7 índices
- [ ] Rollback (`down`) documentado para cada migration
- [ ] Testes de banco da seção 16.1 passando

### Fase 3 — Componentes globais e padronização
- [x] `usePagination`/`usePagedQuery` (página na URL, `.range()` + contagem exata) e `DataTablePagination`
- [x] `useRowSelection` (sobrevive à troca de página, limpa ao mudar filtro), `SelectAllCheckbox` (estado parcial), `BulkActionBar`
- [x] `DataTable` com variante em cartões abaixo de 768 px
- [x] Correção de `dialog.tsx` e `alert-dialog.tsx`; limpeza dos cinco modais com rolagem manual; JSON da Auditoria quebra linha
- [x] Modo claro/escuro do portal (tema "Claro" = Clássico em cores claras; paleta **[VALIDAR]**, item 23)
- [x] Helper único de CSV (`lib/csv.ts`), usado também pelas duas exportações que já existiam
- [x] Piloto aplicado em Admin → E-mails e Admin → Auditoria (paginação, seleção, exportação CSV dos selecionados)
- [x] Emulador local (`dev:stack`) passou a aceitar `offset` e `Prefer: count=exact`, como o Supabase real
- [ ] Revisão de responsividade das demais telas (acompanha a aplicação dos componentes nas Fases 4–6)
- [ ] Teste intermitente: limpeza do PostgreSQL embutido falha com `EBUSY` no Windows depois que os testes passam (`apps/api/test/support/db.ts`)

### Fase 4 — Cadastro e aprovação
- [ ] Signup confirmado + status `pending_approval`
- [ ] Login, recover e resend ajustados
- [ ] Script de confirmação dos usuários antigos
- [ ] Telas de cadastro e `AccountGate`
- [ ] Admin → Clientes com aba de aprovação, paginação e seleção
- [ ] Notificação de novo cadastro à equipe
- [ ] Testes de API

### Fase 5 — Painel administrativo
- [ ] Coluna APC
- [ ] Pedidos: paginação, seleção, "Para enviar", "Em análise", ações em lote
- [ ] Sino e página de notificações da equipe
- [ ] Bancada: pesagem, dados do envio, análise
- [ ] Paginação/seleção em Vendas, Estoque, Controles, Financeiro, E-mails, Auditoria, Importar, Catálogo
- [ ] Vínculo ao catálogo (Venda e em lote)
- [ ] Novas chaves em Configurações

### Fase 6 — Portal do cliente
- [ ] Meu estoque revisado (abas, imagem, busca, paginação, seleção)
- [ ] Meus envios revisado
- [ ] Detalhe do envio com etapas do cliente e compatibilidade com pedidos antigos
- [ ] Meus dados com endereços múltiplos
- [ ] Alternador claro/escuro

### Fase 7 — Fluxo de solicitações e envios
- [ ] Solicitar envio com endereços, faixas, aviso, análise e confirmação
- [ ] Persistência de itens e chave na sessão
- [ ] Notificações e e-mails do fluxo
- [ ] Integração com o frete conforme resposta 7
- [ ] Interruptor `features.new_shipment_flow`
- [ ] Testes ponta a ponta

### Fase 8 — Correções e remoções
- [ ] Bug "continuar" corrigido e pedidos antigos travados destravados (script auditado)
- [ ] CSV de Frete e Programação Nicho exportado
- [ ] Frete e Programação Nicho removidos de menu, livros, importação e guia
- [ ] M8 e tela de revisão de registros de teste
- [ ] Exclusão de teste só após aprovação, backup e confirmação
- [ ] Documentação atualizada

### Fase 9 — Testes e validação
- [ ] `typecheck`, `test` e `build` sem erros
- [ ] Roteiro manual 16.3 completo (celular/desktop, claro/escuro)
- [ ] Aceite do cliente em homologação

### Fase 10 — Publicação
- [ ] Backup e tag da versão atual
- [ ] Migrations aplicadas na ordem
- [ ] Script de confirmação dos usuários antigos executado
- [ ] API e frontend publicados
- [ ] Teste de fumaça em produção
- [ ] Monitoramento de 48 h (logs, fila de e-mails, notificações)
