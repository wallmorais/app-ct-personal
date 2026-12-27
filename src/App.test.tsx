// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AppData } from './types';
import { buildAluno, buildEmptyData } from './lib/testFixtures';

const USER_ID = 'user-1';
const STORAGE_KEY = 'pt-control:data';
const OFFLINE_KEY = 'pt-control:offline-edits';

const repo = vi.hoisted(() => ({
  fetchAppData: vi.fn(),
  persistAppData: vi.fn(),
  fetchProfile: vi.fn(),
  fetchDataVersion: vi.fn(),
}));

vi.mock('./lib/supabaseRepo', () => repo);

vi.mock('./lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: () =>
        Promise.resolve({ data: { session: { user: { id: 'user-1', email: 'a@b.c' }, access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signOut: () => Promise.resolve(),
    },
  },
}));

// View enxuta: mostra quantos alunos o App tem em memória e permite uma edição.
vi.mock('./components/AgendaView', () => ({
  default: ({ data, onUpdateRegistro }: { data: AppData; onUpdateRegistro: (...args: unknown[]) => void }) => (
    <div>
      <span data-testid="alunos">{data.alunos.map((a) => a.nome).join(',')}</span>
      <span data-testid="registros">{data.registros.length}</span>
      <button onClick={() => onUpdateRegistro('aluno-x', 'slot-x', '2026-11-16', '07:00', 'presente')}>editar</button>
    </div>
  ),
}));

import App from './App';

const local = () => buildEmptyData({ alunos: [buildAluno({ nome: 'Local' })] });
const remote = () => buildEmptyData({ alunos: [buildAluno({ nome: 'Servidor' })] });

/** Espera além do debounce de 500 ms da persistência. */
const passDebounce = () => act(() => new Promise<void>((r) => setTimeout(r, 700)));

