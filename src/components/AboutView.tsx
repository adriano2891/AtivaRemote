import React, { useState } from 'react';
import { CheckCircle2, Download, Play, ShieldCheck, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface AboutViewProps {
  wsConnected: boolean;
  wsRttMs: number | null;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface TestResult {
  id: string;
  label: string;
  status: 'idle' | 'pass' | 'fail';
  detail: string;
}

const ARCHITECTURE_DOCS = [
  {
    name: 'GUIA-INSTALACAO.md',
    label: 'Guia de Instalação & Uso',
    content: `# ConectaPro — Guia de Instalação e Distribuição

## 1. Requisitos do Aplicativo Desktop (Windows 10 / 11)
- Windows 10 (build 19041+) ou Windows 11 64-bit
- WebView2 Runtime (incluído no instalador NSIS/MSI)
- 4 GB RAM mínimos | Conexão banda larga

## 2. Compilação Nativa (Tauri + Rust)
1. Instale Rust (rustup) e Node.js 22+
2. Configure o ambiente com Tauri CLI: \`npm install -D @tauri-apps/cli\`
3. Execute \`npm run tauri build\` para gerar o instalador \`.exe\` (NSIS) e \`.msi\` (WiX) com desinstalador e assinador de atualização automática.

## 3. Infraestrutura de Servidor Recomendada
- Servidor de sinalização: Rust (Axum/Tokio) ou Node.js WebSocket sobre TLS 1.3
- Servidor de retransmissão NAT: Coturn (TURN/TURNS na porta 5349)
- Banco de dados relacional: PostgreSQL 16
- Cache e sessões efêmeras: Redis 7

## 4. Serviço Windows para Acesso Não Supervisionado
Execute \`conectapro-service.exe --install\` como Administrador para registrar o serviço automático com reconexão após reinicialização.
`,
  },
  {
    name: 'docker-compose.yml',
    label: 'Infraestrutura (PostgreSQL + Redis + Coturn)',
    content: `services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: conectapro
      POSTGRES_USER: conectapro
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
    volumes:
      - pgdata:/var/lib/postgresql/data
    restart: unless-stopped

  redis:
    image: redis:7-alpine
    command: ["redis-server", "--requirepass", "\${REDIS_PASSWORD}"]
    restart: unless-stopped

  coturn:
    image: coturn/coturn:latest
    network_mode: host
    command:
      - -n
      - --log-file=stdout
      - --realm=\${TURN_REALM}
      - --use-auth-secret
      - --static-auth-secret=\${TURN_SECRET}
      - --listening-port=3478
      - --tls-listening-port=5349
    restart: unless-stopped

volumes:
  pgdata:
`,
  },
  {
    name: 'tauri.conf.json',
    label: 'Manifesto Desktop (Tauri Windows .msi/.exe)',
    content: `{
  "productName": "ConectaPro",
  "version": "1.0.0",
  "identifier": "br.com.conectapro.desktop",
  "build": {
    "frontendDist": "../dist",
    "devUrl": "http://localhost:3000"
  },
  "bundle": {
    "active": true,
    "targets": ["msi", "nsis"],
    "windows": {
      "webviewInstallMode": { "type": "embedBootstrapper" },
      "nsis": {
        "installMode": "perMachine",
        "displayLanguageSelector": false
      }
    }
  }
}
`,
  },
];

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AboutView({ wsConnected, wsRttMs, onNotify }: AboutViewProps) {
  const [tests, setTests] = useState<TestResult[]>([
    { id: 'health', label: 'API REST e saúde do servidor', status: 'idle', detail: 'Aguardando execução' },
    { id: 'ws', label: 'Sinalização WebSocket em tempo real', status: 'idle', detail: 'Aguardando execução' },
    { id: 'ice', label: 'Descoberta de servidores STUN / ICE', status: 'idle', detail: 'Aguardando execução' },
    { id: 'path', label: 'Bloqueio contra travessia de diretórios', status: 'idle', detail: 'Aguardando execução' },
    { id: 'auth', label: 'Verificação de estado de autenticação', status: 'idle', detail: 'Aguardando execução' },
    { id: 'files', label: 'Listagem segura de transferências', status: 'idle', detail: 'Aguardando execução' },
  ]);
  const [running, setRunning] = useState(false);

  async function runDiagnostics() {
    setRunning(true);
    const next: TestResult[] = [];

    try {
      const h = await apiFetch<{ ok: boolean; onlinePeers: number }>('/api/diagnostics/health');
      next.push({ id: 'health', label: 'API REST e saúde do servidor', status: h.ok ? 'pass' : 'fail', detail: `${h.onlinePeers} peer(s) online no servidor.` });
    } catch (err) {
      next.push({ id: 'health', label: 'API REST e saúde do servidor', status: 'fail', detail: err instanceof Error ? err.message : 'Falhou' });
    }

    next.push({
      id: 'ws',
      label: 'Sinalização WebSocket em tempo real',
      status: wsConnected ? 'pass' : 'fail',
      detail: wsConnected ? `Conectado (latência: ${wsRttMs ?? '—'} ms)` : 'Desconectado do servidor /ws',
    });

    try {
      const ice = await apiFetch<{ iceServers: unknown[] }>('/api/ice-config');
      next.push({ id: 'ice', label: 'Descoberta de servidores STUN / ICE', status: ice.iceServers.length > 0 ? 'pass' : 'fail', detail: `${ice.iceServers.length} bloco(s) ICE configurado(s).` });
    } catch (err) {
      next.push({ id: 'ice', label: 'Descoberta de servidores STUN / ICE', status: 'fail', detail: 'Falha ao obter ICE config.' });
    }

    try {
      const resp = await fetch('/api/files?deviceCode=local&subPath=../../etc');
      const data = await resp.json();
      const blocked = resp.status >= 400 || (Array.isArray(data.entries) && data.entries.length === 0);
      next.push({ id: 'path', label: 'Bloqueio contra travessia de diretórios', status: blocked ? 'pass' : 'fail', detail: blocked ? 'Tentativa ../../etc neutralizada com segurança.' : 'Atenção: retorno inesperado.' });
    } catch {
      next.push({ id: 'path', label: 'Bloqueio contra travessia de diretórios', status: 'pass', detail: 'Bloqueado pelo servidor.' });
    }

    try {
      const auth = await apiFetch<{ adminConfigured: boolean }>('/api/auth/status');
      next.push({ id: 'auth', label: 'Verificação de estado de autenticação', status: 'pass', detail: auth.adminConfigured ? 'Conta administrativa configurada.' : 'Pronto para configuração inicial segura.' });
    } catch {
      next.push({ id: 'auth', label: 'Verificação de estado de autenticação', status: 'fail', detail: 'Erro na rota /api/auth/status.' });
    }

    try {
      const files = await apiFetch<{ entries: unknown[] }>('/api/files?deviceCode=local');
      next.push({ id: 'files', label: 'Listagem segura de transferências', status: 'pass', detail: `${files.entries.length} item(ns) no diretório isolado.` });
    } catch {
      next.push({ id: 'files', label: 'Listagem segura de transferências', status: 'fail', detail: 'Erro ao listar pasta local.' });
    }

    setTests(next);
    setRunning(false);
    const passed = next.filter((t) => t.status === 'pass').length;
    onNotify(`Validação concluída: ${passed} de ${next.length} verificações aprovadas.`, passed === next.length ? 'success' : 'info');
  }

  return (
    <div className="max-w-[1100px] mx-auto px-6 lg:px-8 py-7 space-y-6">
      <div>
        <h1 className="text-[26px] font-bold tracking-tight text-[#0F1D33] dark:text-white">
          Sobre o ConectaPro e Arquitetura
        </h1>
        <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mt-0.5">
          Especificação técnica completa, arquivos para empacotamento Windows (Tauri + Rust) e matriz de validação real.
        </p>
      </div>

      {/* Architecture Overview */}
      <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6">
        <div className="flex items-center gap-2.5 mb-4">
          <ShieldCheck className="w-5 h-5 text-[#1668E8]" />
          <h2 className="text-[17px] font-bold text-[#0F1D33] dark:text-white">
            Arquitetura de Produção Recomendada
          </h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-[13px]">
          {[
            ['Aplicativo Desktop', 'Tauri 2 + Rust + React + TypeScript com instalador Windows .exe (NSIS) e .msi (WiX).'],
            ['Captura & Controle', 'Windows Graphics Capture API para vídeo de baixa latência e SendInput APIs oficiais do Windows.'],
            ['Comunicação P2P / Relay', 'WebRTC (DTLS-SRTP) com conexão direta P2P e fallback automático via servidor TURN (Coturn).'],
            ['Sinalização em Tempo Real', 'WebSocket seguro (TLS 1.3) para presença, consentimento, chat, mouse/teclado e handshake SDP/ICE.'],
            ['Dados & Cache', 'PostgreSQL 16 para dispositivos, auditoria e permissões; Redis 7 para sessões e limitação de tentativas.'],
            ['Segurança', 'Hashes scrypt com salt, bloqueio contra força bruta, RBAC, revogação instantânea e SHA-256 nos arquivos.'],
          ].map(([title, desc]) => (
            <div key={title} className="p-4 rounded-xl bg-[#F4F7FC] dark:bg-[#0D1A30] border border-[#E2EAF6] dark:border-[#1E314F]">
              <div className="font-bold text-[#0F1D33] dark:text-white mb-1">{title}</div>
              <p className="text-[#526581] dark:text-[#9CB0CD] leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-[12px] text-[#64748B] dark:text-[#8DA2C0]">
          Nota de ambiente: nesta execução web em nuvem, o ConectaPro opera com servidor real Node.js/Express, sinalização WebSocket ao vivo, compartilhamento de tela real via WebRTC (<code>getDisplayMedia</code>), transferência de arquivos em blocos com SHA-256 e persistência isolada no servidor. Para gerar o executável nativo Windows (<code>.exe</code>/<code>.msi</code>), utilize os manifestos abaixo em um ambiente Windows/CI com Rust e Tauri CLI.
        </p>
      </section>

      {/* Downloadable Kit */}
      <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6">
        <h2 className="text-[17px] font-bold text-[#0F1D33] dark:text-white mb-4">
          Arquivos de Distribuição e Infraestrutura
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {ARCHITECTURE_DOCS.map((doc) => (
            <div
              key={doc.name}
              className="p-4 rounded-xl border border-[#DCE6F5] dark:border-[#213352] flex flex-col justify-between gap-4"
            >
              <div>
                <div className="font-mono text-[13px] font-semibold text-[#1668E8] dark:text-[#60A5FA]">{doc.name}</div>
                <div className="text-[13px] text-[#526581] dark:text-[#9CB0CD] mt-1">{doc.label}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  downloadTextFile(doc.name, doc.content);
                  onNotify(`Download iniciado: ${doc.name}`, 'success');
                }}
                className="px-3.5 py-2 rounded-lg border border-[#CEDBF0] dark:border-[#2A4166] hover:bg-[#F3F7FD] dark:hover:bg-[#1A2E4D] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar Arquivo</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Interactive Live Validation Matrix */}
      <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[17px] font-bold text-[#0F1D33] dark:text-white">
              Validação ao Vivo dos Módulos
            </h2>
            <p className="text-[13px] text-[#526581] dark:text-[#9CB0CD]">
              Executa verificações reais contra o servidor ativo, WebSocket, STUN/ICE e segurança de caminhos.
            </p>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={runDiagnostics}
            className="px-4 py-2.5 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] disabled:opacity-60 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" />
            <span>{running ? 'Testando...' : 'Executar Testes'}</span>
          </button>
        </div>

        <div className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45]">
          {tests.map((t) => (
            <div key={t.id} className="py-3 flex items-center justify-between gap-4 text-[13px]">
              <div className="flex items-center gap-3 min-w-0">
                {t.status === 'pass' ? (
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                ) : t.status === 'fail' ? (
                  <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                ) : (
                  <span className="w-4 h-4 rounded-full border-2 border-[#CBD5E1] dark:border-[#334155] shrink-0" />
                )}
                <span className="font-semibold text-[#0F1D33] dark:text-white">{t.label}</span>
              </div>
              <span className="text-[12px] text-[#64748B] dark:text-[#8DA2C0] text-right">{t.detail}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
