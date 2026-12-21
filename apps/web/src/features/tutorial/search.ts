import { plain } from '@/lib/utils';
import type { TutorialTopic } from './content';

/** Palavras de ligação não ajudam a achar o assunto: "como gerar a etiqueta" vira "gerar etiqueta". */
const IGNORED = new Set(['a', 'o', 'as', 'os', 'e', 'de', 'da', 'do', 'das', 'dos', 'em', 'no', 'na', 'um', 'uma', 'para', 'pra', 'como', 'que', 'com', 'por']);

/** Assuntos com todas as palavras digitadas, sem diferenciar acento. Título conta mais que palavra-chave, e ela, mais que o texto. */
export function searchTopics(topics: TutorialTopic[], term: string): TutorialTopic[] {
  const typed = plain(term).split(/\s+/).filter(Boolean);
  const useful = typed.filter((word) => !IGNORED.has(word));
  const words = useful.length ? useful : typed;
  if (!words.length) return topics;

  return topics
    .map((topic) => {
      const title = plain(topic.title);
      const hints = plain(`${topic.keywords ?? ''} ${topic.summary} ${topic.section}`);
      const body = plain([...topic.steps, ...(topic.fields ?? []).flatMap((f) => [f.name, f.text]), ...(topic.notes ?? [])].join(' ').replaceAll('**', ''));
      let score = 0;
      for (const word of words) {
        if (title.includes(word)) score += 10;
        else if (hints.includes(word)) score += 4;
        else if (body.includes(word)) score += 1;
        else return { topic, score: 0 };
      }
      return { topic, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.topic);
}
