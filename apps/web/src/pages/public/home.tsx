import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, MessageCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { QueryState } from '@/components/common';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { usePublishedProducts } from '@/features/catalog/api';
import { CatalogCard } from '@/features/catalog/product-card';
import { useSettings, whatsappLink } from '@/lib/settings';

const HERO_FALLBACK = 'https://images.unsplash.com/photo-1594035910387-fea47794261f?auto=format&fit=crop&w=1400&q=80';
const ABOUT_FALLBACK = 'https://images.unsplash.com/photo-1592945403244-b3fbafd7f539?auto=format&fit=crop&w=1200&q=80';

function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.7, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

function Section({ id, children, className = '' }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={`scroll-mt-20 border-t px-4 py-20 md:px-8 md:py-28 ${className}`}>
      <div className="mx-auto max-w-7xl">{children}</div>
    </section>
  );
}

const STEPS = [
  {
    title: 'Você escolhe e compra',
    body: 'Consulte o catálogo e fale com a nossa equipe pelo WhatsApp. A compra dos perfumes é feita direto com a Alta Decants.',
  },
  {
    title: 'Decantamos e guardamos',
    body: 'Cada perfume é fracionado do frasco original para o decant e fica guardado em seu estoque pessoal, até você decidir receber.',
  },
  {
    title: 'Você solicita o envio',
    body: 'No portal, escolha um, alguns ou todos os decants disponíveis. O que não for selecionado continua no seu saldo.',
  },
  {
    title: 'Paga 70% do frete e acompanha',
    body: 'Embalamos, cotamos e publicamos o frete: 30% ficam por nossa conta. Pague por Pix ou cartão e siga o rastreio pelo portal.',
  },
];

const BENEFITS = [
  { title: 'Praticidade', body: 'Junte vários perfumes e envie tudo em uma só caixa, quando for melhor para você.' },
  { title: 'Variedade', body: 'Árabes, designer e nicho em volumes menores, para conhecer mais fragrâncias.' },
  { title: 'Experiência', body: 'Use o perfume na sua pele, ao longo do dia, antes de investir em um frasco inteiro.' },
  { title: 'Acompanhamento', body: 'Estoque, pagamentos e rastreio em um só lugar, com avisos por e-mail a cada etapa.' },
];

const FAQ = [
  { q: 'O que é um decant?', a: 'É uma porção do perfume original, transferida do frasco de fábrica para um frasco menor. Você recebe a mesma fragrância em um volume fracionado.' },
  { q: 'Posso comprar direto pelo site?', a: 'A compra dos perfumes é feita com a nossa equipe, pelo WhatsApp. O portal serve para acompanhar o seu estoque, solicitar envios e pagar o frete.' },
  { q: 'Quanto tempo meus decants ficam guardados?', a: 'Eles ficam no seu estoque até você solicitar o envio. Você pode enviar parte dos produtos e manter os demais no saldo.' },
  { q: 'Como funciona o frete?', a: 'Depois de embalar e pesar a caixa, cotamos o envio. A Alta Decants custeia 30% do valor e você paga 70%. Não há taxa de embalagem. O prazo para pagar é de 48 horas após a publicação da cotação.' },
  { q: 'E se eu não pagar o frete no prazo?', a: 'A solicitação é cancelada e os itens voltam para o seu estoque, sem perda. Você pode solicitar um novo envio quando quiser.' },
  { q: 'Existe limite de valor por caixa?', a: 'A cobertura oferecida pela Alta Decants é de até R$ 1.000 por caixa, sujeita às condições do serviço. Acima disso, avisamos antes de concluir e você pode dividir os produtos em mais de uma remessa.' },
  { q: 'Por que meu cadastro precisa de aprovação?', a: 'Para garantir que cada cliente veja somente os próprios produtos. Conferimos seus dados e vinculamos sua conta às suas compras antes de liberar o acesso.' },
];

