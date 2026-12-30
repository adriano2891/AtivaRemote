import React, { useEffect, useRef, useState } from 'react';
import {
  Clipboard,
  FileUp,
  Keyboard,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Monitor,
  MonitorUp,
  MoreHorizontal,
  MousePointer2,
  PhoneOff,
  RotateCw,
  ShieldAlert,
  SlidersHorizontal,
  Unlock,
  Video,
  VideoOff,
} from 'lucide-react';
import type { ActiveSessionToken } from '../types';
import { formatDuration } from '../lib/format';

interface RemoteSessionViewProps {
  session: ActiveSessionToken | null;
  remoteStream: MediaStream | null;
  partnerOnline: boolean;
  wsRttMs: number | null;
  remoteCursor: { x: number; y: number } | null;
  lastRemoteEvent: string;
  isSharingOwnScreen: boolean;
  onStartShareOwnScreen: () => Promise<void>;
  onRequestPartnerShare: () => void;
  onSendControl: (type: string, payload: Record<string, unknown>) => void;
  onUpdateSession: (patch: Record<string, unknown>) => Promise<void>;
  onEndSession: (reason?: string) => Promise<void>;
  onOpenFiles: () => void;
  onOpenChat: () => void;
  onGoHome: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function RemoteSessionView({
  session,
  remoteStream,
  partnerOnline,
  wsRttMs,
  remoteCursor,
  lastRemoteEvent,
  isSharingOwnScreen,
  onStartShareOwnScreen,
  onRequestPartnerShare,
  onSendControl,
  onUpdateSession,
  onEndSession,
  onOpenFiles,
  onOpenChat,
  onGoHome,
  onNotify,
}: RemoteSessionViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [quality, setQuality] = useState<'auto' | 'high' | 'balanced' | 'performance'>('auto');
  const [fps, setFps] = useState<15 | 30 | 60>(30);
  const [monitorIndex, setMonitorIndex] = useState(0);
  const [mouseEnabled, setMouseEnabled] = useState(true);
  const [keyboardEnabled, setKeyboardEnabled] = useState(true);
  const [inputLocked, setInputLocked] = useState(false);
  const [recording, setRecording] = useState(false);
  const [openMenu, setOpenMenu] = useState<'quality' | 'monitors' | 'more' | null>(null);
  const [confirmReboot, setConfirmReboot] = useState(false);
  const [lastPointerSent, setLastPointerSent] = useState(0);

  useEffect(() => {
    if (videoRef.current && remoteStream) {
      videoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  useEffect(() => {
    if (!session) {
      setElapsedSec(0);
      return;
    }
    const startMs = new Date(session.startedAt).getTime();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [session]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!session || !keyboardEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      onSendControl('control:keyboard', {
        key: e.key,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session, keyboardEnabled, onSendControl]);

  if (!session) {
    return (
      <div className="max-w-[920px] mx-auto px-6 py-14 text-center">
        <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-10">
          <div className="w-14 h-14 rounded-2xl bg-[#EBF3FF] dark:bg-[#1A2F50] mx-auto flex items-center justify-center mb-5">
            <Monitor className="w-7 h-7 text-[#1668E8] dark:text-[#60A5FA]" />
          </div>
          <h2 className="text-[22px] font-bold text-[#0F1D33] dark:text-white mb-2">
            Nenhuma sessão remota ativa
          </h2>
          <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] max-w-md mx-auto mb-6">
            Volte para a tela inicial e conecte-se a um computador usando o ID de 9 dígitos e a senha temporária ou de acesso não supervisionado.
          </p>
          <button
            type="button"
            onClick={onGoHome}
            className="px-5 py-2.5 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white font-semibold text-[14px] transition-colors cursor-pointer"
          >
            Ir para Controle Remoto
          </button>
        </div>
      </div>
    );
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      onNotify('Tela cheia não permitida neste contexto.', 'info');
    }
  }

  function handlePointerMove(e: React.MouseEvent<HTMLDivElement>) {
    if (!mouseEnabled || inputLocked) return;
    const now = Date.now();
    if (now - lastPointerSent < 60) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setLastPointerSent(now);
    onSendControl('control:pointer', { x, y });
  }

  function handlePointerClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!mouseEnabled || inputLocked) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    onSendControl('control:click', { x, y, button: e.button });
  }

  async function handleQualityChange(next: 'auto' | 'high' | 'balanced' | 'performance', nextFps: 15 | 30 | 60) {
    setQuality(next);
    setFps(nextFps);
    setOpenMenu(null);
    onSendControl('control:quality', { quality: next, fps: nextFps });
    await onUpdateSession({ quality: next, fps: nextFps });
    onNotify(`Qualidade ajustada: ${next} (${nextFps} FPS).`, 'success');
  }

  async function handleMonitorChange(idx: number) {
    setMonitorIndex(idx);
    setOpenMenu(null);
    onSendControl('control:monitor-switch', { monitorIndex: idx });
    await onUpdateSession({ monitorIndex: idx });
    onNotify(idx === 3 ? 'Exibindo todos os monitores.' : `Alternado para Monitor ${idx + 1}.`, 'info');
  }

  async function handleToggleLockInput() {
    const next = !inputLocked;
    setInputLocked(next);
    setOpenMenu(null);
    onSendControl('control:lock-input', { locked: next });
    await onUpdateSession({ inputLocked: next });
    onNotify(next ? 'Entrada remota bloqueada.' : 'Entrada remota liberada.', 'info');
  }

  async function handleSyncClipboard() {
    setOpenMenu(null);
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        onSendControl('control:clipboard', { text: text.slice(0, 5000) });
        onNotify('Área de transferência enviada ao computador remoto.', 'success');
      } else {
        onNotify('A área de transferência local está vazia.', 'info');
      }
    } catch {
      onNotify('Permissão de leitura da área de transferência negada pelo navegador.', 'info');
    }
  }

