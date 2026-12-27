import type { AppData } from '../types';
import { fetchAppData, fetchDataVersion } from './supabaseRepo';

/** Códigos das RPCs de gravação (supabase/migrations/010_data_version.sql). */
export const CONFLICT_CODE = 'PT409';
/** Caminho antigo recusado: a conta já usa gravação com controle de versão. */
export const OUTDATED_CODE = 'PT426';

export interface ServerSnapshot {
  /** null quando o servidor não tem dados deste usuário. */
  remote: AppData | null;
  /** null quando o banco ainda não tem a migração 010 (sem controle de versão). */
  version: number | null;
}

/**
 * Lê os dados junto com a versão a que pertencem. A versão é conferida antes e
 * depois: se outra gravação acontecer no meio, as tabelas podem vir misturadas,
 * então a leitura é refeita.
 */
export async function readServer(userId: string): Promise<ServerSnapshot> {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const version = await fetchDataVersion(userId);
    const remote = await fetchAppData(userId);
    if (version === null || (await fetchDataVersion(userId)) === version) return { remote, version };
  }
  throw new Error('Os dados mudaram durante a leitura');
}

/**
 * Compara o conteúdo de dois conjuntos de dados, ignorando diferenças que vêm só
 * da ida e volta ao banco (ordem das linhas, campo ausente x vazio, formato de
 * data e hora). Na dúvida responde "diferente", o que apenas leva a perguntar.
 */
export function sameData(a: AppData, b: AppData): boolean {
  return canonical(a) === canonical(b);
}

function canonical(data: AppData): string {
  const { config, ...colecoes } = data;
  const listas = Object.entries(colecoes).map(([nome, itens]) => [
    nome,
    ((itens ?? []) as unknown[]).map((item) => stable(item)).sort(),
  ]);
  return stable({
    ...Object.fromEntries(listas),
    config: {
      notificationTime: config.notificationTime,
      nomeProfissional: config.nomeProfissional,
      registroProfissional: config.registroProfissional,
    },
  });
}

function stable(value: unknown, key?: string): string {
  if (key === 'createdAt' && typeof value === 'string') return String(Date.parse(value));
  if (Array.isArray(value)) return `[${value.map((v) => stable(v)).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const campos = Object.entries(value)
      .filter(([, v]) => v !== undefined && v !== null && v !== false && v !== '')
      .sort(([x], [y]) => (x < y ? -1 : 1))
      .map(([k, v]) => `${k}:${stable(v, k)}`);
    return `{${campos.join(',')}}`;
  }
  return JSON.stringify(value);
}
