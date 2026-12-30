import React, { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  FolderPlus,
  KeyRound,
  Monitor,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { DeviceRecord, UnattendedPermissions } from '../types';
import { apiFetch } from '../lib/api';
import { formatDateTime, formatDeviceCodeInput } from '../lib/format';

interface DevicesViewProps {
  devices: DeviceRecord[];
  groups: string[];
  onRefresh: () => Promise<void>;
  onQuickConnect: (deviceCode: string) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function DevicesView({
  devices,
  groups,
  onRefresh,
  onQuickConnect,
  onNotify,
}: DevicesViewProps) {
  const [filterTab, setFilterTab] = useState<'all' | 'favorites' | 'groups' | 'unattended'>('all');
  const [selectedGroup, setSelectedGroup] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [editingDevice, setEditingDevice] = useState<DeviceRecord | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [unattendedDevice, setUnattendedDevice] = useState<DeviceRecord | null>(null);
  const [newGroupName, setNewGroupName] = useState('');

  // Form state for create/edit
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formOwner, setFormOwner] = useState('');
  const [formOs, setFormOs] = useState('Windows 11 Pro');
  const [formGroup, setFormGroup] = useState('Escritório');
  const [formNotes, setFormNotes] = useState('');
  const [formFav, setFormFav] = useState(false);

  // Unattended state
  const [unEnabled, setUnEnabled] = useState(false);
  const [unPassword, setUnPassword] = useState('');
  const [unMfa, setUnMfa] = useState(false);
  const [unNotice, setUnNotice] = useState(true);
  const [unPerms, setUnPerms] = useState<UnattendedPermissions>({
    viewScreen: true,
    controlInput: true,
    transferFiles: true,
    reboot: false,
    recordSession: false,
  });
  const [issuedMfaKey, setIssuedMfaKey] = useState<string | null>(null);

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (filterTab === 'favorites' && !d.favorite) return false;
      if (filterTab === 'unattended' && !d.unattended.enabled) return false;
      if (filterTab === 'groups' && selectedGroup !== 'all' && d.group !== selectedGroup) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.deviceCode.toLowerCase().includes(q) ||
        d.ownerUser.toLowerCase().includes(q) ||
        d.group.toLowerCase().includes(q) ||
        d.os.toLowerCase().includes(q)
      );
    });
  }, [devices, filterTab, selectedGroup, search]);

  const onlineCount = devices.filter((d) => d.online).length;

  function openCreate() {
    setEditingDevice(null);
    setFormName('');
    setFormCode('');
    setFormOwner('');
    setFormOs('Windows 11 Pro');
    setFormGroup(groups[0] || 'Escritório');
    setFormNotes('');
    setFormFav(false);
    setShowCreateModal(true);
  }

  function openEdit(dev: DeviceRecord) {
    setEditingDevice(dev);
    setFormName(dev.name);
    setFormCode(dev.deviceCode);
    setFormOwner(dev.ownerUser);
    setFormOs(dev.os);
    setFormGroup(dev.group);
    setFormNotes(dev.notes);
    setFormFav(dev.favorite);
    setShowCreateModal(true);
  }

  function openUnattended(dev: DeviceRecord) {
    setUnattendedDevice(dev);
    setUnEnabled(dev.unattended.enabled);
    setUnPassword('');
    setUnMfa(dev.unattended.mfaEnabled);
    setUnNotice(dev.unattended.requireConsentNotice);
    setUnPerms({ ...dev.unattended.permissions });
    setIssuedMfaKey(null);
  }

  async function handleSaveDevice(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingDevice) {
        await apiFetch(`/api/devices/${editingDevice.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: formName,
            ownerUser: formOwner,
            os: formOs,
            group: formGroup,
            notes: formNotes,
            favorite: formFav,
          }),
        });
        onNotify(`Dispositivo "${formName}" atualizado.`, 'success');
      } else {
        await apiFetch('/api/devices', {
          method: 'POST',
          body: JSON.stringify({
            name: formName,
            deviceCode: formCode,
            ownerUser: formOwner || 'Operador',
            os: formOs,
            group: formGroup,
            notes: formNotes,
            favorite: formFav,
          }),
        });
        onNotify(`Dispositivo "${formName}" cadastrado.`, 'success');
      }
      setShowCreateModal(false);
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao salvar dispositivo.', 'error');
    }
  }

  async function handleDelete(dev: DeviceRecord) {
    try {
      await apiFetch(`/api/devices/${dev.id}`, { method: 'DELETE' });
      await onRefresh();
      onNotify(`Dispositivo "${dev.name}" excluído.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao excluir dispositivo.', 'error');
    }
  }

  async function handleToggleFavorite(dev: DeviceRecord) {
    try {
      await apiFetch(`/api/devices/${dev.id}`, {
        method: 'PUT',
        body: JSON.stringify({ favorite: !dev.favorite }),
      });
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao atualizar favorito.', 'error');
    }
  }

  async function handleSaveUnattended(revokeAccess = false) {
    if (!unattendedDevice) return;
    try {
      const resp = await apiFetch<{ mfaSetupKey: string | null }>(
        `/api/devices/${unattendedDevice.id}/unattended`,
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: revokeAccess ? false : unEnabled,
            permanentPassword: unPassword,
            mfaEnabled: unMfa,
            requireConsentNotice: unNotice,
            permissions: unPerms,
            revokeAccess,
          }),
        },
      );
      if (resp.mfaSetupKey) {
        setIssuedMfaKey(resp.mfaSetupKey);
      } else {
        setUnattendedDevice(null);
      }
      await onRefresh();
      onNotify(
        revokeAccess
          ? 'Acesso não supervisionado revogado imediatamente.'
          : 'Configurações de acesso não supervisionado salvas.',
        revokeAccess ? 'info' : 'success',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao atualizar acesso.', 'error');
    }
  }

  async function handleCreateGroup() {
    const trimmed = newGroupName.trim();
    if (!trimmed) return;
    try {
      await apiFetch('/api/groups', {
        method: 'POST',
        body: JSON.stringify({ name: trimmed }),
      });
      setNewGroupName('');
      await onRefresh();
      onNotify(`Grupo "${trimmed}" criado.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao criar grupo.', 'error');
    }
  }

  function handleExportCsv() {
    window.location.href = '/api/devices/export/csv';
    onNotify('Exportando relatório CSV de dispositivos...', 'success');
  }

  return (
    <div className="max-w-[1200px] mx-auto px-6 lg:px-8 py-7">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[#0F1D33] dark:text-white">
            Gerenciamento de Dispositivos
          </h1>
          <p className="text-[14px] text-[#526581] dark:text-[#9CB0CD] mt-0.5 tabular-nums">
            {devices.length} dispositivos · {onlineCount} online agora
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-2.5 rounded-xl border border-[#CEDBF0] dark:border-[#2A4166] bg-white dark:bg-[#111F36] hover:bg-[#F3F7FD] dark:hover:bg-[#182B47] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>Exportar Relatório</span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2.5 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Adicionar Dispositivo</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation + Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E4ECF8] dark:bg-[#111F36] border border-[#D4E0F2] dark:border-[#213352] overflow-x-auto">
          {([
            ['all', 'Todos os Dispositivos'],
            ['favorites', 'Favoritos'],
            ['groups', 'Grupos'],
            ['unattended', 'Não Supervisionado'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilterTab(key)}
              className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                filterTab === key
                  ? 'bg-[#1668E8] text-white'
                  : 'text-[#425570] dark:text-[#9CB0CD] hover:text-[#0F1D33] dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Pesquisar dispositivo..."
            className="w-full h-10 pl-10 pr-4 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-white dark:bg-[#111F36] text-[#0F1D33] dark:text-white text-[13px] focus:outline-none focus:ring-2 focus:ring-[#1668E8]/40"
          />
        </div>
      </div>

      {/* Group Bar when in Groups Tab */}
      {filterTab === 'groups' && (
        <div className="mb-5 bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setSelectedGroup('all')}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer ${
                selectedGroup === 'all'
                  ? 'bg-[#0F213B] dark:bg-[#1668E8] text-white'
                  : 'bg-[#F1F5FC] dark:bg-[#182B47] text-[#334866] dark:text-[#B5C6DF]'
              }`}
            >
              Todos
            </button>
            {groups.map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setSelectedGroup(grp)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer ${
                  selectedGroup === grp
                    ? 'bg-[#0F213B] dark:bg-[#1668E8] text-white'
                    : 'bg-[#F1F5FC] dark:bg-[#182B47] text-[#334866] dark:text-[#B5C6DF]'
                }`}
              >
                {grp}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Novo grupo..."
              className="h-9 px-3 rounded-lg border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[12px]"
            />
            <button
              type="button"
              onClick={handleCreateGroup}
              className="h-9 px-3 rounded-lg bg-[#1668E8] text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Criar</span>
            </button>
          </div>
        </div>
      )}

      {/* Devices Table (Matches Screenshot 04) */}
      <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5EDF8] dark:border-[#1E314F] text-[12px] font-semibold text-[#526581] dark:text-[#8FA5C6]">
                <th className="py-3.5 px-5">Nome do Computador</th>
                <th className="py-3.5 px-4">ID</th>
                <th className="py-3.5 px-4">Usuário</th>
                <th className="py-3.5 px-4">Sistema</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4">Última Conexão</th>
                <th className="py-3.5 px-5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF3FA] dark:divide-[#1A2B45] text-[13px]">
              {filteredDevices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-[#64748B] dark:text-[#8DA2C0]">
                    Nenhum computador encontrado para o filtro selecionado.
                  </td>
                </tr>
              ) : (
                filteredDevices.map((dev) => (
                  <tr key={dev.id} className="hover:bg-[#F7FAFE] dark:hover:bg-[#142540] transition-colors">
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-[#EBF3FF] dark:bg-[#1A2F50] flex items-center justify-center shrink-0">
                          <Monitor className="w-4 h-4 text-[#1668E8] dark:text-[#60A5FA]" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0F1D33] dark:text-white flex items-center gap-1.5">
                            <span className="truncate">{dev.name}</span>
                            {dev.isCurrentHost && (
                              <span className="text-[11px] font-medium text-[#1668E8] dark:text-[#60A5FA]">(este)</span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#64748B] dark:text-[#8DA2C0]">
                            {dev.group}
                            {dev.unattended.enabled && ' · Acesso autorizado'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[#334866] dark:text-[#C5D4E9] whitespace-nowrap">
                      {dev.deviceCode}
                    </td>
                    <td className="py-3 px-4 text-[#334866] dark:text-[#C5D4E9]">
                      {dev.ownerUser}
                    </td>
                    <td className="py-3 px-4 text-[#334866] dark:text-[#C5D4E9] whitespace-nowrap">
                      {dev.os}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          dev.online
                            ? 'text-[#15803D] dark:text-[#4ADE80]'
                            : 'text-[#64748B] dark:text-[#8DA2C0]'
                        }`}
                      >
                        {dev.online ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[12px] text-[#526581] dark:text-[#9CB0CD] whitespace-nowrap">
                      {formatDateTime(dev.lastConnectionAt)}
                    </td>
                    <td className="py-3 px-5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleFavorite(dev)}
                          title={dev.favorite ? 'Remover favorito' : 'Favoritar'}
                          className="p-1.5 rounded-lg hover:bg-[#EDF3FC] dark:hover:bg-[#1C3152] cursor-pointer"
                        >
                          <Star className={`w-4 h-4 ${dev.favorite ? 'text-[#F59E0B] fill-[#F59E0B]' : 'text-[#94A3B8]'}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => onQuickConnect(dev.deviceCode)}
                          title="Conectar"
                          className="p-1.5 rounded-lg hover:bg-[#EDF3FC] dark:hover:bg-[#1C3152] text-[#1668E8] dark:text-[#60A5FA] cursor-pointer"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openUnattended(dev)}
                          title="Acesso não supervisionado e permissões"
                          className={`p-1.5 rounded-lg hover:bg-[#EDF3FC] dark:hover:bg-[#1C3152] cursor-pointer ${
                            dev.unattended.enabled ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#64748B]'
                          }`}
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(dev)}
                          title="Editar"
                          className="p-1.5 rounded-lg hover:bg-[#EDF3FC] dark:hover:bg-[#1C3152] text-[#1668E8] dark:text-[#60A5FA] cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(dev)}
                          title="Excluir"
                          className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/50 text-red-600 dark:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Device Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[18px] font-bold text-[#0F1D33] dark:text-white">
                {editingDevice ? 'Editar Dispositivo' : 'Adicionar Dispositivo'}
              </h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="p-1 cursor-pointer">
                <X className="w-5 h-5 text-[#64748B]" />
              </button>
            </div>
            <form onSubmit={handleSaveDevice} className="space-y-3.5">
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Nome do Computador
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Ex: PC-Recepção"
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                />
              </div>
              {!editingDevice && (
                <div>
                  <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                    ID de 9 dígitos (opcional — gerado automaticamente se vazio)
                  </label>
                  <input
                    type="text"
                    value={formCode}
                    onChange={(e) => setFormCode(formatDeviceCodeInput(e.target.value))}
                    placeholder="Ex: 512 830 419"
                    className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] font-mono tabular-nums text-[14px]"
                  />
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                    Usuário Responsável
                  </label>
                  <input
                    type="text"
                    value={formOwner}
                    onChange={(e) => setFormOwner(e.target.value)}
                    placeholder="Ex: Mariana"
                    className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                    Grupo
                  </label>
                  <select
                    value={formGroup}
                    onChange={(e) => setFormGroup(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                  >
                    {groups.map((g) => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Sistema Operacional
                </label>
                <input
                  type="text"
                  value={formOs}
                  onChange={(e) => setFormOs(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Observações
                </label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full p-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                />
              </div>
              <label className="flex items-center gap-2 text-[13px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={formFav}
                  onChange={(e) => setFormFav(e.target.checked)}
                  className="accent-[#1668E8]"
                />
                <span>Marcar como favorito</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] text-[13px] font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold cursor-pointer"
                >
                  {editingDevice ? 'Salvar Alterações' : 'Cadastrar'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Unattended Access Configuration Modal */}
      {unattendedDevice && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111F36] border border-[#DCE6F5] dark:border-[#213352] rounded-2xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-[#1668E8]" />
                <h3 className="text-[18px] font-bold text-[#0F1D33] dark:text-white">
                  Acesso Não Supervisionado
                </h3>
              </div>
              <button type="button" onClick={() => setUnattendedDevice(null)} className="p-1 cursor-pointer">
                <X className="w-5 h-5 text-[#64748B]" />
              </button>
            </div>
            <p className="text-[13px] text-[#526581] dark:text-[#9CB0CD] mb-4">
              Dispositivo: <strong>{unattendedDevice.name}</strong> ({unattendedDevice.deviceCode}). Todo acesso é auditado e exibe indicador visual obrigatório.
            </p>

            {issuedMfaKey && (
              <div className="mb-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 p-4">
                <div className="text-[12px] font-semibold text-emerald-800 dark:text-emerald-300 mb-1">
                  Chave de configuração MFA (exibida uma única vez):
                </div>
                <div className="font-mono text-[15px] font-bold text-emerald-950 dark:text-emerald-200 tracking-wider">
                  {issuedMfaKey}
                </div>
              </div>
            )}

            <div className="space-y-4">
              <label className="flex items-center gap-2.5 text-[14px] font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={unEnabled}
                  onChange={(e) => setUnEnabled(e.target.checked)}
                  className="accent-[#1668E8]"
                />
                <span>Autorizar acesso permanente neste computador</span>
              </label>

              <div>
                <label className="block text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD] mb-1">
                  Senha permanente (mín. 8 caracteres · armazenada com hash scrypt)
                </label>
                <input
                  type="password"
                  value={unPassword}
                  onChange={(e) => setUnPassword(e.target.value)}
                  placeholder={unattendedDevice.unattended.hasPassword ? 'Deixe em branco para manter a senha atual' : 'Digite uma senha forte'}
                  className="w-full h-10 px-3 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] bg-[#F8FAFE] dark:bg-[#0D192D] text-[14px]"
                />
              </div>

              <div className="space-y-2 pt-2 border-t border-[#E6EEF8] dark:border-[#1E314F]">
                <div className="text-[12px] font-semibold text-[#526581] dark:text-[#9CB0CD]">
                  Permissões concedidas
                </div>
                {([
                  ['viewScreen', 'Visualizar tela em tempo real'],
                  ['controlInput', 'Controlar mouse e teclado'],
                  ['transferFiles', 'Transferir arquivos'],
                  ['reboot', 'Autorizar reinicialização remota'],
                  ['recordSession', 'Permitir gravação de sessão'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={unPerms[key]}
                      onChange={(e) => setUnPerms((prev) => ({ ...prev, [key]: e.target.checked }))}
                      className="accent-[#1668E8]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <div className="space-y-2 pt-2 border-t border-[#E6EEF8] dark:border-[#1E314F]">
                <label className="flex items-center gap-2 text-[13px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unMfa}
                    onChange={(e) => setUnMfa(e.target.checked)}
                    className="accent-[#1668E8]"
                  />
                  <span>Exigir autenticação multifator (MFA)</span>
                </label>
                <label className="flex items-center gap-2 text-[13px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unNotice}
                    onChange={(e) => setUnNotice(e.target.checked)}
                    className="accent-[#1668E8]"
                  />
                  <span>Exibir aviso visual sempre que houver conexão ativa</span>
                </label>
              </div>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#E6EEF8] dark:border-[#1E314F]">
                {unattendedDevice.unattended.enabled ? (
                  <button
                    type="button"
                    onClick={() => handleSaveUnattended(true)}
                    className="px-3.5 py-2 rounded-xl border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 text-[13px] font-semibold cursor-pointer"
                  >
                    Revogar Acesso
                  </button>
                ) : (
                  <div />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setUnattendedDevice(null)}
                    className="px-4 py-2 rounded-xl border border-[#CEDBF0] dark:border-[#283E61] text-[13px] font-semibold cursor-pointer"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveUnattended(false)}
                    className="px-4 py-2 rounded-xl bg-[#1668E8] hover:bg-[#1255CC] text-white text-[13px] font-semibold cursor-pointer"
                  >
                    Salvar Política
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
