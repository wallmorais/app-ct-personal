import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildEmptyData } from './testFixtures';

// Cliente supabase-js REAL; só o HTTP é simulado, no formato do PostgREST.
const http = vi.hoisted(() => ({ fetch: vi.fn() }));

vi.mock('./supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {
    isSupabaseConfigured: true,
    supabase: createClient('https://teste.supabase.co', 'anon', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (...args: Parameters<typeof fetch>) => http.fetch(...args) },
    }),
  };
});

import { fetchDataVersion, persistAppData } from './supabaseRepo';
import { CONFLICT_CODE, OUTDATED_CODE } from './syncVersion';

const resposta = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('contrato das RPCs de gravação', () => {
  const silenciar = () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  };

  it.each([
    [409, CONFLICT_CODE],
    [426, OUTDATED_CODE],
  ])('HTTP %i chega ao app com o código %s', async (status, code) => {
    silenciar();
    http.fetch.mockResolvedValue(resposta(status, { code, message: 'recusado', details: null, hint: null }));
    await expect(persistAppData('u', buildEmptyData(), 4)).rejects.toMatchObject({ code });
  });

  it('com versão, chama persist_app_data_checked e devolve a nova versão', async () => {
    silenciar();
    http.fetch.mockResolvedValue(resposta(200, 5));
    await expect(persistAppData('u', buildEmptyData(), 4)).resolves.toBe(5);
    const [url, init] = http.fetch.mock.calls[0];
    expect(String(url)).toContain('/rpc/persist_app_data_checked');
    expect(JSON.parse(init.body).expected_version).toBe(4);
  });

  it('função removida do banco → erro, sem cair sozinho no caminho sem controle', async () => {
    silenciar();
    http.fetch.mockResolvedValue(resposta(404, { code: 'PGRST202', message: 'not found' }));
    await expect(persistAppData('u', buildEmptyData(), 4)).rejects.toMatchObject({ code: 'PGRST202' });
    expect(http.fetch).toHaveBeenCalledTimes(1);
  });

  it('banco sem a tabela de versão → null', async () => {
    http.fetch.mockResolvedValue(resposta(404, { code: 'PGRST205', message: 'not found' }));
    await expect(fetchDataVersion('u')).resolves.toBeNull();
  });
});
