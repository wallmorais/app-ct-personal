// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_CONFLICT_COPIES, deleteConflictCopy, listConflictCopies, saveConflictCopy } from './conflictCopies';
import { createAutoBackup } from './storage';
import { buildAluno, buildEmptyData } from './testFixtures';

const dados = (nome: string) => buildEmptyData({ alunos: [buildAluno({ id: nome, nome })] });
const dia = (n: number) => new Date(Date.UTC(2026, 0, n));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('cópias de conflito', () => {
  it('guarda os dois lados', () => {
    expect(saveConflictCopy('u', dados('local'), dados('servidor'))).toBe(true);
    const [c] = listConflictCopies('u');
    expect(c.local.alunos[0].nome).toBe('local');
    expect(c.server.alunos[0].nome).toBe('servidor');
  });

  it('backups automáticos não removem as cópias', () => {
    saveConflictCopy('u', dados('local'), dados('servidor'));
    for (let n = 1; n <= 10; n++) createAutoBackup(dados('x'), dia(n));
    expect(listConflictCopies('u')).toHaveLength(1);
  });

  it('o mesmo conflito não duplica', () => {
    const l = dados('local'), s = dados('servidor');
    saveConflictCopy('u', l, s, dia(1));
    saveConflictCopy('u', l, s, dia(2));
    expect(listConflictCopies('u')).toHaveLength(1);
  });

  it('mantém o limite por conta, sem tocar nas de outra', () => {
    saveConflictCopy('outra', dados('a'), dados('b'));
    for (let n = 1; n <= MAX_CONFLICT_COPIES + 2; n++) saveConflictCopy('u', dados(`l${n}`), dados('s'), dia(n));
    expect(listConflictCopies('u')).toHaveLength(MAX_CONFLICT_COPIES);
    expect(listConflictCopies('u')[0].local.alunos[0].nome).toBe(`l${MAX_CONFLICT_COPIES + 2}`);
    expect(listConflictCopies('outra')).toHaveLength(1);
  });

  it('sem espaço → avisa e mantém as cópias anteriores', () => {
    saveConflictCopy('u', dados('antiga'), dados('s'), dia(1));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(saveConflictCopy('u', dados('nova'), dados('s'), dia(2))).toBe(false);
    expect(listConflictCopies('u')).toHaveLength(1);
  });

  it('o usuário pode excluir', () => {
    saveConflictCopy('u', dados('local'), dados('servidor'));
    deleteConflictCopy(listConflictCopies('u')[0].id);
    expect(listConflictCopies('u')).toHaveLength(0);
  });
});
