import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Texto sem acentos e em minúsculas, para comparar. */
export const plain = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Filtro de texto que ignora acentos e maiúsculas; termo vazio aceita tudo. */
export const matchesText = (value: string | null | undefined, term: string) => !term.trim() || plain(value ?? '').includes(plain(term));
