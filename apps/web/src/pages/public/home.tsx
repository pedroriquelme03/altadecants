import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Check, MessageCircle } from 'lucide-react';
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
    title: 'Crie sua conta',
    body: 'Cadastro gratuito em poucos minutos. Conferimos seus dados e liberamos o acesso ao portal e ao catálogo.',
  },
  {
    title: 'Escolha seus perfumes',
    body: 'Consulte o catálogo e fale com a nossa equipe pelo WhatsApp. A compra é feita direto com a Alta Decants.',
  },
  {
    title: 'Decantamos e guardamos',
    body: 'Cada perfume é fracionado do frasco original e fica no seu estoque pessoal, até você decidir receber.',
  },
  {
    title: 'Você pede o envio',
    body: 'Junte vários decants numa só caixa. Pagamos 30% do frete, você paga 70% por Pix ou cartão e acompanha o rastreio.',
  },
];

const PERKS = ['Cadastro gratuito', 'Acesso ao catálogo completo', '30% do frete por nossa conta'];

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

function SignupCta({ label = 'Criar minha conta grátis', className }: { label?: string; className?: string }) {
  return (
    <Button asChild size="lg" className={className}>
      <Link to="/criar-conta">
        {label} <ArrowRight className="size-4" />
      </Link>
    </Button>
  );
}

export default function HomePage() {
  const settings = useSettings();
  const products = usePublishedProducts();
  const reduce = useReducedMotion();
  const whatsapp = whatsappLink(settings.text('company.whatsapp'), 'Olá! Vim pelo site da Alta Decants.');
  const heroImage = settings.text('home.hero_image', HERO_FALLBACK);
  const aboutImage = settings.text('home.about_image', ABOUT_FALLBACK);

  const featured = products.data ? [...products.data.filter((p) => p.is_featured), ...products.data.filter((p) => !p.is_featured)].slice(0, 4) : [];

  return (
    <>
      <section className="relative isolate overflow-hidden">
        <div className="mx-auto grid min-h-[calc(100svh-4rem)] max-w-7xl items-center gap-10 px-4 py-12 md:px-8 lg:grid-cols-[1.15fr_1fr] lg:py-0">
          <div className="relative z-10">
            <motion.p className="eyebrow mb-6" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8 }}>
              Decants árabes, designer e nicho
            </motion.p>
            <h1 className="display text-[clamp(3rem,8vw,7rem)]">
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
                Crie sua conta grátis e tenha acesso ao nosso catálogo de grandes fragrâncias em volumes fracionados. Mais de 3.000 decants vendidos.
              </p>
              <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4">
                <SignupCta />
                <Link to="/entrar" className="text-sm text-muted-foreground transition-colors hover:text-foreground">
                  Já tenho conta · <span className="text-primary">Entrar</span>
                </Link>
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
                {PERKS.map((perk) => (
                  <li key={perk} className="inline-flex items-center gap-2">
                    <Check className="size-4 text-primary" /> {perk}
                  </li>
                ))}
              </ul>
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

      <Section id="como-funciona">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
          <Reveal>
            <h2 className="display text-4xl md:text-6xl">Como funciona</h2>
            <p className="mt-5 max-w-sm text-muted-foreground">Do frasco original até a sua porta, com cada etapa visível no portal.</p>
            <SignupCta label="Começar agora" className="mt-8" />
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

      <Section id="catalogo">
        <Reveal className="mb-12 max-w-2xl">
          <h2 className="display text-4xl md:text-6xl">Um pouco do catálogo</h2>
          <p className="mt-5 text-muted-foreground">Uma amostra das fragrâncias disponíveis. Cadastre-se para ver o catálogo completo, volumes e disponibilidade.</p>
        </Reveal>
        <QueryState
          query={products}
          rows={2}
          empty={<p className="border border-dashed py-12 text-center text-muted-foreground">O catálogo está sendo preparado. Crie sua conta para ser avisado das novidades.</p>}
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
        <Reveal className="mt-12 flex justify-center">
          <SignupCta label="Quero ver o catálogo completo" />
        </Reveal>
      </Section>

      <Section id="beneficios">
        <div className="grid items-center gap-12 lg:grid-cols-2">
          <Reveal>
            <img src={aboutImage} alt="Frascos de perfume" loading="lazy" className="aspect-[5/4] w-full object-cover" />
          </Reveal>
          <Reveal delay={0.1}>
            <h2 className="display text-4xl md:text-6xl">Por que decants?</h2>
            <p className="mt-6 text-lg text-muted-foreground">
              Conheça perfumes árabes, designer e de nicho sem comprar um frasco inteiro. Fracionamos a partir do original, guardamos o seu estoque e enviamos de{' '}
              {settings.text('company.city', 'Foz do Iguaçu – PR')} quando você quiser.
            </p>
            <dl className="mt-8 grid gap-6 sm:grid-cols-2">
              {BENEFITS.map((benefit) => (
                <div key={benefit.title}>
                  <dt className="display text-xl text-gold-light">{benefit.title}</dt>
                  <dd className="mt-1 text-sm text-muted-foreground">{benefit.body}</dd>
                </div>
              ))}
            </dl>
          </Reveal>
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

      <Section id="cadastro" className="text-center">
        <Reveal className="mx-auto flex max-w-2xl flex-col items-center">
          <h2 className="display text-4xl md:text-6xl">
            Qual perfume <span className="text-primary">você quer conhecer?</span>
          </h2>
          <p className="mt-5 text-muted-foreground">Crie sua conta grátis e descubra o catálogo da Alta Decants.</p>
          <SignupCta className="mt-9" />
          {whatsapp && (
            <a href={whatsapp} target="_blank" rel="noreferrer" className="mt-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
              <MessageCircle className="size-4" /> Prefere conversar antes? Fale no WhatsApp
            </a>
          )}
        </Reveal>
      </Section>
    </>
  );
}
