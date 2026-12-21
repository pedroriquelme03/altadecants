import { ArrowLeft, ArrowRight, ChevronRight, Search } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, NativeSelect, PageHeader, Panel, SoftBadge } from '@/components/common';
import { DataTablePagination, usePagination } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { topicsFor, type TutorialAudience, type TutorialTopic } from '@/features/tutorial/content';
import { searchTopics } from '@/features/tutorial/search';

/** Texto do tutorial: **negrito** marca nomes que aparecem na tela. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split('**').map((part, i) =>
        i % 2 ? (
          <strong key={i} className="font-semibold text-foreground">
            {part}
          </strong>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function TutorialPage({ audience }: { audience: TutorialAudience }) {
  const [params, setParams] = useSearchParams();
  const topics = useMemo(() => topicsFor(audience), [audience]);
  const topicId = params.get('assunto');
  const index = topicId ? topics.findIndex((t) => t.id === topicId) : -1;
  const topic = topics[index];

  // Assunto aberto ou fechado: a leitura recomeça do alto da página.
  const topRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) firstRender.current = false;
    else topRef.current?.scrollIntoView({ block: 'start' });
  }, [topicId]);

  const linkTo = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('assunto', id);
    else next.delete('assunto');
    return `?${next}`;
  };

  return (
    <div ref={topRef} className="scroll-mt-24">
      <PageHeader eyebrow="Treinamento da equipe" title="Tutorial" description="O passo a passo de cada função do sistema. Procure um assunto ou siga na ordem." />
      <SearchBar
        value={params.get('busca') ?? ''}
        onChange={(value) =>
          setParams(
            (current) => {
              const next = new URLSearchParams(current);
              if (value) next.set('busca', value);
              else next.delete('busca');
              // Quem digita dentro de um assunto quer ver os resultados.
              next.delete('assunto');
              next.delete('pagina');
              return next;
            },
            { replace: true },
          )
        }
      />
      {topic ? (
        <TopicView topic={topic} audience={audience} position={index + 1} total={topics.length} previous={topics[index - 1]} next={topics[index + 1]} linkTo={linkTo} />
      ) : (
        <TopicList topics={topics} linkTo={linkTo} />
      )}
    </div>
  );
}

function SearchBar({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative mb-6" role="search">
      <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="O que você quer aprender? Ex.: etiqueta, senha, cancelar"
        aria-label="Procurar no tutorial"
        className="h-12 bg-card pl-12 text-base"
      />
    </div>
  );
}

function TopicList({ topics, linkTo }: { topics: TutorialTopic[]; linkTo: (id: string | null) => string }) {
  const [params, setParams] = useSearchParams();
  const term = params.get('busca') ?? '';
  const section = params.get('area') ?? '';
  const sections = useMemo(() => [...new Set(topics.map((t) => t.section))], [topics]);
  const found = useMemo(() => searchTopics(section ? topics.filter((t) => t.section === section) : topics, term), [topics, section, term]);
  const pagination = usePagination({ defaultPageSize: 10, resetKey: [term, section] });
  const rows = found.slice(pagination.from, pagination.to + 1);

  const setSection = (value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set('area', value);
        else next.delete('area');
        return next;
      },
      { replace: true },
    );

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <NativeSelect className="sm:w-64" value={section} onChange={(e) => setSection(e.target.value)} aria-label="Filtrar por área">
          <option value="">Todas as áreas</option>
          {sections.map((name) => (
            <option key={name} value={name}>
              {name} ({topics.filter((t) => t.section === name).length})
            </option>
          ))}
        </NativeSelect>
        <p className="tabular text-sm text-muted-foreground" aria-live="polite">
          {found.length === 1 ? '1 assunto' : `${found.length} assuntos`}
        </p>
      </div>
      {rows.length === 0 ? (
        <EmptyState
          title="Nenhum assunto encontrado"
          description="Tente uma palavra só, como o nome do botão ou da tela."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="?">Ver todos os assuntos</Link>
            </Button>
          }
        />
      ) : (
        <>
          <ul className="divide-y border bg-card">
            {rows.map((topic) => (
              <li key={topic.id}>
                <Link to={linkTo(topic.id)} className="flex items-center gap-4 px-5 py-4 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <span className="tabular w-7 shrink-0 text-sm text-muted-foreground">{topics.indexOf(topic) + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{topic.title}</span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">{topic.summary}</span>
                    {!section && <span className="mt-1.5 block text-xs text-muted-foreground sm:hidden">{topic.section}</span>}
                  </span>
                  {!section && (
                    <span className="hidden shrink-0 sm:block">
                      <SoftBadge>{topic.section}</SoftBadge>
                    </span>
                  )}
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <DataTablePagination pagination={pagination} total={found.length} itemLabel="assuntos" />
        </>
      )}
    </>
  );
}

interface TopicViewProps {
  topic: TutorialTopic;
  audience: TutorialAudience;
  position: number;
  total: number;
  previous?: TutorialTopic;
  next?: TutorialTopic;
  linkTo: (id: string | null) => string;
}

function TopicView({ topic, audience, position, total, previous, next, linkTo }: TopicViewProps) {
  const href = topic.to?.[audience];
  return (
    <article>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" asChild className="-ml-3">
          <Link to={linkTo(null)}>
            <ArrowLeft className="size-4" /> Todos os assuntos
          </Link>
        </Button>
        <p className="tabular text-sm text-muted-foreground">
          Assunto {position} de {total}
        </p>
      </div>
      <Panel className="p-5 md:p-8">
        <p className="eyebrow mb-2">{topic.section}</p>
        <h2 className="display text-2xl md:text-3xl">{topic.title}</h2>
        <p className="mt-2 max-w-2xl text-muted-foreground">{topic.summary}</p>
        {(topic.where || href) && (
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-y py-3 text-sm">
            {topic.where && (
              <span>
                <span className="text-muted-foreground">Onde fica: </span>
                <span className="font-medium">{topic.where}</span>
              </span>
            )}
            {href && (
              <Button size="sm" variant="outline" asChild>
                <Link to={href}>Abrir a tela</Link>
              </Button>
            )}
          </div>
        )}
        <h3 className="mt-7 mb-4 font-semibold">Passo a passo</h3>
        <ol className="max-w-3xl space-y-4">
          {topic.steps.map((step, i) => (
            <li key={step} className="flex gap-4">
              <span className="tabular flex size-7 shrink-0 items-center justify-center border text-sm text-primary">{i + 1}</span>
              <p className="min-w-0 pt-0.5">
                <Rich text={step} />
              </p>
            </li>
          ))}
        </ol>
        {topic.fields && (
          <>
            <h3 className="mt-8 mb-3 font-semibold">O que significa cada item</h3>
            <dl className="max-w-3xl divide-y border-y text-sm">
              {topic.fields.map((field) => (
                <div key={field.name} className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr] sm:gap-4">
                  <dt className="font-medium">{field.name}</dt>
                  <dd className="text-muted-foreground">
                    <Rich text={field.text} />
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {topic.notes && (
          <div className="mt-8 max-w-3xl border bg-muted/40 p-5">
            <h3 className="mb-3 font-semibold">Atenção</h3>
            <ul className="list-disc space-y-2 pl-5 text-sm">
              {topic.notes.map((note) => (
                <li key={note}>
                  <Rich text={note} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
      <nav className="mt-4 grid gap-3 sm:grid-cols-2" aria-label="Navegar entre os assuntos">
        {previous ? (
          <Link to={linkTo(previous.id)} className="flex items-center gap-3 border bg-card p-4 outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <ArrowLeft className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0">
              <span className="block text-xs text-muted-foreground">Anterior</span>
              <span className="block text-sm font-medium">{previous.title}</span>
            </span>
          </Link>
        ) : (
          <span className="hidden sm:block" />
        )}
        {next && (
          <Link to={linkTo(next.id)} className="flex items-center justify-end gap-3 border bg-card p-4 text-right outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <span className="min-w-0">
              <span className="block text-xs text-muted-foreground">Próximo</span>
              <span className="block text-sm font-medium">{next.title}</span>
            </span>
            <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        )}
      </nav>
    </article>
  );
}
