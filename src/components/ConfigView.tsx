import { useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Bell, Download, Upload, BellRing, ShieldCheck, Archive, Trash2, HardDriveDownload, User, LogOut, Sun, Moon, Monitor, Palmtree, Plus, Pencil, Mail, Lock, Loader2, CheckCircle2, MapPin, Phone, UserX } from 'lucide-react';
import { supabase, isSupabaseConfigured, traduzErroAuth } from '../lib/supabase';
import type { AppData, Profile, ProfessorVacation, MotivoAusencia, ProfessorAbsence } from '../types';
import type { ThemePref } from '../lib/theme';
import { fetchProfile, updateProfile } from '../lib/supabaseRepo';
import {
  findOverlappingVacation,
  isProfessorOnVacation,
  previewProfessorAbsence,
  applyProfessorAbsence,
  previewAbsenceCancel,
  cancelProfessorAbsence,
} from '../lib/periods';
import {
  exportData,
  parseBackupPayload,
  listBackups,
  createAutoBackup,
  downloadBackup,
  deleteBackup,
  nextBackupDate,
  createSafetyBackup,
  summarizeData,
  MAX_BACKUPS,
  type BackupEntry,
  type DataSummary,
} from '../lib/storage';
import { listConflictCopies, deleteConflictCopy, conflictFileName, type ConflictCopy } from '../lib/conflictCopies';
import {
  getNotificationPermission,
  requestNotificationPermission,
  sendTestNotification,
  type NotificationPermissionState,
} from '../lib/notifications';
import Toast, { type ToastState } from './Toast';
import ConfirmDialog from './ConfirmDialog';

const MOTIVO_LABELS: Record<MotivoAusencia, string> = {
  doenca: 'Doença',
  compromisso_pessoal: 'Compromisso pessoal',
  imprevisto: 'Imprevisto',
  outro: 'Outro',
};

interface Props {
  data: AppData;
  setData: Dispatch<SetStateAction<AppData>>;
  pendingToday: number;
  onTestNotification: () => void;
  themePref: ThemePref;
  onChangeTheme: (pref: ThemePref) => void;
  profile: Profile | null;
  onProfileChange: (p: Profile | null) => void;
  session: Session | null;
}

const TEMA_OPCOES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Escuro', icon: Moon },
  { value: 'system', label: 'Sistema', icon: Monitor },
];

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR');
}

function formatDate(d: Date): string {
  return d.toLocaleDateString('pt-BR');
}

function formatISODate(iso: string | null): string {
  return iso ? new Date(iso + 'T12:00').toLocaleDateString('pt-BR') : '—';
}

