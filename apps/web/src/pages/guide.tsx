import { Link } from 'react-router-dom';
import { PageHeader, Panel, SoftBadge } from '@/components/common';
import { Button } from '@/components/ui/button';
import { ADMIN_MENU } from '@/lib/admin-menu';

type Audience = 'admin' | 'operator' | 'customer';
type Who = 'cliente' | 'administracao' | 'envios' | 'fora';

const WHO_LABEL: Record<Who, string> = {
  cliente: 'Cliente',
  administracao: 'Administração',
  envios: 'Setor de Envios',
  fora: 'Fora do site',
};

interface Step {
  who: Who;
  text: string;
  href?: Partial<Record<Audience, string>>;
  linkLabel?: string;
}

interface Chapter {
  title: string;
  steps: Step[];
}

const CHAPTERS: Chapter[] = [
  {
    title: 'Cadastro da conta',
    steps: [
      {
        who: 'cliente',
        text: 'Em Criar minha conta, preenche nome completo, CPF, e-mail, WhatsApp, senha e endereço, e aceita os termos. A senha precisa de pelo menos 8 caracteres, com letra e número.',
      },
      {
        who: 'cliente',
        text: 'Lê e aceita as regras do envio, do seguro e dos pedidos de valor alto. O aceite fica registrado.',
      },
      {
        who: 'administracao',
        text: 'Em Clientes, filtra Aguardando aprovação, abre a pessoa e clica em Aprovar cadastro. Também dá para criar a conta em Cadastrar cliente: ela já sai aprovada, com uma senha provisória para enviar ao cliente. Se o nome já existir na planilha importada, usa Aprovar e vincular para juntar o registro à conta. Correção solicitada devolve o cadastro para ajuste. Recusar cadastro encerra o acesso.',
        href: { admin: '/admin/clientes?status=pending_approval' },
        linkLabel: 'Abrir clientes',
      },
      {
        who: 'cliente',
        text: 'Com a conta aprovada, entra no portal com CPF e senha. A equipe entra com e-mail e senha.',
      },
    ],
  },
  {
    title: 'Registro dos perfumes fracionados',
    steps: [
      {
        who: 'fora',
        text: 'Os colaboradores precificam os itens nos grupos com os compradores. Essa conversa não passa pelo site.',
      },
      {
        who: 'administracao',
        text: 'Quando o perfume é vendido, a Natália cadastra direto no sistema, sem planilha. Em Vendas, clica em Nova venda, escolhe o perfume, o tipo, o R$/ml e a data, e marca na lista um ou vários clientes. Cada cliente vira uma linha, como na aba VENDAS: APC, ml, custo, total, pagamento, situação e obs. O total é calculado sozinho (R$/ml × ml + custo) e pode ser ajustado. Perfume novo é só digitar o nome. Fechar o popup não perde o que foi preenchido. Pagamento e situação também podem ser trocados direto na lista de vendas. Ao salvar, cada cliente recebe a sua venda no estoque.',
        href: { admin: '/admin/vendas' },
        linkLabel: 'Abrir vendas',
      },
      {
        who: 'administracao',
        text: 'Pagamento Cobrado pede a data da cobrança. Sócio e Estoque (da casa) ficam fora da cobrança. Situação segue a planilha: CHEGAR, DECANTAR, ADESIVAR, Estoque, A comprar, Entregue, Receita Federal e Furto. O topo da página mostra o Faturamento e o A receber (Pendente + Cobrado + Estoque) do filtro escolhido.',
      },
      {
        who: 'administracao',
        text: 'As outras abas da planilha também ficam no sistema, cada uma com sua tela no menu lateral: em Operação (Envios, Compras, Frete e Programação Nicho), em Financeiro (Caixa TRW, Caixa C6 e Fluxo de caixa) e em Extras (Strikes, Créditos, Descontos e Ponto). Cada tela tem os mesmos campos e os totais da aba original, e o botão Novo registro para lançar.',
        href: { admin: '/admin/controles/envios' },
        linkLabel: 'Abrir Envios',
      },
      {
        who: 'administracao',
        text: 'Importar planilha fica só para trazer o histórico antigo, uma vez, nesta ordem: aba CLIENTES (Cadastro de clientes, com endereço), aba VENDAS (Vendas / estoque dos clientes) e, por último, Controles: demais abas da planilha (preenche de uma vez as telas de Operação, Financeiro e Extras). Reimportar não duplica nada, e a planilha nunca sobrescreve pagamento, situação ou valor de item que o sistema já reservou ou movimentou.',
        href: { admin: '/admin/importar' },
        linkLabel: 'Importar planilha',
      },
      {
        who: 'administracao',
        text: 'O cliente só consegue pedir envio de item com pagamento Pago e situação Estoque. CHEGAR, DECANTAR e ADESIVAR continuam no saldo, mas ainda não são selecionáveis. Enviado e Entregue são o resultado da postagem.',
      },
    ],
  },
  {
    title: 'Pedido do cliente',
    steps: [
      {
        who: 'cliente',
        text: 'Em Meu estoque, marca os decants que quer receber e clica em Solicitar envio. O que ficar de fora continua no saldo. Os itens marcados saem da lista de disponíveis e ficam reservados nesse pedido.',
        href: { customer: '/portal' },
        linkLabel: 'Meu estoque',
      },
    ],
  },
  {
    title: 'A equipe mostra os itens',
    steps: [
      {
        who: 'envios',
        text: 'Em Pedidos, abre a solicitação e clica em Mostrar itens e status. O cliente recebe a lista com o estado de cada perfume: pronto para envio, em separação para decantar, em separação para adesivar, enviado, entregue ou indisponível.',
        href: { admin: '/admin/pedidos', operator: '/operacao' },
        linkLabel: 'Abrir pedidos',
      },
      {
        who: 'cliente',
        text: 'Em Meus envios, abre o pedido, confere a lista e clica em Confirmo o envio destes itens.',
        href: { customer: '/portal/envios' },
        linkLabel: 'Meus envios',
      },
    ],
  },
  {
    title: 'Regras e dados da remessa',
    steps: [
      {
        who: 'cliente',
        text: 'Ao clicar em Solicitar envio, se os produtos passam de R$ 1.000 aparece o aviso do seguro da caixa para marcar que está ciente. Acima de R$ 2.000, o aviso diz que o pedido será analisado pela produção, e ele só segue depois que a equipe clicar em Liberar pedido. Sempre que abre a página do pedido, o cliente vê as regras em um popup e clica em Li e aceito. Cada aceite fica registrado e aparece no cadastro do cliente, em Aceites registrados.',
      },
      {
        who: 'cliente',
        text: 'Informa destinatário, CEP, rua, número, bairro, cidade e UF e clica em Enviar dados do envio. Se houver uma troca de endereço em análise, os dados ficam bloqueados até a administração decidir.',
        href: { customer: '/portal/dados' },
        linkLabel: 'Meus dados',
      },
    ],
  },
  {
    title: 'Frete na SuperFrete',
    steps: [
      {
        who: 'envios',
        text: 'Com os dados recebidos, clica em Iniciar separação e registra o peso em gramas e as medidas da caixa. Em Cotar na SuperFrete, o sistema consulta PAC, SEDEX, Mini Envios e as transportadoras disponíveis, com preço e prazo. Desmarca o que não quiser oferecer e clica em Enviar opções ao cliente. Se a SuperFrete estiver fora do ar, use a Cotação manual com o serviço e o valor cotados no site.',
        href: { admin: '/admin/pedidos', operator: '/operacao' },
        linkLabel: 'Abrir pedidos',
      },
      {
        who: 'cliente',
        text: 'No pedido, vê as opções de envio com prazo e a parte que paga (já com os 30% da Alta Decants descontados), escolhe uma e clica em Escolher este frete. A partir daí o pagamento é liberado. Se não concordar, clica em Recusar frete e escolhe o motivo (valor alto, prazo longo, desistência ou outro). A equipe vê a recusa no pedido, cota de novo e pode aumentar o desconto da empresa antes de reenviar.',
        href: { customer: '/portal/envios' },
        linkLabel: 'Meus envios',
      },
      {
        who: 'envios',
        text: 'No mesmo pedido, Exportar linha da planilha baixa o CSV com cliente, itens, endereço, peso, medidas, frete e, depois, o rastreio, para lançar na planilha.',
      },
    ],
  },
  {
    title: 'Pagamento, Correios e baixa do estoque',
    steps: [
      {
        who: 'cliente',
        text: 'Clica em Pagar com Pix ou cartão. Não há prazo para pagar: sem o pagamento, o pedido não é enviado. Depois de pago, a separação e o despacho levam 2 dias úteis. Valor divergente vai para análise da administração, sem dar baixa.',
        href: { customer: '/portal/envios' },
        linkLabel: 'Meus envios',
      },
      {
        who: 'envios',
        text: 'Com o pagamento confirmado, clica em Gerar etiqueta na SuperFrete: o sistema cria, paga com o saldo da carteira da SuperFrete e registra a etiqueta. Imprime o PDF e leva a caixa à transportadora. Sem saldo, a etiqueta fica aguardando: pague no app da SuperFrete e clique em Já paguei.',
        href: { admin: '/admin/pedidos', operator: '/operacao' },
        linkLabel: 'Abrir pedidos',
      },
      {
        who: 'envios',
        text: 'Depois de postar, clica em Registrar postagem e informa o código de rastreio. Nesse momento o estoque recebe baixa: a produção do item passa a Enviado, e o cliente recebe o código.',
      },
      {
        who: 'envios',
        text: 'Quando a entrega estiver confirmada, clica em Marcar como entregue. O item passa a Entregue.',
      },
    ],
  },
  {
    title: 'Exceções da administração',
    steps: [
      {
        who: 'administracao',
        text: 'Em Exceções ficam a troca de endereço, o cancelamento pedido pelo cliente e o pagamento em análise. Endereço em análise segura a etiqueta até a decisão. Cancelamento aprovado devolve os itens ao saldo. Cancelamento com retenção deixa o item indisponível até uma liberação manual.',
        href: { admin: '/admin/excecoes' },
        linkLabel: 'Abrir exceções',
      },
    ],
  },
];

