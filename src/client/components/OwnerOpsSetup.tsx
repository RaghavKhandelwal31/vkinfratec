import { useState } from 'react';
import { Check, Fuel, Pencil, Plus, Truck, Users, X } from 'lucide-react';
import type { Lang } from '@shared/i18n';
import { rupeesToPaise } from '@shared/money';
import type { MachineOwnership, MachineType, MeterUnit } from '@shared/schemas';
import { ApiError, apiJson } from '../lib/api';

export interface SetupMachine {
  id: string;
  name: string;
  machineType: MachineType;
  meterUnit: MeterUnit;
  ownership: MachineOwnership;
  hasMeter: boolean;
  isActive: boolean;
}

export interface SetupSupplier {
  id: string;
  name: string;
  dieselRatePaise: number;
  petrolRatePaise: number;
  isActive: boolean;
}

export interface SetupWorker {
  id: string;
  name: string;
  roleLabel: string;
  workerKind: 'staff' | 'labour';
  isActive: boolean;
}

interface OwnerOpsSetupProps {
  lang: Lang;
  siteId: string;
  siteName: string;
  machines: SetupMachine[];
  suppliers: SetupSupplier[];
  workers: SetupWorker[];
  online: boolean;
  onChanged: () => Promise<void>;
  onFlash: (kind: 'ok' | 'err', text: string) => void;
}

const MACHINE_TYPE_OPTIONS: Array<{ value: MachineType; en: string; hi: string }> = [
  { value: 'ajax', en: 'Ajax Mixer', hi: 'एजैक्स मिक्सर' },
  { value: 'jcb', en: 'JCB', hi: 'जेसीबी (JCB)' },
  { value: 'excavator', en: 'Excavator', hi: 'पोकलेन / मशीन' },
  { value: 'hyva', en: 'Hyva / Truck', hi: 'हाइवा / ट्रक' },
  { value: 'tractor', en: 'Tractor', hi: 'ट्रैक्टर' },
  { value: 'generator', en: 'Generator', hi: 'जनरेटर' },
  { value: 'vibrator', en: 'Vibrator', hi: 'वाइब्रेटर' },
  { value: 'other', en: 'Other', hi: 'अन्य' },
];

type SetupTab = 'machines' | 'pumps' | 'staff';