/** Comparação lado a lado entre o arquivo escolhido e os dados atuais do app. */
function ImportSummary({ fileName, arquivo, atual }: { fileName: string; arquivo: DataSummary; atual: DataSummary }) {
  const maisAntigo = !!atual.ultimaAula && (!arquivo.ultimaAula || arquivo.ultimaAula < atual.ultimaAula);
  const linhas: [string, string | number, string | number][] = [
    ['Alunos', arquivo.alunos, atual.alunos],
    ['Aulas registradas', arquivo.registros, atual.registros],
    ['Aula mais recente', formatISODate(arquivo.ultimaAula), formatISODate(atual.ultimaAula)],
  ];
  return (
    <div className="space-y-3">
      <p className="text-xs text-base-muted break-all">
        Arquivo: <span className="font-semibold text-base-fg">{fileName}</span>
      </p>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-base-muted">
            <th scope="col" className="text-left font-medium pb-1.5">
              <span className="sr-only">Informação</span>
            </th>
            <th scope="col" className="text-right font-medium pb-1.5">Neste arquivo</th>
            <th scope="col" className="text-right font-medium pb-1.5 pl-3">No app agora</th>
          </tr>
        </thead>
        <tbody>
          {linhas.map(([rotulo, noArquivo, noApp]) => (
            <tr key={rotulo} className="border-t border-base-border">
              <th scope="row" className="text-left font-normal text-base-muted py-1.5">{rotulo}</th>
              <td className="text-right font-semibold text-base-fg py-1.5">{noArquivo}</td>
              <td className="text-right text-base-fg py-1.5 pl-3">{noApp}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {maisAntigo && (
        <p role="alert" className="text-xs px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200">
          Este arquivo é mais antigo que os dados atuais.{' '}
          {arquivo.ultimaAula
            ? `As aulas registradas depois de ${formatISODate(arquivo.ultimaAula)} serão perdidas.`
            : 'Ele não tem nenhuma aula registrada.'}
        </p>
      )}
      <p className="text-xs text-base-muted">
        Antes da troca, uma cópia dos dados atuais é guardada na lista de backups deste aparelho.
      </p>
    </div>
  );
}

function FeriasSection({ data, setData }: { data: AppData; setData: Props['setData'] }) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [conflito, setConflito] = useState<ProfessorVacation | null>(null);

  const sorted = [...data.feriasProfessor].sort((a, b) => b.dataInicio.localeCompare(a.dataInicio));

  function openNew() {
    setEditingId(null);
    setInicio('');
    setFim('');
    setObs('');
    setErro('');
    setFormOpen(true);
  }

  function openEdit(v: ProfessorVacation) {
    setEditingId(v.id);
    setInicio(v.dataInicio);
    setFim(v.dataFim);
    setObs(v.observacao ?? '');
    setErro('');
    setFormOpen(true);
  }

  function handleSave() {
    if (!inicio || !fim) { setErro('Preencha início e término.'); return; }
    if (fim < inicio) { setErro('Término deve ser após o início.'); return; }
    const overlap = findOverlappingVacation(data.feriasProfessor, inicio, fim, editingId ?? undefined);
    if (overlap) {
      setConflito(overlap);
      return;
    }
    commitSave();
  }

  function commitSave(removeConflictId?: string) {
    setData((prev) => {
      let feriasProfessor = removeConflictId
        ? prev.feriasProfessor.filter((v) => v.id !== removeConflictId)
        : prev.feriasProfessor;

      if (editingId) {
        feriasProfessor = feriasProfessor.map((v) =>
          v.id === editingId ? { ...v, dataInicio: inicio, dataFim: fim, observacao: obs.trim() || undefined } : v,
        );
      } else {
        const newVacation: ProfessorVacation = {
          id: crypto.randomUUID(),
          dataInicio: inicio,
          dataFim: fim,
          observacao: obs.trim() || undefined,
          createdAt: new Date().toISOString(),
        };
        feriasProfessor = [...feriasProfessor, newVacation];
      }
      return { ...prev, feriasProfessor };
    });
    setFormOpen(false);
    setConflito(null);
  }

  function handleDelete(id: string) {
    setData((prev) => ({ ...prev, feriasProfessor: prev.feriasProfessor.filter((v) => v.id !== id) }));
    setConfirmDelete(null);
  }

  function fmtDate(iso: string) {
    return new Date(iso + 'T12:00').toLocaleDateString('pt-BR');
  }

  return (
    <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-electric">
          <Palmtree size={18} />
          <h3 className="text-sm font-semibold">Férias do Professor</h3>
        </div>
        <button onClick={openNew} className="flex items-center gap-1 text-xs font-semibold text-emerald active:opacity-70">
          <Plus size={14} /> Adicionar
        </button>
      </div>
      <p className="text-xs text-base-muted">
        Durante férias, a agenda indica visualmente e aulas não geram faltas nem reposições. O histórico é preservado.
      </p>

      {formOpen && (
        <div className="bg-base-surface border border-base-border rounded-xl p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="ferias-inicio">Início</label>
              <input id="ferias-inicio" type="date" value={inicio} onChange={(e) => { setInicio(e.target.value); setErro(''); }} />
            </div>
            <div>
              <label htmlFor="ferias-fim">Término</label>
              <input id="ferias-fim" type="date" value={fim} min={inicio} onChange={(e) => { setFim(e.target.value); setErro(''); }} />
            </div>
          </div>
          <div>
            <label htmlFor="ferias-obs">Observação (opcional)</label>
            <input id="ferias-obs" type="text" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex: Viagem, descanso..." />
          </div>
          {erro && <p className="text-xs text-red-600 dark:text-red-400">{erro}</p>}
          <div className="flex gap-2">
            <button onClick={() => setFormOpen(false)} className="flex-1 py-2 rounded-xl bg-base-card border border-base-border text-xs font-semibold active:bg-base-hover/5">
              Cancelar
            </button>
            <button onClick={handleSave} className="flex-1 py-2 rounded-xl bg-emerald text-black text-xs font-semibold active:bg-emerald/80">
              Salvar
            </button>
          </div>
        </div>
      )}

      {sorted.length === 0 && !formOpen && (
        <p className="text-xs text-base-muted text-center py-2">Nenhum período de férias cadastrado.</p>
      )}

      {sorted.map((v) => (
        <div key={v.id} className="flex items-center justify-between bg-blue-500/10 border border-blue-500/25 rounded-xl px-3 py-2.5">
          <div>
            <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">
              {fmtDate(v.dataInicio)} a {fmtDate(v.dataFim)}
            </p>
            {v.observacao && <p className="text-[11px] text-blue-600/70 dark:text-blue-400/70">{v.observacao}</p>}
          </div>
          <div className="flex items-center gap-1 shrink-0 ml-2">
            <button onClick={() => openEdit(v)} className="w-7 h-7 rounded-lg flex items-center justify-center text-blue-600 dark:text-blue-400 active:bg-blue-500/20" aria-label="Editar">
              <Pencil size={13} />
            </button>
            <button onClick={() => setConfirmDelete(v.id)} className="w-7 h-7 rounded-lg flex items-center justify-center text-red-500 active:bg-red-500/20" aria-label="Excluir">
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      ))}

      {confirmDelete && (
        <ConfirmDialog
          title="Excluir período de férias"
          message="Deseja excluir este período de férias? Isso afetará apenas a contabilização futura."
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => handleDelete(confirmDelete)}
        />
      )}

      {conflito && (
        <ConfirmDialog
          title="Período sobreposto"
          message="Já existe um período de férias que coincide com as datas informadas. Deseja substituir o período existente?"
          confirmLabel="Substituir"
          onCancel={() => setConflito(null)}
          onConfirm={() => commitSave(conflito.id)}
        />
      )}
    </section>
  );
}

function AusenciasSection({ data, setData }: { data: AppData; setData: Props['setData'] }) {
  const [formOpen, setFormOpen] = useState(false);
  const [dataAusencia, setDataAusencia] = useState('');
  const [motivo, setMotivo] = useState<MotivoAusencia>('doenca');
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [confirmCriar, setConfirmCriar] = useState<{ jaRegistradas: number } | null>(null);
  const [confirmCancelar, setConfirmCancelar] = useState<{ absence: ProfessorAbsence; revertCount: number } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const sorted = [...data.ausenciasProfessor].sort((a, b) => b.data.localeCompare(a.data));

  function openNew() {
    setDataAusencia('');
    setMotivo('doenca');
    setObs('');
    setErro('');
    setFormOpen(true);
  }

  function handleSave() {
    if (!dataAusencia) { setErro('Selecione a data.'); return; }
    if (isProfessorOnVacation(data, dataAusencia)) {
      setErro('Este dia está dentro de um período de férias do professor. Não é necessário registrar uma ausência.');
      return;
    }
    if (data.ausenciasProfessor.some((a) => a.data === dataAusencia)) {
      setErro('Já existe uma ausência registrada para esta data.');
      return;
    }

    const preview = previewProfessorAbsence(data, dataAusencia);
    if (preview.jaRegistradas > 0) {
      setConfirmCriar({ jaRegistradas: preview.jaRegistradas });
      return;
    }
    commitSave();
  }

  function commitSave() {
    setData((prev) => applyProfessorAbsence(prev, dataAusencia, motivo, obs));
    setFormOpen(false);
    setConfirmCriar(null);
  }

  function handleCancelarClick(absence: ProfessorAbsence) {
    const preview = previewAbsenceCancel(data, absence);
    if (!preview.cancelable) {
      setToast({ type: 'error', message: preview.blockedReason ?? 'Não é possível cancelar esta ausência.' });
      return;
    }
    setConfirmCancelar({ absence, revertCount: preview.revertCount });
  }

  function commitCancelar() {
    if (!confirmCancelar) return;
    setData((prev) => cancelProfessorAbsence(prev, confirmCancelar.absence.id));
    setConfirmCancelar(null);
  }

  function fmtDate(iso: string) {
    return new Date(iso + 'T12:00').toLocaleDateString('pt-BR');
  }

  return (
    <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-electric">
          <UserX size={18} />
          <h3 className="text-sm font-semibold">Ausências do Professor</h3>
        </div>
        <button onClick={openNew} className="flex items-center gap-1 text-xs font-semibold text-emerald active:opacity-70">
          <Plus size={14} /> Adicionar
        </button>
      </div>
      <p className="text-xs text-base-muted">
        Registre dias em que você não poderá realizar suas aulas. As aulas afetadas ficam sem cobrança e disponíveis para reposição.
      </p>

      {formOpen && (
        <div className="bg-base-surface border border-base-border rounded-xl p-3 space-y-2">
          <div>
            <label htmlFor="ausencia-data">Data</label>
            <input
              id="ausencia-data"
              type="date"
              value={dataAusencia}
              onChange={(e) => { setDataAusencia(e.target.value); setErro(''); }}
            />
          </div>
          <div>
            <label htmlFor="ausencia-motivo">Motivo</label>
            <select
              id="ausencia-motivo"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value as MotivoAusencia)}
            >
              {Object.entries(MOTIVO_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ausencia-obs">Observação (opcional)</label>
            <input id="ausencia-obs" type="text" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Detalhes adicionais..." />
          </div>
          {erro && <p className="text-xs text-red-600 dark:text-red-400">{erro}</p>}
          <div className="flex gap-2">
            <button onClick={() => setFormOpen(false)} className="flex-1 py-2 rounded-xl bg-base-card border border-base-border text-xs font-semibold active:bg-base-hover/5">
              Cancelar
            </button>
            <button onClick={handleSave} className="flex-1 py-2 rounded-xl bg-emerald text-black text-xs font-semibold active:bg-emerald/80">
              Registrar ausência
            </button>
          </div>
        </div>
      )}

      {sorted.length === 0 && !formOpen && (
        <p className="text-xs text-base-muted text-center py-2">Nenhuma ausência registrada.</p>
      )}

      {sorted.map((a) => (
        <div key={a.id} className="flex items-center justify-between bg-red-500/10 border border-red-500/25 rounded-xl px-3 py-2.5">
          <div>
            <p className="text-xs font-semibold text-red-700 dark:text-red-300">
              {fmtDate(a.data)} · {MOTIVO_LABELS[a.motivo]}
            </p>
            {a.observacao && <p className="text-[11px] text-red-600/70 dark:text-red-400/70">{a.observacao}</p>}
          </div>
          <button
            onClick={() => handleCancelarClick(a)}
            className="text-[11px] font-semibold text-red-600 dark:text-red-400 active:opacity-70 shrink-0 ml-2"
          >
            Cancelar ausência
          </button>
        </div>
      ))}

      {confirmCriar && (
        <ConfirmDialog
          title="Aulas já registradas nesta data"
          message={`${confirmCriar.jaRegistradas} aula(s) já possuem status definido e não serão alteradas. As demais aulas pendentes serão marcadas como Falta do Professor. Deseja continuar?`}
          confirmLabel="Registrar mesmo assim"
          onCancel={() => setConfirmCriar(null)}
          onConfirm={commitSave}
        />
      )}

      {confirmCancelar && (
        <ConfirmDialog
          title="Cancelar ausência"
          message={`${fmtDate(confirmCancelar.absence.data)}: ${confirmCancelar.revertCount} aula(s) voltarão para pendente. Deseja confirmar?`}
          confirmLabel="Confirmar cancelamento"
          onCancel={() => setConfirmCancelar(null)}
          onConfirm={commitCancelar}
        />
      )}

      {toast && <Toast toast={toast} onDismiss={() => setToast(null)} />}
    </section>
  );
}

function ContaSection({ profile, onProfileChange, session }: { profile: Profile | null; onProfileChange: (p: Profile | null) => void; session: Session | null }) {
  const userEmail = session?.user?.email ?? '';
  const userId = session?.user?.id ?? profile?.id ?? '';
  const [editingProfile, setEditingProfile] = useState(false);
  const [nome, setNome] = useState(profile?.nome ?? '');
  const [telefone, setTelefone] = useState(profile?.telefone ?? '');
  const [cidade, setCidade] = useState(profile?.cidade ?? '');
  const [saving, setSaving] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [changingPassword, setChangingPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwLoading, setPwLoading] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [changingEmail, setChangingEmail] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailLoading, setEmailLoading] = useState(false);
  const [emailMsg, setEmailMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutErro, setLogoutErro] = useState(false);

  // Sair pede confirmação (um toque acidental não desloga) e mostra andamento.
  async function handleLogout() {
    setConfirmLogout(false);
    setLoggingOut(true);
    setLogoutErro(false);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) setLogoutErro(true);
    } catch {
      setLogoutErro(true);
    } finally {
      setLoggingOut(false);
    }
  }

  function openProfileForm(base: Profile | null) {
    setNome(base?.nome ?? '');
    setTelefone(base?.telefone ?? '');
    setCidade(base?.cidade ?? '');
    setEditingProfile(true);
  }

  // "Editar" precisa funcionar mesmo que o perfil não tenha vindo na abertura do
  // app (leitura falhou, ou a conta ainda não tem linha de perfil). Nesse caso
  // busca de novo: se existir, usa; se não existir, abre o formulário em branco
  // (o salvamento cria a linha); se a busca falhar, avisa em vez de não reagir.
  async function handleEditProfile() {
    setMsg(null);
    if (profile) {
      openProfileForm(profile);
      return;
    }
    if (!userId) return;
    setLoadingProfile(true);
    try {
      const fetched = await fetchProfile(userId);
      if (fetched) onProfileChange(fetched);
      openProfileForm(fetched);
    } catch {
      setMsg({ type: 'err', text: 'Não foi possível carregar seu perfil. Verifique a conexão e tente de novo.' });
    } finally {
      setLoadingProfile(false);
    }
  }

  async function handleSaveProfile() {
    if (!userId) return;
    setSaving(true);
    setMsg(null);
    try {
      const updated: Profile = { id: profile?.id ?? userId, nome: nome.trim(), telefone: telefone.trim(), cidade: cidade.trim() };
      await updateProfile(updated);
      onProfileChange(updated);
      setEditingProfile(false);
      setMsg({ type: 'ok', text: 'Perfil atualizado.' });
    } catch {
      setMsg({ type: 'err', text: 'Erro ao salvar perfil.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleChangePassword() {
    setPwMsg(null);
    if (newPassword.length < 6) { setPwMsg({ type: 'err', text: 'Mínimo 6 caracteres.' }); return; }
    if (newPassword !== confirmPw) { setPwMsg({ type: 'err', text: 'As senhas não coincidem.' }); return; }
    setPwLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) { setPwMsg({ type: 'err', text: traduzErroAuth(error.message) }); }
      else {
        setPwMsg({ type: 'ok', text: 'Senha alterada com sucesso.' });
        setNewPassword('');
        setConfirmPw('');
        setChangingPassword(false);
      }
    } catch {
      setPwMsg({ type: 'err', text: 'Erro de conexão.' });
    } finally {
      setPwLoading(false);
    }
  }

  async function handleChangeEmail() {
    setEmailMsg(null);
    const trimmed = newEmail.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setEmailMsg({ type: 'err', text: 'E-mail inválido.' });
      return;
    }
    setEmailLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ email: trimmed });
      if (error) { setEmailMsg({ type: 'err', text: traduzErroAuth(error.message) }); }
      else {
        setEmailMsg({ type: 'ok', text: 'Confira sua caixa de entrada para confirmar o novo e-mail.' });
        setNewEmail('');
        setChangingEmail(false);
      }
    } catch {
      setEmailMsg({ type: 'err', text: 'Erro de conexão.' });
    } finally {
      setEmailLoading(false);
    }
  }

  const initials = (profile?.nome || userEmail).slice(0, 2).toUpperCase();

  return (
    <>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-base-muted px-1">Conta</p>

      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-full bg-emerald/20 flex items-center justify-center text-emerald text-sm font-bold shrink-0">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold truncate">{profile?.nome || 'Sem nome'}</p>
            <p className="text-xs text-base-muted truncate">{userEmail}</p>
          </div>
          {!editingProfile && (
            <button
              onClick={handleEditProfile}
              disabled={loadingProfile}
              className="text-xs font-semibold text-emerald active:opacity-70 shrink-0 disabled:opacity-60 flex items-center gap-1"
            >
              {loadingProfile && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
              Editar
            </button>
          )}
        </div>

        {editingProfile && (
          <div className="space-y-2 pt-1">
            <div>
              <label htmlFor="profile-nome">Nome</label>
              <div className="relative">
                <User size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-base-muted pointer-events-none" aria-hidden="true" />
                <input id="profile-nome" type="text" value={nome} onChange={(e) => setNome(e.target.value)} className="pl-9" placeholder="Seu nome" />
              </div>
            </div>
            <div>
              <label htmlFor="profile-telefone">Telefone</label>
              <div className="relative">
                <Phone size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-base-muted pointer-events-none" aria-hidden="true" />
                <input id="profile-telefone" type="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} className="pl-9" placeholder="(11) 99999-0000" />
              </div>
            </div>
            <div>
              <label htmlFor="profile-cidade">Cidade</label>
              <div className="relative">
                <MapPin size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-base-muted pointer-events-none" aria-hidden="true" />
                <input id="profile-cidade" type="text" value={cidade} onChange={(e) => setCidade(e.target.value)} className="pl-9" placeholder="São Paulo" />
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={() => setEditingProfile(false)} className="flex-1 py-2 rounded-xl bg-base-card border border-base-border text-xs font-semibold active:bg-base-hover/5">
                Cancelar
              </button>
              <button onClick={handleSaveProfile} disabled={saving} className="flex-1 py-2 rounded-xl bg-emerald text-black text-xs font-semibold active:bg-emerald/80 disabled:opacity-60 flex items-center justify-center gap-1.5">
                {saving && <Loader2 size={14} className="animate-spin" />}
                Salvar
              </button>
            </div>
          </div>
        )}

        {!editingProfile && profile && (profile.telefone || profile.cidade) && (
          <div className="text-xs text-base-muted space-y-0.5 pt-1">
            {profile.telefone && <p className="flex items-center gap-1.5"><Phone size={12} /> {profile.telefone}</p>}
            {profile.cidade && <p className="flex items-center gap-1.5"><MapPin size={12} /> {profile.cidade}</p>}
          </div>
        )}

        {msg && (
          <p className={`text-xs px-3 py-2 rounded-xl ${msg.type === 'ok' ? 'text-emerald bg-emerald/10 border border-emerald/20' : 'text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20'}`}>
            {msg.type === 'ok' && <CheckCircle2 size={13} className="inline mr-1 -mt-0.5" />}
            {msg.text}
          </p>
        )}
      </section>

      {/* Alterar senha */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <button
          onClick={() => { setChangingPassword(!changingPassword); setPwMsg(null); }}
          className="w-full flex items-center gap-2 text-left"
        >
          <Lock size={16} className="text-electric shrink-0" />
          <span className="text-sm font-semibold flex-1">Alterar senha</span>
          <span className="text-xs text-base-muted">{changingPassword ? '▲' : '▼'}</span>
        </button>
        {changingPassword && (
          <div className="space-y-2 pt-1">
            <div>
              <label htmlFor="new-pw">Nova senha</label>
              <input id="new-pw" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Mínimo 6 caracteres" />
            </div>
            <div>
              <label htmlFor="confirm-pw">Confirmar</label>
              <input id="confirm-pw" type="password" autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} placeholder="Repita a nova senha" />
            </div>
            <button onClick={handleChangePassword} disabled={pwLoading} className="w-full py-2 rounded-xl bg-emerald text-black text-xs font-semibold active:bg-emerald/80 disabled:opacity-60 flex items-center justify-center gap-1.5">
              {pwLoading && <Loader2 size={14} className="animate-spin" />}
              Salvar nova senha
            </button>
          </div>
        )}
        {pwMsg && (
          <p className={`text-xs px-3 py-2 rounded-xl ${pwMsg.type === 'ok' ? 'text-emerald bg-emerald/10 border border-emerald/20' : 'text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20'}`}>
            {pwMsg.text}
          </p>
        )}
      </section>

      {/* Alterar e-mail */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <button
          onClick={() => { setChangingEmail(!changingEmail); setEmailMsg(null); }}
          className="w-full flex items-center gap-2 text-left"
        >
          <Mail size={16} className="text-electric shrink-0" />
          <span className="text-sm font-semibold flex-1">Alterar e-mail</span>
          <span className="text-xs text-base-muted">{changingEmail ? '▲' : '▼'}</span>
        </button>
        <p className="text-xs text-base-muted">Atual: {userEmail}</p>
        {changingEmail && (
          <div className="space-y-2 pt-1">
            <div>
              <label htmlFor="new-email">Novo e-mail</label>
              <input id="new-email" type="email" autoComplete="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="novo@email.com" />
            </div>
            <button onClick={handleChangeEmail} disabled={emailLoading} className="w-full py-2 rounded-xl bg-emerald text-black text-xs font-semibold active:bg-emerald/80 disabled:opacity-60 flex items-center justify-center gap-1.5">
              {emailLoading && <Loader2 size={14} className="animate-spin" />}
              Alterar e-mail
            </button>
          </div>
        )}
        {emailMsg && (
          <p className={`text-xs px-3 py-2 rounded-xl ${emailMsg.type === 'ok' ? 'text-emerald bg-emerald/10 border border-emerald/20' : 'text-red-600 dark:text-red-400 bg-red-500/10 border border-red-500/20'}`}>
            {emailMsg.text}
          </p>
        )}
      </section>

      {/* Sair */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-2">
        <button
          onClick={() => setConfirmLogout(true)}
          disabled={loggingOut}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 text-sm font-semibold active:bg-red-500/20 disabled:opacity-60"
        >
          {loggingOut ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <LogOut size={17} aria-hidden="true" />}
          {loggingOut ? 'Saindo…' : 'Sair da conta'}
        </button>
        {logoutErro && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400 text-center">
            Não foi possível sair. Verifique sua conexão e tente de novo.
          </p>
        )}
      </section>

      {confirmLogout && (
        <ConfirmDialog
          title="Sair da conta"
          message="Você vai precisar entrar de novo com e-mail e senha para usar o app neste aparelho."
          confirmLabel="Sair"
          onCancel={() => setConfirmLogout(false)}
          onConfirm={handleLogout}
        />
      )}
    </>
  );
}

export default function ConfigView({
  data,
  setData,
  pendingToday,
  onTestNotification,
  themePref,
  onChangeTheme,
  profile,
  onProfileChange,
  session,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [permission, setPermission] = useState<NotificationPermissionState>(() =>
    getNotificationPermission(),
  );
  const [backups, setBackups] = useState<BackupEntry[]>(() => listBackups());
  const [toast, setToast] = useState<ToastState | null>(null);
  const [backupParaExcluir, setBackupParaExcluir] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{ data: AppData; fileName: string } | null>(null);

  const userId = session?.user.id;
  const [copias, setCopias] = useState<ConflictCopy[]>(() => (userId ? listConflictCopies(userId) : []));
  const [copiaParaExcluir, setCopiaParaExcluir] = useState<string | null>(null);

  useEffect(() => {
    setBackups(listBackups());
    setCopias(userId ? listConflictCopies(userId) : []);
  }, [data, userId]);

  function handleDeleteCopy(id: string) {
    deleteConflictCopy(id);
    setCopias(userId ? listConflictCopies(userId) : []);
    setCopiaParaExcluir(null);
  }

  function handleTimeChange(value: string) {
    setData((prev) => ({ ...prev, config: { ...prev.config, notificationTime: value } }));
  }

  async function handleEnableNotifications() {
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result === 'denied') {
      setToast({
        type: 'error',
        message:
          'As notificações estão bloqueadas. Habilite nas configurações do navegador/site para receber o lembrete.',
      });
    }
  }

  // Testa de verdade: dispara uma notificação do sistema (independente de haver
  // aulas pendentes) e diz ao professor o que aconteceu. O banner dentro do app
  // também é mostrado quando há aulas pendentes hoje.
  async function handleTestNotification() {
    onTestNotification();
    const current = getNotificationPermission();
    setPermission(current);
    if (current === 'unsupported') {
      setToast({
        type: 'error',
        message: 'Este navegador não mostra notificações do sistema. O lembrete aparece só dentro do app.',
      });
      return;
    }
    if (current !== 'granted') {
      setToast({
        type: 'error',
        message: 'As notificações do sistema não estão ativadas. Toque em "Ativar notificações do sistema" primeiro.',
      });
      return;
    }
    const enviada = await sendTestNotification();
    setToast(
      enviada
        ? {
            type: 'success',
            message: 'Notificação de teste enviada. Se não apareceu, confira o modo Não Perturbe e as permissões do aparelho.',
          }
        : { type: 'error', message: 'O aparelho recusou a notificação. Confira as permissões do navegador para este site.' },
    );
  }

  function handleManualBackup() {
    try {
      const entry = createAutoBackup(data);
      setBackups(listBackups());
      setToast({ type: 'success', message: `Backup criado: ${entry.name}` });
    } catch {
      setToast({ type: 'error', message: 'Sem espaço neste aparelho. Use "Exportar backup (JSON)".' });
    }
  }

  function handleDeleteBackup(name: string) {
    deleteBackup(name);
    setBackups(listBackups());
    setBackupParaExcluir(null);
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const texto = await file.text();
      const parsed = parseBackupPayload(texto);
      setPendingBackup({ data: parsed, fileName: file.name });
    } catch (err) {
      setToast({
        type: 'error',
        message: 'Não foi possível importar o arquivo. Verifique se é um backup válido.',
      });
    } finally {
      e.target.value = '';
    }
  }

  function handleCancelImport() {
    setPendingBackup(null);
  }

  function handleConfirmImport() {
    if (!pendingBackup) return;
    // Guarda os dados atuais antes de substituir, para a troca poder ser desfeita.
    let copiaGuardada = true;
    try {
      createSafetyBackup(data);
    } catch {
      copiaGuardada = false; // sem espaço no aparelho: a importação segue mesmo assim
    }
    setData(pendingBackup.data);
    setPendingBackup(null);
    setBackups(listBackups());
    setToast({
      type: 'success',
      message: copiaGuardada
        ? 'Backup importado. Os dados anteriores ficaram guardados na lista de backups.'
        : 'Backup importado. Não foi possível guardar uma cópia dos dados anteriores.',
    });
  }

  const proximoBackup = nextBackupDate();

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-bold">Configurações</h2>

      {/* ═══════════ GRUPO: PROFESSOR ═══════════ */}
      <p className="text-[10px] font-semibold uppercase tracking-widest text-base-muted px-1">Professor</p>

      {/* Perfil profissional */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-electric">
          <User size={18} />
          <h3 className="text-sm font-semibold">Dados do professor</h3>
        </div>
        <p className="text-xs text-base-muted">
          Aparece no cabeçalho e na assinatura do relatório em PDF.
        </p>
        <div>
          <label htmlFor="config-nome">Nome</label>
          <input
            id="config-nome"
            type="text"
            value={data.config.nomeProfissional}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                config: { ...prev.config, nomeProfissional: e.target.value },
              }))
            }
            placeholder="Seu nome completo"
          />
        </div>
        <div>
          <label htmlFor="config-registro">Registro / Certificação</label>
          <input
            id="config-registro"
            type="text"
            value={data.config.registroProfissional}
            onChange={(e) =>
              setData((prev) => ({
                ...prev,
                config: { ...prev.config, registroProfissional: e.target.value },
              }))
            }
            placeholder="Ex: Personal Trainer • CREF 000000"
          />
        </div>
      </section>

      {/* Férias do professor */}
      <FeriasSection data={data} setData={setData} />

      {/* Ausências do professor */}
      <AusenciasSection data={data} setData={setData} />

      {/* ═══════════ GRUPO: AGENDA ═══════════ */}
      <p className="text-[10px] font-semibold uppercase tracking-widest text-base-muted px-1 pt-2">Agenda</p>

      {/* Lembrete diário */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-electric">
          <Bell size={18} />
          <h3 className="text-sm font-semibold">Lembrete diário</h3>
        </div>
        <p className="text-xs text-base-muted">
          No horário definido, o app verifica as aulas de hoje sem check-in de presença e dispara uma notificação.
        </p>
        <div>
          <label htmlFor="notification-time">Horário do lembrete</label>
          <input
            id="notification-time"
            type="time"
            value={data.config.notificationTime}
            onChange={(e) => handleTimeChange(e.target.value)}
          />
        </div>

        <div className="bg-base-surface border border-base-border rounded-xl px-3 py-2.5 text-xs text-base-muted">
          Hoje há <span className="font-semibold text-base-fg">{pendingToday}</span>{' '}
          {pendingToday === 1 ? 'aula' : 'aulas'} sem check-in.
        </div>

        {permission === 'granted' ? (
          <div className="flex items-center gap-2 text-xs text-emerald">
            <ShieldCheck size={15} />
            Notificações do sistema ativadas.
          </div>
        ) : permission === 'unsupported' ? (
          <p className="text-xs text-base-muted">
            Este navegador não suporta notificações do sistema — o lembrete aparece dentro do app.
          </p>
        ) : (
          <button
            onClick={handleEnableNotifications}
            className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-base-surface border border-base-border text-sm font-semibold active:bg-base-hover/5"
          >
            <Bell size={16} />
            Ativar notificações do sistema
          </button>
        )}

        <button
          onClick={handleTestNotification}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-electric text-white text-sm font-semibold active:bg-electric/80"
        >
          <BellRing size={17} />
          Testar notificação agora
        </button>
      </section>

      {/* ═══════════ GRUPO: SISTEMA ═══════════ */}
      <p className="text-[10px] font-semibold uppercase tracking-widest text-base-muted px-1 pt-2">Sistema</p>

      {/* Aparência */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-electric">
          <Sun size={18} />
          <h3 className="text-sm font-semibold">Aparência</h3>
        </div>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Tema do aplicativo">
          {TEMA_OPCOES.map(({ value, label, icon: Icon }) => {
            const ativo = themePref === value;
            return (
              <button
                key={value}
                role="radio"
                aria-checked={ativo}
                onClick={() => onChangeTheme(value)}
                className={`flex flex-col items-center justify-center gap-1.5 py-3 rounded-xl border text-xs font-semibold transition-colors ${
                  ativo
                    ? 'bg-emerald/10 border-emerald text-emerald'
                    : 'bg-base-surface border-base-border text-base-muted active:bg-base-hover/5'
                }`}
              >
                <Icon size={18} />
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Backup automático */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-electric">
          <Archive size={18} />
          <h3 className="text-sm font-semibold">Backups automáticos</h3>
        </div>
        <p className="text-xs text-base-muted">
          A cada 15 dias o app guarda automaticamente uma cópia dos seus dados neste aparelho e mantém apenas os{' '}
          {MAX_BACKUPS} backups mais recentes. Próximo backup previsto:{' '}
          <span className="font-semibold text-base-fg">{formatDate(proximoBackup)}</span>.
        </p>

        <button
          onClick={handleManualBackup}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-base-surface border border-base-border text-sm font-semibold active:bg-base-hover/5"
        >
          <Archive size={16} />
          Gerar backup agora
        </button>

        {backups.length === 0 ? (
          <p className="text-xs text-base-muted text-center py-2">Nenhum backup gerado ainda.</p>
        ) : (
          <div className="space-y-2">
            {backups.map((b) => (
              <div
                key={b.name}
                className="flex items-center gap-2 bg-base-surface border border-base-border rounded-xl px-3 py-2.5"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold truncate">{b.name}</p>
                  <p className="text-[11px] text-base-muted">{formatDateTime(b.createdAt)}</p>
                </div>
                <button
                  onClick={() => downloadBackup(b)}
                  aria-label="Baixar backup"
                  className="w-9 h-9 rounded-lg bg-base-card text-electric flex items-center justify-center active:bg-base-hover/5 shrink-0"
                >
                  <HardDriveDownload size={16} />
                </button>
                <button
                  onClick={() => setBackupParaExcluir(b.name)}
                  aria-label="Excluir backup"
                  className="w-9 h-9 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center active:bg-red-500/20 shrink-0"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Cópias guardadas em conflitos de sincronização */}
      {copias.length > 0 && (
        <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-electric">
            <Archive size={18} />
            <h3 className="text-sm font-semibold">Cópias de conflito</h3>
          </div>
          <p className="text-xs text-base-muted">
            Quando este aparelho e o servidor divergiram, as duas versões foram guardadas aqui. Os backups automáticos
            não as apagam. Só o conflito mais recente é mantido. Importar uma delas substitui todos os dados atuais.
          </p>
          <div className="space-y-2">
            {copias.map((c) => (
              <div key={c.id} className="bg-base-surface border border-base-border rounded-xl px-3 py-2.5 space-y-2">
                <div className="flex items-center gap-2">
                  <p className="flex-1 text-xs font-semibold">{formatDateTime(c.createdAt)}</p>
                  <button
                    onClick={() => setCopiaParaExcluir(c.id)}
                    aria-label="Excluir cópia de conflito"
                    className="w-9 h-9 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center active:bg-red-500/20 shrink-0"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['local', 'server'] as const).map((lado) => (
                    <button
                      key={lado}
                      onClick={() => downloadBackup({ name: conflictFileName(c, lado), createdAt: c.createdAt, data: c[lado] })}
                      className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-base-card text-electric text-xs font-semibold active:bg-base-hover/5"
                    >
                      <HardDriveDownload size={14} />
                      {lado === 'local' ? 'Deste aparelho' : 'Do servidor'}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Exportar / Importar */}
      <section className="bg-base-card border border-base-border rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-electric">
          <Download size={18} />
          <h3 className="text-sm font-semibold">Exportar / Importar</h3>
        </div>
        <p className="text-xs text-base-muted">
          Exporte para guardar fora do aparelho, ou importe para restaurar / migrar para outro dispositivo.
        </p>

        <button
          onClick={() => exportData(data)}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-emerald text-black text-sm font-semibold active:bg-emerald/80"
        >
          <Download size={17} />
          Exportar backup (JSON)
        </button>

        <button
          onClick={() => fileInputRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-base-surface border border-base-border text-sm font-semibold active:bg-base-hover/5"
        >
          <Upload size={17} />
          Importar backup (JSON)
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={handleImport}
        />
      </section>

      {/* ═══════════ GRUPO: CONTA ═══════════ */}
      {isSupabaseConfigured && session && (
        <ContaSection profile={profile} onProfileChange={onProfileChange} session={session} />
      )}

      {/* ═══════════ SOBRE ═══════════ */}
      <footer className="text-center text-xs text-base-muted pt-2 pb-4 space-y-0.5">
        <p className="font-semibold text-base-fg">Controle Personal</p>
        <p>© {new Date().getFullYear()} Controle Personal · Desenvolvido por Wal Morais</p>
      </footer>

      {toast && <Toast toast={toast} onDismiss={() => setToast(null)} />}

      {backupParaExcluir && (
        <ConfirmDialog
          title="Excluir backup"
          message={`Excluir o backup ${backupParaExcluir}?`}
          onCancel={() => setBackupParaExcluir(null)}
          onConfirm={() => handleDeleteBackup(backupParaExcluir)}
        />
      )}

      {copiaParaExcluir && (
        <ConfirmDialog
          title="Excluir cópia de conflito"
          message="Excluir as duas versões guardadas neste conflito? Não há como recuperar depois."
          onCancel={() => setCopiaParaExcluir(null)}
          onConfirm={() => handleDeleteCopy(copiaParaExcluir)}
        />
      )}

      {pendingBackup && (
        <ConfirmDialog
          title="Importar backup?"
          message="Todos os dados atuais serão substituídos pelos deste arquivo. Confira se é o arquivo certo:"
          confirmLabel="Substituir dados"
          onCancel={handleCancelImport}
          onConfirm={handleConfirmImport}
        >
          <ImportSummary fileName={pendingBackup.fileName} arquivo={summarizeData(pendingBackup.data)} atual={summarizeData(data)} />
        </ConfirmDialog>
      )}
    </div>
  );
}
