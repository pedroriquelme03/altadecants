# Plano de ação do n8n

Status: **somente plano, nada implementado no n8n**, como combinado. O sistema não depende dele: as tarefas críticas já rodam na API. O n8n entra como redundância e para automações de apoio.

## Princípio

O n8n nunca aplica regra de negócio nem grava direto no banco. Ele chama endpoints da API, que validam e registram tudo. Assim, um fluxo mal configurado não consegue marcar um pagamento nem liberar um estoque indevidamente.

## Endpoints já disponíveis

Autenticação pelo cabeçalho `x-internal-token: <INTERNAL_JOBS_TOKEN>`. O proxy público bloqueia `/internal/*`: o n8n precisa estar na mesma rede Docker e chamar `http://api:3001`.

| Método | Rota | Efeito |
| --- | --- | --- |
| POST | `/internal/jobs/emails` | Processa a fila de e-mails |
| POST | `/internal/jobs/payment-deadlines` | Envia lembretes, reconcilia e cancela vencidos |

Ambos são idempotentes e usam bloqueio: se a API já estiver executando a mesma tarefa, a resposta é `{ "skipped": true }`.

## Fluxos propostos

### Fase 1 — redundância dos prazos

1. **Vigia de prazos**: Cron a cada 5 minutos → POST `/internal/jobs/payment-deadlines`. Em caso de falha, avisa a equipe por e-mail.
2. **Vigia de e-mails**: Cron a cada 10 minutos → POST `/internal/jobs/emails`.

Critério de pronto: desligar a API por 10 minutos em homologação e confirmar que os prazos são recuperados ao voltar.

### Fase 2 — monitoramento

3. **Saúde**: Cron a cada 5 minutos → GET `/health`. Após 3 falhas seguidas, alerta os administradores.
4. **Resumo diário**: precisa de um novo endpoint de relatório. Cron às 8h → e-mail com cadastros pendentes, exceções abertas, pedidos atrasados, cobranças vencendo hoje e e-mails com falha.

### Fase 3 — futuro, fora do escopo atual

Dependem de orçamento e aprovação, conforme a seção 13 da proposta:

- Eventos automáticos de rastreamento
- Cotação e etiqueta pela SuperFrete
- Notificações por WhatsApp

## Implantação

1. Adicionar o serviço `n8n` ao `docker-compose.yml`, na rede `alta`, com volume persistente, autenticação e acesso apenas por túnel ou subdomínio restrito.
2. Guardar `INTERNAL_JOBS_TOKEN` nas credenciais do n8n, nunca dentro do fluxo.
3. Exportar os fluxos em JSON para `deploy/n8n/` e versioná-los.
4. Se o n8n assumir os prazos por completo, definir `RUN_JOBS=false` na API. Recomendamos manter os dois ativos: o bloqueio evita execução dupla.

## Decisão pendente

Rodar o n8n na mesma VPS exige ao menos 1 GB de RAM adicional. Se o orçamento for limitado, a Fase 1 pode ser feita com o `cron` do sistema, sem n8n:

```bash
curl -fsS -X POST -H "x-internal-token: $TOKEN" http://127.0.0.1:3001/internal/jobs/payment-deadlines
```

Nesse caso, a porta da API precisa ser publicada apenas em `127.0.0.1`.
