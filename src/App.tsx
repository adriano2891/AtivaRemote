import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  FileText,
  Home,
  Info,
  Menu,
  MessageSquare,
  Monitor,
  Moon,
  Settings,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import type {
  ActiveSessionToken,
  ChatMessage,
  DeviceRecord,
  NavSection,
  ThemeMode,
} from './types';
import { apiFetch, getWebSocketUrl } from './lib/api';
import { detectClientOs } from './lib/format';
import { BrandLogo } from './components/BrandLogo';
import { HomeView } from './components/HomeView';
import { RemoteSessionView } from './components/RemoteSessionView';
import { FileTransferView } from './components/FileTransferView';
import { ChatView } from './components/ChatView';
import { DevicesView } from './components/DevicesView';
import { ReportsView } from './components/ReportsView';
import { AdminView } from './components/AdminView';
import { SettingsView } from './components/SettingsView';
import { AboutView } from './components/AboutView';

interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

interface IncomingSessionRequest {
  sessionId: string;
  sourceDeviceCode: string;
  sourceOperatorName: string;
  mode: 'supervised' | 'unattended';
  requiresConsent: boolean;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Início', icon: Home },
  { id: 'devices', label: 'Computadores', icon: Monitor },
  { id: 'files', label: 'Transferências', icon: ArrowLeftRight },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'reports', label: 'Relatórios', icon: FileText },
  { id: 'admin', label: 'Painel Admin', icon: Shield },
  { id: 'settings', label: 'Configurações', icon: Settings },
  { id: 'about', label: 'Sobre', icon: Info },
];

