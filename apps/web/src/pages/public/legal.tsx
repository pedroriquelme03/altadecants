import { useSettings } from '@/lib/settings';

function Doc({ title, children }: { title: string; children: React.ReactNode }) {
  const settings = useSettings();
  return (
    <article className="mx-auto max-w-3xl px-4 py-14 md:px-8">
      <h1 className="display text-4xl md:text-5xl">{title}</h1>
      <p className="tabular mt-3 text-xs text-muted-foreground">Versão {settings.text('legal.terms_version')} — pendente de validação jurídica pela Alta Decants</p>
      <div className="mt-8 space-y-4 leading-relaxed text-muted-foreground [&_h2]:display [&_h2]:mt-8 [&_h2]:text-2xl [&_h2]:text-foreground">{children}</div>
    </article>
  );
}

export function PrivacyPage() {
  const settings = useSettings();
  return (
    <Doc title="Política de privacidade">
      <h2>Quais dados tratamos</h2>
      <p>Nome, CPF, e-mail, WhatsApp, endereço, produtos adquiridos, pedidos de envio, pagamentos de frete e registros de acesso.</p>
      <h2>Para que usamos</h2>
      <p>Identificar você com segurança, vincular sua conta às suas compras, organizar envios, cobrar o frete, emitir etiquetas e informar o andamento dos pedidos. A base legal é a execução do contrato e o cumprimento de obrigações legais.</p>
      <h2>Como protegemos</h2>
      <p>O CPF é armazenado de forma criptografada e aparece mascarado nas telas operacionais. Cada cliente acessa somente os próprios dados, e as ações da equipe ficam registradas.</p>
      <h2>Com quem compartilhamos</h2>
      <p>Somente com os serviços necessários à operação: pagamento (InfinitePay), transporte (SuperFrete e Correios), envio de e-mails e hospedagem. Os dados de cartão são tratados diretamente pelo provedor de pagamento e não passam pelo nosso sistema.</p>
      <h2>Seus direitos</h2>
      <p>Você pode solicitar acesso, correção, portabilidade ou eliminação dos seus dados, nos termos da LGPD, pelo contato {settings.text('company.email') || 'informado em nosso site'}.</p>
    </Doc>
  );
}

export function TermsPage() {
  return (
    <Doc title="Termos de uso">
      <h2>O portal</h2>
      <p>O Portal Alta Decants é exclusivo para clientes acompanharem o estoque e solicitarem envios. O cadastro depende de aprovação da empresa.</p>
      <h2>Frete</h2>
      <p>A Alta Decants custeia 30% do valor do frete e o cliente paga 70%. O envio só é postado depois do pagamento do frete: sem o pagamento, o pedido não é enviado. Para endereços de Foz do Iguaçu, a entrega é grátis, ou o cliente retira o pedido no local, também sem custo.</p>
      <h2>Seguro</h2>
      <p>O seguro oferecido pela Alta Decants é limitado a R$ 1.000,00 por caixa, sujeito às condições do serviço. Remessas acima desse valor exigem ciência expressa do cliente. Este aviso não elimina direitos legais do consumidor.</p>
      <h2>Endereço e cancelamentos</h2>
      <p>Alterações de endereço e cancelamentos solicitados pelo cliente dependem de aprovação da administração. Enquanto a alteração estiver em análise, as remessas afetadas ficam retidas.</p>
      <h2>Prazos</h2>
      <p>O prazo de separação e despacho do seu pedido é de 2 dias úteis após o pagamento do frete. Pedidos acima de R$ 2.000,00 são analisados pelo setor de produção antes de seguir.</p>
    </Doc>
  );
}
