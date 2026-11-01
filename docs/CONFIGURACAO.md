# Configuração e pendências externas

## Variáveis de ambiente

Todas estão listadas em `.env.example`. Em produção, a API recusa iniciar sem as obrigatórias, com `PAYMENT_PROVIDER=sandbox` ou com `EMAIL_PROVIDER=console`.

| Variável | Onde obter | Observação |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Painel do Supabase → Project Settings → API | A service role fica só no servidor |
| `DATABASE_URL` | Painel do Supabase → Connect | Use a conexão direta ou o pooler em modo sessão: as tarefas usam bloqueios consultivos. A conexão direta só tem IPv6; em VPS sem IPv6, use o pooler em modo sessão (esse caminho ainda não foi testado). A API valida o TLS com o certificado raiz do Supabase em `apps/api/src/lib/supabase-ca.ts`; caracteres especiais da senha precisam ser codificados na URL |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL` | Mesmos valores públicos | Vão para o navegador: nunca coloque segredos em `VITE_*`. Em produção, `VITE_API_URL` fica vazio |
| `CPF_HASH_SECRET`, `CPF_ENCRYPTION_KEY` | `openssl rand -hex 32` | **Guarde em cofre.** Perder a chave torna os CPFs irrecuperáveis |
| `INTERNAL_JOBS_TOKEN` | `openssl rand -hex 32` | Protege o disparo externo de tarefas |
| `RESEND_API_KEY`, `EMAIL_FROM` | resend.com, com o domínio verificado | Exige registros DNS no domínio. Sem domínio verificado, `onboarding@resend.dev` só entrega no e-mail da conta do Resend: clientes não recebem nada |
| `INFINITEPAY_HANDLE` | InfiniteTag da conta, sem o `$` | |
| `INFINITEPAY_API_KEY` | Conta Web → Configurações do Checkout (chave `inchk_`) | Aparece uma só vez |
| `INFINITEPAY_WEBHOOK_TOKEN` | `openssl rand -hex 32` | Vai na URL do webhook |

## Pendências que dependem da Alta Decants

| Item | Situação atual | O que falta |
| --- | --- | --- |
| Conta InfinitePay | Integração implementada conforme a documentação pública e testada contra um servidor simulado | Ligar "Habilitar checkout integrado", informar InfiniteTag e API Key, e **fazer um pagamento real de R$ 1,00 para validar o fluxo** |
| Resend | Implementado | Criar conta, verificar o domínio e informar a chave |
| Planilhas Excel | Importador pronto, com mapeamento por tela | Enviar os arquivos reais para validar colunas e status |
| Logotipo e fotos | Logo recriado a partir do Instagram; fotos provisórias do Unsplash na home | Enviar logo em vetor e fotografias próprias (a home usa os campos em Configurações) |
| Textos jurídicos | Cobertura, termos e privacidade são rascunhos | Validação jurídica. Ao alterar o texto da cobertura, atualize a versão |
| Dados da empresa | CNPJ, razão social, e-mail e WhatsApp vazios | Preencher em Admin → Configurações. **Sem WhatsApp, os botões não aparecem** |
| Feriados | Lista vazia | Cadastrar em Configurações para os prazos em dias úteis |

## Limitações da InfinitePay que afetam o sistema

Confirmadas na documentação oficial (https://www.infinitepay.io/checkout-documentacao):

- **Não há ambiente de testes.** O modo `sandbox` deste projeto é local, e nada passa pela InfinitePay. A validação real exige uma compra de baixo valor, que pode ser estornada depois.
- **O webhook não tem assinatura.** A proteção combina uma URL com segredo e a reconsulta de todo aviso em `/payment_check`. O conteúdo do webhook nunca é aceito como prova de pagamento.
- **Não existe consulta só pelo número do pedido.** `/payment_check` exige `transaction_nsu` e `slug`, recebidos pelo webhook ou pelo retorno do checkout. Consequência: **se o cliente pagar e tanto o webhook quanto o retorno falharem, o sistema não tem como descobrir o pagamento** e cancelará no vencimento. Quando a venda aparecer no painel da InfinitePay, o caso é tratado manualmente. O risco é pequeno, pois o provedor reenvia o webhook em caso de falha.
- **Link não pode ser cancelado** depois de criado. Com a API Key, o link já nasce com `valid_until` no vencimento e `single_payment`. Sem a API Key, ele não expira, e pagamentos tardios caem em Exceções.
- **Estorno não é feito pela API.** É feito no app ou na Conta Web, e o administrador registra em Exceções.
- **Cartão não pode ser desligado**, e o valor mínimo é R$ 1,00. A publicação da cotação bloqueia parcelas abaixo disso.
- **A taxa do cartão** é o que o comprador paga a mais (`paid_amount − amount`) quando as taxas são repassadas, e é o que o relatório mostra em "Taxas de cartão". Se a empresa absorver as taxas, esse valor fica zerado e o custo aparece só no extrato da InfinitePay.

## Regras legais em aberto

Documentos anteriores já apontavam estes itens, que continuam em aberto: redação da cobertura à luz do Código de Defesa do Consumidor, política de repasse de taxas de cartão e bases legais da LGPD.

## LGPD no sistema

- CPF com hash HMAC para busca e AES-256-GCM em repouso, em tabela sem acesso pela API pública; mascarado nas telas e revelado só para administrador, com registro em auditoria.
- E-mails sem CPF. Tokens de verificação e senha não são persistidos.
- Dados brutos da planilha são apagados do banco ao confirmar ou descartar a importação.
- O aceite de termos e o aceite de cobertura ficam registrados com data e versão.
- Pedidos de eliminação ou portabilidade são atendidos manualmente pela administração nesta versão.
