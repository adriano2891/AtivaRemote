import React, { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  Headphones,
  Lock,
  Monitor,
  MonitorUp,
  RefreshCw,
  ShieldCheck,
  Star,
  UserRound,
  Zap,
} from 'lucide-react';
import type { DeviceRecord, NavSection } from '../types';
import { copyToClipboard, formatDeviceCodeInput } from '../lib/format';

interface HomeViewProps {
  localDeviceCode: string;
  localTempPassword: string;
  localDeviceName: string;
  prefillPartnerId?: string;
  wsConnected: boolean;
  isSharingScreen: boolean;
  devices: DeviceRecord[];
  connecting: boolean;
  connectError: string;
  onConnect: (partnerId: string, password: string) => Promise<void>;
  onRotatePassword: () => Promise<void>;
  onToggleFavorite: (device: DeviceRecord) => Promise<void>;
  onToggleShareScreen: () => Promise<void>;
  onNavigate: (section: NavSection) => void;
  onClearConnectError: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function HomeView({
  localDeviceCode,
  localTempPassword,
  localDeviceName,
  prefillPartnerId,
  wsConnected,
  isSharingScreen,
  devices,
  connecting,
  connectError,
  onConnect,
  onRotatePassword,
  onToggleFavorite,
  onToggleShareScreen,
  onNavigate,
  onClearConnectError,
  onNotify,
}: HomeViewProps) {
  const [partnerId, setPartnerId] = useState(prefillPartnerId || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [copiedField, setCopiedField] = useState<'id' | 'pw' | null>(null);

  useEffect(() => {
    if (prefillPartnerId) {
      setPartnerId(prefillPartnerId);
    }
  }, [prefillPartnerId]);

  const recentDevices = [...devices]
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      const ta = a.lastConnectionAt ? new Date(a.lastConnectionAt).getTime() : 0;
      const tb = b.lastConnectionAt ? new Date(b.lastConnectionAt).getTime() : 0;
      return tb - ta;
    })
    .slice(0, 4);

