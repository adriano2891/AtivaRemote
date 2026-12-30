import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  LogOut,
  Plus,
  Server,
  Shield,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type {
  AdminOverview,
  AuthStatusResponse,
  ServerInfrastructureConfig,
  SessionRecord,
  UserProfile,
  UserRole,
} from '../types';
import { apiFetch, setAuthToken } from '../lib/api';
import { formatDateTime } from '../lib/format';

interface AdminViewProps {
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function AdminView({ onNotify }: AdminViewProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [infra, setInfra] = useState<ServerInfrastructureConfig | null>(null);
  const [stunText, setStunText] = useState('');
  const [turnUrl, setTurnUrl] = useState('');

  // Auth forms
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // New user form
  const [showNewUser, setShowNewUser] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('operator');

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await apiFetch<AuthStatusResponse>('/api/auth/status');
      setAuthStatus(status);
      return status;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao verificar autenticação.', 'error');
      return null;
    }
  }, [onNotify]);

  const loadAdminData = useCallback(async () => {
    try {
      const data = await apiFetch<{
        overview: AdminOverview;
        users: UserProfile[];
        sessions: SessionRecord[];
        infrastructure: ServerInfrastructureConfig;
      }>('/api/admin/overview');
      setOverview(data.overview);
      setUsers(data.users);
      setSessions(data.sessions);
      setInfra(data.infrastructure);
      setStunText(data.infrastructure.stunServers.join('\n'));
      setTurnUrl(data.infrastructure.turnServerUrl || '');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Acesso restrito ao painel administrativo.', 'error');
    }
  }, [onNotify]);

  useEffect(() => {
    loadAuthStatus().then((status) => {
      if (status?.authenticated && status.user?.role === 'admin') {
        loadAdminData();
      }
    });
  }, [loadAuthStatus, loadAdminData]);

  async function handleClaimAdmin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    try {
      const resp = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({ name: authName, email: authEmail, password: authPassword }),
      });
      setAuthToken(resp.token);
      setAuthStatus({ adminConfigured: true, envPasscodeActive: false, authenticated: true, user: resp.user });
      setAuthPassword('');
      onNotify('Conta administrativa configurada com sucesso.', 'success');
      await loadAdminData();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Erro ao configurar administrador.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    try {
      const resp = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: authEmail, password: authPassword }),
      });
      setAuthToken(resp.token);
      setAuthPassword('');
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: true, user: resp.user } : null));
      onNotify(`Bem-vindo, ${resp.user.name}.`, 'success');
      if (resp.user.role === 'admin') {
        await loadAdminData();
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Falha na autenticação.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken('');
    setOverview(null);
    await loadAuthStatus();
    onNotify('Sessão administrativa encerrada.', 'info');
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newUserName,
          email: newUserEmail,
          password: newUserPassword,
          role: newUserRole,
        }),
      });
      setShowNewUser(false);
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      await loadAdminData();
      onNotify('Usuário cadastrado.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao criar usuário.', 'error');
    }
  }

  async function handleUpdateUser(user: UserProfile, patch: { role?: UserRole; status?: 'active' | 'blocked' }) {
    try {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      await loadAdminData();
      onNotify(`Permissões de ${user.name} atualizadas.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao atualizar usuário.', 'error');
    }
  }

  async function handleRevokeSession(sessionId: string) {
    try {
      await apiFetch(`/api/admin/sessions/${sessionId}/revoke`, { method: 'POST' });
      await loadAdminData();
      onNotify('Sessão revogada imediatamente.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao revogar sessão.', 'error');
    }
  }

  async function handleSaveInfra(e: React.FormEvent) {
    e.preventDefault();
    try {
      const stunServers = stunText.split('\n').map((s) => s.trim()).filter(Boolean);
      await apiFetch('/api/admin/infrastructure', {
        method: 'PUT',
        body: JSON.stringify({ stunServers, turnServerUrl: turnUrl }),
      });
      await loadAdminData();
      onNotify('Configuração de servidores ICE/TURN atualizada.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar infraestrutura.', 'error');
    }
  }

  if (!authStatus) {
    return (
      <div className="max-w-[960px] mx-auto px-6 py-12 text-center text-[14px] text-[#64748B]">
        Verificando credenciais administrativas...
      </div>
    );
  }

  // First-Run Setup or Login Gate
  if (!authStatus.authenticated || authStatus.user?.role !== 'admin') {
    const needsSetup = !authStatus.adminConfigured && !authStatus.envPasscodeActive;
    return (
      <div className="max-w-[500px] mx-auto px-6 py-12">
        <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-7">
          <div className="w-12 h-12 rounded-xl bg-[#EBF3FF] dark:bg-[#1A2F50] flex items-center justify-center mb-4">
            <Shield className="w-6 h-6 text-[#1668E8] dark:text-[#60A5FA]" />
          </div>
          <h1 className="text-[22px] font-bold text-[#0F1D33] dark:text-white mb-1">
            {needsSetup ? 'Configuração Inicial do Administrador' : 'Acesso ao Painel Administrativo'}
          </h1>
          <p className="text-[13px] text-[#526581] dark:text-[#9CB0CD] mb-6 leading-relaxed">
            {needsSetup
              ? 'Crie a primeira conta de administrador para gerenciar usuários, sessões ativas, bloqueios e servidores de retransmissão TURN.'
              : 'Entre com suas credenciais administrativas para acessar o painel de controle centralizado.'}
          </p>

          <form onSubmit={needsSetup ? handleClaimAdmin : handleLogin} className="space-y-3.5">
            {needsSetup && (
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Nome Completo
                </label>
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  placeholder="Ex: Administrador Geral"
                  className="w-full h-11 px-3.5 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                />
              </div>
            )}
            <div>
              <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                E-mail
              </label>
              <input
                type="email"
                required={!authStatus.envPasscodeActive}
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="admin@suaempresa.com.br"
                className="w-full h-11 px-3.5 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                Senha {needsSetup ? '(mínimo 8 caracteres)' : ''}
              </label>
              <input
                type="password"
                required
                minLength={needsSetup ? 8 : 1}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full h-11 px-3.5 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
              />
            </div>

            {authError && (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2 text-[13px] text-red-700 dark:text-red-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] disabled:opacity-60 text-white text-[14px] font-semibold cursor-pointer"
            >
              {submitting ? 'Validando...' : needsSetup ? 'Criar Conta Administrativa' : 'Entrar no Painel'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1200px] mx-auto px-6 lg:px-8 py-7 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#0F1D33] dark:text-white">
            Painel Administrativo
          </h1>
          <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mt-0.5">
            Conectado como <strong>{authStatus.user.name}</strong> ({authStatus.user.email})
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowNewUser(true)}
            className="px-4 py-2 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Usuário</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="px-4 py-2 rounded-xl border border-[#CEDBF0] dark:border-[#2A4166] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sair</span>
          </button>
        </div>
      </div>

      {/* Overview Metrics */}
      {overview && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Usuários cadastrados', value: overview.totalUsers, sub: `${overview.blockedUsers} bloqueado(s)` },
            { label: 'Computadores registrados', value: overview.totalDevices, sub: `${overview.onlineDevices} online agora` },
            { label: 'Sessões ativas', value: overview.activeSessions, sub: `${overview.totalSessions} no histórico` },
            { label: 'Alertas de segurança', value: overview.failedAuthAttempts, sub: `${overview.totalTransfers} transferências` },
          ].map((stat) => (
            <div
              key={stat.label}
              className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-5"
            >
              <div className="text-[12px] font-medium text-[#526581] dark:text-[#9CB0CD]">{stat.label}</div>
              <div className="font-mono tabular-nums text-[28px] font-bold text-[#0F1D33] dark:text-white mt-1">
                {stat.value}
              </div>
              <div className="text-[12px] text-[#64748B] dark:text-[#8DA2C0] mt-0.5 tabular-nums">{stat.sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Active Sessions Revocation */}
      <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5EDF8] dark:border-[#1E314F]">
          <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">
            Sessões Ativas e Recentes
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#E5EDF8] dark:border-[#1E314F] text-[12px] font-semibold text-[#526581] dark:text-[#8FA5C6]">
                <th className="py-3 px-5">Destino</th>
                <th className="py-3 px-4">Operador</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Início</th>
                <th className="py-3 px-5 text-right">Controle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45]">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-[#64748B]">Nenhuma sessão registrada.</td>
                </tr>
              ) : (
                sessions.slice(0, 12).map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 px-5 font-semibold text-[#0F1D33] dark:text-white">
                      {s.targetDeviceName} <span className="font-mono text-[11px] font-normal text-[#64748B]">({s.targetDeviceCode})</span>
                    </td>
                    <td className="py-3 px-4">{s.sourceOperatorName}</td>
                    <td className="py-3 px-4 font-semibold">
                      {s.status === 'active' || s.status === 'pending' ? (
                        <span className="text-[#15803D] dark:text-[#4ADE80]">Ativa</span>
                      ) : (
                        <span className="text-[#64748B]">{s.status}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[12px] text-[#64748B]">{formatDateTime(s.startedAt)}</td>
                    <td className="py-3 px-5 text-right">
                      {s.status === 'active' || s.status === 'pending' ? (
                        <button
                          type="button"
                          onClick={() => handleRevokeSession(s.id)}
                          className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>Revogar</span>
                        </button>
                      ) : (
                        <span className="text-[12px] text-[#94A3B8]">Finalizada</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Users & RBAC */}
      <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5EDF8] dark:border-[#1E314F]">
          <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">
            Usuários e Níveis de Acesso (RBAC)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#E5EDF8] dark:border-[#1E314F] text-[12px] font-semibold text-[#526581] dark:text-[#8FA5C6]">
                <th className="py-3 px-5">Usuário</th>
                <th className="py-3 px-4">Perfil</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Último Acesso</th>
                <th className="py-3 px-5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45]">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 px-5">
                    <div className="font-semibold text-[#0F1D33] dark:text-white">{u.name}</div>
                    <div className="text-[12px] text-[#64748B]">{u.email}</div>
                  </td>
                  <td className="py-3 px-4">
                    <select
                      value={u.role}
                      disabled={u.id === authStatus.user?.id}
                      onChange={(e) => handleUpdateUser(u, { role: e.target.value as UserRole })}
                      className="h-8 px-2.5 rounded-lg border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[12px]"
                    >
                      <option value="admin">Administrador</option>
                      <option value="operator">Operador</option>
                      <option value="user">Usuário</option>
                    </select>
                  </td>
                  <td className="py-3 px-4">
                    <span className={`font-semibold ${u.status === 'active' ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-red-600 dark:text-red-400'}`}>
                      {u.status === 'active' ? 'Ativo' : 'Bloqueado'}
                    </span>
                  </td>
                  <td className="py-3 px-4 font-mono text-[12px] text-[#64748B]">{formatDateTime(u.lastLoginAt)}</td>
                  <td className="py-3 px-5 text-right">
                    {u.id !== authStatus.user?.id && (
                      <button
                        type="button"
                        onClick={() => handleUpdateUser(u, { status: u.status === 'active' ? 'blocked' : 'active' })}
                        className="px-3 py-1.5 rounded-lg border border-[#CEDBF0] dark:border-[#283E61] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {u.status === 'active' ? <Ban className="w-3.5 h-3.5 text-red-500" /> : <UserCheck className="w-3.5 h-3.5 text-[#16A34A]" />}
                        <span>{u.status === 'active' ? 'Bloquear' : 'Desbloquear'}</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Server & TURN Configuration */}
      {infra && (
        <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6">
          <div className="flex items-center gap-2.5 mb-4">
            <Server className="w-5 h-5 text-[#1668E8]" />
            <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">
              Servidores de Sinalização e Retransmissão (STUN / TURN)
            </h2>
          </div>
          <form onSubmit={handleSaveInfra} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                Servidores STUN (um por linha)
              </label>
              <textarea
                rows={3}
                value={stunText}
                onChange={(e) => setStunText(e.target.value)}
                className="w-full p-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] font-mono text-[12px]"
              />
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Servidor TURN (para retransmissão atrás de NAT corporativo)
                </label>
                <input
                  type="text"
                  value={turnUrl}
                  onChange={(e) => setTurnUrl(e.target.value)}
                  placeholder="turns:turn.suaempresa.com.br:5349"
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] font-mono text-[12px]"
                />
              </div>
              <div className="text-[12px] text-[#526581] dark:text-[#9CB0CD] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                <span>Criptografia ativa: {infra.encryptionProtocol}</span>
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold cursor-pointer"
              >
                Salvar Servidores
              </button>
            </div>
          </form>
        </section>
      )}

      {/* New User Modal */}
      {showNewUser && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl max-w-md w-full p-6">
            <h3 className="text-[18px] font-bold text-[#0F1D33] dark:text-white mb-4">Cadastrar Usuário</h3>
            <form onSubmit={handleCreateUser} className="space-y-3">
              <input
                type="text"
                required
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                placeholder="Nome completo"
                className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
              />
              <input
                type="email"
                required
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                placeholder="E-mail"
                className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder="Senha (mín. 8 caracteres)"
                className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
              />
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
              >
                <option value="operator">Operador</option>
                <option value="user">Usuário</option>
                <option value="admin">Administrador</option>
              </select>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewUser(false)}
                  className="px-4 py-2 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] text-[13px] font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#1668E8] text-white text-[13px] font-semibold cursor-pointer"
                >
                  Criar Usuário
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
