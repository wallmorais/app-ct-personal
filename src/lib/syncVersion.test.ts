import { describe, expect, it } from 'vitest';
import { sameData } from './syncVersion';
import { buildAluno, buildEmptyData } from './testFixtures';

describe('sameData', () => {
  const ana = buildAluno({ nome: 'Ana' });
  const bia = buildAluno({ nome: 'Bia' });

  it('ignora ordem das linhas e campos vazios', () => {
    const a = buildEmptyData({ alunos: [ana, bia] });
    const b = buildEmptyData({ alunos: [{ ...bia, objetivo: undefined }, ana] });
    expect(sameData(a, b)).toBe(true);
  });

  it('percebe mudança de conteúdo', () => {
    const a = buildEmptyData({ alunos: [ana] });
    const b = buildEmptyData({ alunos: [{ ...ana, valorAula: ana.valorAula + 1 }] });
    expect(sameData(a, b)).toBe(false);
  });
});
