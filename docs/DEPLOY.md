# Implantação em VPS

O site e a API rodam em contêineres na VPS. O banco, a autenticação e as imagens ficam no Supabase. Recomendamos o Supabase Cloud no plano pago, pois o gratuito pausa projetos inativos e não tem backup diário.

## 1. Pré-requisitos

- VPS Linux com 2 GB de RAM, Docker e Docker Compose
- Domínio apontando para o IP da VPS (registro A), com as portas 80 e 443 abertas
- Projeto no Supabase, conta na Resend e conta InfinitePay (ver [CONFIGURACAO.md](CONFIGURACAO.md))

## 2. Banco de dados

Na sua máquina, aplique as migrations ao projeto:

```bash
npx supabase login
npx supabase link --project-ref SEU_PROJECT_REF
npx supabase db push
```

No painel do Supabase, em **Authentication**:

- URL Configuration → Site URL: `https://seu-dominio`
- Sign In / Providers → Email: desative "Allow new users to sign up" (o cadastro passa pela API) e mantenha "Confirm email" ligado

## 3. Configuração

Na VPS, copie `.env.example` para `.env.production` e preencha, com estes valores de produção:

```
NODE_ENV=production
APP_URL=https://seu-dominio
API_PUBLIC_URL=https://seu-dominio
CORS_ORIGINS=https://seu-dominio
SITE_DOMAIN=seu-dominio
VITE_API_URL=
EMAIL_PROVIDER=resend
PAYMENT_PROVIDER=infinitepay
```

## 4. Subir

```bash
docker compose --env-file .env.production up -d --build
docker compose logs -f api
```

O Caddy emite o certificado HTTPS sozinho. Verifique:

```bash
curl https://seu-dominio/health
```

## 5. Primeiro administrador

```bash
docker compose exec api node apps/api/dist/scripts/bootstrap-admin.js email@empresa.com "Nome Completo" "SenhaInicial123"
```

Entre em `/entrar`, escolha "Sou da equipe" e troque a senha pelo fluxo de recuperação. Em Admin → Configurações, preencha os dados da empresa e o WhatsApp.

## 6. Validar o pagamento real

Antes de abrir para clientes, cumpra este roteiro, pois a InfinitePay não oferece ambiente de testes:

1. Crie um cliente de teste, aprove e cadastre um item no estoque.
2. Solicite o envio, registre embalagem e publique uma cotação de R$ 2,00 (parcela do cliente de R$ 1,40).
3. Pague com Pix pelo link. Confirme que o pedido muda para "Pagamento confirmado" e que `payment_events` registra `verified = true`.
4. Repita com cartão e confira a taxa no relatório financeiro.
5. Estorne as vendas pelo app.

Se a resposta da criação de link trouxer a URL em um campo diferente de `url`, `link`, `checkout_url` ou `payment_url`, ajuste `InfinitePayProvider.createCheckout`. A resposta completa fica em `charges.provider_response`.

## Atualizar

```bash
git pull
npx supabase db push
docker compose --env-file .env.production up -d --build
```

Aplique as migrations antes de subir o código novo. Elas devem ser sempre compatíveis com a versão anterior durante a troca.

## Backup e restauração

| Camada | O que protege | Como |
| --- | --- | --- |
| Supabase (plano Pro) | Banco | Backup diário automático, com 7 dias de retenção |
| `scripts/backup.sh` | Banco, cópia independente | Dump criptografado com GPG diário, 30 dias de retenção, cópia externa por rclone |
| Cofre de senhas | `.env.production` | **Sem `CPF_ENCRYPTION_KEY` e `CPF_HASH_SECRET`, o backup perde CPFs e o login por CPF** |

Agende na VPS, com `BACKUP_PASSPHRASE`, `DATABASE_URL` e `RCLONE_REMOTE` definidos:

```
15 3 * * * /opt/alta-decants/scripts/backup.sh >> /var/log/alta-backup.log 2>&1
```

Restaurar em um banco vazio:

```bash
gpg --decrypt alta-AAAAMMDD.dump.gpg > alta.dump
pg_restore --no-owner --clean --if-exists -d "$DATABASE_URL" alta.dump
```

Faça um teste de restauração por trimestre, em um projeto separado.

## Logs e monitoramento

- `docker compose logs api` traz JSON estruturado. Os cabeçalhos de autorização são omitidos. A rotação é de 5 arquivos de 20 MB.
- Falhas de e-mail aparecem em Admin → E-mails e na Visão geral.
- Monitore `https://seu-dominio/health` com um serviço externo de disponibilidade.

## Tarefas agendadas

A API executa as tarefas no próprio processo (`RUN_JOBS=true`): fila de e-mails a cada 30 segundos, prazos de pagamento a cada minuto. Como o estado fica no banco, uma queda só adia a execução. Para acioná-las externamente, veja [N8N-PLANO.md](N8N-PLANO.md).

## Roteiro de testes antes de liberar

Coberto por testes automáticos (`npm test`): dois pedidos simultâneos do mesmo item, isolamento entre clientes, caixa acima de R$ 1.000, pagamento no vencimento, cobrança e webhook duplicados, pedido cancelado, etiqueta sem pagamento e reimportação sobre item reservado.

Conferir manualmente com cada perfil: cadastro completo com e-mail real, aprovação, etiqueta emitida sem postagem, rastreio ausente e navegação em celular.
