import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  CheckCircle2,
  Download,
  FileText,
  Folder,
  FolderPlus,
  History,
  Pause,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { DeviceRecord, FileEntry, TransferRecord } from '../types';
import { apiFetch } from '../lib/api';
import { formatBytes, formatDateTime, formatSpeed } from '../lib/format';

interface FileTransferViewProps {
  devices: DeviceRecord[];
  initialRemoteDeviceCode?: string;
  operatorName: string;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

interface ActiveTransferState {
  id: string;
  fileName: string;
  totalBytes: number;
  sentBytes: number;
  percent: number;
  speedBytesPerSec: number;
  paused: boolean;
  direction: 'upload' | 'download';
}

const CHUNK_SIZE = 512 * 1024; // 512 KB chunks for smooth pause/resume & real progress

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function FileTransferView({
  devices,
  initialRemoteDeviceCode,
  operatorName,
  onNotify,
}: FileTransferViewProps) {
  const [tab, setTab] = useState<'send' | 'receive' | 'history'>('send');
  const [remoteDeviceCode, setRemoteDeviceCode] = useState<string>(
    initialRemoteDeviceCode || devices[0]?.deviceCode || '482 731 205',
  );
  const [localPath, setLocalPath] = useState('');
  const [remotePath, setRemotePath] = useState('');
  const [localEntries, setLocalEntries] = useState<FileEntry[]>([]);
  const [remoteEntries, setRemoteEntries] = useState<FileEntry[]>([]);
  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [selectedLocal, setSelectedLocal] = useState<Set<string>>(new Set());
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [activeTransfer, setActiveTransfer] = useState<ActiveTransferState | null>(null);
  const [newFolderTarget, setNewFolderTarget] = useState<'local' | 'remote' | null>(null);
  const [newFolderName, setNewFolderName] = useState('');

  const pauseRef = useRef(false);
  const cancelRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadFiles = useCallback(async (target: 'local' | 'remote', subPath: string) => {
    const deviceKey = target === 'local' ? 'local' : remoteDeviceCode;
    try {
      const data = await apiFetch<{ entries: FileEntry[] }>(
        `/api/files?deviceCode=${encodeURIComponent(deviceKey)}&subPath=${encodeURIComponent(subPath)}`,
      );
      if (target === 'local') setLocalEntries(data.entries);
      else setRemoteEntries(data.entries);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao listar arquivos.', 'error');
    }
  }, [remoteDeviceCode, onNotify]);

  const loadTransfers = useCallback(async () => {
    try {
      const data = await apiFetch<{ transfers: TransferRecord[] }>('/api/transfers');
      setTransfers(data.transfers);
    } catch {
      // Ignore silent refresh error
    }
  }, []);

  useEffect(() => {
    loadFiles('local', localPath);
  }, [localPath, loadFiles]);

  useEffect(() => {
    loadFiles('remote', remotePath);
  }, [remoteDeviceCode, remotePath, loadFiles]);

  useEffect(() => {
    loadTransfers();
  }, [loadTransfers]);

  useEffect(() => {
    if (initialRemoteDeviceCode) {
      setRemoteDeviceCode(initialRemoteDeviceCode);
    }
  }, [initialRemoteDeviceCode]);

  async function uploadRealFile(file: File, targetDeviceKey: string, targetSubPath: string) {
    const uploadId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const startedAt = Date.now();
    pauseRef.current = false;
    cancelRef.current = false;

    setActiveTransfer({
      id: uploadId,
      fileName: file.name,
      totalBytes: file.size,
      sentBytes: 0,
      percent: 0,
      speedBytesPerSec: 0,
      paused: false,
      direction: 'upload',
    });

    let sentBytes = 0;

    for (let i = 0; i < totalChunks; i++) {
      while (pauseRef.current && !cancelRef.current) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (cancelRef.current) {
        await apiFetch('/api/transfers/log', {
          method: 'POST',
          body: JSON.stringify({
            deviceCode: targetDeviceKey,
            direction: 'upload',
            fileName: file.name,
            subPath: targetSubPath,
            sizeBytes: file.size,
            status: 'cancelled',
            operatorName,
            errorMessage: 'Cancelada pelo usuário',
          }),
        }).catch(() => {});
        setActiveTransfer(null);
        await loadTransfers();
        onNotify(`Transferência cancelada: ${file.name}`, 'info');
        return;
      }

      const start = i * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunkBlob = file.slice(start, end);
      const buffer = await chunkBlob.arrayBuffer();
      const dataBase64 = arrayBufferToBase64(buffer);

      try {
        await apiFetch('/api/files/upload-chunk', {
          method: 'POST',
          body: JSON.stringify({
            uploadId,
            deviceCode: targetDeviceKey,
            subPath: targetSubPath,
            fileName: file.name,
            chunkIndex: i,
            totalChunks,
            totalSize: file.size,
            direction: 'upload',
            operatorName,
            dataBase64,
          }),
        });
      } catch (err) {
        setActiveTransfer(null);
        await loadTransfers();
        onNotify(err instanceof Error ? err.message : `Falha ao enviar ${file.name}.`, 'error');
        return;
      }

      sentBytes = end;
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      setActiveTransfer({
        id: uploadId,
        fileName: file.name,
        totalBytes: file.size,
        sentBytes,
        percent: Math.round((sentBytes / Math.max(1, file.size)) * 100),
        speedBytesPerSec: Math.round(sentBytes / elapsedSec),
        paused: pauseRef.current,
        direction: 'upload',
      });
    }

    setActiveTransfer(null);
    await loadFiles(targetDeviceKey === 'local' ? 'local' : 'remote', targetSubPath);
    await loadTransfers();
    onNotify(`Arquivo enviado com verificação SHA-256: ${file.name}`, 'success');
  }

  async function handleSendQueued() {
    if (queuedFiles.length === 0) {
      onNotify('Selecione ou arraste um ou mais arquivos para enviar.', 'info');
      return;
    }
    const batch = [...queuedFiles];
    setQueuedFiles([]);
    for (const file of batch) {
      await uploadRealFile(file, remoteDeviceCode, remotePath);
    }
  }

  async function handleCopyServerFile(entry: FileEntry, from: 'local' | 'remote') {
    if (entry.type !== 'file') return;
    const sourceKey = from === 'local' ? 'local' : remoteDeviceCode;
    const destKey = from === 'local' ? remoteDeviceCode : 'local';
    const destSubPath = from === 'local' ? remotePath : localPath;
    const srcFolder = from === 'local' ? localPath : remotePath;

    try {
      const resp = await fetch(
        `/api/files/download?deviceCode=${encodeURIComponent(sourceKey)}&subPath=${encodeURIComponent(srcFolder)}&fileName=${encodeURIComponent(entry.name)}`,
      );
      if (!resp.ok) throw new Error('Não foi possível ler o arquivo selecionado.');
      const blob = await resp.blob();
      const file = new File([blob], entry.name, { type: blob.type || 'application/octet-stream' });
      await uploadRealFile(file, destKey, destSubPath);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro na transferência.', 'error');
    }
  }

  async function handleSendSelectedLocal() {
    const items = localEntries.filter((e) => selectedLocal.has(e.path) && e.type === 'file');
    if (items.length === 0 && queuedFiles.length === 0) {
      fileInputRef.current?.click();
      return;
    }
    for (const file of queuedFiles) {
      await uploadRealFile(file, remoteDeviceCode, remotePath);
    }
    setQueuedFiles([]);
    for (const item of items) {
      await handleCopyServerFile(item, 'local');
    }
    setSelectedLocal(new Set());
  }

  function handleDownload(entry: FileEntry, source: 'local' | 'remote') {
    const deviceKey = source === 'local' ? 'local' : remoteDeviceCode;
    const subPath = source === 'local' ? localPath : remotePath;
    const url = `/api/files/download?deviceCode=${encodeURIComponent(deviceKey)}&subPath=${encodeURIComponent(subPath)}&fileName=${encodeURIComponent(entry.name)}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.name;
    a.click();
    window.setTimeout(loadTransfers, 500);
  }

  async function handleDelete(entry: FileEntry, source: 'local' | 'remote') {
    const deviceKey = source === 'local' ? 'local' : remoteDeviceCode;
    try {
      await apiFetch('/api/files', {
        method: 'DELETE',
        body: JSON.stringify({ deviceCode: deviceKey, path: entry.path }),
      });
      await loadFiles(source, source === 'local' ? localPath : remotePath);
      onNotify(`Item removido: ${entry.name}`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao excluir item.', 'error');
    }
  }

  async function handleCreateFolder() {
    if (!newFolderTarget || !newFolderName.trim()) return;
    const deviceKey = newFolderTarget === 'local' ? 'local' : remoteDeviceCode;
    const subPath = newFolderTarget === 'local' ? localPath : remotePath;
    try {
      await apiFetch('/api/files/mkdir', {
        method: 'POST',
        body: JSON.stringify({ deviceCode: deviceKey, subPath, folderName: newFolderName.trim() }),
      });
      setNewFolderTarget(null);
      setNewFolderName('');
      await loadFiles(newFolderTarget, subPath);
      onNotify('Pasta criada com sucesso.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao criar pasta.', 'error');
    }
  }

  function handlePauseToggle() {
    const next = !pauseRef.current;
    pauseRef.current = next;
    setActiveTransfer((prev) => (prev ? { ...prev, paused: next } : null));
  }

  function handleCancelTransfer() {
    cancelRef.current = true;
    pauseRef.current = false;
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      setQueuedFiles((prev) => [...prev, ...files]);
      onNotify(`${files.length} arquivo(s) adicionado(s) à fila de envio.`, 'info');
    }
  }

  function goUp(current: string): string {
    if (!current) return '';
    const parts = current.split('/').filter(Boolean);
    parts.pop();
    return parts.join('/');
  }

  const totalSelectedBytes =
    queuedFiles.reduce((acc, f) => acc + f.size, 0) +
    localEntries.filter((e) => selectedLocal.has(e.path)).reduce((acc, e) => acc + e.size, 0);

  return (
    <div className="max-w-[1200px] mx-auto px-6 lg:px-8 py-7">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#0F1D33] dark:text-white">
            Transferência de Arquivos
          </h1>
          <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mt-0.5">
            Envie e receba arquivos com verificação SHA-256 e bloqueio contra extensões perigosas.
          </p>
        </div>

        {/* Segmented Control (Matches Screenshot 03) */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E4ECF8] dark:bg-[#111F36] border border-[#D4E0F2] dark:border-[#213352] shrink-0">
          <button
            type="button"
            onClick={() => setTab('send')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'send'
                ? 'bg-[#1668E8] text-white'
                : 'text-[#425570] dark:text-[#9CB0CD] hover:text-[#0F1D33] dark:hover:text-white'
            }`}
          >
            <ArrowUpFromLine className="w-3.5 h-3.5" />
            <span>Enviar Arquivos</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('receive')}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'receive'
                ? 'bg-[#1668E8] text-white'
                : 'text-[#425570] dark:text-[#9CB0CD] hover:text-[#0F1D33] dark:hover:text-white'
            }`}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            <span>Receber Arquivos</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('history');
              loadTransfers();
            }}
            className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'history'
                ? 'bg-[#1668E8] text-white'
                : 'text-[#425570] dark:text-[#9CB0CD] hover:text-[#0F1D33] dark:hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Histórico</span>
          </button>
        </div>
      </div>

      {tab === 'history' ? (
        <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5EDF8] dark:border-[#1E314F] text-[12px] font-semibold text-[#526581] dark:text-[#8FA5C6]">
                  <th className="py-3.5 px-5">Arquivo</th>
                  <th className="py-3.5 px-4">Dispositivo</th>
                  <th className="py-3.5 px-4">Direção</th>
                  <th className="py-3.5 px-4 text-right">Tamanho</th>
                  <th className="py-3.5 px-4 text-right">Velocidade</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45] text-[13px]">
                {transfers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-[#64748B] dark:text-[#8DA2C0]">
                      Nenhuma transferência registrada ainda. Envie ou baixe um arquivo para iniciar o histórico.
                    </td>
                  </tr>
                ) : (
                  transfers.map((tr) => (
                    <tr key={tr.id} className="hover:bg-[#F7FAFE] dark:hover:bg-[#142540]">
                      <td className="py-3 px-5">
                        <div className="font-semibold text-[#0F1D33] dark:text-white">{tr.fileName}</div>
                        {tr.sha256 && (
                          <div className="font-mono text-[11px] text-[#64748B] dark:text-[#8DA2C0]">
                            SHA-256: {tr.sha256.slice(0, 14)}…
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#334866] dark:text-[#B5C6DF]">
                        {tr.deviceCode}
                      </td>
                      <td className="py-3 px-4 text-[#334866] dark:text-[#B5C6DF]">
                        {tr.direction === 'upload' ? 'Envio' : 'Recebimento'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#334866] dark:text-[#B5C6DF]">
                        {formatBytes(tr.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#334866] dark:text-[#B5C6DF]">
                        {formatSpeed(tr.speedBytesPerSec)}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-semibold ${
                            tr.status === 'completed'
                              ? 'text-[#15803D] dark:text-[#4ADE80]'
                              : tr.status === 'blocked'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {tr.status === 'completed'
                            ? 'Concluída'
                            : tr.status === 'blocked'
                              ? 'Bloqueada'
                              : tr.status === 'cancelled'
                                ? 'Cancelada'
                                : 'Falha'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[12px] text-[#64748B] dark:text-[#8DA2C0] whitespace-nowrap">
                        {formatDateTime(tr.createdAt)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Dual Pane Grid (Matches Screenshot 03) */}
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-4 items-stretch">
            {/* Local Pane */}
            <section
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`bg-white dark:bg-[#111F36] border rounded-2xl p-5 flex flex-col transition-colors ${
                dragOver
                  ? 'border-[#1668E8] bg-[#EEF5FF] dark:bg-[#14294A]'
                  : 'border-[#DCE6F5] dark:border-[#213352]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">
                  Meu Computador
                </h2>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      if (files.length > 0) setQueuedFiles((prev) => [...prev, ...files]);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg border border-[#CEDBF0] dark:border-[#2A4166] hover:bg-[#F3F7FD] dark:hover:bg-[#1A2E4D] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Selecionar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewFolderTarget('local')}
                    title="Nova pasta"
                    className="p-1.5 rounded-lg border border-[#CEDBF0] dark:border-[#2A4166] hover:bg-[#F3F7FD] dark:hover:bg-[#1A2E4D] cursor-pointer"
                  >
                    <FolderPlus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => loadFiles('local', localPath)}
                    title="Atualizar"
                    className="p-1.5 rounded-lg border border-[#CEDBF0] dark:border-[#2A4166] hover:bg-[#F3F7FD] dark:hover:bg-[#1A2E4D] cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 mb-3">
                <button
                  type="button"
                  disabled={!localPath}
                  onClick={() => setLocalPath(goUp(localPath))}
                  className="px-2.5 py-1.5 rounded-lg bg-[#F1F5FC] dark:bg-[#0D192D] border border-[#DCE6F5] dark:border-[#24395C] text-[12px] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Subir
                </button>
                <div className="flex-1 px-3 py-1.5 rounded-lg bg-[#F8FAFE] dark:bg-[#0D192D] border border-[#DCE6F5] dark:border-[#24395C] font-mono text-[12px] text-[#334866] dark:text-[#AFC3E0] truncate">
                  C:\ConectaPro\Local\{localPath.replace(/\//g, '\\')}
                </div>
              </div>

              {/* Queued real files from drag & drop */}
              {queuedFiles.length > 0 && (
                <div className="mb-3 rounded-xl bg-[#EDF4FF] dark:bg-[#132645] border border-[#CBE0FD] dark:border-[#274675] p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-[12px] font-semibold text-[#1668E8] dark:text-[#60A5FA]">
                    <span>Fila para envio ({queuedFiles.length})</span>
                    <button
                      type="button"
                      onClick={() => setQueuedFiles([])}
                      className="hover:underline cursor-pointer"
                    >
                      Limpar
                    </button>
                  </div>
                  {queuedFiles.map((file, idx) => (
                    <div key={`${file.name}-${idx}`} className="flex items-center justify-between text-[12px] text-[#0F1D33] dark:text-white">
                      <span className="truncate">{file.name}</span>
                      <span className="font-mono tabular-nums text-[#526581] dark:text-[#9CB0CD] shrink-0 ml-2">
                        {formatBytes(file.size)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex-1 overflow-auto min-h-[240px] max-h-[340px]">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[11px] font-semibold text-[#64748B] dark:text-[#8DA2C0] border-b border-[#E7EEF8] dark:border-[#1E314F]">
                    <tr>
                      <th className="py-2 pr-2">Nome</th>
                      <th className="py-2 px-2 text-right">Tamanho</th>
                      <th className="py-2 pl-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F4FA] dark:divide-[#1A2B45]">
                    {localEntries.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-10 text-center text-[13px] text-[#64748B] dark:text-[#8DA2C0]">
                          Arraste arquivos aqui ou clique em Selecionar.
                        </td>
                      </tr>
                    ) : (
                      localEntries.map((entry) => (
                        <tr
                          key={entry.path}
                          className={`hover:bg-[#F5F9FF] dark:hover:bg-[#162947] ${
                            selectedLocal.has(entry.path) ? 'bg-[#EDF4FF] dark:bg-[#183157]' : ''
                          }`}
                        >
                          <td className="py-2.5 pr-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {entry.type === 'file' && (
                                <input
                                  type="checkbox"
                                  checked={selectedLocal.has(entry.path)}
                                  onChange={() => {
                                    setSelectedLocal((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(entry.path)) next.delete(entry.path);
                                      else next.add(entry.path);
                                      return next;
                                    });
                                  }}
                                  className="rounded border-[#CEDBF0] accent-[#1668E8]"
                                />
                              )}
                              {entry.type === 'folder' ? (
                                <button
                                  type="button"
                                  onClick={() => setLocalPath(entry.path)}
                                  className="flex items-center gap-2 text-[#0F1D33] dark:text-white font-medium hover:text-[#1668E8] cursor-pointer truncate"
                                >
                                  <Folder className="w-4 h-4 text-[#F59E0B] shrink-0" />
                                  <span className="truncate">{entry.name}</span>
                                </button>
                              ) : (
                                <span className="flex items-center gap-2 text-[#0F1D33] dark:text-white truncate">
                                  <FileText className="w-4 h-4 text-[#1668E8] dark:text-[#60A5FA] shrink-0" />
                                  <span className="truncate">{entry.name}</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[12px] text-[#526581] dark:text-[#9CB0CD] whitespace-nowrap">
                            {entry.type === 'folder' ? '—' : formatBytes(entry.size)}
                          </td>
                          <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                            {entry.type === 'file' && (
                              <button
                                type="button"
                                title="Baixar"
                                onClick={() => handleDownload(entry, 'local')}
                                className="p-1 text-[#526581] hover:text-[#1668E8] cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Excluir"
                              onClick={() => handleDelete(entry, 'local')}
                              className="p-1 text-[#526581] hover:text-red-600 cursor-pointer ml-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 pt-3 border-t border-[#E6EEF8] dark:border-[#1E314F] flex items-center justify-between gap-3">
                <div className="text-[12px] text-[#526581] dark:text-[#9CB0CD] tabular-nums">
                  {selectedLocal.size + queuedFiles.length} item(ns) selecionado(s)
                  {totalSelectedBytes > 0 ? ` (${formatBytes(totalSelectedBytes)})` : ''}
                </div>
                <button
                  type="button"
                  disabled={Boolean(activeTransfer)}
                  onClick={queuedFiles.length > 0 && selectedLocal.size === 0 ? handleSendQueued : handleSendSelectedLocal}
                  className="px-4 py-2 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] disabled:opacity-50 text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Enviar</span>
                </button>
              </div>
            </section>

            {/* Center Swap Indicator */}
            <div className="hidden lg:flex items-center justify-center">
              <div className="w-10 h-10 rounded-full bg-[#DCEAFF] dark:bg-[#162C4E] text-[#1668E8] dark:text-[#60A5FA] flex items-center justify-center">
                <ArrowLeftRight className="w-5 h-5" />
              </div>
            </div>

            {/* Remote Pane */}
            <section className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-5 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-[16px] font-bold text-[#0F1D33] dark:text-white">
                  Computador Remoto
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setNewFolderTarget('remote')}
                    title="Nova pasta remota"
                    className="p-1.5 rounded-lg border border-[#CEDBF0] dark:border-[#2A4166] hover:bg-[#F3F7FD] dark:hover:bg-[#1A2E4D] cursor-pointer"
                  >
                    <FolderPlus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => loadFiles('remote', remotePath)}
                    title="Atualizar"
                    className="p-1.5 rounded-lg border border-[#CEDBF0] dark:border-[#2A4166] hover:bg-[#F3F7FD] dark:hover:bg-[#1A2E4D] cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 mb-3">
                <select
                  value={remoteDeviceCode}
                  onChange={(e) => {
                    setRemoteDeviceCode(e.target.value);
                    setRemotePath('');
                  }}
                  aria-label="Selecionar computador remoto"
                  className="px-2.5 py-1.5 rounded-lg bg-[#F8FAFE] dark:bg-[#0D192D] border border-[#DCE6F5] dark:border-[#24395C] text-[12px] font-semibold text-[#0F1D33] dark:text-white max-w-[180px]"
                >
                  {devices.map((d) => (
                    <option key={d.id} value={d.deviceCode}>
                      {d.name} ({d.deviceCode})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!remotePath}
                  onClick={() => setRemotePath(goUp(remotePath))}
                  className="px-2.5 py-1.5 rounded-lg bg-[#F1F5FC] dark:bg-[#0D192D] border border-[#DCE6F5] dark:border-[#24395C] text-[12px] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Subir
                </button>
              </div>

              <div className="flex-1 overflow-auto min-h-[240px] max-h-[340px]">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[11px] font-semibold text-[#64748B] dark:text-[#8DA2C0] border-b border-[#E7EEF8] dark:border-[#1E314F]">
                    <tr>
                      <th className="py-2 pr-2">Nome</th>
                      <th className="py-2 px-2 text-right">Tamanho</th>
                      <th className="py-2 pl-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0F4FA] dark:divide-[#1A2B45]">
                    {remoteEntries.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-10 text-center text-[13px] text-[#64748B] dark:text-[#8DA2C0]">
                          Pasta remota vazia. Envie um arquivo do painel à esquerda.
                        </td>
                      </tr>
                    ) : (
                      remoteEntries.map((entry) => (
                        <tr key={entry.path} className="hover:bg-[#F5F9FF] dark:hover:bg-[#162947]">
                          <td className="py-2.5 pr-2">
                            {entry.type === 'folder' ? (
                              <button
                                type="button"
                                onClick={() => setRemotePath(entry.path)}
                                className="flex items-center gap-2 text-[#0F1D33] dark:text-white font-medium hover:text-[#1668E8] cursor-pointer truncate"
                              >
                                <Folder className="w-4 h-4 text-[#F59E0B] shrink-0" />
                                <span className="truncate">{entry.name}</span>
                              </button>
                            ) : (
                              <span className="flex items-center gap-2 text-[#0F1D33] dark:text-white truncate">
                                <FileText className="w-4 h-4 text-[#1668E8] dark:text-[#60A5FA] shrink-0" />
                                <span className="truncate">{entry.name}</span>
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[12px] text-[#526581] dark:text-[#9CB0CD] whitespace-nowrap">
                            {entry.type === 'folder' ? '—' : formatBytes(entry.size)}
                          </td>
                          <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                            {entry.type === 'file' && (
                              <>
                                <button
                                  type="button"
                                  title={tab === 'receive' ? 'Trazer para Meu Computador' : 'Baixar no navegador'}
                                  onClick={() =>
                                    tab === 'receive'
                                      ? handleCopyServerFile(entry, 'remote')
                                      : handleDownload(entry, 'remote')
                                  }
                                  className="p-1 text-[#526581] hover:text-[#1668E8] cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              title="Excluir"
                              onClick={() => handleDelete(entry, 'remote')}
                              className="p-1 text-[#526581] hover:text-red-600 cursor-pointer ml-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 pt-3 border-t border-[#E6EEF8] dark:border-[#1E314F] flex items-center justify-between text-[12px] text-[#526581] dark:text-[#9CB0CD]">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-[#16A34A]" />
                  <span>Proteção ativa contra arquivos maliciosos</span>
                </span>
                <span className="font-mono tabular-nums">{remoteEntries.length} itens</span>
              </div>
            </section>
          </div>

          {/* Active Transfer Progress Bar (Matches Screenshot 03 footer) */}
          <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {activeTransfer ? (
              <>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-3 text-[13px] mb-1.5">
                    <span className="font-semibold text-[#0F1D33] dark:text-white truncate">
                      {activeTransfer.paused ? 'Pausada: ' : 'Enviando: '}
                      {activeTransfer.fileName}
                    </span>
                    <span className="font-mono tabular-nums text-[#334866] dark:text-[#B5C6DF] shrink-0">
                      {activeTransfer.percent}% · {formatSpeed(activeTransfer.speedBytesPerSec)}
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-[#E5EDF8] dark:bg-[#1C2F4E] overflow-hidden">
                    <div
                      className="h-full bg-[#16A34A] transition-all duration-150"
                      style={{ width: `${activeTransfer.percent}%` }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handlePauseToggle}
                    className="px-3.5 py-2 rounded-xl border border-[#CEDBF0] dark:border-[#2A4166] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {activeTransfer.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                    <span>{activeTransfer.paused ? 'Continuar' : 'Pausar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelTransfer}
                    className="px-3.5 py-2 rounded-xl border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Cancelar</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2.5 text-[13px] text-[#334866] dark:text-[#AFC3E0]">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                <span>
                  Pronto para transferir. Arraste arquivos para o painel esquerdo ou clique em Selecionar (limite padrão de 25 MB por arquivo).
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* New Folder Modal */}
      {newFolderTarget && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl max-w-sm w-full p-6">
            <h3 className="text-[17px] font-bold text-[#0F1D33] dark:text-white mb-3">
              Nova Pasta ({newFolderTarget === 'local' ? 'Local' : 'Remota'})
            </h3>
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nome da pasta"
              className="w-full h-11 px-3.5 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[#0F1D33] dark:text-white text-[14px] mb-4"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setNewFolderTarget(null);
                  setNewFolderName('');
                }}
                className="px-4 py-2 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] text-[13px] font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleCreateFolder}
                className="px-4 py-2 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold cursor-pointer"
              >
                Criar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
