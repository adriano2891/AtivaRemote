import React, { useEffect, useState } from 'react';
import { Moon, Save, Sun } from 'lucide-react';
import type { SecuritySettings, ThemeMode } from '../types';
import { apiFetch } from '../lib/api';

interface SettingsViewProps {
  theme: ThemeMode;
  onThemeChange: (next: ThemeMode) => void;
  operatorName: string;
  onOperatorNameChange: (name: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function SettingsView({
  theme,
  onThemeChange,
  operatorName,
  onOperatorNameChange,
  onNotify,
}: SettingsViewProps) {
  const [settings, setSettings] = useState<SecuritySettings | null>(null);
  const [extText, setExtText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiFetch<{ settings: SecuritySettings }>('/api/settings')
      .then((data) => {
        setSettings(data.settings);
        setExtText(data.settings.blockedExtensions.join(', '));
      })
      .catch(() => onNotify('Erro ao carregar configurações.', 'error'));
  }, [onNotify]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const blockedExtensions = extText
        .split(',')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean);
      const resp = await apiFetch<{ settings: SecuritySettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ ...settings, blockedExtensions }),
      });
      setSettings(resp.settings);
      setExtText(resp.settings.blockedExtensions.join(', '));
      onNotify('Configurações e políticas salvas no servidor.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-[960px] mx-auto px-6 lg:px-8 py-7 space-y-6">
      <div>
        <h1 className="text-[26px] font-bold tracking-tight text-[#0F1D33] dark:text-white">
          Configurações
        </h1>
        <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mt-0.5">
          Aparência, desempenho de vídeo, segurança de sessão e preferências do aplicativo desktop.
        </p>
      </div>

      {/* Appearance & Operator Identity */}
      <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">Tema da Interface</h2>
            <p className="text-[13px] text-[#526581] dark:text-[#9CB0CD]">
              Alterne entre visual claro e escuro.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E4ECF8] dark:bg-[#0D1A30] border border-[#D4E0F2] dark:border-[#213352]">
            <button
              type="button"
              onClick={() => onThemeChange('light')}
              className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                theme === 'light' ? 'bg-white text-[#0F1D33] shadow-xs' : 'text-[#526581] dark:text-[#9CB0CD]'
              }`}
            >
              <Sun className="w-4 h-4" />
              <span>Claro</span>
            </button>
            <button
              type="button"
              onClick={() => onThemeChange('dark')}
              className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                theme === 'dark' ? 'bg-[#1668E8] text-white' : 'text-[#526581] dark:text-[#9CB0CD]'
              }`}
            >
              <Moon className="w-4 h-4" />
              <span>Escuro</span>
            </button>
          </div>
        </div>

        <div className="h-px bg-[#E6EEF8] dark:bg-[#1E314F]" />

        <div className="max-w-md">
          <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1.5">
            Nome de identificação do operador (exibido no chat e nas solicitações de acesso)
          </label>
          <input
            type="text"
            value={operatorName}
            onChange={(e) => onOperatorNameChange(e.target.value)}
            className="w-full h-10 px-3.5 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
          />
        </div>
      </section>

      {settings && (
        <form onSubmit={handleSave} className="space-y-6">
          {/* Performance & Desktop Behavior */}
          <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6 space-y-4">
            <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">
              Qualidade de Transmissão e Comportamento
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Qualidade padrão
                </label>
                <select
                  value={settings.defaultQuality}
                  onChange={(e) => setSettings({ ...settings, defaultQuality: e.target.value as SecuritySettings['defaultQuality'] })}
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                >
                  <option value="auto">Automática (compressão adaptativa)</option>
                  <option value="high">Alta qualidade</option>
                  <option value="balanced">Equilibrada</option>
                  <option value="performance">Desempenho (baixa latência)</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Taxa de quadros padrão (FPS)
                </label>
                <select
                  value={settings.defaultFps}
                  onChange={(e) => setSettings({ ...settings, defaultFps: Number(e.target.value) as 15 | 30 | 60 })}
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                >
                  <option value={15}>15 FPS (economia de banda)</option>
                  <option value={30}>30 FPS (padrão recomendado)</option>
                  <option value={60}>60 FPS (alta fluidez)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              {([
                ['autoReconnect', 'Reconexão automática após queda de internet'],
                ['clipboardSyncEnabled', 'Sincronização da área de transferência'],
                ['autoStartWindows', 'Inicialização automática com o Windows (agente)'],
                ['runInBackground', 'Execução em segundo plano na bandeja'],
                ['autoUpdate', 'Atualização automática de versões'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2.5 text-[13px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings[key]}
                    onChange={(e) => setSettings({ ...settings, [key]: e.target.checked })}
                    className="accent-[#1668E8]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </section>

          {/* Security Policies */}
          <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6 space-y-4">
            <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">
              Segurança e Proteção de Arquivos
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Máx. tentativas antes do bloqueio
                </label>
                <input
                  type="number"
                  min={3}
                  max={20}
                  value={settings.maxFailedAttempts}
                  onChange={(e) => setSettings({ ...settings, maxFailedAttempts: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] font-mono tabular-nums text-[14px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Tempo de bloqueio (min)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={settings.lockoutMinutes}
                  onChange={(e) => setSettings({ ...settings, lockoutMinutes: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] font-mono tabular-nums text-[14px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Limite de upload (MB)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={settings.maxUploadSizeMb}
                  onChange={(e) => setSettings({ ...settings, maxUploadSizeMb: Number(e.target.value) })}
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] font-mono tabular-nums text-[14px]"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="flex items-center gap-2.5 text-[13px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.requireConsentForSupervised}
                  onChange={(e) => setSettings({ ...settings, requireConsentForSupervised: e.target.checked })}
                  className="accent-[#1668E8]"
                />
                <span>Exigir consentimento explícito na tela remota para acesso supervisionado</span>
              </label>
              <label className="flex items-center gap-2.5 text-[13px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.blockDangerousExtensions}
                  onChange={(e) => setSettings({ ...settings, blockDangerousExtensions: e.target.checked })}
                  className="accent-[#1668E8]"
                />
                <span>Bloquear automaticamente extensões executáveis perigosas</span>
              </label>
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                Extensões bloqueadas (separadas por vírgula)
              </label>
              <input
                type="text"
                value={extText}
                onChange={(e) => setExtText(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] font-mono text-[13px]"
              />
            </div>
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] disabled:opacity-60 text-white text-[14px] font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Salvando...' : 'Salvar Configurações'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