async function renderApp() {
  render(<App />);
  await screen.findByTestId('alunos');
}

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as typeof window.matchMedia;
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  repo.fetchProfile.mockResolvedValue(null);
  repo.persistAppData.mockResolvedValue(undefined);
  repo.fetchDataVersion.mockResolvedValue(null); // banco sem a migração 010
  localStorage.setItem(STORAGE_KEY, JSON.stringify(local()));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('App — leitura inicial do Supabase', () => {
  it('leitura ok → usa os dados do servidor', async () => {
    repo.fetchAppData.mockResolvedValue(remote());
    await renderApp();

    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));
    expect(screen.queryByText(/alterações ficam só neste aparelho/)).toBeNull();
  });

  it('leitura falha → mantém cache local e NÃO grava no servidor', async () => {
    repo.fetchAppData.mockRejectedValue(new Error('Failed to fetch'));
    await renderApp();

    await screen.findByText(/alterações ficam só neste aparelho/);
    expect(screen.getByTestId('alunos').textContent).toBe('Local');

    await passDebounce();
    expect(repo.persistAppData).not.toHaveBeenCalled();
  });

  it('leitura falha + edição offline → continua sem gravar no servidor e marca alterações offline', async () => {
    repo.fetchAppData.mockRejectedValue(new Error('Failed to fetch'));
    await renderApp();
    await screen.findByText(/alterações ficam só neste aparelho/);

    fireEvent.click(screen.getByText('editar'));
    await waitFor(() => expect(screen.getByTestId('registros').textContent).toBe('1'));

    await passDebounce();
    expect(repo.persistAppData).not.toHaveBeenCalled();
    expect(localStorage.getItem(OFFLINE_KEY)).toBe(USER_ID);
    // A edição fica preservada no cache local.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).registros).toHaveLength(1);
  });

  it('falha, sem edição, nova tentativa ok → usa o servidor sem perguntar', async () => {
    repo.fetchAppData.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(remote());
    await renderApp();
    await screen.findByText(/alterações ficam só neste aparelho/);

    fireEvent.click(screen.getByText('Tentar de novo'));

    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));
    expect(screen.queryByText('Qual versão dos dados manter?')).toBeNull();
  });

  it('nova tentativa automática quando a rede volta (evento online)', async () => {
    repo.fetchAppData.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(remote());
    await renderApp();
    await screen.findByText(/alterações ficam só neste aparelho/);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));
  });

  it('falha, edição offline, nova tentativa ok → pergunta; nada é gravado antes da escolha', async () => {
    repo.fetchAppData.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(remote());
    await renderApp();
    await screen.findByText(/alterações ficam só neste aparelho/);
    fireEvent.click(screen.getByText('editar'));
    fireEvent.click(screen.getByText('Tentar de novo'));

    await screen.findByText('Qual versão dos dados manter?');
    expect(screen.getByTestId('alunos').textContent).toBe('Local');

    await passDebounce();
    expect(repo.persistAppData).not.toHaveBeenCalled();
  });

  it('conflito → "Manter as deste aparelho" envia o estado local', async () => {
    repo.fetchAppData.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(remote());
    await renderApp();
    await screen.findByText(/alterações ficam só neste aparelho/);
    fireEvent.click(screen.getByText('editar'));
    fireEvent.click(screen.getByText('Tentar de novo'));
    await screen.findByText('Qual versão dos dados manter?');

    fireEvent.click(screen.getByText('Manter as deste aparelho'));

    await waitFor(() => expect(repo.persistAppData).toHaveBeenCalledTimes(1));
    const enviado = repo.persistAppData.mock.calls[0][1] as AppData;
    expect(enviado.alunos.map((a) => a.nome)).toEqual(['Local']);
    expect(enviado.registros).toHaveLength(1);
    expect(screen.queryByText('Qual versão dos dados manter?')).toBeNull();
    expect(localStorage.getItem(OFFLINE_KEY)).toBeNull();
  });

  it('conflito → "Usar as do servidor" descarta o local e nunca o envia', async () => {
    repo.fetchAppData.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValue(remote());
    await renderApp();
    await screen.findByText(/alterações ficam só neste aparelho/);
    fireEvent.click(screen.getByText('editar'));
    fireEvent.click(screen.getByText('Tentar de novo'));
    await screen.findByText('Qual versão dos dados manter?');

    fireEvent.click(screen.getByText('Usar as do servidor'));

    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));
    await passDebounce();
    for (const call of repo.persistAppData.mock.calls) {
      expect((call[1] as AppData).alunos.map((a) => a.nome)).toEqual(['Servidor']);
    }
    expect(localStorage.getItem(OFFLINE_KEY)).toBeNull();
  });

  it('alterações offline de uma sessão anterior (app fechado e reaberto) → pergunta mesmo com leitura ok', async () => {
    localStorage.setItem(OFFLINE_KEY, USER_ID);
    repo.fetchAppData.mockResolvedValue(remote());
    await renderApp();

    await screen.findByText('Qual versão dos dados manter?');
    expect(screen.getByTestId('alunos').textContent).toBe('Local');
  });

  it('marca de alterações offline de OUTRO usuário é ignorada', async () => {
    localStorage.setItem(OFFLINE_KEY, 'outro-usuario');
    repo.fetchAppData.mockResolvedValue(remote());
    await renderApp();

    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));
    expect(screen.queryByText('Qual versão dos dados manter?')).toBeNull();
  });

  it('salvamento normal é silencioso: sem aviso de "Salvando" nem "Salvo", mas fica no registro', async () => {
    repo.fetchAppData.mockResolvedValue(remote());
    await renderApp();
    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));

    fireEvent.click(screen.getByText('editar'));
    expect(screen.queryByText('Salvando…')).toBeNull();

    await waitFor(() => expect(repo.persistAppData).toHaveBeenCalled());
    await passDebounce();
    expect(screen.queryByText('Salvando…')).toBeNull();
    expect(screen.queryByText(/Salvo ✓/)).toBeNull();
    expect(localStorage.getItem('pt-control:sync-log')).toContain('gravacao_ok');
  });

  it('erro ao salvar continua aparecendo na hora, com "Tentar de novo", e vai para o registro', async () => {
    repo.fetchAppData.mockResolvedValue(remote());
    repo.persistAppData.mockRejectedValue({ message: 'timeout', code: '57014' });
    await renderApp();
    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));

    fireEvent.click(screen.getByText('editar'));

    const aviso = await screen.findByRole('alert', {}, { timeout: 2000 });
    expect(aviso.textContent).toContain('Erro ao salvar');
    expect(screen.getByText('Tentar de novo')).toBeTruthy();
    expect(localStorage.getItem('pt-control:sync-log')).toContain('gravacao_falhou');
    expect(localStorage.getItem('pt-control:sync-log')).toContain('57014 timeout');
  });

  it('servidor vazio + dados locais (primeiro acesso) → sobe o local, sem perguntar', async () => {
    repo.fetchAppData.mockResolvedValue(null);
    await renderApp();

    await waitFor(() => expect(repo.persistAppData).toHaveBeenCalled());
    expect((repo.persistAppData.mock.calls[0][1] as AppData).alunos.map((a) => a.nome)).toEqual(['Local']);
    expect(screen.queryByText('Qual versão dos dados manter?')).toBeNull();
  });
});