export default function HomePage() {
  const settings = useSettings();
  const products = usePublishedProducts();
  const reduce = useReducedMotion();
  const whatsapp = whatsappLink(settings.text('company.whatsapp'), 'Olá! Vim pelo site da Alta Decants.');
  const instagram = settings.text('company.instagram');
  const heroImage = settings.text('home.hero_image', HERO_FALLBACK);
  const aboutImage = settings.text('home.about_image', ABOUT_FALLBACK);

  const featured = products.data ? [...products.data.filter((p) => p.is_featured), ...products.data.filter((p) => !p.is_featured)].slice(0, 4) : [];

  return (
    <>
      <section className="relative isolate overflow-hidden">
        <div className="mx-auto grid min-h-[calc(100svh-4rem)] max-w-7xl items-center gap-8 px-4 py-12 md:px-8 lg:grid-cols-[1.15fr_1fr] lg:py-0">
          <div className="relative z-10">
            <motion.p
              className="eyebrow mb-6"
              initial={reduce ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.8 }}
            >
              Decants árabes, designer e nicho
            </motion.p>
            <h1 className="display text-[clamp(3.25rem,8.5vw,7.5rem)]">
              {['Perfumes', 'que marcam', 'presença.'].map((line, index) => (
                <span key={line} className="block overflow-hidden pb-[0.08em]">
                  <motion.span
                    className={`block ${index === 2 ? 'text-primary' : ''}`}
                    initial={reduce ? false : { y: '105%' }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.95, delay: 0.1 + index * 0.12, ease: [0.22, 1, 0.36, 1] }}
                  >
                    {line}
                  </motion.span>
                </span>
              ))}
            </h1>
            <motion.div initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.6 }}>
              <p className="mt-7 max-w-md text-lg text-muted-foreground">
                Experimente grandes fragrâncias em volumes fracionados. Mais de 3.000 decants vendidos, do frasco original para o seu dia a dia.
              </p>
              <div className="mt-9 flex flex-wrap gap-3">
                <Button asChild size="lg">
                  <Link to="/catalogo">
                    Explorar o catálogo <ArrowRight className="size-4" />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="ghost">
                  <a href="#como-funciona">Como funciona</a>
                </Button>
              </div>
            </motion.div>
          </div>
          <motion.div
            className="relative aspect-[4/5] max-h-[78svh] w-full justify-self-end overflow-hidden lg:max-w-lg"
            initial={reduce ? false : { clipPath: 'inset(100% 0 0 0)' }}
            animate={{ clipPath: 'inset(0% 0 0 0)' }}
            transition={{ duration: 1.3, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
          >
            <img src={heroImage} alt="Frasco de perfume em fundo escuro" className="size-full object-cover" />
            <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-background/70 via-transparent to-transparent" />
          </motion.div>
        </div>
      </section>

      <Section id="destaques">
        <Reveal className="mb-12 flex flex-wrap items-end justify-between gap-4">
          <h2 className="display text-4xl md:text-6xl">Em destaque</h2>
          <Button asChild variant="link" className="px-0">
            <Link to="/catalogo">
              Ver todo o catálogo <ArrowRight className="size-4" />
            </Link>
          </Button>
        </Reveal>
        <QueryState
          query={products}
          rows={2}
          empty={<p className="border border-dashed py-12 text-center text-muted-foreground">O catálogo está sendo preparado. Fale com a gente para conhecer as fragrâncias disponíveis.</p>}
        >
          {() => (
            <div className="grid grid-cols-2 gap-x-4 gap-y-10 md:gap-x-6 lg:grid-cols-4">
              {featured.map((product, index) => (
                <Reveal key={product.id} delay={index * 0.08}>
                  <CatalogCard product={product} />
                </Reveal>
              ))}
            </div>
          )}
        </QueryState>
      </Section>

      <Section id="como-funciona">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
          <Reveal>
            <h2 className="display text-4xl md:text-6xl">Como funciona</h2>
            <p className="mt-5 max-w-sm text-muted-foreground">Do frasco original até a sua porta, com cada etapa visível no portal.</p>
          </Reveal>
          <ol>
            {STEPS.map((step, index) => (
              <Reveal key={step.title} delay={index * 0.05}>
                <li className="grid grid-cols-[3rem_1fr] gap-4 border-t py-7">
                  <span className="tabular text-sm text-primary">{String(index + 1).padStart(2, '0')}</span>
                  <div>
                    <h3 className="display text-2xl">{step.title}</h3>
                    <p className="mt-2 max-w-lg text-muted-foreground">{step.body}</p>
                  </div>
                </li>
              </Reveal>
            ))}
          </ol>
        </div>
      </Section>

      <Section id="sobre">
        <div className="grid items-center gap-12 lg:grid-cols-2">
          <Reveal>
            <img src={aboutImage} alt="Frascos de perfume" loading="lazy" className="aspect-[5/4] w-full object-cover" />
          </Reveal>
          <Reveal delay={0.1}>
            <h2 className="display text-4xl md:text-6xl">Sobre a Alta Decants</h2>
            <p className="mt-6 text-lg text-muted-foreground">
              A Alta Decants nasceu para aproximar as pessoas de perfumes árabes, designer e de nicho, sem exigir a compra de um frasco inteiro para conhecer uma fragrância.
            </p>
            <p className="mt-4 text-muted-foreground">
              Fracionamos cada perfume a partir do frasco original, guardamos o seu estoque e organizamos os envios a partir de {settings.text('company.city', 'Foz do Iguaçu – PR')}. Você escolhe o momento de receber.
            </p>
            {instagram && (
              <Button asChild variant="link" className="mt-4 px-0">
                <a href={instagram} target="_blank" rel="noreferrer">
                  Conheça nosso Instagram <ArrowRight className="size-4" />
                </a>
              </Button>
            )}
          </Reveal>
        </div>
      </Section>

      <Section id="beneficios">
        <div className="grid gap-px bg-border md:grid-cols-2 lg:grid-cols-4">
          {BENEFITS.map((benefit, index) => (
            <Reveal key={benefit.title} delay={index * 0.06} className="bg-background p-7">
              <h3 className="display text-2xl text-gold-light">{benefit.title}</h3>
              <p className="mt-3 text-sm text-muted-foreground">{benefit.body}</p>
            </Reveal>
          ))}
        </div>
      </Section>

      <Section id="faq">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <Reveal>
            <h2 className="display text-4xl md:text-6xl">Dúvidas frequentes</h2>
          </Reveal>
          <Accordion type="single" collapsible className="w-full">
            {FAQ.map((item) => (
              <AccordionItem key={item.q} value={item.q}>
                <AccordionTrigger className="text-left text-base">{item.q}</AccordionTrigger>
                <AccordionContent className="text-muted-foreground">{item.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </Section>

      <Section id="contato">
        <Reveal className="flex flex-col items-start justify-between gap-8 md:flex-row md:items-end">
          <div>
            <h2 className="display text-4xl md:text-6xl">
              Qual perfume <span className="text-primary">você quer conhecer?</span>
            </h2>
            <p className="mt-5 max-w-lg text-muted-foreground">
              Fale com a nossa equipe{settings.text('company.email') ? ` pelo WhatsApp ou pelo e-mail ${settings.text('company.email')}` : ' pelo WhatsApp'}.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            {whatsapp ? (
              <Button asChild size="lg">
                <a href={whatsapp} target="_blank" rel="noreferrer">
                  <MessageCircle className="size-4" /> Chamar no WhatsApp
                </a>
              </Button>
            ) : (
              instagram && (
                <Button asChild size="lg">
                  <a href={instagram} target="_blank" rel="noreferrer">
                    Falar pelo Instagram
                  </a>
                </Button>
              )
            )}
            <Button asChild size="lg" variant="outline">
              <Link to="/criar-conta">Criar minha conta</Link>
            </Button>
          </div>
        </Reveal>
      </Section>
    </>
  );
}