export function OwnerOpsSetup({
  lang,
  siteId,
  siteName,
  machines,
  suppliers,
  workers,
  online,
  onChanged,
  onFlash,
}: OwnerOpsSetupProps) {
  const hi = lang === 'hi';
  const [tab, setTab] = useState<SetupTab>('machines');
  const [saving, setSaving] = useState(false);

  // Add machine
  const [newMachineName, setNewMachineName] = useState('');
  const [newMachineType, setNewMachineType] = useState<MachineType>('jcb');
  const [newMachineUnit, setNewMachineUnit] = useState<MeterUnit>('hrs');
  const [newMachineOwnership, setNewMachineOwnership] = useState<MachineOwnership>('own');
  // Edit machine
  const [editMachineId, setEditMachineId] = useState<string | null>(null);
  const [editMachineName, setEditMachineName] = useState('');
  const [editMachineOwnership, setEditMachineOwnership] = useState<MachineOwnership>('own');

  // Add fuel supplier
  const [newSupName, setNewSupName] = useState('');
  const [newSupDiesel, setNewSupDiesel] = useState('');
  const [newSupPetrol, setNewSupPetrol] = useState('');
  // Edit fuel supplier
  const [editSupId, setEditSupId] = useState<string | null>(null);
  const [editSupName, setEditSupName] = useState('');
  const [editSupDiesel, setEditSupDiesel] = useState('');
  const [editSupPetrol, setEditSupPetrol] = useState('');

  // Add staff
  const [newWorkerName, setNewWorkerName] = useState('');
  const [newWorkerRole, setNewWorkerRole] = useState('');
  // Edit staff
  const [editWorkerId, setEditWorkerId] = useState<string | null>(null);
  const [editWorkerName, setEditWorkerName] = useState('');
  const [editWorkerRole, setEditWorkerRole] = useState('');

  const handleAddMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMachineName.trim()) return;
    setSaving(true);
    try {
      const hasMeter = !['tractor', 'generator', 'vibrator'].includes(newMachineType) && newMachineUnit !== 'none';
      await apiJson('/api/ops/machines', {
        method: 'POST',
        body: JSON.stringify({
          siteId,
          name: newMachineName.trim(),
          machineType: newMachineType,
          ownership: newMachineOwnership,
          meterUnit: hasMeter ? newMachineUnit : 'none',
          hasMeter,
        }),
      });
      setNewMachineName('');
      onFlash('ok', hi ? 'मशीन जुड़ गई' : 'Machine added');
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : hi ? 'मशीन नहीं जुड़ी' : 'Failed to add machine');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMachineEdit = async (id: string) => {
    if (!editMachineName.trim()) return;
    setSaving(true);
    try {
      await apiJson(`/api/ops/machines/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editMachineName.trim(), ownership: editMachineOwnership }),
      });
      setEditMachineId(null);
      onFlash('ok', hi ? 'मशीन अपडेट हो गई' : 'Machine updated');
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleMachine = async (m: SetupMachine) => {
    setSaving(true);
    try {
      await apiJson(`/api/ops/machines/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !m.isActive }),
      });
      onFlash('ok', m.isActive ? (hi ? 'मशीन बंद की गई' : 'Machine disabled') : (hi ? 'मशीन चालू की गई' : 'Machine enabled'));
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSupName.trim()) return;
    setSaving(true);
    try {
      await apiJson('/api/ops/fuel-suppliers', {
        method: 'POST',
        body: JSON.stringify({
          name: newSupName.trim(),
          dieselRatePaise: newSupDiesel.trim() ? (rupeesToPaise(newSupDiesel) ?? 0) : 0,
          petrolRatePaise: newSupPetrol.trim() ? (rupeesToPaise(newSupPetrol) ?? 0) : 0,
        }),
      });
      setNewSupName('');
      setNewSupDiesel('');
      setNewSupPetrol('');
      onFlash('ok', hi ? 'पेट्रोल पंप जुड़ गया' : 'Fuel pump added');
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Failed to add pump');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSupplierEdit = async (id: string) => {
    if (!editSupName.trim()) return;
    setSaving(true);
    try {
      await apiJson(`/api/ops/fuel-suppliers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editSupName.trim(),
          dieselRatePaise: editSupDiesel.trim() ? (rupeesToPaise(editSupDiesel) ?? 0) : 0,
          petrolRatePaise: editSupPetrol.trim() ? (rupeesToPaise(editSupPetrol) ?? 0) : 0,
        }),
      });
      setEditSupId(null);
      onFlash('ok', hi ? 'पंप अपडेट हो गया' : 'Fuel pump updated');
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSupplier = async (s: SetupSupplier) => {
    setSaving(true);
    try {
      await apiJson(`/api/ops/fuel-suppliers/${s.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !s.isActive }),
      });
      onFlash('ok', s.isActive ? (hi ? 'पंप बंद किया गया' : 'Pump disabled') : (hi ? 'पंप चालू किया गया' : 'Pump enabled'));
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAddWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkerName.trim()) return;
    setSaving(true);
    try {
      await apiJson('/api/ops/workers', {
        method: 'POST',
        body: JSON.stringify({ siteId, name: newWorkerName.trim(), roleLabel: newWorkerRole.trim(), workerKind: 'staff' }),
      });
      setNewWorkerName('');
      setNewWorkerRole('');
      onFlash('ok', hi ? 'स्टाफ जुड़ गया' : 'Staff added');
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Failed to add staff');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWorkerEdit = async (id: string) => {
    if (!editWorkerName.trim()) return;
    setSaving(true);
    try {
      await apiJson(`/api/ops/workers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editWorkerName.trim(), roleLabel: editWorkerRole.trim() }),
      });
      setEditWorkerId(null);
      onFlash('ok', hi ? 'स्टाफ अपडेट हो गया' : 'Staff updated');
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleWorker = async (w: SetupWorker) => {
    setSaving(true);
    try {
      await apiJson(`/api/ops/workers/${w.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !w.isActive }),
      });
      onFlash('ok', w.isActive ? (hi ? 'स्टाफ बंद किया गया' : 'Staff disabled') : (hi ? 'स्टाफ चालू किया गया' : 'Staff enabled'));
      await onChanged();
    } catch (err) {
      onFlash('err', err instanceof ApiError ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3 space-y-2">
        <div className="text-xs font-bold text-slate-600">
          {hi ? `सेटअप: ${siteName} (पंप सभी साइटों के लिए)` : `Setup: ${siteName} (Fuel Pumps apply to all sites)`}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {([
            { id: 'machines' as const, label: hi ? 'मशीन' : 'Machines', Icon: Truck },
            { id: 'pumps' as const, label: hi ? 'पंप' : 'Fuel Pumps', Icon: Fuel },
            { id: 'staff' as const, label: hi ? 'स्टाफ' : 'Staff', Icon: Users },
          ]).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-11 px-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 border cursor-pointer ${
                tab === id
                  ? 'bg-[#1E293B] border-[#1E293B] text-white'
                  : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === 'machines' ? (
        <div className="space-y-3">
          <form onSubmit={handleAddMachine} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-amber-600" />
              {hi ? 'नई मशीन जोड़ें' : 'Add Machine'}
            </div>
            <input
              type="text"
              value={newMachineName}
              onChange={(e) => setNewMachineName(e.target.value)}
              placeholder={hi ? 'नाम (जैसे: JCB 5123)' : 'Name (e.g. JCB 5123)'}
              className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setNewMachineOwnership('own')}
                className={`min-h-11 rounded-xl border-2 text-xs font-bold cursor-pointer ${
                  newMachineOwnership === 'own'
                    ? 'bg-emerald-700 border-emerald-800 text-white'
                    : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
                }`}
              >
                {hi ? 'अपनी मशीन (Own)' : 'Own Machine'}
              </button>
              <button
                type="button"
                onClick={() => setNewMachineOwnership('rented')}
                className={`min-h-11 rounded-xl border-2 text-xs font-bold cursor-pointer ${
                  newMachineOwnership === 'rented'
                    ? 'bg-amber-500 border-amber-600 text-slate-950'
                    : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
                }`}
              >
                {hi ? 'किराए की (Rented)' : 'Rented'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newMachineType}
                onChange={(e) => setNewMachineType(e.target.value as MachineType)}
                className="min-h-11 px-2 rounded-xl border-2 border-[#E2DFD7] text-sm bg-[#F7F5F0]"
              >
                {MACHINE_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{hi ? o.hi : o.en}</option>
                ))}
              </select>
              <select
                value={newMachineUnit}
                onChange={(e) => setNewMachineUnit(e.target.value as MeterUnit)}
                className="min-h-11 px-2 rounded-xl border-2 border-[#E2DFD7] text-sm bg-[#F7F5F0]"
              >
                <option value="hrs">{hi ? 'घंटे (hrs)' : 'Hours (hrs)'}</option>
                <option value="km">{hi ? 'किमी (km)' : 'KM'}</option>
                <option value="none">{hi ? 'मीटर नहीं' : 'No meter'}</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={saving || !online}
              className="min-h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-xs font-bold cursor-pointer"
            >
              {hi ? '+ मशीन जोड़ें' : '+ Add Machine'}
            </button>
          </form>

          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl divide-y divide-[#E2DFD7]">
            {machines.length === 0 ? (
              <div className="p-4 text-center text-sm text-slate-500">{hi ? 'कोई मशीन नहीं।' : 'No machines yet.'}</div>
            ) : machines.map((m) => (
              <div key={m.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                {editMachineId === m.id ? (
                  <div className="w-full space-y-2">
                    <input
                      type="text"
                      value={editMachineName}
                      onChange={(e) => setEditMachineName(e.target.value)}
                      className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setEditMachineOwnership('own')}
                        className={`min-h-10 rounded-xl border-2 text-xs font-bold cursor-pointer ${
                          editMachineOwnership === 'own' ? 'bg-emerald-700 border-emerald-800 text-white' : 'border-[#E2DFD7] text-slate-700'
                        }`}
                      >
                        {hi ? 'अपनी (Own)' : 'Own'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditMachineOwnership('rented')}
                        className={`min-h-10 rounded-xl border-2 text-xs font-bold cursor-pointer ${
                          editMachineOwnership === 'rented' ? 'bg-amber-500 border-amber-600 text-slate-950' : 'border-[#E2DFD7] text-slate-700'
                        }`}
                      >
                        {hi ? 'किराए की (Rented)' : 'Rented'}
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={saving || !online}
                        onClick={() => void handleSaveMachineEdit(m.id)}
                        className="min-h-10 px-3 rounded-xl bg-[#1E293B] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        {hi ? 'सेव' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditMachineId(null)}
                        className="min-h-10 px-3 rounded-xl bg-slate-200 text-slate-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                        {hi ? 'रद्द' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <div className={`text-sm font-bold ${m.isActive ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                        {m.name}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5 flex-wrap">
                        <span>{m.machineType.toUpperCase()}</span>
                        <span>·</span>
                        <span>{m.hasMeter ? m.meterUnit : (hi ? 'मीटर नहीं' : 'No meter')}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${m.ownership === 'rented' ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-900'}`}>
                          {m.ownership === 'rented' ? (hi ? 'किराए की' : 'Rented') : (hi ? 'अपनी' : 'Own')}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditMachineId(m.id);
                          setEditMachineName(m.name);
                          setEditMachineOwnership(m.ownership);
                        }}
                        className="min-h-10 px-2.5 rounded-lg bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {hi ? 'बदलें' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        disabled={saving || !online}
                        onClick={() => void handleToggleMachine(m)}
                        className={`min-h-10 px-2.5 rounded-lg text-xs font-bold cursor-pointer ${
                          m.isActive ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {m.isActive ? (hi ? 'बंद करें' : 'Disable') : (hi ? 'चालू करें' : 'Enable')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'pumps' ? (
        <div className="space-y-3">
          <form onSubmit={handleAddSupplier} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-amber-600" />
              {hi ? 'नया पेट्रोल पंप जोड़ें' : 'Add Fuel Pump'}
            </div>
            <input
              type="text"
              value={newSupName}
              onChange={(e) => setNewSupName(e.target.value)}
              placeholder={hi ? 'पंप का नाम (जैसे: Shivam Fuels)' : 'Name (e.g. Shivam Fuels)'}
              className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={newSupDiesel}
                onChange={(e) => setNewSupDiesel(e.target.value)}
                placeholder={hi ? 'डीज़ल ₹/L (वैकल्पिक)' : 'Diesel ₹/L (opt.)'}
                className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-mono-num"
              />
              <input
                type="number"
                step="0.01"
                inputMode="decimal"
                value={newSupPetrol}
                onChange={(e) => setNewSupPetrol(e.target.value)}
                placeholder={hi ? 'पेट्रोल ₹/L (वैकल्पिक)' : 'Petrol ₹/L (opt.)'}
                className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-mono-num"
              />
            </div>
            <button
              type="submit"
              disabled={saving || !online}
              className="min-h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-xs font-bold cursor-pointer"
            >
              {hi ? '+ पंप जोड़ें' : '+ Add Pump'}
            </button>
          </form>

          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl divide-y divide-[#E2DFD7]">
            {suppliers.length === 0 ? (
              <div className="p-4 text-center text-sm text-slate-500">{hi ? 'कोई पंप नहीं।' : 'No fuel pumps yet.'}</div>
            ) : suppliers.map((s) => (
              <div key={s.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                {editSupId === s.id ? (
                  <div className="w-full space-y-2">
                    <input
                      type="text"
                      value={editSupName}
                      onChange={(e) => setEditSupName(e.target.value)}
                      className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.01"
                        inputMode="decimal"
                        value={editSupDiesel}
                        onChange={(e) => setEditSupDiesel(e.target.value)}
                        placeholder="Diesel ₹/L"
                        className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-mono-num"
                      />
                      <input
                        type="number"
                        step="0.01"
                        inputMode="decimal"
                        value={editSupPetrol}
                        onChange={(e) => setEditSupPetrol(e.target.value)}
                        placeholder="Petrol ₹/L"
                        className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-mono-num"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={saving || !online}
                        onClick={() => void handleSaveSupplierEdit(s.id)}
                        className="min-h-10 px-3 rounded-xl bg-[#1E293B] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        {hi ? 'सेव' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditSupId(null)}
                        className="min-h-10 px-3 rounded-xl bg-slate-200 text-slate-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                        {hi ? 'रद्द' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <div className={`text-sm font-bold ${s.isActive ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                        {s.name}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 font-mono-num">
                        D: {s.dieselRatePaise > 0 ? `₹${(s.dieselRatePaise / 100).toFixed(2)}` : '—'} · P: {s.petrolRatePaise > 0 ? `₹${(s.petrolRatePaise / 100).toFixed(2)}` : '—'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditSupId(s.id);
                          setEditSupName(s.name);
                          setEditSupDiesel(s.dieselRatePaise > 0 ? (s.dieselRatePaise / 100).toFixed(2) : '');
                          setEditSupPetrol(s.petrolRatePaise > 0 ? (s.petrolRatePaise / 100).toFixed(2) : '');
                        }}
                        className="min-h-10 px-2.5 rounded-lg bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {hi ? 'बदलें' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        disabled={saving || !online}
                        onClick={() => void handleToggleSupplier(s)}
                        className={`min-h-10 px-2.5 rounded-lg text-xs font-bold cursor-pointer ${
                          s.isActive ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {s.isActive ? (hi ? 'बंद करें' : 'Disable') : (hi ? 'चालू करें' : 'Enable')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === 'staff' ? (
        <div className="space-y-3">
          <form onSubmit={handleAddWorker} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-amber-600" />
              {hi ? 'नया स्टाफ जोड़ें' : 'Add Staff'}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newWorkerName}
                onChange={(e) => setNewWorkerName(e.target.value)}
                placeholder={hi ? 'नाम' : 'Name'}
                className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                required
              />
              <input
                type="text"
                value={newWorkerRole}
                onChange={(e) => setNewWorkerRole(e.target.value)}
                placeholder={hi ? 'काम (गार्ड / कुक)' : 'Post (Guard / Cook)'}
                className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={saving || !online}
              className="min-h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-xs font-bold cursor-pointer"
            >
              {hi ? '+ स्टाफ जोड़ें' : '+ Add Staff'}
            </button>
          </form>

          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl divide-y divide-[#E2DFD7]">
            {workers.length === 0 ? (
              <div className="p-4 text-center text-sm text-slate-500">{hi ? 'कोई स्टाफ नहीं।' : 'No staff yet.'}</div>
            ) : workers.map((w) => (
              <div key={w.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                {editWorkerId === w.id ? (
                  <div className="w-full space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={editWorkerName}
                        onChange={(e) => setEditWorkerName(e.target.value)}
                        className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                      />
                      <input
                        type="text"
                        value={editWorkerRole}
                        onChange={(e) => setEditWorkerRole(e.target.value)}
                        className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={saving || !online}
                        onClick={() => void handleSaveWorkerEdit(w.id)}
                        className="min-h-10 px-3 rounded-xl bg-[#1E293B] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        {hi ? 'सेव' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditWorkerId(null)}
                        className="min-h-10 px-3 rounded-xl bg-slate-200 text-slate-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                        {hi ? 'रद्द' : 'Cancel'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <div className={`text-sm font-bold ${w.isActive ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                        {w.name}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500">{w.roleLabel || (hi ? 'स्टाफ' : 'Staff')}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditWorkerId(w.id);
                          setEditWorkerName(w.name);
                          setEditWorkerRole(w.roleLabel);
                        }}
                        className="min-h-10 px-2.5 rounded-lg bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {hi ? 'बदलें' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        disabled={saving || !online}
                        onClick={() => void handleToggleWorker(w)}
                        className={`min-h-10 px-2.5 rounded-lg text-xs font-bold cursor-pointer ${
                          w.isActive ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {w.isActive ? (hi ? 'बंद करें' : 'Disable') : (hi ? 'चालू करें' : 'Enable')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