describe('App — aparelho desatualizado (versão dos dados)', () => {
  const conflito = { code: 'PT409', message: 'Os dados no servidor mudaram' };
  const outro = () => buildEmptyData({ alunos: [buildAluno({ nome: 'OutroAparelho' })] });
  const nomes = () => screen.getByTestId('alunos').textContent;

  async function openSynced(version = 5) {
    repo.fetchDataVersion.mockResolvedValue(version);
    repo.fetchAppData.mockResolvedValue(remote());
    repo.persistAppData.mockResolvedValue(version + 1);
    await renderApp();
    await waitFor(() => expect(nomes()).toBe('Servidor'));
  }

  it('abrir o app não regrava o que acabou de vir do servidor', async () => {
    await openSynced();
    await passDebounce();
    expect(repo.persistAppData).not.toHaveBeenCalled();
  });

  it('cada gravação informa a versão em que se baseou', async () => {
    await openSynced();
    fireEvent.click(screen.getByText('editar'));
    await passDebounce();
    expect(repo.persistAppData.mock.calls[0][2]).toBe(5);
    expect(localStorage.getItem(OFFLINE_KEY)).toBeNull();
  });

  it('gravação recusada pelo servidor → pergunta qual versão manter, sem sobrescrever', async () => {
    await openSynced();
    repo.fetchDataVersion.mockResolvedValue(9);
    repo.fetchAppData.mockResolvedValue(outro());
    repo.persistAppData.mockRejectedValue(conflito);

    fireEvent.click(screen.getByText('editar'));

    await screen.findByText('Qual versão dos dados manter?', {}, { timeout: 2000 });
    await passDebounce();
    expect(repo.persistAppData).toHaveBeenCalledTimes(1);
    expect(nomes()).toBe('Servidor');

    fireEvent.click(screen.getByText('Usar as do servidor'));
    await waitFor(() => expect(nomes()).toBe('OutroAparelho'));
    await passDebounce();
    expect(repo.persistAppData).toHaveBeenCalledTimes(1);
  });

  it('manter as deste aparelho → grava sobre a versão nova', async () => {
    await openSynced();
    repo.fetchDataVersion.mockResolvedValue(9);
    repo.fetchAppData.mockResolvedValue(outro());
    repo.persistAppData.mockRejectedValueOnce(conflito).mockResolvedValue(10);

    fireEvent.click(screen.getByText('editar'));
    fireEvent.click(await screen.findByText('Manter as deste aparelho', {}, { timeout: 2000 }));
    await passDebounce();

    expect(repo.persistAppData).toHaveBeenCalledTimes(2);
    expect(repo.persistAppData.mock.calls[1][2]).toBe(9);
  });

  it('voltar ao app com o servidor mais novo → atualiza sem gravar', async () => {
    await openSynced();
    repo.fetchDataVersion.mockResolvedValue(9);
    repo.fetchAppData.mockResolvedValue(outro());

    act(() => {
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => expect(nomes()).toBe('OutroAparelho'));
    await passDebounce();
    expect(repo.persistAppData).not.toHaveBeenCalled();
  });

  it('reabrir com pendência e servidor inalterado → envia sem perguntar', async () => {
    localStorage.setItem(OFFLINE_KEY, USER_ID);
    localStorage.setItem('pt-control:offline-base', '5');
    repo.fetchDataVersion.mockResolvedValue(5);
    repo.fetchAppData.mockResolvedValue(remote());
    repo.persistAppData.mockResolvedValue(6);
    await renderApp();

    await waitFor(() => expect(repo.persistAppData).toHaveBeenCalled(), { timeout: 2000 });
    expect((repo.persistAppData.mock.calls[0][1] as AppData).alunos[0].nome).toBe('Local');
    expect(screen.queryByText('Qual versão dos dados manter?')).toBeNull();
  });

  it('reabrir com pendência e servidor alterado → pergunta', async () => {
    localStorage.setItem(OFFLINE_KEY, USER_ID);
    localStorage.setItem('pt-control:offline-base', '5');
    repo.fetchDataVersion.mockResolvedValue(9);
    repo.fetchAppData.mockResolvedValue(remote());
    await renderApp();

    await screen.findByText('Qual versão dos dados manter?');
    expect(repo.persistAppData).not.toHaveBeenCalled();
  });

  it('app aberto antes da migração e depois recusado (PT426) → pergunta, sem perder a edição', async () => {
    repo.fetchDataVersion.mockResolvedValue(null);
    repo.fetchAppData.mockResolvedValue(remote());
    await renderApp();
    await waitFor(() => expect(nomes()).toBe('Servidor'));

    repo.fetchDataVersion.mockResolvedValue(3);
    repo.fetchAppData.mockResolvedValue(outro());
    repo.persistAppData.mockRejectedValue({ code: 'PT426' });
    fireEvent.click(screen.getByText('editar'));

    await screen.findByText('Qual versão dos dados manter?', {}, { timeout: 2000 });
    expect(screen.getByTestId('registros').textContent).toBe('1');
  });

  it('servidor esvaziado em outro aparelho → não ressuscita o cache antigo', async () => {
    repo.fetchDataVersion.mockResolvedValue(7);
    repo.fetchAppData.mockResolvedValue(null);
    await renderApp();

    await waitFor(() => expect(nomes()).toBe(''));
    await passDebounce();
    expect(repo.persistAppData).not.toHaveBeenCalled();
  });

  it('primeira leitura com versão guarda o cache local que difere do servidor, uma vez só', async () => {
    await openSynced();
    const backups = () => JSON.parse(localStorage.getItem('pt-control:app-backups') ?? '[]') as { name: string; data: AppData }[];
    const guardados = backups().filter((b) => b.name.startsWith('antes_da_atualizacao_'));
    expect(guardados).toHaveLength(1);
    expect(guardados[0].data.alunos[0].nome).toBe('Local');
  });

  it.each(['Usar as do servidor', 'Manter as deste aparelho'])('"%s" mantém cópia das duas versões', async (escolha) => {
    await openSynced();
    repo.fetchDataVersion.mockResolvedValue(9);
    repo.fetchAppData.mockResolvedValue(outro());
    repo.persistAppData.mockRejectedValueOnce(conflito).mockResolvedValue(10);
    fireEvent.click(screen.getByText('editar'));
    fireEvent.click(await screen.findByText(escolha, {}, { timeout: 2000 }));

    const [copia] = JSON.parse(localStorage.getItem('pt-control:conflict-copies')!);
    expect(copia.userId).toBe(USER_ID);
    expect(copia.local.registros).toHaveLength(1);
    expect(copia.server.alunos[0].nome).toBe('OutroAparelho');
  });

  it('sem espaço para as cópias → só permite escolher depois de baixar', async () => {
    await openSynced();
    repo.fetchDataVersion.mockResolvedValue(9);
    repo.fetchAppData.mockResolvedValue(outro());
    repo.persistAppData.mockRejectedValue(conflito);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === 'pt-control:conflict-copies') throw new Error('QuotaExceededError');
      original.call(this, k, v);
    });
    fireEvent.click(screen.getByText('editar'));

    const botao = (await screen.findByText('Usar as do servidor', {}, { timeout: 2000 })) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    fireEvent.click(screen.getByText('Baixar as duas cópias'));
    expect(botao.disabled).toBe(false);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
  });
});

describe('App — aparelho sem espaço para o cache local', () => {
  const lotar = () => {
    const original = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === STORAGE_KEY || k.startsWith('pt-control:app-backups') || k === 'pt-control:backup-meta') {
        throw new Error('QuotaExceededError');
      }
      original.call(this, k, v);
    });
  };

  it('não trava: avisa, continua gravando no servidor e não deixa marca de pendência', async () => {
    repo.fetchDataVersion.mockResolvedValue(5);
    repo.fetchAppData.mockResolvedValue(remote());
    repo.persistAppData.mockRejectedValue(new Error('Failed to fetch'));
    lotar();
    await renderApp();
    await waitFor(() => expect(screen.getByTestId('alunos').textContent).toBe('Servidor'));

    fireEvent.click(screen.getByText('editar'));
    await passDebounce();

    expect(screen.getByText(/Sem espaço neste aparelho/)).toBeTruthy();
    expect(repo.persistAppData).toHaveBeenCalled();
    // Uma marca aqui faria o cache antigo subir na próxima abertura.
    expect(localStorage.getItem(OFFLINE_KEY)).toBeNull();
    expect(screen.getByTestId('registros').textContent).toBe('1');
  });
});
