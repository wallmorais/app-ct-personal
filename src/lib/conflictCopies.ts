import type { AppData } from '../types';

/**
 * Cópias das duas versões de um conflito de sincronização, guardadas ANTES de o
 * usuário escolher uma delas. Ficam numa lista própria: os backups automáticos
 * e os de importação nunca as removem. Só um novo conflito além do limite (ou o
 * próprio usuário) apaga uma cópia.
 */
export interface ConflictCopy {
  id: string;
  userId: string;
  createdAt: string; // ISO
  local: AppData;
  server: AppData;
}

const KEY = 'pt-control:conflict-copies';
/**
 * Conflitos guardados por conta. Só o último: cada um ocupa o dobro do cache
 * local, e o navegador oferece poucos MB.
 */
export const MAX_CONFLICT_COPIES = 1;

function readAll(): ConflictCopy[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as ConflictCopy[]) : [];
  } catch {
    return [];
  }
}

/** Da mais recente para a mais antiga. */
export function listConflictCopies(userId: string): ConflictCopy[] {
  return readAll().filter((c) => c.userId === userId);
}

/**
 * Guarda as duas versões. Devolve false se o aparelho não conseguiu gravar —
 * quem chama NÃO pode então descartar nenhuma delas sem outra cópia.
 */
export function saveConflictCopy(userId: string, local: AppData, server: AppData, now: Date = new Date()): boolean {
  const mine = listConflictCopies(userId);
  // Reabrir o app com a pergunta pendente não deve duplicar (nem empurrar para fora) cópias.
  const same = (c: ConflictCopy) =>
    JSON.stringify(c.local) === JSON.stringify(local) && JSON.stringify(c.server) === JSON.stringify(server);
  if (mine.some(same)) return true;

  const entry: ConflictCopy = { id: `${now.toISOString()}-${mine.length}`, userId, createdAt: now.toISOString(), local, server };
  const others = readAll().filter((c) => c.userId !== userId);
  try {
    localStorage.setItem(KEY, JSON.stringify([entry, ...mine].slice(0, MAX_CONFLICT_COPIES).concat(others)));
    return true;
  } catch {
    return false;
  }
}

export function deleteConflictCopy(id: string): void {
  localStorage.setItem(KEY, JSON.stringify(readAll().filter((c) => c.id !== id)));
}

/** Nome de arquivo para baixar um dos lados da cópia. */
export function conflictFileName(copy: ConflictCopy, side: 'local' | 'server'): string {
  const stamp = copy.createdAt.slice(0, 19).replace('T', '_').replace(/:/g, '-');
  return `conflito_${side === 'local' ? 'deste_aparelho' : 'do_servidor'}_${stamp}.json`;
}