  async function handleCopy(field: 'id' | 'pw', value: string) {
    if (!value) return;
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedField(field);
      onNotify(field === 'id' ? 'ID do dispositivo copiado.' : 'Senha temporária copiada.', 'success');
      window.setTimeout(() => setCopiedField(null), 1800);
    }
  }

  async function handleRotate() {
    setRotating(true);
    try {
      await onRotatePassword();
    } finally {
      setRotating(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onClearConnectError();
    if (partnerId.replace(/\D/g, '').length !== 9) {
      onNotify('Informe um ID válido com 9 dígitos.', 'error');
      return;
    }
    if (!password.trim()) {
      onNotify('Informe a senha de conexão ou senha não supervisionada.', 'error');
      return;
    }
    await onConnect(partnerId, password);
  }

  return (
    <div className="max-w-[1160px] mx-auto px-6 lg:px-8 py-7 lg:py-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-7">
        <div>
          <h1 className="text-[28px] lg:text-[32px] font-bold tracking-tight text-[#0F1D33] dark:text-white leading-tight [text-wrap:balance]">
            Bem-vindo ao ConectaPro
          </h1>
          <p className="text-[15px] text-[#526581] dark:text-[#9CB0CD] mt-1">
            Acesso remoto seguro, rápido e fácil.
          </p>
        </div>

        <div className="flex items-center gap-2.5 text-[14px] font-semibold text-[#15803D] dark:text-[#4ADE80] shrink-0 whitespace-nowrap">
          <div className="w-8 h-8 rounded-full bg-[#16A34A]/12 dark:bg-[#16A34A]/20 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5 text-[#16A34A] dark:text-[#4ADE80]" />
          </div>
          <span>Conexão Segura</span>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left Card: Controle Remoto */}
        <section className="xl:col-span-7 bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6 lg:p-7 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-4 mb-6">
              <div className="w-13 h-13 rounded-full bg-[#1668E8] flex items-center justify-center text-white shrink-0">
                <ArrowLeftRight className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-[20px] font-bold text-[#0F1D33] dark:text-white leading-snug">
                  Controle Remoto
                </h2>
                <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD]">
                  Conecte-se a um computador usando o ID e senha.
                </p>
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="relative">
                <UserRound className="w-4 h-4 text-[#64748B] dark:text-[#8DA2C0] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={partnerId}
                  onChange={(e) => {
                    onClearConnectError();
                    setPartnerId(formatDeviceCodeInput(e.target.value));
                  }}
                  placeholder="ID do computador"
                  aria-label="ID do computador parceiro"
                  className="w-full h-12 pl-10 pr-4 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[#0F1D33] dark:text-white placeholder:text-[#7A8DA8] font-mono tabular-nums text-[15px] focus:outline-none focus:ring-2 focus:ring-[#1668E8]/40 focus:border-[#1668E8] transition-colors"
                />
              </div>

              <div className="relative">
                <Lock className="w-4 h-4 text-[#64748B] dark:text-[#8DA2C0] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    onClearConnectError();
                    setPassword(e.target.value);
                  }}
                  placeholder="Senha"
                  aria-label="Senha de conexão"
                  className="w-full h-12 pl-10 pr-11 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[#0F1D33] dark:text-white placeholder:text-[#7A8DA8] text-[15px] focus:outline-none focus:ring-2 focus:ring-[#1668E8]/40 focus:border-[#1668E8] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-[#64748B] hover:text-[#0F1D33] dark:hover:text-white transition-colors"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {connectError && (
                <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-[13px] text-red-700 dark:text-red-300">
                  {connectError}
                </div>
              )}

              <button
                type="submit"
                disabled={connecting}
                className="w-full h-12 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] disabled:opacity-60 text-white font-semibold text-[15px] flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Zap className="w-4 h-4" />
                <span>{connecting ? 'Autenticando conexão...' : 'Conectar'}</span>
              </button>
            </form>
          </div>

          {/* Recent Connections */}
          <div className="mt-7 pt-5 border-t border-[#E6EEF8] dark:border-[#1E304E]">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14px] font-bold text-[#0F1D33] dark:text-white">
                Conexões Recentes
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('devices')}
                className="text-[13px] font-semibold text-[#1668E8] dark:text-[#5EA1FF] hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Ver todas</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {recentDevices.length === 0 ? (
              <p className="text-[13px] text-[#64748B] dark:text-[#8DA2C0] py-3">
                Nenhum computador cadastrado ainda. Adicione dispositivos na aba Computadores.
              </p>
            ) : (
              <div className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45]">
                {recentDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className="py-2.5 flex items-center justify-between gap-3 group"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPartnerId(dev.deviceCode);
                        onClearConnectError();
                      }}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-lg bg-[#EBF3FF] dark:bg-[#1A2F50] flex items-center justify-center shrink-0">
                        <Monitor className="w-4 h-4 text-[#1668E8] dark:text-[#60A5FA]" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[14px] font-semibold text-[#0F1D33] dark:text-white truncate group-hover:text-[#1668E8] dark:group-hover:text-[#60A5FA] transition-colors">
                          {dev.name}
                          {dev.isCurrentHost && (
                            <span className="ml-2 text-[11px] font-medium text-[#1668E8] dark:text-[#60A5FA]">
                              (este)
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] text-[#64748B] dark:text-[#8DA2C0] font-mono tabular-nums">
                          {dev.deviceCode}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`text-[13px] font-semibold ${
                          dev.online
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-[#64748B] dark:text-[#8DA2C0]'
                        }`}
                      >
                        {dev.online ? 'Online' : 'Offline'}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(dev)}
                        aria-label={dev.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
                        className="p-1.5 rounded-lg hover:bg-[#F1F5FC] dark:hover:bg-[#1B2D4B] transition-colors cursor-pointer"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            dev.favorite
                              ? 'text-[#F59E0B] fill-[#F59E0B]'
                              : 'text-[#94A3B8] dark:text-[#64748B]'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Este Computador + Support Banner */}
        <div className="xl:col-span-5 flex flex-col gap-5">
          <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6 lg:p-7 flex-1 flex flex-col">
            <div className="flex items-center gap-4 mb-5">
              <div className="w-12 h-12 rounded-xl bg-[#EBF3FF] dark:bg-[#1A2F50] flex items-center justify-center shrink-0">
                <Monitor className="w-6 h-6 text-[#1668E8] dark:text-[#60A5FA]" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[20px] font-bold text-[#0F1D33] dark:text-white leading-snug truncate">
                  Este Computador
                </h2>
                <p className="text-[13px] text-[#526581] dark:text-[#9CB0CD] truncate">
                  {localDeviceName} · Seu ID e senha para acesso remoto.
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#EDF4FF] dark:bg-[#0D1A30] border border-[#D4E4FC] dark:border-[#21385C] p-5 space-y-4">
              {/* ID do Dispositivo */}
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] font-medium text-[#526581] dark:text-[#9CB0CD] mb-0.5">
                    ID do Dispositivo
                  </div>
                  <div className="font-mono tabular-nums text-[22px] lg:text-[24px] font-bold tracking-tight text-[#0F1D33] dark:text-white leading-none">
                    {localDeviceCode || '--- --- ---'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('id', localDeviceCode)}
                  disabled={!localDeviceCode}
                  className="px-3.5 py-2 rounded-lg border border-[#BED5F8] dark:border-[#2C4773] bg-white dark:bg-[#132542] hover:bg-[#F3F8FF] dark:hover:bg-[#1A3155] text-[#1668E8] dark:text-[#60A5FA] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedField === 'id' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedField === 'id' ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>

              <div className="h-px bg-[#D4E4FC] dark:bg-[#21385C]" />

              {/* Senha Temporária */}
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] font-medium text-[#526581] dark:text-[#9CB0CD] mb-0.5">
                    Senha Temporária
                  </div>
                  <div className="font-mono tabular-nums text-[22px] lg:text-[24px] font-bold tracking-wider text-[#0F1D33] dark:text-white leading-none">
                    {localTempPassword || '------'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('pw', localTempPassword)}
                  disabled={!localTempPassword}
                  className="px-3.5 py-2 rounded-lg border border-[#BED5F8] dark:border-[#2C4773] bg-white dark:bg-[#132542] hover:bg-[#F3F8FF] dark:hover:bg-[#1A3155] text-[#1668E8] dark:text-[#60A5FA] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedField === 'pw' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedField === 'pw' ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>

              <div className="h-px bg-[#D4E4FC] dark:bg-[#21385C]" />

              <button
                type="button"
                onClick={handleRotate}
                disabled={rotating || !localDeviceCode}
                className="w-full py-2 rounded-lg text-[#1668E8] dark:text-[#60A5FA] hover:bg-[#DCEAFE] dark:hover:bg-[#172B4B] text-[14px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${rotating ? 'animate-spin' : ''}`} />
                <span>{rotating ? 'Gerando...' : 'Gerar Nova Senha'}</span>
              </button>
            </div>

            <div className="mt-4 pt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[#0F1D33] dark:text-[#E2ECF9]">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    wsConnected ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                  }`}
                />
                <span>{wsConnected ? 'Disponível para conexões' : 'Reconectando ao servidor...'}</span>
              </div>

              <button
                type="button"
                onClick={onToggleShareScreen}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isSharingScreen
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-[#0F213B] dark:bg-[#1668E8] hover:opacity-90 text-white'
                }`}
              >
                <MonitorUp className="w-3.5 h-3.5" />
                <span>{isSharingScreen ? 'Parar Transmissão' : 'Compartilhar Tela'}</span>
              </button>
            </div>
          </section>

          {/* Bottom Support / Admin CTA */}
          <section className="bg-[#E5EFFD] dark:bg-[#112442] border border-[#CFE0FA] dark:border-[#213B66] rounded-2xl p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-white dark:bg-[#0D1A30] flex items-center justify-center shrink-0">
                <Headphones className="w-5 h-5 text-[#1668E8] dark:text-[#60A5FA]" />
              </div>
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-[#0F1D33] dark:text-white truncate">
                  Suporte Técnico Profissional
                </div>
                <div className="text-[12px] text-[#526581] dark:text-[#9CB0CD] truncate">
                  Conecte, resolva e gerencie toda a rede.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="px-4 py-2 rounded-full bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Painel Admin</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