  function handleShortcut(combo: string) {
    setOpenMenu(null);
    onSendControl('control:shortcut', { combo });
    onNotify(`Atalho ${combo} enviado.`, 'info');
  }

  async function handleToggleRecording() {
    setOpenMenu(null);
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      await onUpdateSession({ recording: false });
      return;
    }
    if (!remoteStream) {
      onNotify('Inicie a transmissão de tela antes de gravar a sessão.', 'error');
      return;
    }
    try {
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(remoteStream, { mimeType: 'video/webm' });
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `conectapro-sessao-${session?.targetDeviceCode.replace(/\s+/g, '') || 'remota'}.webm`;
        a.click();
        URL.revokeObjectURL(url);
        onNotify('Gravação da sessão salva em formato WebM.', 'success');
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
      await onUpdateSession({ recording: true });
      onNotify('Gravação autorizada da sessão iniciada.', 'info');
    } catch {
      onNotify('Não foi possível iniciar a gravação neste navegador.', 'error');
    }
  }

  function handleConfirmReboot() {
    setConfirmReboot(false);
    onSendControl('control:reboot-request', { sessionId: session?.sessionId });
    onNotify('Solicitação de reinicialização remota enviada com reconexão automática.', 'info');
  }

  return (
    <div
      ref={containerRef}
      className="flex flex-col h-[calc(100vh-56px)] bg-[#0A1628] text-white overflow-hidden select-none relative"
    >
      {/* Top Session Toolbar (Matches Screenshot 02) */}
      <div className="bg-[#0F213B] border-b border-[#1E3558] px-4 py-2.5 flex items-center justify-between gap-4 z-20 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={toggleFullscreen}
            className="px-3 py-1.5 rounded-lg hover:bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span>{isFullscreen ? 'Sair' : 'Tela Cheia'}</span>
          </button>

          {/* Qualidade Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'quality' ? null : 'quality')}
              className="px-3 py-1.5 rounded-lg hover:bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>Qualidade</span>
            </button>
            {openMenu === 'quality' && (
              <div className="absolute left-0 mt-2 w-60 rounded-xl bg-[#122643] border border-[#24406B] shadow-xl p-2 z-30">
                <div className="text-[11px] font-semibold text-[#8CA7CE] px-2.5 py-1">Qualidade de vídeo</div>
                {([
                  ['auto', 'Automática (adaptativa)'],
                  ['high', 'Alta (1080p nítido)'],
                  ['balanced', 'Equilibrada'],
                  ['performance', 'Desempenho (baixa latência)'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleQualityChange(key, fps)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[13px] cursor-pointer ${
                      quality === key ? 'bg-[#1668E8] text-white' : 'text-[#D7E4F8] hover:bg-white/10'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <div className="h-px bg-[#24406B] my-1.5" />
                <div className="text-[11px] font-semibold text-[#8CA7CE] px-2.5 py-1">Taxa de quadros (FPS)</div>
                <div className="flex items-center gap-1 px-1.5 pb-1">
                  {([15, 30, 60] as const).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => handleQualityChange(quality, rate)}
                      className={`flex-1 py-1 rounded-md text-[12px] font-mono tabular-nums cursor-pointer ${
                        fps === rate ? 'bg-[#1668E8] text-white' : 'bg-white/5 text-[#CBD8EE] hover:bg-white/10'
                      }`}
                    >
                      {rate}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Monitores Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'monitors' ? null : 'monitors')}
              className="px-3 py-1.5 rounded-lg hover:bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Monitor className="w-4 h-4" />
              <span>Monitores</span>
            </button>
            {openMenu === 'monitors' && (
              <div className="absolute left-0 mt-2 w-52 rounded-xl bg-[#122643] border border-[#24406B] shadow-xl p-2 z-30">
                {[
                  [0, 'Monitor 1 (Principal)'],
                  [1, 'Monitor 2 (Estendido)'],
                  [3, 'Visualizar Todos'],
                ].map(([idx, label]) => (
                  <button
                    key={String(idx)}
                    type="button"
                    onClick={() => handleMonitorChange(Number(idx))}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[13px] cursor-pointer ${
                      monitorIndex === idx ? 'bg-[#1668E8] text-white' : 'text-[#D7E4F8] hover:bg-white/10'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenFiles}
            className="px-3 py-1.5 rounded-lg hover:bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileUp className="w-4 h-4" />
            <span>Transferir Arquivos</span>
          </button>

          <button
            type="button"
            onClick={onOpenChat}
            className="px-3 py-1.5 rounded-lg hover:bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <MessageSquare className="w-4 h-4" />
            <span>Chat</span>
          </button>

          {/* Mais Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu(openMenu === 'more' ? null : 'more')}
              className="px-3 py-1.5 rounded-lg hover:bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <MoreHorizontal className="w-4 h-4" />
              <span>Mais</span>
            </button>
            {openMenu === 'more' && (
              <div className="absolute left-0 mt-2 w-60 rounded-xl bg-[#122643] border border-[#24406B] shadow-xl p-2 z-30">
                <button
                  type="button"
                  onClick={handleSyncClipboard}
                  className="w-full text-left px-2.5 py-2 rounded-lg text-[13px] text-[#D7E4F8] hover:bg-white/10 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Clipboard className="w-4 h-4" />
                  <span>Sincronizar Clipboard</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleRecording}
                  className="w-full text-left px-2.5 py-2 rounded-lg text-[13px] text-[#D7E4F8] hover:bg-white/10 inline-flex items-center gap-2 cursor-pointer"
                >
                  {recording ? <VideoOff className="w-4 h-4 text-red-400" /> : <Video className="w-4 h-4" />}
                  <span>{recording ? 'Parar Gravação' : 'Gravar Sessão (WebM)'}</span>
                </button>
                <div className="h-px bg-[#24406B] my-1.5" />
                <div className="text-[11px] font-semibold text-[#8CA7CE] px-2.5 py-1">Atalhos de teclado</div>
                {['Ctrl+Alt+Del', 'Alt+Tab', 'Win+R'].map((combo) => (
                  <button
                    key={combo}
                    type="button"
                    onClick={() => handleShortcut(combo)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-[13px] font-mono text-[#D7E4F8] hover:bg-white/10 cursor-pointer"
                  >
                    {combo}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="text-[13px] text-[#B7C9E4] flex items-center gap-2 whitespace-nowrap shrink-0">
          <span className="font-semibold text-white">{session.targetDeviceName}</span>
          <span>·</span>
          <span className="font-mono tabular-nums">{session.targetDeviceCode}</span>
        </div>
      </div>

      {/* Main Viewport Canvas */}
      <div
        className="flex-1 relative flex items-center justify-center overflow-hidden bg-gradient-to-br from-[#0F274A] via-[#0B1D38] to-[#081529]"
        onMouseMove={handlePointerMove}
        onClick={handlePointerClick}
      >
        {remoteStream ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-contain"
          />
        ) : (
          <div className="max-w-lg w-full mx-6 rounded-2xl bg-[#0F213B]/90 border border-[#233D65] p-8 text-center backdrop-blur-md">
            <div className="w-14 h-14 rounded-2xl bg-[#1668E8]/20 border border-[#3B82F6]/30 mx-auto flex items-center justify-center mb-4">
              <MonitorUp className="w-7 h-7 text-[#60A5FA]" />
            </div>
            <h3 className="text-[19px] font-bold text-white mb-2">
              {partnerOnline ? 'Sessão conectada — aguardando vídeo' : 'Sessão registrada — dispositivo offline'}
            </h3>
            <p className="text-[14px] text-[#AFC3E0] leading-relaxed mb-6">
              {partnerOnline
                ? 'O computador parceiro está online via sinalização WebSocket. Solicite o compartilhamento de tela ou compartilhe sua própria tela para transmitir via WebRTC.'
                : 'O computador parceiro não está conectado neste momento. Assim que o cliente abrir com este ID, a transmissão P2P será iniciada automaticamente.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              {partnerOnline && (
                <button
                  type="button"
                  onClick={onRequestPartnerShare}
                  className="px-4 py-2.5 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold cursor-pointer"
                >
                  Solicitar Tela Remota
                </button>
              )}
              <button
                type="button"
                onClick={onStartShareOwnScreen}
                className="px-4 py-2.5 rounded-xl border border-[#335487] bg-[#162C4E] hover:bg-[#1E3A66] text-white text-[13px] font-semibold cursor-pointer"
              >
                {isSharingOwnScreen ? 'Tela Compartilhada Ativa' : 'Compartilhar Minha Tela'}
              </button>
            </div>
            {lastRemoteEvent && (
              <div className="mt-5 pt-4 border-t border-[#1E3558] text-[12px] font-mono text-[#8FAAD1]">
                Último comando: {lastRemoteEvent}
              </div>
            )}
          </div>
        )}

        {/* Remote Cursor Indicator (when incoming pointer event arrives) */}
        {remoteCursor && (
          <div
            className="pointer-events-none absolute w-4 h-4 -translate-x-1 -translate-y-1 z-20"
            style={{ left: `${remoteCursor.x * 100}%`, top: `${remoteCursor.y * 100}%` }}
          >
            <MousePointer2 className="w-4 h-4 text-[#60A5FA] fill-[#1668E8]" />
          </div>
        )}

        {/* Floating Status Card Top-Right (Matches Screenshot 02) */}
        <div className="absolute top-4 right-4 rounded-2xl bg-[#0A172B]/90 border border-[#223B61] backdrop-blur-md px-4 py-3 min-w-[190px] z-20">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                session.status === 'active'
                  ? 'bg-[#22C55E]'
                  : session.status === 'pending'
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#94A3B8]'
              }`}
            />
            <span>
              {session.status === 'pending'
                ? 'Aguardando aceite'
                : recording
                  ? 'Gravando sessão'
                  : 'Conexão ativa'}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-4">
            <span className="font-mono tabular-nums text-[16px] font-semibold text-[#E2ECF9]">
              {formatDuration(elapsedSec)}
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#7BE495]">
              {wsRttMs !== null ? `${wsRttMs} ms` : 'WebRTC'}
            </span>
          </div>
          {inputLocked && (
            <div className="mt-1.5 text-[11px] font-semibold text-amber-300 flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>Entrada remota bloqueada</span>
            </div>
          )}
        </div>

        {/* Floating Bottom Control Dock (Matches Screenshot 02) */}
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-2xl bg-[#0B1A30]/92 border border-[#233D65] backdrop-blur-md px-3 py-2 flex items-center gap-1 shadow-2xl z-20">
          <button
            type="button"
            onClick={() => setMouseEnabled((v) => !v)}
            className={`px-3.5 py-2 rounded-xl flex flex-col items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              mouseEnabled ? 'text-white bg-white/10' : 'text-[#8FAAD1] hover:bg-white/5'
            }`}
          >
            <MousePointer2 className="w-4 h-4" />
            <span>Mover</span>
          </button>

          <button
            type="button"
            onClick={() => setKeyboardEnabled((v) => !v)}
            className={`px-3.5 py-2 rounded-xl flex flex-col items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              keyboardEnabled ? 'text-white bg-white/10' : 'text-[#8FAAD1] hover:bg-white/5'
            }`}
          >
            <Keyboard className="w-4 h-4" />
            <span>Teclado</span>
          </button>

          <button
            type="button"
            onClick={() => handleMonitorChange((monitorIndex + 1) % 2)}
            className="px-3.5 py-2 rounded-xl flex flex-col items-center gap-1 text-[11px] font-medium text-[#E2ECF9] hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Monitor className="w-4 h-4" />
            <span>Monitores</span>
          </button>

          <button
            type="button"
            onClick={handleToggleLockInput}
            className={`px-3.5 py-2 rounded-xl flex flex-col items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
              inputLocked ? 'text-amber-300 bg-amber-500/20' : 'text-[#E2ECF9] hover:bg-white/10'
            }`}
          >
            {inputLocked ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
            <span>{inputLocked ? 'Desbloquear' : 'Bloquear'}</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmReboot(true)}
            className="px-3.5 py-2 rounded-xl flex flex-col items-center gap-1 text-[11px] font-medium text-[#E2ECF9] hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCw className="w-4 h-4" />
            <span>Reiniciar</span>
          </button>

          <div className="w-px h-8 bg-[#25406A] mx-1" />

          <button
            type="button"
            onClick={() => onEndSession('Encerrada pelo operador')}
            className="px-4 py-2 rounded-xl flex flex-col items-center gap-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            <PhoneOff className="w-4 h-4" />
            <span>Encerrar</span>
          </button>
        </div>
      </div>

      {/* Confirm Remote Restart Modal */}
      {confirmReboot && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl max-w-md w-full p-6 text-[#0F1D33] dark:text-white">
            <h3 className="text-[18px] font-bold mb-2">Confirmar reinicialização remota</h3>
            <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mb-5">
              O computador <strong>{session.targetDeviceName}</strong> receberá uma solicitação autorizada de reinicialização. O cliente ConectaPro tentará reconectar automaticamente após o boot.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmReboot(false)}
                className="px-4 py-2 rounded-xl border border-[#CEDBF0] dark:border-[#2A4166] text-[13px] font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmReboot}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[13px] font-semibold cursor-pointer"
              >
                Autorizar Reinício
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
