import { formatMoney } from '@alta/shared';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

type Payload = Record<string, unknown>;

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function layout(appUrl: string, title: string, paragraphs: string[], cta?: { label: string; href: string }, rows?: [string, string][]): RenderedEmail & { title: string } {
  const details = rows?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;border-top:1px solid #2a2418">${rows
        .map(
          ([k, v]) =>
            `<tr><td style="padding:10px 0;border-bottom:1px solid #2a2418;color:#a59a82;font-size:14px">${escapeHtml(k)}</td><td align="right" style="padding:10px 0;border-bottom:1px solid #2a2418;color:#f4efe4;font-size:14px;font-weight:600">${escapeHtml(v)}</td></tr>`,
        )
        .join('')}</table>`
    : '';
  const button = cta
    ? `<p style="margin:28px 0"><a href="${escapeHtml(cta.href)}" style="display:inline-block;background:#c9a24a;color:#0b0a08;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:2px;font-size:14px;letter-spacing:.04em">${escapeHtml(cta.label)}</a></p>`
    : '';
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#0b0a08;font-family:Helvetica,Arial,sans-serif;color:#d9d2c3">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding-bottom:28px;border-bottom:1px solid #2a2418"><span style="font-family:Georgia,serif;font-size:22px;letter-spacing:.14em;color:#c9a24a">ALTA DECANTS</span></td></tr>
<tr><td style="padding:32px 0 8px"><h1 style="margin:0 0 16px;font-family:Georgia,serif;font-weight:400;font-size:26px;color:#f4efe4">${escapeHtml(title)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.6;font-size:15px">${escapeHtml(p)}</p>`).join('')}${details}${button}</td></tr>
<tr><td style="padding-top:24px;border-top:1px solid #2a2418;color:#7d745f;font-size:12px;line-height:1.6">Mensagem automática do Portal Alta Decants. Dúvidas? Acesse <a href="${escapeHtml(appUrl)}" style="color:#c9a24a">o portal</a> e fale com o Setor de Envios.</td></tr>
</table></td></tr></table></body></html>`;
  const text = [title, '', ...paragraphs, ...(rows ?? []).map(([k, v]) => `${k}: ${v}`), ...(cta ? ['', `${cta.label}: ${cta.href}`] : [])].join('\n');
  return { title, subject: title, html, text };
}

export function renderEmail(template: string, payload: Payload, appUrl: string): RenderedEmail {
  const orderLink = payload.order_id ? `${appUrl}/portal/envios/${payload.order_id}` : `${appUrl}/portal`;
  const greeting = `Olá, ${String(payload.name ?? '').split(' ')[0] || 'cliente'}.`;

  switch (template) {
    case 'email_verification':
      return layout(appUrl, 'Confirme seu e-mail', [greeting, 'Confirme seu e-mail para concluir o cadastro no Portal Alta Decants. Depois disso, seu cadastro segue para análise da nossa equipe.'], {
        label: 'Confirmar e-mail',
        href: String(payload.link),
      });
    case 'password_recovery':
      return layout(appUrl, 'Redefina sua senha', [greeting, 'Recebemos um pedido para redefinir a senha da sua conta. Se não foi você, ignore esta mensagem.'], {
        label: 'Redefinir senha',
        href: String(payload.link),
      });
    case 'staff_invite':
      return layout(appUrl, 'Seu acesso à equipe Alta Decants', [greeting, 'Um administrador criou seu acesso aos painéis da Alta Decants. Defina sua senha para entrar.'], {
        label: 'Definir senha',
        href: String(payload.link),
      });
    case 'account_approved':
      return layout(appUrl, 'Seu acesso foi liberado', [greeting, 'Seu acesso ao Portal Alta Decants foi liberado. Entre com seu CPF e senha para consultar seu estoque e solicitar envios.'], {
        label: 'Acessar o portal',
        href: `${appUrl}/entrar`,
      });
    case 'freight_options':
      return layout(
        appUrl,
        `Escolha o frete — pedido ${payload.order_number}`,
        [greeting, `A equipe cotou o frete na SuperFrete e separou ${payload.options_count ?? 'algumas'} opções de envio. Escolha a sua no portal: o pagamento é liberado logo em seguida.`],
        { label: 'Escolher o frete', href: orderLink },
        [
          ['Peso', payload.weight_grams ? `${payload.weight_grams} g` : '—'],
          ['Medidas', payload.length_cm ? `${payload.length_cm} × ${payload.width_cm} × ${payload.height_cm} cm` : '—'],
        ],
      );
    case 'freight_available':
      return layout(
        appUrl,
        `Aprove o frete — pedido ${payload.order_number}`,
        [greeting, 'A equipe cotou o frete na SuperFrete. Confira peso, medidas e valor. O pagamento só é liberado depois que você aprovar.'],
        { label: 'Aprovar frete', href: orderLink },
        [
          ['Peso', payload.weight_grams ? `${payload.weight_grams} g` : '—'],
          ['Medidas', payload.length_cm ? `${payload.length_cm} × ${payload.width_cm} × ${payload.height_cm} cm` : '—'],
          ['Serviço', String(payload.carrier_service ?? '—')],
          ['Frete integral', formatMoney(Number(payload.total_cents))],
          ['Subsídio Alta Decants', `− ${formatMoney(Number(payload.company_share_cents))}`],
          ['Valor a pagar', formatMoney(Number(payload.customer_share_cents))],
        ],
      );
    case 'payment_reminder':
      return layout(
        appUrl,
        `Lembrete: frete do pedido ${payload.order_number}`,
        [greeting, 'O frete do seu pedido está aguardando pagamento. O envio só segue depois que ele for pago.'],
        { label: 'Pagar frete', href: orderLink },
        [['Valor a pagar', formatMoney(Number(payload.customer_share_cents))]],
      );
    case 'payment_confirmed':
      return layout(appUrl, `Pagamento confirmado — pedido ${payload.order_number}`, [greeting, 'Pagamento confirmado. Seu envio seguirá para emissão da etiqueta e postagem.'], {
        label: 'Acompanhar pedido',
        href: orderLink,
      });
    case 'order_cancelled_unpaid':
      return layout(appUrl, `Solicitação cancelada — pedido ${payload.order_number}`, [greeting, 'Sua solicitação foi cancelada por falta de pagamento do frete dentro do prazo. Os itens voltaram ao seu estoque e você pode solicitar um novo envio quando quiser.'], {
        label: 'Ver meu estoque',
        href: `${appUrl}/portal`,
      });
    case 'order_ready_pickup':
      return layout(
        appUrl,
        `Pronto para retirada — pedido ${payload.order_number}`,
        [greeting, payload.pickup_address ? `Seu pedido está pronto. Você pode retirar no endereço abaixo, sem custo.${payload.pickup_hours ? '' : ' Combine o horário com o Setor de Envios pelo WhatsApp.'}` : 'Seu pedido está pronto para retirada, sem custo. Combine o endereço e o horário com o Setor de Envios pelo WhatsApp.'],
        { label: 'Ver pedido', href: orderLink },
        [
          ...(payload.pickup_address ? [['Endereço', String(payload.pickup_address)] as [string, string]] : []),
          ...(payload.pickup_hours ? [['Horários', String(payload.pickup_hours)] as [string, string]] : []),
        ],
      );
    case 'order_out_for_delivery':
      return layout(appUrl, `Saiu para entrega — pedido ${payload.order_number}`, [greeting, 'Seu pedido saiu para entrega no endereço informado em Foz do Iguaçu. A entrega é grátis.'], {
        label: 'Acompanhar pedido',
        href: orderLink,
      });
    case 'order_posted':
      return layout(
        appUrl,
        `Pedido postado — ${payload.order_number}`,
        [greeting, 'Seu pedido foi postado. Clique em Rastrear pedido para ver o status atualizado da entrega no site oficial da transportadora.'],
        { label: 'Rastrear pedido', href: String(payload.tracking_url) },
        [
          ['Transportadora', String(payload.carrier)],
          ['Código de rastreio', String(payload.tracking_code)],
        ],
      );
    default:
      throw new Error(`Template de e-mail desconhecido: ${template}`);
  }
}