export default function App() {
  const [section, setSection] = useState<NavSection>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return (localStorage.getItem('conectapro_theme') as ThemeMode) || 'light';
    } catch {
      return 'light';
    }
  });
  const [operatorName, setOperatorName] = useState<string>(() => {
    try {
      return localStorage.getItem('conectapro_operator') || 'Operador';
    } catch {
      return 'Operador';
    }
  });

  // Local device identity
  const [localDeviceCode, setLocalDeviceCode] = useState('');
  const [localTempPassword, setLocalTempPassword] = useState('');
  const [localDeviceName, setLocalDeviceName] = useState('Este Computador');

  // Shared server state
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsRttMs, setWsRttMs] = useState<number | null>(null);
  const [onlineCodes, setOnlineCodes] = useState<Set<string>>(new Set());

  // Session & WebRTC state
  const [activeSession, setActiveSession] = useState<ActiveSessionToken | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [incomingRequest, setIncomingRequest] = useState<IncomingSessionRequest | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isSharingScreen, setIsSharingScreen] = useState(false);
  const [remoteCursor, setRemoteCursor] = useState<{ x: number; y: number } | null>(null);
  const [lastRemoteEvent, setLastRemoteEvent] = useState('');
  const [transferTargetCode, setTransferTargetCode] = useState<string | undefined>(undefined);
  const [prefillPartnerId, setPrefillPartnerId] = useState<string>('');

  // Real-time chat state
  const [activeThreadId, setActiveThreadId] = useState('geral');
  const [messagesByThread, setMessagesByThread] = useState<Record<string, ChatMessage[]>>({});

  // Toast feedback
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localShareStreamRef = useRef<MediaStream | null>(null);
  const activePeerTargetRef = useRef<string>('');
  const localDeviceCodeRef = useRef<string>('');
  const operatorNameRef = useRef<string>(operatorName);

  useEffect(() => {
    localDeviceCodeRef.current = localDeviceCode;
  }, [localDeviceCode]);

  useEffect(() => {
    operatorNameRef.current = operatorName;
    try {
      localStorage.setItem('conectapro_operator', operatorName);
    } catch {
      // ignore storage error
    }
  }, [operatorName]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('conectapro_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const notify = useCallback((message: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const code = localDeviceCodeRef.current;
      const data = await apiFetch<{ devices: DeviceRecord[]; groups: string[] }>(
        `/api/devices${code ? `?currentCode=${encodeURIComponent(code)}` : ''}`,
      );
      setDevices(data.devices);
      setGroups(data.groups);
    } catch {
      // Silent retry next poll/presence update
    }
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const closePeerConnection = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    setRemoteStream(null);
  }, []);

  const ensurePeerConnection = useCallback(
    async (targetDeviceCode: string): Promise<RTCPeerConnection> => {
      activePeerTargetRef.current = targetDeviceCode;
      if (pcRef.current) {
        return pcRef.current;
      }
      let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
      try {
        const cfg = await apiFetch<{ iceServers: RTCIceServer[] }>('/api/ice-config');
        if (Array.isArray(cfg.iceServers) && cfg.iceServers.length > 0) {
          iceServers = cfg.iceServers;
        }
      } catch {
        // Use default STUN server
      }

      const pc = new RTCPeerConnection({ iceServers });
      pc.onicecandidate = (ev) => {
        if (ev.candidate && activePeerTargetRef.current) {
          sendWs({
            type: 'webrtc:ice-candidate',
            targetDeviceCode: activePeerTargetRef.current,
            candidate: ev.candidate,
          });
        }
      };
      pc.ontrack = (ev) => {
        const [stream] = ev.streams;
        if (stream) {
          setRemoteStream(stream);
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          setRemoteStream(null);
        }
      };

      if (localShareStreamRef.current) {
        localShareStreamRef.current.getTracks().forEach((track) => {
          pc.addTrack(track, localShareStreamRef.current!);
        });
      }

      pcRef.current = pc;
      return pc;
    },
    [sendWs],
  );

  const stopShareScreen = useCallback(() => {
    if (localShareStreamRef.current) {
      localShareStreamRef.current.getTracks().forEach((t) => t.stop());
      localShareStreamRef.current = null;
    }
    setIsSharingScreen(false);
    if (activePeerTargetRef.current) {
      sendWs({ type: 'webrtc:share-stopped', targetDeviceCode: activePeerTargetRef.current });
    }
    closePeerConnection();
  }, [sendWs, closePeerConnection]);

  const startShareScreen = useCallback(
    async (targetCode?: string) => {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        notify('Este navegador não oferece suporte à captura de tela (getDisplayMedia).', 'error');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 60 } },
          audio: false,
        });
        localShareStreamRef.current = stream;
        setIsSharingScreen(true);

        stream.getVideoTracks()[0].addEventListener('ended', () => {
          stopShareScreen();
        });

        const dest = targetCode || activePeerTargetRef.current;
        if (dest) {
          closePeerConnection();
          const pc = await ensurePeerConnection(dest);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendWs({
            type: 'webrtc:offer',
            targetDeviceCode: dest,
            offer,
          });
          notify('Tela compartilhada e transmitida via WebRTC.', 'success');
        } else {
          // Loopback preview when testing alone
          setRemoteStream(stream);
          notify('Captura de tela ativa. Conecte outro dispositivo ou abra outra aba para assistir.', 'info');
        }
      } catch {
        notify('Compartilhamento de tela cancelado pelo usuário.', 'info');
      }
    },
    [closePeerConnection, ensurePeerConnection, notify, sendWs, stopShareScreen],
  );

  const handleToggleShareScreen = useCallback(async () => {
    if (isSharingScreen) {
      stopShareScreen();
      notify('Transmissão de tela encerrada.', 'info');
    } else {
      await startShareScreen(activeSession?.targetDeviceCode);
    }
  }, [isSharingScreen, stopShareScreen, startShareScreen, activeSession, notify]);

  // Register local device on first boot
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ device: DeviceRecord; tempPassword: string }>('/api/local/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Este Computador',
        os: detectClientOs(),
        ownerUser: operatorNameRef.current,
      }),
    })
      .then((resp) => {
        if (cancelled) return;
        setLocalDeviceCode(resp.device.deviceCode);
        setLocalDeviceName(resp.device.name);
        setLocalTempPassword(resp.tempPassword);
        localDeviceCodeRef.current = resp.device.deviceCode;
        refreshDevices();
      })
      .catch((err) => {
        if (!cancelled) {
          notify(err instanceof Error ? err.message : 'Erro ao registrar este computador.', 'error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [notify, refreshDevices]);

  // WebSocket signaling with automatic reconnection
  useEffect(() => {
    if (!localDeviceCode) return;
    let disposed = false;
    let reconnectTimer: number | undefined;
    let pingTimer: number | undefined;

    const connectWs = () => {
      if (disposed) return;
      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        ws.send(
          JSON.stringify({
            type: 'device:register',
            deviceCode: localDeviceCode,
            deviceName: localDeviceName,
            operatorName: operatorNameRef.current,
          }),
        );
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
          }
        }, 12000);
        ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }
        const type = String(msg.type || '');

        if (type === 'pong' && typeof msg.ts === 'number') {
          setWsRttMs(Math.max(1, Date.now() - msg.ts));
          return;
        }

        if (type === 'device:presence' && Array.isArray(msg.onlineDeviceCodes)) {
          const digitsSet = new Set(msg.onlineDeviceCodes.map((c) => String(c).replace(/\D/g, '')));
          setOnlineCodes(digitsSet);
          refreshDevices();
          return;
        }

        if (type === 'chat:message' && msg.message) {
          const chatMsg = msg.message as ChatMessage;
          setMessagesByThread((prev) => {
            const list = prev[chatMsg.threadId] || [];
            if (list.some((m) => m.id === chatMsg.id)) return prev;
            return { ...prev, [chatMsg.threadId]: [...list, chatMsg] };
          });
          if (chatMsg.senderCode !== localDeviceCodeRef.current) {
            notify(`Nova mensagem de ${chatMsg.senderName}`, 'info');
          }
          return;
        }

        if (type === 'session:incoming') {
          const req = msg as unknown as IncomingSessionRequest;
          activePeerTargetRef.current = req.sourceDeviceCode;
          if (req.requiresConsent) {
            setIncomingRequest(req);
          } else {
            notify(`${req.sourceOperatorName} iniciou sessão não supervisionada autorizada.`, 'info');
            await startShareScreen(req.sourceDeviceCode);
          }
          return;
        }

        if (type === 'session:accepted') {
          setActiveSession((prev) => (prev ? { ...prev, status: 'active' } : null));
          notify('Conexão autorizada pelo computador remoto!', 'success');
          return;
        }

        if (type === 'session:ended' || type === 'admin:revoked') {
          closePeerConnection();
          setActiveSession(null);
          setIncomingRequest(null);
          notify(
            type === 'admin:revoked'
              ? 'Sessão revogada pelo administrador.'
              : `Sessão encerrada: ${String(msg.reason || 'finalizada')}.`,
            'info',
          );
          refreshDevices();
          return;
        }

        if (type === 'webrtc:request-share' && msg.fromDeviceCode) {
          const caller = String(msg.fromDeviceCode);
          activePeerTargetRef.current = caller;
          notify('O operador solicitou o compartilhamento de tela.', 'info');
          await startShareScreen(caller);
          return;
        }

        if (type === 'webrtc:offer' && msg.offer && msg.fromDeviceCode) {
          const pc = await ensurePeerConnection(String(msg.fromDeviceCode));
          await pc.setRemoteDescription(new RTCSessionDescription(msg.offer as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendWs({
            type: 'webrtc:answer',
            targetDeviceCode: String(msg.fromDeviceCode),
            answer,
          });
          return;
        }

        if (type === 'webrtc:answer' && msg.answer && pcRef.current) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(msg.answer as RTCSessionDescriptionInit));
          return;
        }

        if (type === 'webrtc:ice-candidate' && msg.candidate && pcRef.current) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
          } catch {
            // Ignore late ICE candidate
          }
          return;
        }

        if (type === 'control:pointer') {
          setRemoteCursor({ x: Number(msg.x || 0), y: Number(msg.y || 0) });
          return;
        }
        if (type === 'control:click') {
          setLastRemoteEvent(`Clique (${Math.round(Number(msg.x || 0) * 100)}%, ${Math.round(Number(msg.y || 0) * 100)}%)`);
          return;
        }
        if (type === 'control:keyboard') {
          setLastRemoteEvent(`Tecla: ${String(msg.key || '')}`);
          return;
        }
        if (type === 'control:shortcut') {
          setLastRemoteEvent(`Atalho: ${String(msg.combo || '')}`);
          notify(`Atalho remoto recebido: ${String(msg.combo || '')}`, 'info');
          return;
        }
        if (type === 'control:clipboard' && msg.text) {
          setLastRemoteEvent('Clipboard sincronizado');
          try {
            await navigator.clipboard.writeText(String(msg.text));
          } catch {
            // Browser may block background clipboard write
          }
          notify('Texto recebido na área de transferência.', 'info');
          return;
        }
        if (type === 'control:lock-input') {
          setLastRemoteEvent(msg.locked ? 'Entrada bloqueada' : 'Entrada liberada');
          notify(msg.locked ? 'Entrada remota bloqueada pelo operador.' : 'Entrada remota liberada.', 'info');
          return;
        }
        if (type === 'control:reboot-request') {
          setLastRemoteEvent('Reinicialização solicitada');
          notify('Solicitação autorizada de reinicialização remota recebida.', 'info');
          return;
        }
        if (type === 'transfer:completed' && msg.transfer) {
          notify(`Arquivo recebido: ${(msg.transfer as { fileName: string }).fileName}`, 'success');
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (pingTimer) window.clearInterval(pingTimer);
        if (!disposed) {
          reconnectTimer = window.setTimeout(connectWs, 2500);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connectWs();

    return () => {
      disposed = true;
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, [localDeviceCode, localDeviceName, refreshDevices, ensurePeerConnection, sendWs, startShareScreen, closePeerConnection, notify]);

  async function handleRotatePassword() {
    if (!localDeviceCode) return;
    try {
      const resp = await apiFetch<{ tempPassword: string }>('/api/local/rotate-password', {
        method: 'POST',
        body: JSON.stringify({ deviceCode: localDeviceCode }),
      });
      setLocalTempPassword(resp.tempPassword);
      notify('Nova senha temporária gerada com sucesso.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao gerar senha.', 'error');
    }
  }

  async function handleConnect(partnerId: string, password: string) {
    setConnecting(true);
    setConnectError('');
    try {
      const resp = await apiFetch<{
        session: { id: string; targetDeviceCode: string; targetDeviceName: string; mode: 'supervised' | 'unattended'; status: 'pending' | 'active'; startedAt: string };
        sessionToken: string;
        partnerOnline: boolean;
        permissions: ActiveSessionToken['permissions'];
      }>('/api/sessions/connect', {
        method: 'POST',
        body: JSON.stringify({
          partnerId,
          password,
          sourceDeviceCode: localDeviceCode,
          operatorName,
        }),
      });

      activePeerTargetRef.current = resp.session.targetDeviceCode;
      setActiveSession({
        sessionId: resp.session.id,
        sessionToken: resp.sessionToken,
        targetDeviceCode: resp.session.targetDeviceCode,
        targetDeviceName: resp.session.targetDeviceName,
        mode: resp.session.mode,
        status: resp.session.status,
        permissions: resp.permissions,
        startedAt: resp.session.startedAt,
      });
      setSection('remote');
      notify(
        resp.partnerOnline
          ? 'Conectado! Aguardando consentimento ou vídeo remoto.'
          : 'Sessão aberta. Dispositivo parceiro está offline no momento.',
        'success',
      );
      await refreshDevices();
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Não foi possível conectar.');
    } finally {
      setConnecting(false);
    }
  }

  async function handleEndSession(reason = 'Encerrada pelo operador') {
    if (!activeSession) return;
    try {
      await apiFetch(`/api/sessions/${activeSession.sessionId}/end`, {
        method: 'POST',
        body: JSON.stringify({ reason, actor: operatorName }),
      });
    } catch {
      // Ensure local cleanup even if network drops
    }
    closePeerConnection();
    setActiveSession(null);
    activePeerTargetRef.current = '';
    setSection('home');
    notify('Sessão remota encerrada.', 'info');
    await refreshDevices();
  }

  async function handleUpdateSession(patch: Record<string, unknown>) {
    if (!activeSession) return;
    await apiFetch(`/api/sessions/${activeSession.sessionId}/update`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }).catch(() => {});
  }

  async function handleToggleFavorite(dev: DeviceRecord) {
    try {
      await apiFetch(`/api/devices/${dev.id}`, {
        method: 'PUT',
        body: JSON.stringify({ favorite: !dev.favorite }),
      });
      await refreshDevices();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao atualizar favorito.', 'error');
    }
  }

  function handleConsentDecision(accepted: boolean) {
    if (!incomingRequest) return;
    sendWs({
      type: 'session:consent',
      sessionId: incomingRequest.sessionId,
      accepted,
    });
    const callerCode = incomingRequest.sourceDeviceCode;
    setIncomingRequest(null);
    if (accepted) {
      notify('Acesso autorizado. Escolha a tela ou janela para compartilhar.', 'success');
      startShareScreen(callerCode);
    } else {
      notify('Solicitação de acesso recusada.', 'info');
    }
  }

  const handleSetThreadMessages = useCallback((threadId: string, messages: ChatMessage[]) => {
    setMessagesByThread((prev) => ({ ...prev, [threadId]: messages }));
  }, []);

  const handleSendChatMessage = useCallback(
    (threadId: string, text: string) => {
      sendWs({
        type: 'chat:send',
        threadId,
        text,
        senderCode: localDeviceCode,
        senderName: operatorName,
        senderRole: 'operator',
      });
    },
    [sendWs, localDeviceCode, operatorName],
  );

  const partnerOnline = activeSession
    ? onlineCodes.has(activeSession.targetDeviceCode.replace(/\D/g, ''))
    : false;

  const sectionLabel =
    section === 'remote'
      ? 'Controle Remoto'
      : NAV_ITEMS.find((n) => n.id === section)?.label || 'Início';

  return (
    <div className="min-h-screen flex bg-[#F2F6FC] dark:bg-[#0A1424] text-[#0F1D33] dark:text-[#EDF2FB]">
      {/* Desktop Navy Sidebar (Matches Screenshots 01 & 04) */}
      <aside className="hidden lg:flex lg:flex-col w-[236px] shrink-0 bg-[#0F213B] dark:bg-[#081221] text-white border-r border-[#172B49] dark:border-[#13223A]">
        <div className="h-[68px] px-5 bg-white dark:bg-[#0D1A30] border-b border-[#DCE6F5] dark:border-[#1A2D4C] flex items-center">
          <BrandLogo />
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-[14px] font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#1668E8] text-white font-semibold'
                    : 'text-[#C8D6EB] hover:bg-white/8 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-[#1D3252] flex items-center gap-2.5 text-[13px] font-medium text-[#D5E2F5]">
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${wsConnected ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'}`} />
          <span>{wsConnected ? 'Online' : 'Reconectando'}</span>
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[82vw] bg-[#0F213B] text-white flex flex-col h-full shadow-2xl">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#1D3252]">
              <BrandLogo onDark />
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-white/80 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 rounded-xl text-[14px] font-medium flex items-center gap-3 cursor-pointer ${
                      active ? 'bg-[#1668E8] text-white' : 'text-[#C8D6EB] hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 conectapro-canvas">
        {/* Compact Top Bar */}
        <header className="h-[56px] bg-white/85 dark:bg-[#0D1A30]/90 backdrop-blur-md border-b border-[#DCE6F5] dark:border-[#1B2E4D] px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu"
              className="lg:hidden p-2 rounded-lg hover:bg-[#EDF3FC] dark:hover:bg-[#192B47] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="lg:hidden">
              <BrandLogo compact />
            </div>
            <div className="text-[13px] font-medium text-[#526581] dark:text-[#9CB0CD] truncate">
              ConectaPro / <span className="text-[#0F1D33] dark:text-white font-semibold">{sectionLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activeSession && section !== 'remote' && (
              <button
                type="button"
                onClick={() => setSection('remote')}
                className="px-3 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Sessão Ativa</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Ativar tema escuro' : 'Ativar tema claro'}
              className="p-2 rounded-lg border border-[#DCE6F5] dark:border-[#223656] bg-white dark:bg-[#111F36] hover:bg-[#F1F5FC] dark:hover:bg-[#182B47] text-[#334866] dark:text-[#CBD8EE] transition-colors cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Active View */}
        <main className="flex-1 overflow-y-auto">
          {section === 'home' && (
            <HomeView
              localDeviceCode={localDeviceCode}
              localTempPassword={localTempPassword}
              localDeviceName={localDeviceName}
              prefillPartnerId={prefillPartnerId}
              wsConnected={wsConnected}
              isSharingScreen={isSharingScreen}
              devices={devices}
              connecting={connecting}
              connectError={connectError}
              onConnect={handleConnect}
              onRotatePassword={handleRotatePassword}
              onToggleFavorite={handleToggleFavorite}
              onToggleShareScreen={handleToggleShareScreen}
              onNavigate={setSection}
              onClearConnectError={() => setConnectError('')}
              onNotify={notify}
            />
          )}

          {section === 'remote' && (
            <RemoteSessionView
              session={activeSession}
              remoteStream={remoteStream}
              partnerOnline={partnerOnline}
              wsRttMs={wsRttMs}
              remoteCursor={remoteCursor}
              lastRemoteEvent={lastRemoteEvent}
              isSharingOwnScreen={isSharingScreen}
              onStartShareOwnScreen={handleToggleShareScreen}
              onRequestPartnerShare={() => {
                if (activeSession) {
                  sendWs({ type: 'webrtc:request-share', targetDeviceCode: activeSession.targetDeviceCode });
                  notify('Solicitação de tela enviada ao computador remoto.', 'info');
                }
              }}
              onSendControl={(type, payload) => {
                if (activeSession) {
                  sendWs({ type, targetDeviceCode: activeSession.targetDeviceCode, ...payload });
                }
              }}
              onUpdateSession={handleUpdateSession}
              onEndSession={handleEndSession}
              onOpenFiles={() => {
                setTransferTargetCode(activeSession?.targetDeviceCode);
                setSection('files');
              }}
              onOpenChat={() => {
                if (activeSession) {
                  setActiveThreadId(`dev-${activeSession.targetDeviceCode.replace(/\s+/g, '')}`);
                }
                setSection('chat');
              }}
              onGoHome={() => setSection('home')}
              onNotify={notify}
            />
          )}

          {section === 'devices' && (
            <DevicesView
              devices={devices}
              groups={groups}
              onRefresh={refreshDevices}
              onQuickConnect={(deviceCode) => {
                setPrefillPartnerId(deviceCode);
                setSection('home');
                notify('ID preenchido. Informe a senha do computador para conectar.', 'info');
              }}
              onNotify={notify}
            />
          )}

          {section === 'files' && (
            <FileTransferView
              devices={devices}
              initialRemoteDeviceCode={transferTargetCode}
              operatorName={operatorName}
              onNotify={notify}
            />
          )}

          {section === 'chat' && (
            <ChatView
              devices={devices}
              activeThreadId={activeThreadId}
              messagesByThread={messagesByThread}
              localDeviceCode={localDeviceCode}
              operatorName={operatorName}
              wsConnected={wsConnected}
              onSelectThread={setActiveThreadId}
              onSetThreadMessages={handleSetThreadMessages}
              onSendChatMessage={handleSendChatMessage}
              onNotify={notify}
            />
          )}

          {section === 'reports' && <ReportsView onNotify={notify} />}
          {section === 'admin' && <AdminView onNotify={notify} />}
          {section === 'settings' && (
            <SettingsView
              theme={theme}
              onThemeChange={setTheme}
              operatorName={operatorName}
              onOperatorNameChange={setOperatorName}
              onNotify={notify}
            />
          )}
          {section === 'about' && (
            <AboutView wsConnected={wsConnected} wsRttMs={wsRttMs} onNotify={notify} />
          )}
        </main>
      </div>

      {/* Explicit Supervised Connection Consent Modal */}
      {incomingRequest && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <h3 className="text-[19px] font-bold text-[#0F1D33] dark:text-white mb-2">
              Solicitação de Acesso Remoto
            </h3>
            <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] leading-relaxed mb-5">
              <strong>{incomingRequest.sourceOperatorName}</strong> ({incomingRequest.sourceDeviceCode}) deseja visualizar e controlar este computador. Nenhuma conexão é iniciada sem o seu consentimento explícito.
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => handleConsentDecision(false)}
                className="px-4 py-2.5 rounded-xl border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[13px] font-semibold cursor-pointer"
              >
                Recusar
              </button>
              <button
                type="button"
                onClick={() => handleConsentDecision(true)}
                className="px-4 py-2.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-[13px] font-semibold cursor-pointer"
              >
                Aceitar e Compartilhar Tela
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-xl px-4 py-3 text-[13px] font-medium shadow-lg border ${
              t.type === 'success'
                ? 'bg-[#0F2A1A] border-[#1E5C35] text-[#BBF7D0]'
                : t.type === 'error'
                  ? 'bg-[#351115] border-[#7F1D1D] text-[#FECACA]'
                  : 'bg-[#0F213B] border-[#25406A] text-[#E2ECF9]'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
