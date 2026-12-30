import React, { useEffect, useRef, useState } from 'react';
import { Copy, MessageSquare, PhoneOff, Send } from 'lucide-react';
import type { ChatMessage, DeviceRecord } from '../types';
import { apiFetch } from '../lib/api';
import { copyToClipboard, formatTimeOnly } from '../lib/format';

interface ChatViewProps {
  devices: DeviceRecord[];
  activeThreadId: string;
  messagesByThread: Record<string, ChatMessage[]>;
  localDeviceCode: string;
  operatorName: string;
  wsConnected: boolean;
  onSelectThread: (threadId: string) => void;
  onSetThreadMessages: (threadId: string, messages: ChatMessage[]) => void;
  onSendChatMessage: (threadId: string, text: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function ChatView({
  devices,
  activeThreadId,
  messagesByThread,
  localDeviceCode,
  operatorName,
  wsConnected,
  onSelectThread,
  onSetThreadMessages,
  onSendChatMessage,
  onNotify,
}: ChatViewProps) {
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const threads = [
    { id: 'geral', label: 'Canal Geral de Suporte', subtitle: 'Todos os operadores online' },
    ...devices.slice(0, 8).map((d) => ({
      id: `dev-${d.deviceCode.replace(/\s+/g, '')}`,
      label: d.name,
      subtitle: `${d.deviceCode} · ${d.online ? 'Online' : 'Offline'}`,
    })),
  ];

  const messages = messagesByThread[activeThreadId] || [];
  const currentThread = threads.find((t) => t.id === activeThreadId) || threads[0];

  useEffect(() => {
    apiFetch<{ messages: ChatMessage[] }>(`/api/chat?threadId=${encodeURIComponent(activeThreadId)}`)
      .then((data) => onSetThreadMessages(activeThreadId, data.messages))
      .catch(() => {});
  }, [activeThreadId, onSetThreadMessages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!wsConnected) {
      onNotify('Aguardando reconexão do WebSocket para enviar mensagens.', 'error');
      return;
    }
    onSendChatMessage(activeThreadId, trimmed);
    setText('');
  }

  async function handleCopyMessage(content: string) {
    const ok = await copyToClipboard(content);
    if (ok) onNotify('Mensagem copiada para a área de transferência.', 'success');
  }

  return (
    <div className="max-w-[1160px] mx-auto px-6 lg:px-8 py-7">
      <div className="mb-6">
        <h1 className="text-[26px] font-bold tracking-tight text-[#0F1D33] dark:text-white">
          Chat em Tempo Real
        </h1>
        <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mt-0.5">
          Comunicação instantânea entre operadores e computadores conectados via WebSocket.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[540px]">
        {/* Threads List */}
        <aside className="lg:col-span-4 bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-3 flex flex-col">
          <div className="px-3 py-2 text-[12px] font-semibold text-[#526581] dark:text-[#8FA5C6]">
            Conversas e Dispositivos
          </div>
          <div className="space-y-1 overflow-y-auto flex-1">
            {threads.map((t) => {
              const active = t.id === activeThreadId;
              const count = (messagesByThread[t.id] || []).length;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectThread(t.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1668E8] text-white'
                      : 'hover:bg-[#F1F5FC] dark:hover:bg-[#182B47] text-[#0F1D33] dark:text-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold truncate">{t.label}</span>
                    {count > 0 && (
                      <span className={`font-mono tabular-nums text-[11px] ${active ? 'text-white/80' : 'text-[#64748B]'}`}>
                        {count}
                      </span>
                    )}
                  </div>
                  <div className={`text-[11px] font-mono truncate mt-0.5 ${active ? 'text-white/80' : 'text-[#64748B] dark:text-[#8DA2C0]'}`}>
                    {t.subtitle}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Active Conversation */}
        <section className="lg:col-span-8 bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E5EDF8] dark:border-[#1E314F] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[15px] font-bold text-[#0F1D33] dark:text-white truncate">
                {currentThread?.label}
              </div>
              <div className="text-[12px] text-[#526581] dark:text-[#8FA5C6]">
                Operador conectado: <strong className="text-[#0F1D33] dark:text-white">{operatorName}</strong> ·{' '}
                <span className={wsConnected ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-amber-600'}>
                  {wsConnected ? 'Canal sincronizado' : 'Reconectando'}
                </span>
              </div>
            </div>
            {activeThreadId !== 'geral' && (
              <button
                type="button"
                onClick={() => {
                  onSelectThread('geral');
                  onNotify('Conversa encerrada. Retornando ao canal geral.', 'info');
                }}
                className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>Encerrar Conversa</span>
              </button>
            )}
          </div>

          <div className="flex-1 p-5 space-y-3 overflow-y-auto max-h-[420px]">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 text-[#64748B] dark:text-[#8DA2C0]">
                <MessageSquare className="w-8 h-8 mb-2 opacity-50" />
                <p className="text-[14px] font-medium">Nenhuma mensagem nesta conversa ainda.</p>
                <p className="text-[12px] mt-1">
                  Abra outra aba do ConectaPro para testar mensagens instantâneas em tempo real.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isMine = msg.senderCode === localDeviceCode;
                return (
                  <div key={msg.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[78%] rounded-2xl px-4 py-2.5 border group relative ${
                        isMine
                          ? 'bg-[#1668E8] border-[#1668E8] text-white'
                          : 'bg-[#F4F7FC] dark:bg-[#0D1A30] border-[#DCE6F5] dark:border-[#213352] text-[#0F1D33] dark:text-white'
                      }`}
                    >
                      <div className={`flex items-center justify-between gap-4 text-[11px] mb-1 ${isMine ? 'text-white/80' : 'text-[#64748B] dark:text-[#8DA2C0]'}`}>
                        <span className="font-semibold">{msg.senderName}</span>
                        <span className="font-mono tabular-nums">{formatTimeOnly(msg.createdAt)}</span>
                      </div>
                      <p className="text-[14px] whitespace-pre-wrap break-words leading-relaxed">
                        {msg.text}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.text)}
                        title="Copiar mensagem"
                        className={`mt-1 text-[11px] inline-flex items-center gap-1 opacity-70 hover:opacity-100 cursor-pointer ${
                          isMine ? 'text-white' : 'text-[#1668E8] dark:text-[#60A5FA]'
                        }`}
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copiar</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          <form onSubmit={handleSubmit} className="p-4 border-t border-[#E5EDF8] dark:border-[#1E314F] flex items-center gap-2.5">
            <input
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Escreva uma mensagem ou cole um texto para compartilhar..."
              className="flex-1 h-11 px-4 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[#0F1D33] dark:text-white text-[14px] focus:outline-none focus:ring-2 focus:ring-[#1668E8]/40"
            />
            <button
              type="submit"
              disabled={!text.trim()}
              className="h-11 px-5 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>Enviar</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
