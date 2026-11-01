# Alta Decants

Site institucional com catálogo, portal do cliente, painel operacional e painel administrativo para a gestão de decants e envios.

| Parte | Tecnologia | Local |
| --- | --- | --- |
| Frontend | React, Vite, TypeScript, Tailwind, shadcn/ui, componentes do 21st.dev, Framer Motion | `apps/web` |
| Backend | Node.js (Fastify): login por CPF, pagamentos, webhooks, importador, e-mails, tarefas | `apps/api` |
| Regras de negócio e dados | PostgreSQL no Supabase: migrations, RLS, funções transacionais | `supabase/migrations` |
| Código compartilhado | Validações, rótulos, cálculo de frete | `packages/shared` |

## Rodar localmente

Requer Node 22+ e Docker Desktop em execução.

```bash
npm install
npx supabase start
cp .env.example .env
```

Preencha no `.env` as chaves mostradas por `npx supabase status` e os segredos (`openssl rand -hex 32`). Depois:

```bash
npm run seed:dev
npm run dev
```

O site abre em http://localhost:5173. E-mails e pagamentos ficam em modo de testes: o conteúdo dos e-mails aparece no log da API, e o pagamento abre uma tela de simulação.

### Sem Docker

`npm run dev:stack` sobe um PostgreSQL real com as migrations e um emulador das APIs do Supabase, para desenvolver e testar telas. As chaves ficam em `.local-stack/keys.env`: copie-as para `.env` e `apps/web/.env.local`. RLS e regras de negócio rodam de verdade, mas o emulador não substitui a validação no Supabase real antes de publicar.

## Testes

```bash
npm test
```

Os testes de banco sobem um PostgreSQL real embutido, sem Docker, e aplicam as migrations.

## Documentação

- [Arquitetura e decisões](docs/ARQUITETURA.md)
- [Configuração e pendências externas](docs/CONFIGURACAO.md)
- [Implantação em VPS, backup e operação](docs/DEPLOY.md)
- [Plano de ação do n8n](docs/N8N-PLANO.md)
