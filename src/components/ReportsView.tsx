import React, { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { AuditLogEntry, SessionRecord } from '../types';
import { apiFetch } from '../lib/api';
import { formatDateTime, formatDuration } from '../lib/format';

interface ReportsViewProps {
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function ReportsView({ onNotify }: ReportsViewProps) {
  const [tab, setTab] = useState<'sessions' | 'audit'>('sessions');
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(false);

  async function loadData() {
    setLoading(true);
    try {
      const [sessRes, logRes] = await Promise.all([
        apiFetch<{ sessions: SessionRecord[] }>('/api/sessions'),
        apiFetch<{ logs: AuditLogEntry[] }>(`/api/audit-logs?category=${encodeURIComponent(category)}`),
      ]);
      setSessions(sessRes.sessions);
      setLogs(logRes.logs);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao carregar relatórios.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [category]);

  function handleExport() {
    window.location.href = '/api/reports/export';
    onNotify('Baixando relatório de auditoria em CSV...', 'success');
  }

  return (
    <div className="max-w-[1200px] mx-auto px-6 lg:px-8 py-7">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#0F1D33] dark:text-white">
            Relatórios e Auditoria
          </h1>
          <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mt-0.5">
            Histórico completo de conexões remotas, eventos de segurança e atividades administrativas.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadData}
            className="px-3.5 py-2.5 rounded-xl border border-[#CEDBF0] dark:border-[#2A4166] bg-white dark:bg-[#111F36] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Atualizar</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="px-4 py-2.5 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E4ECF8] dark:bg-[#111F36] border border-[#D4E0F2] dark:border-[#213352]">
          <button
            type="button"
            onClick={() => setTab('sessions')}
            className={`px-4 py-2 rounded-lg text-[13px] font-semibold cursor-pointer ${
              tab === 'sessions'
                ? 'bg-[#1668E8] text-white'
                : 'text-[#425570] dark:text-[#9CB0CD] hover:text-[#0F1D33] dark:hover:text-white'
            }`}
          >
            Histórico de Conexões ({sessions.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-4 py-2 rounded-lg text-[13px] font-semibold cursor-pointer ${
              tab === 'audit'
                ? 'bg-[#1668E8] text-white'
                : 'text-[#425570] dark:text-[#9CB0CD] hover:text-[#0F1D33] dark:hover:text-white'
            }`}
          >
            Logs de Auditoria ({logs.length})
          </button>
        </div>

        {tab === 'audit' && (
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-white dark:bg-[#111F36] text-[13px]"
          >
            <option value="all">Todas as categorias</option>
            <option value="auth">Autenticação</option>
            <option value="session">Sessões remotas</option>
            <option value="file">Transferências</option>
            <option value="device">Dispositivos</option>
            <option value="security">Segurança</option>
            <option value="admin">Administração</option>
            <option value="system">Sistema</option>
          </select>
        )}
      </div>

      <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          {tab === 'sessions' ? (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5EDF8] dark:border-[#1E314F] text-[12px] font-semibold text-[#526581] dark:text-[#8FA5C6]">
                  <th className="py-3.5 px-5">Computador Alvo</th>
                  <th className="py-3.5 px-4">Operador</th>
                  <th className="py-3.5 px-4">Modo</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4 text-right">Duração</th>
                  <th className="py-3.5 px-5">Início</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45] text-[13px]">
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-[#64748B] dark:text-[#8DA2C0]">
                      Nenhuma sessão remota registrada ainda.
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => (
                    <tr key={s.id} className="hover:bg-[#F7FAFE] dark:hover:bg-[#142540]">
                      <td className="py-3 px-5">
                        <div className="font-semibold text-[#0F1D33] dark:text-white">{s.targetDeviceName}</div>
                        <div className="font-mono tabular-nums text-[11px] text-[#64748B] dark:text-[#8DA2C0]">
                          {s.targetDeviceCode}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#334866] dark:text-[#C5D4E9]">{s.sourceOperatorName}</td>
                      <td className="py-3 px-4 text-[#334866] dark:text-[#C5D4E9]">
                        {s.mode === 'unattended' ? 'Não supervisionado' : 'Supervisionado'}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-semibold ${
                            s.status === 'active'
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : s.status === 'revoked' || s.status === 'denied'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-[#526581] dark:text-[#9CB0CD]'
                          }`}
                        >
                          {s.status === 'active'
                            ? 'Ativa'
                            : s.status === 'pending'
                              ? 'Aguardando'
                              : s.status === 'revoked'
                                ? 'Revogada'
                                : s.status === 'denied'
                                  ? 'Recusada'
                                  : 'Encerrada'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#334866] dark:text-[#C5D4E9]">
                        {formatDuration(s.durationSeconds)}
                      </td>
                      <td className="py-3 px-5 font-mono tabular-nums text-[12px] text-[#526581] dark:text-[#9CB0CD] whitespace-nowrap">
                        {formatDateTime(s.startedAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5EDF8] dark:border-[#1E314F] text-[12px] font-semibold text-[#526581] dark:text-[#8FA5C6]">
                  <th className="py-3.5 px-5">Data / Hora</th>
                  <th className="py-3.5 px-4">Evento</th>
                  <th className="py-3.5 px-4">Ator</th>
                  <th className="py-3.5 px-4">Alvo</th>
                  <th className="py-3.5 px-4">Nível</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45] text-[13px]">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-[#64748B] dark:text-[#8DA2C0]">
                      Nenhum log encontrado para esta categoria.
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => (
                    <tr key={l.id} className="hover:bg-[#F7FAFE] dark:hover:bg-[#142540]">
                      <td className="py-3 px-5 font-mono tabular-nums text-[12px] text-[#526581] dark:text-[#9CB0CD] whitespace-nowrap">
                        {formatDateTime(l.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#0F1D33] dark:text-white">{l.action}</div>
                        <div className="text-[12px] text-[#64748B] dark:text-[#8DA2C0]">{l.detail}</div>
                      </td>
                      <td className="py-3 px-4 text-[#334866] dark:text-[#C5D4E9]">{l.actor}</td>
                      <td className="py-3 px-4 text-[#334866] dark:text-[#C5D4E9]">{l.target}</td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            l.severity === 'critical'
                              ? 'text-red-600 dark:text-red-400'
                              : l.severity === 'warning'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-[#1668E8] dark:text-[#60A5FA]'
                          }`}
                        >
                          {l.severity === 'critical' ? 'Crítico' : l.severity === 'warning' ? 'Alerta' : 'Info'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