function isYours(audience: Audience, who: Who) {
  if (audience === 'customer') return who === 'cliente';
  if (audience === 'operator') return who === 'envios';
  return who === 'administracao' || who === 'envios';
}

export function GuidePage({ audience }: { audience: Audience }) {
  const description =
    audience === 'customer'
      ? 'Do cadastro ao rastreio: o que você faz no portal e o que a equipe faz em seguida.'
      : 'Do cadastro à baixa do estoque, na ordem em que o sistema executa cada etapa.';

  return (
    <div>
      <PageHeader eyebrow="Passo a passo" title="Como usar" description={description} />
      <ol className="space-y-6">
        {audience === 'admin' && (
          <li>
            <Panel title="1. Menu do painel: onde fica cada tela">
              <p className="mb-5 text-sm text-muted-foreground">
                O menu lateral segue esta ordem, de cima para baixo. Os grupos podem ser recolhidos clicando no título; o grupo da tela aberta fica sempre aberto.
              </p>
              <ol className="space-y-6">
                {ADMIN_MENU.map((section, sectionIndex) => (
                  <li key={section.title ?? 'topo'}>
                    <h3 className="eyebrow mb-1">{section.title ?? 'Topo do menu'}</h3>
                    <p className="mb-3 text-sm text-muted-foreground">{section.description}</p>
                    <ol className="space-y-2.5">
                      {section.items.map((item, itemIndex) => (
                        <li key={item.to} className="flex gap-3">
                          <span className="tabular mt-0.5 flex h-6 min-w-9 shrink-0 items-center justify-center border px-1 text-xs text-muted-foreground">
                            {sectionIndex + 1}.{itemIndex + 1}
                          </span>
                          <item.icon className="mt-1 size-4 shrink-0 text-primary" aria-hidden />
                          <p className="min-w-0 text-sm">
                            <Link to={item.to} className="font-medium underline-offset-4 hover:underline">
                              {item.label}
                            </Link>
                            <span className="text-muted-foreground"> — {item.description}</span>
                          </p>
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ol>
            </Panel>
          </li>
        )}
        {CHAPTERS.map((chapter, chapterIndex) => (
          <li key={chapter.title}>
            <Panel title={`${chapterIndex + (audience === 'admin' ? 2 : 1)}. ${chapter.title}`}>
              <ol className="space-y-5">
                {chapter.steps.map((step, stepIndex) => {
                  const href = step.href?.[audience];
                  return (
                    <li key={step.text} className="flex gap-3">
                      <span className="tabular mt-0.5 flex size-6 shrink-0 items-center justify-center border text-xs text-muted-foreground">{stepIndex + 1}</span>
                      <div className="min-w-0">
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <SoftBadge tone={isYours(audience, step.who) ? 'ok' : undefined}>{WHO_LABEL[step.who]}</SoftBadge>
                          {isYours(audience, step.who) && <span className="text-xs text-muted-foreground">Sua etapa</span>}
                        </div>
                        <p className="text-sm">{step.text}</p>
                        {href && (
                          <Button asChild variant="link" className="mt-1 h-auto px-0 text-sm">
                            <Link to={href}>{step.linkLabel}</Link>
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </Panel>
          </li>
        ))}
      </ol>
    </div>
  );
}
