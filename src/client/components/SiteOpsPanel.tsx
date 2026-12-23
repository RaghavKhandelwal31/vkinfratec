import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Camera,
  Check,
  FileImage,
  Fuel,
  Minus,
  Package,
  PauseCircle,
  PlayCircle,
  Plus,
  Table2,
  Truck,
  Users,
} from 'lucide-react';
import type { Lang } from '@shared/i18n';
import { formatINR, rupeesToPaise, todayIST } from '@shared/money';
import type { AttendanceStatus, MachineType, MaterialType, MeterUnit } from '@shared/schemas';
import { compressReceiptImage } from '../lib/imageCompress';
import { ApiError, apiJson } from '../lib/api';

type OpsView = 'home' | 'machines' | 'materials' | 'attendance' | 'fuel';

interface OpsSite {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}

interface OpsSupplier {
  id: string;
  name: string;
  dieselRatePaise: number;
  petrolRatePaise: number;
  isActive: boolean;
}

interface OpsMachine {
  id: string;
  siteId: string;
  name: string;
  machineType: MachineType;
  meterUnit: MeterUnit;
  hasMeter: boolean;
  isActive: boolean;
  lastClosingTenths: number | null;
}

interface OpsBootstrap {
  sites: OpsSite[];
  activeSiteId?: string;
  suppliers: OpsSupplier[];
  machines: OpsMachine[];
  workers: Array<{ id: string; name: string; roleLabel: string; workerKind: 'staff' | 'labour'; isActive: boolean }>;
  fuelBalances: Array<{ fuelType: 'diesel' | 'petrol'; inwardMl: number; usedMl: number; balanceMl: number }>;
  materialBalances: Array<{ materialType: MaterialType; inQty: number; outQty: number; balanceQty: number }>;
}

interface MachineLogRow {
  id: string;
  machineId: string;
  machineName: string;
  meterUnit: MeterUnit;
  hasMeter: boolean;
  supervisorName: string;
  logDate: string;
  isStopped: boolean;
  stopReason: string;
  openingTenths: number | null;
  closingTenths: number | null;
  workingTenths: number;
  dieselMl: number;
  workNote: string;
  cancelledAt: number | null;
  cancelReason: string | null;
}

interface FuelEntryRow {
  id: string;
  supplierName: string | null;
  supervisorName: string;
  entryDate: string;
  fuelType: 'diesel' | 'petrol';
  entryKind: 'inward' | 'used' | 'payment';
  qtyMl: number;
  ratePaise: number;
  amountPaise: number;
  mode: string | null;
  vehicleNote: string;
  note: string;
  machineLogId: string | null;
  cancelledAt: number | null;
  cancelReason: string | null;
}

interface FuelSupplierSummary {
  supplierId: string;
  name: string;
  totalBillPaise: number;
  totalPaidPaise: number;
  duePaise: number;
  dieselMl: number;
  petrolMl: number;
}

interface MaterialEntryRow {
  id: string;
  supervisorName: string;
  entryDate: string;
  materialType: MaterialType;
  direction: 'in' | 'out';
  qtyNum: number;
  usageKind: 'concrete' | 'repair' | null;
  challanNo: string;
  partyName: string;
  vehicleNo: string;
  photoKey: string | null;
  remark: string;
  cancelledAt: number | null;
  cancelReason: string | null;
}

interface AttendanceResponse {
  date: string;
  month: string;
  workers: Array<{
    id: string;
    name: string;
    roleLabel: string;
    workerKind: 'staff' | 'labour';
    isActive: boolean;
    todayStatus: AttendanceStatus | null;
    monthDays: number;
  }>;
  labourCount: { headcount: number; note: string };
  monthLabourManDays: number;
}

interface SiteOpsPanelProps {
  lang: Lang;
  userRole: 'owner' | 'supervisor';
  canReviewOthers?: boolean;
  onPreviewUrl: (url: string) => void;
}

const fmtLitres = (ml: number) => {
  const l = ml / 1000;
  return `${Number.isInteger(l) ? l : l.toFixed(2).replace(/\.?0+$/, '')} L`;
};

const fmtTenths = (tenths: number | null) => {
  if (tenths === null) return '-';
  const v = tenths / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
};

const parseScaled = (raw: string, scale: number): number | null => {
  const clean = raw.replace(/,/g, '').trim();
  if (!clean) return null;
  const n = Number(clean);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * scale);
};

const MATERIAL_LABELS: Record<MaterialType, { en: string; hi: string; unitEn: string; unitHi: string }> = {
  cement: { en: 'Cement', hi: 'सीमेंट', unitEn: 'bags', unitHi: 'बोरी' },
  metal_10mm: { en: '10 mm Metal', hi: '10 mm गिट्टी', unitEn: 'CFT', unitHi: 'CFT' },
  metal_20mm: { en: '20 mm Metal', hi: '20 mm गिट्टी', unitEn: 'CFT', unitHi: 'CFT' },
  metal_40mm: { en: '40 mm Metal', hi: '40 mm गिट्टी', unitEn: 'CFT', unitHi: 'CFT' },
};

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

export function SiteOpsPanel({ lang, userRole, onPreviewUrl }: SiteOpsPanelProps) {
  const isOwner = userRole === 'owner';
  const hi = lang === 'hi';
  const [view, setView] = useState<OpsView>('home');
  const [panelMode, setPanelMode] = useState<'sheet' | 'add'>('sheet');
  const [machineFilter, setMachineFilter] = useState('all');
  const [matFilter, setMatFilter] = useState<'all' | MaterialType>('all');
  const [siteId, setSiteId] = useState('');
  const [boot, setBoot] = useState<OpsBootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Machine log state
  const [machineLogs, setMachineLogs] = useState<MachineLogRow[]>([]);
  const [selectedMachineId, setSelectedMachineId] = useState('');
  const [logDate, setLogDate] = useState(() => todayIST());
  const [isStopped, setIsStopped] = useState(false);
  const [stopReason, setStopReason] = useState('');
  const [openingInput, setOpeningInput] = useState('');
  const [closingInput, setClosingInput] = useState('');
  const [meterOverride, setMeterOverride] = useState(false);
  const [dieselInput, setDieselInput] = useState('');
  const [fuelSupplierId, setFuelSupplierId] = useState('');
  const [workNote, setWorkNote] = useState('');
  // Owner add machine
  const [newMachineName, setNewMachineName] = useState('');
  const [newMachineType, setNewMachineType] = useState<MachineType>('ajax');
  const [newMachineUnit, setNewMachineUnit] = useState<MeterUnit>('hrs');

  // Materials state
  const [matEntries, setMatEntries] = useState<MaterialEntryRow[]>([]);
  const [matDirection, setMatDirection] = useState<'in' | 'out'>('in');
  const [matType, setMatType] = useState<MaterialType>('cement');
  const [matQty, setMatQty] = useState('');
  const [matUsageKind, setMatUsageKind] = useState<'concrete' | 'repair'>('concrete');
  const [matDate, setMatDate] = useState(() => todayIST());
  const [matChallan, setMatChallan] = useState('');
  const [matParty, setMatParty] = useState('');
  const [matVehicle, setMatVehicle] = useState('');
  const [matRemark, setMatRemark] = useState('');
  const [matPhoto, setMatPhoto] = useState<File | null>(null);

  // Attendance state
  const [attDate, setAttDate] = useState(() => todayIST());
  const [attData, setAttData] = useState<AttendanceResponse | null>(null);
  const [newWorkerName, setNewWorkerName] = useState('');
  const [newWorkerRole, setNewWorkerRole] = useState('');

  // Fuel supplier ledger state
  const [fuelEntries, setFuelEntries] = useState<FuelEntryRow[]>([]);
  const [supSummaries, setSupSummaries] = useState<FuelSupplierSummary[]>([]);
  const [fuelKind, setFuelKind] = useState<'inward' | 'payment'>('inward');
  const [fuelType, setFuelType] = useState<'diesel' | 'petrol'>('diesel');
  const [fuelDate, setFuelDate] = useState(() => todayIST());
  const [fuelQtyL, setFuelQtyL] = useState('');
  const [fuelRateRs, setFuelRateRs] = useState('');
  const [fuelAmountRs, setFuelAmountRs] = useState('');
  const [fuelMode, setFuelMode] = useState<'cash' | 'upi' | 'bank'>('bank');
  const [fuelNote, setFuelNote] = useState('');
  const [newSupName, setNewSupName] = useState('');
  const [newSupDiesel, setNewSupDiesel] = useState('102.22');
  const [newSupPetrol, setNewSupPetrol] = useState('108.97');

  // Cancel reason dialog (Owner only)
  const [cancelTarget, setCancelTarget] = useState<{ kind: 'machine-log' | 'fuel' | 'material'; id: string } | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const flash = (kind: 'ok' | 'err', text: string) => {
    setMsg({ kind, text });
    if (kind === 'ok') setTimeout(() => setMsg((m) => (m?.text === text ? null : m)), 4000);
  };

  const loadBoot = useCallback(async (targetSite?: string) => {
    setLoading(true);
    try {
      const q = targetSite ? `?siteId=${encodeURIComponent(targetSite)}` : '';
      const data = await apiJson<OpsBootstrap>(`/api/ops/bootstrap${q}`);
      setBoot(data);
      const nextSite = data.activeSiteId ?? data.sites[0]?.id ?? '';
      setSiteId(nextSite);
      if (data.suppliers[0]) {
        setFuelSupplierId((prev) => prev || data.suppliers[0]!.id);
      }
      if (data.machines.length > 0) {
        setSelectedMachineId((prev) => (data.machines.some((m) => m.id === prev) ? prev : data.machines[0]!.id));
      } else {
        setSelectedMachineId('');
      }
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : hi ? 'डेटा लोड नहीं हुआ' : 'Could not load site work');
    } finally {
      setLoading(false);
    }
  }, [hi]);

  const loadSubView = useCallback(async (activeView: OpsView, activeSite: string, dateForAtt: string) => {
    if (!activeSite || activeView === 'home') return;
    try {
      if (activeView === 'machines') {
        const res = await apiJson<{ logs: MachineLogRow[] }>(`/api/ops/machine-logs?siteId=${encodeURIComponent(activeSite)}`);
        setMachineLogs(res.logs);
      } else if (activeView === 'materials') {
        const res = await apiJson<{ entries: MaterialEntryRow[] }>(`/api/ops/materials?siteId=${encodeURIComponent(activeSite)}`);
        setMatEntries(res.entries);
      } else if (activeView === 'attendance') {
        const res = await apiJson<AttendanceResponse>(
          `/api/ops/attendance?siteId=${encodeURIComponent(activeSite)}&date=${encodeURIComponent(dateForAtt)}`
        );
        setAttData(res);
      } else if (activeView === 'fuel') {
        const res = await apiJson<{ entries: FuelEntryRow[]; supplierSummary: FuelSupplierSummary[] }>(
          `/api/ops/fuel?siteId=${encodeURIComponent(activeSite)}`
        );
        setFuelEntries(res.entries);
        setSupSummaries(res.supplierSummary);
      }
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : hi ? 'डेटा लोड नहीं हुआ' : 'Failed to load');
    }
  }, [hi]);

  useEffect(() => {
    void loadBoot(siteId || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (siteId && view !== 'home') {
      void loadSubView(view, siteId, attDate);
    }
  }, [siteId, view, attDate, loadSubView]);

  const selectedMachine = boot?.machines.find((m) => m.id === selectedMachineId) ?? null;

  useEffect(() => {
    if (selectedMachine?.lastClosingTenths !== null && selectedMachine?.lastClosingTenths !== undefined) {
      setOpeningInput(fmtTenths(selectedMachine.lastClosingTenths));
    } else {
      setOpeningInput('');
    }
  }, [selectedMachineId, selectedMachine?.lastClosingTenths]);

  const handleSaveMachineLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteId || !selectedMachine) return;
    setSaving(true);
    setMsg(null);
    try {
      const dieselMl = parseScaled(dieselInput, 1000) ?? 0;
      const openingTenths = selectedMachine.hasMeter && !isStopped ? parseScaled(openingInput, 10) : null;
      const closingTenths = selectedMachine.hasMeter && !isStopped ? parseScaled(closingInput, 10) : null;
      await apiJson('/api/ops/machine-logs', {
        method: 'POST',
        body: JSON.stringify({
          siteId,
          machineId: selectedMachine.id,
          logDate,
          isStopped,
          stopReason: isStopped ? stopReason.trim() : '',
          openingTenths,
          closingTenths,
          meterOverride,
          dieselMl,
          fuelSupplierId: dieselMl > 0 && fuelSupplierId ? fuelSupplierId : null,
          workNote: workNote.trim(),
        }),
      });
      setClosingInput('');
      setDieselInput('');
      setWorkNote('');
      setStopReason('');
      setMeterOverride(false);
      flash('ok', hi ? 'मशीन एंट्री सेव हो गई!' : 'Machine log saved!');
      await Promise.all([loadBoot(siteId), loadSubView('machines', siteId, attDate)]);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : hi ? 'सेव नहीं हुआ' : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAddMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteId || !newMachineName.trim()) return;
    setSaving(true);
    try {
      const hasMeter = !['tractor', 'generator', 'vibrator'].includes(newMachineType) && newMachineUnit !== 'none';
      await apiJson('/api/ops/machines', {
        method: 'POST',
        body: JSON.stringify({
          siteId,
          name: newMachineName.trim(),
          machineType: newMachineType,
          meterUnit: hasMeter ? newMachineUnit : 'none',
          hasMeter,
        }),
      });
      setNewMachineName('');
      flash('ok', hi ? 'मशीन जुड़ गई' : 'Machine added');
      await loadBoot(siteId);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteId) return;
    const qtyNum = Number.parseInt(matQty.trim(), 10);
    if (!Number.isInteger(qtyNum) || qtyNum <= 0) {
      flash('err', hi ? 'सही संख्या लिखें' : 'Enter a valid quantity');
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiJson<{ entry: { id: string }; duplicateChallan: boolean }>('/api/ops/materials', {
        method: 'POST',
        body: JSON.stringify({
          siteId,
          entryDate: matDate,
          materialType: matType,
          direction: matDirection,
          qtyNum,
          usageKind: matDirection === 'out' && matType === 'cement' ? matUsageKind : null,
          challanNo: matChallan.trim(),
          partyName: matParty.trim(),
          vehicleNo: matVehicle.trim(),
          remark: matRemark.trim(),
        }),
      });
      if (matPhoto) {
        const compressed = await compressReceiptImage(matPhoto);
        const up = await fetch(`/api/ops/materials/${res.entry.id}/photo`, {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': compressed.contentType || 'image/jpeg' },
          body: compressed.blob,
        });
        if (!up.ok) {
          flash('err', hi ? 'एंट्री सेव हुई, पर फोटो नहीं लगी' : 'Entry saved, but photo upload failed');
        }
      }
      setMatQty('');
      setMatChallan('');
      setMatVehicle('');
      setMatRemark('');
      setMatPhoto(null);
      if (res.duplicateChallan) {
        flash('err', hi ? 'चेतावनी: यह पर्ची नंबर पहले से दर्ज है!' : 'Warning: This challan number was already entered!');
      } else {
        flash('ok', hi ? 'स्टॉक अपडेट हो गया!' : 'Stock updated!');
      }
      await Promise.all([loadBoot(siteId), loadSubView('materials', siteId, attDate)]);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleMarkAttendance = async (workerId: string, status: AttendanceStatus) => {
    if (!siteId) return;
    try {
      await apiJson('/api/ops/attendance', {
        method: 'PUT',
        body: JSON.stringify({ siteId, workerId, attDate, status }),
      });
      await loadSubView('attendance', siteId, attDate);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Failed');
    }
  };

  const handleLabourDelta = async (delta: number) => {
    if (!siteId || !attData) return;
    const next = Math.max(0, attData.labourCount.headcount + delta);
    try {
      await apiJson('/api/ops/labour-count', {
        method: 'PUT',
        body: JSON.stringify({ siteId, attDate, headcount: next, note: attData.labourCount.note }),
      });
      await loadSubView('attendance', siteId, attDate);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Failed');
    }
  };

  const handleAddWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteId || !newWorkerName.trim()) return;
    setSaving(true);
    try {
      await apiJson('/api/ops/workers', {
        method: 'POST',
        body: JSON.stringify({ siteId, name: newWorkerName.trim(), roleLabel: newWorkerRole.trim(), workerKind: 'staff' }),
      });
      setNewWorkerName('');
      setNewWorkerRole('');
      flash('ok', hi ? 'स्टाफ जुड़ गया' : 'Worker added');
      await loadSubView('attendance', siteId, attDate);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Failed');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveFuel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteId) return;
    setSaving(true);
    setMsg(null);
    try {
      if (fuelKind === 'payment') {
        const amountPaise = rupeesToPaise(fuelAmountRs);
        if (!amountPaise || !fuelSupplierId) {
          flash('err', hi ? 'पंप और सही रकम चुनें' : 'Select supplier and valid amount');
          setSaving(false);
          return;
        }
        await apiJson('/api/ops/fuel', {
          method: 'POST',
          body: JSON.stringify({
            siteId,
            supplierId: fuelSupplierId,
            entryDate: fuelDate,
            fuelType,
            entryKind: 'payment',
            amountPaise,
            mode: fuelMode,
            note: fuelNote.trim(),
          }),
        });
        setFuelAmountRs('');
      } else {
        const qtyMl = parseScaled(fuelQtyL, 1000) ?? 0;
        if (qtyMl <= 0) {
          flash('err', hi ? 'सही लीटर लिखें' : 'Enter valid litres');
          setSaving(false);
          return;
        }
        const ratePaise = fuelRateRs.trim() ? (rupeesToPaise(fuelRateRs) ?? 0) : 0;
        await apiJson('/api/ops/fuel', {
          method: 'POST',
          body: JSON.stringify({
            siteId,
            supplierId: fuelSupplierId || null,
            entryDate: fuelDate,
            fuelType,
            entryKind: 'inward',
            qtyMl,
            ratePaise,
            note: fuelNote.trim(),
          }),
        });
        setFuelQtyL('');
        setFuelRateRs('');
      }
      setFuelNote('');
      flash('ok', hi ? 'ईंधन एंट्री सेव हुई!' : 'Fuel entry saved!');
      await Promise.all([loadBoot(siteId), loadSubView('fuel', siteId, attDate)]);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Failed');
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
          dieselRatePaise: rupeesToPaise(newSupDiesel) ?? 0,
          petrolRatePaise: rupeesToPaise(newSupPetrol) ?? 0,
        }),
      });
      setNewSupName('');
      flash('ok', hi ? 'पंप जुड़ गया' : 'Fuel supplier added');
      await loadBoot(siteId);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Failed');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || cancelReason.trim().length < 3) return;
    setSaving(true);
    try {
      const url =
        cancelTarget.kind === 'machine-log'
          ? `/api/ops/machine-logs/${cancelTarget.id}/cancel`
          : cancelTarget.kind === 'fuel'
            ? `/api/ops/fuel/${cancelTarget.id}/cancel`
            : `/api/ops/materials/${cancelTarget.id}/cancel`;
      await apiJson(url, { method: 'POST', body: JSON.stringify({ reason: cancelReason.trim() }) });
      setCancelTarget(null);
      setCancelReason('');
      flash('ok', hi ? 'एंट्री रद्द हो गई' : 'Entry cancelled');
      await Promise.all([loadBoot(siteId), loadSubView(view, siteId, attDate)]);
    } catch (err) {
      flash('err', err instanceof ApiError ? err.message : 'Cancel failed');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !boot) {
    return (
      <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-sm font-semibold text-slate-600">
        {hi ? 'लोड हो रहा है…' : 'Loading site work…'}
      </div>
    );
  }

  if (!boot || boot.sites.length === 0) {
    return (
      <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-6 text-center text-sm font-semibold text-slate-600">
        {hi ? 'कोई साइट असाइन नहीं है।' : 'No sites assigned yet.'}
      </div>
    );
  }

  const dieselBal = boot.fuelBalances.find((b) => b.fuelType === 'diesel')?.balanceMl ?? 0;
  const petrolBal = boot.fuelBalances.find((b) => b.fuelType === 'petrol')?.balanceMl ?? 0;
  const cementBal = boot.materialBalances.find((b) => b.materialType === 'cement')?.balanceQty ?? 0;

  return (
    <div className="space-y-3 pb-10">
      {/* Site selector + back button */}
      <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3 flex flex-wrap items-center gap-2 justify-between">
        <div className="flex items-center gap-2 min-w-0">
          {view !== 'home' ? (
            <button
              type="button"
              onClick={() => setView('home')}
              className="min-h-11 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              {hi ? 'वापस' : 'Back'}
            </button>
          ) : null}
          <span className="text-xs font-bold text-slate-600 shrink-0">{hi ? 'साइट:' : 'Site:'}</span>
          <select
            value={siteId}
            onChange={(e) => {
              const next = e.target.value;
              setSiteId(next);
              setMachineFilter('all');
              void loadBoot(next);
            }}
            className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] bg-[#F7F5F0] text-sm font-bold text-slate-900 max-w-[220px]"
          >
            {boot.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} {!s.isActive ? (hi ? '(बंद)' : '(Off)') : ''}
              </option>
            ))}
          </select>
        </div>
        {view !== 'home' && view !== 'attendance' ? (
          <div className="grid grid-cols-2 gap-1 bg-[#F7F5F0] p-1 rounded-xl border border-[#E2DFD7] w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setPanelMode('sheet')}
              className={`min-h-11 px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                panelMode === 'sheet' ? 'bg-[#1E293B] text-white shadow-sm' : 'text-slate-700'
              }`}
            >
              <Table2 className="w-4 h-4" />
              {hi ? 'तालिका (Sheet)' : 'Sheet'}
            </button>
            <button
              type="button"
              onClick={() => setPanelMode('add')}
              className={`min-h-11 px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                panelMode === 'add' ? 'bg-amber-500 text-slate-950 shadow-sm' : 'text-slate-700'
              }`}
            >
              <Plus className="w-4 h-4" />
              {hi ? 'नई एंट्री' : 'Add Entry'}
            </button>
          </div>
        ) : null}
      </div>

      {msg ? (
        <div
          className={`rounded-2xl border-2 px-4 py-3 text-sm font-bold ${
            msg.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-red-50 border-red-300 text-red-900'
          }`}
        >
          {msg.text}
        </div>
      ) : null}

      {/* Home: 4 Giant Picture Cards */}
      {view === 'home' ? (
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => { setPanelMode('sheet'); setView('machines'); }}
            className="min-h-36 p-4 rounded-2xl bg-white border-2 border-[#E2DFD7] hover:border-amber-500 text-left flex flex-col justify-between cursor-pointer active:scale-[0.99]"
          >
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center">
              <Truck className="w-7 h-7" />
            </div>
            <div>
              <div className="font-display font-bold text-base text-slate-900 leading-tight">
                {hi ? 'मशीन और डीज़ल' : 'Machines & Fuel'}
              </div>
              <div className="text-xs text-slate-600 font-semibold mt-0.5">
                {boot.machines.filter((m) => m.isActive).length} {hi ? 'मशीन' : 'machines'} · {fmtLitres(dieselBal)}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => { setPanelMode('sheet'); setView('materials'); }}
            className="min-h-36 p-4 rounded-2xl bg-white border-2 border-[#E2DFD7] hover:border-emerald-600 text-left flex flex-col justify-between cursor-pointer active:scale-[0.99]"
          >
            <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
              <Package className="w-7 h-7" />
            </div>
            <div>
              <div className="font-display font-bold text-base text-slate-900 leading-tight">
                {hi ? 'सीमेंट और गिट्टी' : 'Cement & Metal'}
              </div>
              <div className="text-xs text-slate-600 font-semibold mt-0.5">
                {cementBal} {hi ? 'बोरी सीमेंट' : 'bags cement'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => { setPanelMode('sheet'); setView('attendance'); }}
            className="min-h-36 p-4 rounded-2xl bg-white border-2 border-[#E2DFD7] hover:border-indigo-500 text-left flex flex-col justify-between cursor-pointer active:scale-[0.99]"
          >
            <div className="w-12 h-12 rounded-2xl bg-indigo-100 text-indigo-800 flex items-center justify-center">
              <Users className="w-7 h-7" />
            </div>
            <div>
              <div className="font-display font-bold text-base text-slate-900 leading-tight">
                {hi ? 'हाज़िरी' : 'Attendance'}
              </div>
              <div className="text-xs text-slate-600 font-semibold mt-0.5">
                {boot.workers.filter((w) => w.isActive).length} {hi ? 'स्टाफ + मज़दूर' : 'staff + labour'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => { setPanelMode('sheet'); setView('fuel'); }}
            className="min-h-36 p-4 rounded-2xl bg-white border-2 border-[#E2DFD7] hover:border-slate-800 text-left flex flex-col justify-between cursor-pointer active:scale-[0.99]"
          >
            <div className="w-12 h-12 rounded-2xl bg-slate-200 text-slate-800 flex items-center justify-center">
              <Fuel className="w-7 h-7" />
            </div>
            <div>
              <div className="font-display font-bold text-base text-slate-900 leading-tight">
                {hi ? 'पंप खाता' : 'Fuel Stock & Pump'}
              </div>
              <div className="text-xs text-slate-600 font-semibold mt-0.5">
                D: {fmtLitres(dieselBal)} · P: {fmtLitres(petrolBal)}
              </div>
            </div>
          </button>
        </div>
      ) : null}

      {/* === 1. MACHINES & FUEL === */}
      {view === 'machines' ? (
        <div className="space-y-3">
          {panelMode === 'add' ? (
            <>
          {boot.machines.filter((m) => m.isActive).length > 0 ? (
            <form onSubmit={handleSaveMachineLog} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
              <h3 className="font-display font-bold text-base text-slate-900">
                {hi ? 'आज का मशीन काम' : 'Daily Machine Log'}
              </h3>

              <div className="flex flex-wrap gap-2">
                {boot.machines
                  .filter((m) => m.isActive)
                  .map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedMachineId(m.id)}
                      className={`min-h-12 px-3.5 rounded-xl text-sm font-bold border-2 cursor-pointer ${
                        selectedMachineId === m.id
                          ? 'bg-amber-500 border-amber-600 text-slate-950'
                          : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
                      }`}
                    >
                      {m.name}
                    </button>
                  ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setIsStopped(false)}
                  className={`min-h-12 rounded-xl border-2 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer ${
                    !isStopped
                      ? 'bg-emerald-700 border-emerald-800 text-white'
                      : 'bg-white border-[#E2DFD7] text-slate-700'
                  }`}
                >
                  <PlayCircle className="w-5 h-5" />
                  {hi ? 'चालू रहा' : 'Running'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsStopped(true)}
                  className={`min-h-12 rounded-xl border-2 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer ${
                    isStopped
                      ? 'bg-red-700 border-red-800 text-white'
                      : 'bg-white border-[#E2DFD7] text-slate-700'
                  }`}
                >
                  <PauseCircle className="w-5 h-5" />
                  {hi ? 'बंद / खराब' : 'Stopped'}
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{hi ? 'तारीख' : 'Date'}</label>
                <input
                  type="date"
                  value={logDate}
                  onChange={(e) => setLogDate(e.target.value)}
                  className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-semibold"
                />
              </div>

              {isStopped ? (
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">{hi ? 'बंद रहने का कारण' : 'Reason stopped'}</label>
                  <input
                    type="text"
                    value={stopReason}
                    onChange={(e) => setStopReason(e.target.value)}
                    placeholder={hi ? 'बारिश / खराबी / ऑपरेटर नहीं' : 'Breakdown / Rain / No operator'}
                    className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                  />
                </div>
              ) : selectedMachine?.hasMeter ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">
                        {hi ? `शुरू रीडिंग (${selectedMachine.meterUnit})` : `Opening (${selectedMachine.meterUnit})`}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        inputMode="decimal"
                        value={openingInput}
                        onChange={(e) => setOpeningInput(e.target.value)}
                        className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-base font-bold font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-600 mb-1">
                        {hi ? `बंद रीडिंग (${selectedMachine.meterUnit})` : `Closing (${selectedMachine.meterUnit})`}
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        inputMode="decimal"
                        value={closingInput}
                        onChange={(e) => setClosingInput(e.target.value)}
                        className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-base font-bold font-mono-num"
                        required
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 min-h-9">
                    <input
                      type="checkbox"
                      checked={meterOverride}
                      onChange={(e) => setMeterOverride(e.target.checked)}
                      className="w-4 h-4"
                    />
                    {hi ? 'मीटर बदला / रीसेट हुआ' : 'Meter replaced / reset'}
                  </label>
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">{hi ? 'डीज़ल डाला (लीटर)' : 'Diesel filled (L)'}</label>
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={dieselInput}
                    onChange={(e) => setDieselInput(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-base font-bold font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">{hi ? 'पंप (वैकल्पिक)' : 'Supplier (opt.)'}</label>
                  <select
                    value={fuelSupplierId}
                    onChange={(e) => setFuelSupplierId(e.target.value)}
                    className="w-full min-h-12 px-2 rounded-xl border-2 border-[#E2DFD7] text-xs font-bold bg-[#F7F5F0]"
                  >
                    <option value="">{hi ? 'स्टॉक से' : 'From stock'}</option>
                    {boot.suppliers.filter((s) => s.isActive).map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{hi ? 'क्या काम हुआ?' : 'Work done'}</label>
                <input
                  type="text"
                  value={workNote}
                  onChange={(e) => setWorkNote(e.target.value)}
                  placeholder={hi ? 'जैसे: 6 लोड, 10 ट्रिप मुरुम' : 'e.g. 6 loads, 10 trip murum'}
                  className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-13 rounded-2xl bg-[#1E293B] hover:bg-slate-800 disabled:opacity-60 text-white text-base font-bold cursor-pointer flex items-center justify-center gap-2"
              >
                <Check className="w-5 h-5" />
                {saving ? (hi ? 'सेव हो रहा है…' : 'Saving…') : (hi ? 'सेव करें' : 'Save Log')}
              </button>
            </form>
          ) : (
            <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 text-sm text-slate-600">
              {hi ? 'इस साइट पर अभी कोई मशीन नहीं जुड़ी है।' : 'No machines added for this site yet.'}
            </div>
          )}

          {isOwner ? (
            <form onSubmit={handleAddMachine} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
              <div className="text-xs font-bold text-slate-700">{hi ? '+ नई मशीन जोड़ें (विक्रम सर)' : '+ Add Machine (Vikram sir)'}</div>
              <input
                type="text"
                value={newMachineName}
                onChange={(e) => setNewMachineName(e.target.value)}
                placeholder={hi ? 'नाम (जैसे: Anil Ajax 4500)' : 'Name (e.g. Anil Ajax 4500)'}
                className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                required
              />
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
                disabled={saving}
                className="min-h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
              >
                {hi ? '+ मशीन जोड़ें' : '+ Add Machine'}
              </button>
            </form>
          ) : null}
            </>
          ) : (
            <div className="space-y-2.5">
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setMachineFilter('all')}
                  className={`min-h-10 px-3 rounded-xl text-xs font-bold whitespace-nowrap border cursor-pointer shrink-0 ${
                    machineFilter === 'all'
                      ? 'bg-[#1E293B] border-[#1E293B] text-white'
                      : 'bg-white border-[#E2DFD7] text-slate-700'
                  }`}
                >
                  {hi ? 'सभी मशीन' : 'All'} ({machineLogs.length})
                </button>
                {boot.machines.filter((m) => m.isActive).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMachineFilter(m.id)}
                    className={`min-h-10 px-3 rounded-xl text-xs font-bold whitespace-nowrap border cursor-pointer shrink-0 ${
                      machineFilter === m.id
                        ? 'bg-amber-500 border-amber-600 text-slate-950'
                        : 'bg-white border-[#E2DFD7] text-slate-700'
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
              {(() => {
                const rows = machineLogs.filter((l) => machineFilter === 'all' || l.machineId === machineFilter);
                const activeRows = rows.filter((l) => !l.cancelledAt);
                const totalDieselMl = activeRows.reduce((s, r) => s + r.dieselMl, 0);
                return (
                  <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl overflow-hidden">
                    <div className="px-3 py-2 bg-[#F7F5F0] border-b border-[#E2DFD7] flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-700">
                      <span>{rows.length} {hi ? 'एंट्री' : 'rows'}</span>
                      <span className="font-mono-num text-amber-800">⛽ {hi ? 'कुल डीज़ल:' : 'Total Diesel:'} {fmtLitres(totalDieselMl)}</span>
                    </div>
                    <div className="overflow-x-auto max-h-[62vh]">
                      <table className="w-full border-collapse text-xs">
                        <thead className="bg-[#1E293B] text-white sticky top-0 z-10">
                          <tr>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'तारीख' : 'Date'}</th>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'मशीन' : 'Machine'}</th>
                            <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'शुरू' : 'Open'}</th>
                            <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'बंद' : 'Close'}</th>
                            <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'चला' : 'Work'}</th>
                            <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'डीज़ल (L)' : 'Diesel (L)'}</th>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'काम / कारण' : 'Work / Status'}</th>
                            {isOwner ? <th className="px-2 py-2.5 text-center font-bold whitespace-nowrap">{hi ? 'क्रिया' : 'Act'}</th> : null}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((l, idx) => (
                            <tr
                              key={l.id}
                              className={`border-b border-[#E2DFD7] ${
                                l.cancelledAt ? 'bg-red-50/70 opacity-60 line-through' : idx % 2 === 0 ? 'bg-white' : 'bg-[#FAF9F6]'
                              }`}
                            >
                              <td className="px-2.5 py-2 whitespace-nowrap font-mono-num text-slate-700 border-r border-[#E2DFD7]">{l.logDate}</td>
                              <td className="px-2.5 py-2 whitespace-nowrap font-bold text-slate-900 border-r border-[#E2DFD7]">{l.machineName}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num text-slate-700 border-r border-[#E2DFD7] whitespace-nowrap">{l.isStopped || !l.hasMeter ? '—' : fmtTenths(l.openingTenths)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num text-slate-700 border-r border-[#E2DFD7] whitespace-nowrap">{l.isStopped || !l.hasMeter ? '—' : fmtTenths(l.closingTenths)}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num font-bold text-slate-900 border-r border-[#E2DFD7] whitespace-nowrap">
                                {l.isStopped ? <span className="text-red-700">0</span> : l.hasMeter ? `${fmtTenths(l.workingTenths)} ${l.meterUnit}` : '—'}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-num font-bold text-amber-800 border-r border-[#E2DFD7] whitespace-nowrap">
                                {l.dieselMl > 0 ? (l.dieselMl / 1000).toFixed(2).replace(/\.?0+$/, '') : '—'}
                              </td>
                              <td className="px-2.5 py-2 text-slate-700 border-r border-[#E2DFD7] min-w-[180px] max-w-[260px]">
                                {l.cancelledAt ? (
                                  <span className="text-red-700 font-bold">{hi ? 'रद्द:' : 'Cancelled:'} {l.cancelReason}</span>
                                ) : l.isStopped ? (
                                  <span className="text-red-700 font-semibold">{hi ? 'बंद:' : 'Stopped:'} {l.stopReason || '—'}</span>
                                ) : (
                                  l.workNote || '—'
                                )}
                              </td>
                              {isOwner ? (
                                <td className="px-2 py-1.5 text-center whitespace-nowrap">
                                  {!l.cancelledAt ? (
                                    <button
                                      type="button"
                                      onClick={() => setCancelTarget({ kind: 'machine-log', id: l.id })}
                                      className="px-2 py-1 rounded-md bg-red-50 text-red-700 text-[11px] font-bold cursor-pointer"
                                    >
                                      {hi ? 'रद्द' : 'Cancel'}
                                    </button>
                                  ) : '—'}
                                </td>
                              ) : null}
                            </tr>
                          ))}
                          {rows.length === 0 ? (
                            <tr>
                              <td colSpan={isOwner ? 8 : 7} className="px-4 py-6 text-center text-slate-500">
                                {hi ? 'कोई एंट्री नहीं है।' : 'No logs yet.'}
                              </td>
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      ) : null}

      {/* === 2. CEMENT & METAL STOCK === */}
      {view === 'materials' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {boot.materialBalances.map((b) => {
              const meta = MATERIAL_LABELS[b.materialType];
              return (
                <div key={b.materialType} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3">
                  <div className="text-[11px] font-bold text-slate-500">{hi ? meta.hi : meta.en}</div>
                  <div className="text-xl font-bold font-mono-num text-slate-900">
                    {b.balanceQty} <span className="text-xs font-semibold text-slate-500">{hi ? meta.unitHi : meta.unitEn}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {panelMode === 'add' ? (
          <form onSubmit={handleSaveMaterial} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMatDirection('in')}
                className={`min-h-13 rounded-xl border-2 text-base font-bold flex items-center justify-center gap-2 cursor-pointer ${
                  matDirection === 'in'
                    ? 'bg-emerald-700 border-emerald-800 text-white'
                    : 'bg-white border-[#E2DFD7] text-slate-700'
                }`}
              >
                <ArrowDownLeft className="w-5 h-5" />
                {hi ? 'आया (In)' : 'Received'}
              </button>
              <button
                type="button"
                onClick={() => setMatDirection('out')}
                className={`min-h-13 rounded-xl border-2 text-base font-bold flex items-center justify-center gap-2 cursor-pointer ${
                  matDirection === 'out'
                    ? 'bg-red-700 border-red-800 text-white'
                    : 'bg-white border-[#E2DFD7] text-slate-700'
                }`}
              >
                <ArrowUpRight className="w-5 h-5" />
                {hi ? 'लगा (Used)' : 'Used'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(['cement', 'metal_10mm', 'metal_20mm', 'metal_40mm'] as MaterialType[]).map((mt) => (
                <button
                  key={mt}
                  type="button"
                  onClick={() => setMatType(mt)}
                  className={`min-h-12 px-3 rounded-xl border-2 text-sm font-bold cursor-pointer ${
                    matType === mt
                      ? 'bg-amber-500 border-amber-600 text-slate-950'
                      : 'bg-[#F7F5F0] border-[#E2DFD7] text-slate-800'
                  }`}
                >
                  {hi ? MATERIAL_LABELS[mt].hi : MATERIAL_LABELS[mt].en}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  {hi ? `कितना (${MATERIAL_LABELS[matType].unitHi})` : `Quantity (${MATERIAL_LABELS[matType].unitEn})`}
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  value={matQty}
                  onChange={(e) => setMatQty(e.target.value)}
                  className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-lg font-bold font-mono-num"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">{hi ? 'तारीख' : 'Date'}</label>
                <input
                  type="date"
                  value={matDate}
                  onChange={(e) => setMatDate(e.target.value)}
                  className="w-full min-h-12 px-2 rounded-xl border-2 border-[#E2DFD7] text-sm font-semibold"
                />
              </div>
            </div>

            {matDirection === 'out' && matType === 'cement' ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMatUsageKind('concrete')}
                  className={`min-h-11 rounded-xl border-2 text-xs font-bold cursor-pointer ${
                    matUsageKind === 'concrete' ? 'bg-slate-800 border-slate-900 text-white' : 'border-[#E2DFD7] text-slate-700'
                  }`}
                >
                  {hi ? 'ढलाई / काम' : 'Concrete / Work'}
                </button>
                <button
                  type="button"
                  onClick={() => setMatUsageKind('repair')}
                  className={`min-h-11 rounded-xl border-2 text-xs font-bold cursor-pointer ${
                    matUsageKind === 'repair' ? 'bg-slate-800 border-slate-900 text-white' : 'border-[#E2DFD7] text-slate-700'
                  }`}
                >
                  {hi ? 'रिपेयरिंग' : 'Repair'}
                </button>
              </div>
            ) : null}

            {matDirection === 'in' ? (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={matChallan}
                  onChange={(e) => setMatChallan(e.target.value)}
                  placeholder={hi ? 'पर्ची / चालान नं.' : 'Challan / Slip No.'}
                  className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                />
                <input
                  type="text"
                  value={matParty}
                  onChange={(e) => setMatParty(e.target.value)}
                  placeholder={hi ? 'पार्टी का नाम' : 'Supplier / Party'}
                  className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                />
                <input
                  type="text"
                  value={matVehicle}
                  onChange={(e) => setMatVehicle(e.target.value)}
                  placeholder={hi ? 'गाड़ी नंबर' : 'Truck / Vehicle No.'}
                  className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm col-span-2"
                />
              </div>
            ) : null}

            <input
              type="text"
              value={matRemark}
              onChange={(e) => setMatRemark(e.target.value)}
              placeholder={hi ? 'नोट (वैकल्पिक)' : 'Note (optional)'}
              className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
            />

            <label className="min-h-12 px-4 rounded-xl border-2 border-dashed border-slate-400 bg-[#F7F5F0] text-sm font-bold text-slate-800 flex items-center justify-center gap-2 cursor-pointer">
              <Camera className="w-5 h-5 text-amber-700" />
              <span>{matPhoto ? matPhoto.name : (hi ? 'पर्ची फोटो जोड़ें (वैकल्पिक)' : 'Add Slip Photo (optional)')}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => setMatPhoto(e.target.files?.[0] ?? null)}
              />
            </label>

            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-13 rounded-2xl bg-[#1E293B] hover:bg-slate-800 disabled:opacity-60 text-white text-base font-bold cursor-pointer"
            >
              {saving ? (hi ? 'सेव हो रहा है…' : 'Saving…') : (hi ? 'स्टॉक सेव करें' : 'Save Stock Entry')}
            </button>
          </form>
          ) : (
            <div className="space-y-2.5">
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {(['all', 'cement', 'metal_10mm', 'metal_20mm', 'metal_40mm'] as const).map((mf) => (
                  <button
                    key={mf}
                    type="button"
                    onClick={() => setMatFilter(mf)}
                    className={`min-h-10 px-3 rounded-xl text-xs font-bold whitespace-nowrap border cursor-pointer shrink-0 ${
                      matFilter === mf
                        ? 'bg-[#1E293B] border-[#1E293B] text-white'
                        : 'bg-white border-[#E2DFD7] text-slate-700'
                    }`}
                  >
                    {mf === 'all' ? (hi ? 'सभी' : 'All') : (hi ? MATERIAL_LABELS[mf].hi : MATERIAL_LABELS[mf].en)}
                  </button>
                ))}
              </div>
              {(() => {
                const rows = matEntries.filter((e) => matFilter === 'all' || e.materialType === matFilter);
                const active = rows.filter((e) => !e.cancelledAt);
                const totIn = active.filter((e) => e.direction === 'in').reduce((s, e) => s + e.qtyNum, 0);
                const totOut = active.filter((e) => e.direction === 'out').reduce((s, e) => s + e.qtyNum, 0);
                return (
                  <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl overflow-hidden">
                    <div className="px-3 py-2 bg-[#F7F5F0] border-b border-[#E2DFD7] flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-700">
                      <span>{rows.length} {hi ? 'एंट्री' : 'rows'}</span>
                      {matFilter !== 'all' ? (
                        <span className="font-mono-num flex gap-3">
                          <span className="text-emerald-700">{hi ? 'आया:' : 'In:'} +{totIn} {hi ? MATERIAL_LABELS[matFilter].unitHi : MATERIAL_LABELS[matFilter].unitEn}</span>
                          <span className="text-red-700">{hi ? 'लगा:' : 'Out:'} -{totOut} {hi ? MATERIAL_LABELS[matFilter].unitHi : MATERIAL_LABELS[matFilter].unitEn}</span>
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-500">{hi ? 'कुल देखने के लिए एक सामान चुनें' : 'Pick a material for In/Out total'}</span>
                      )}
                    </div>
                    <div className="overflow-x-auto max-h-[60vh]">
                      <table className="w-full border-collapse text-xs">
                        <thead className="bg-[#1E293B] text-white sticky top-0 z-10">
                          <tr>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'तारीख' : 'Date'}</th>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'सामान' : 'Material'}</th>
                            <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'आया' : 'In'}</th>
                            <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'लगा' : 'Out'}</th>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'पर्ची नं.' : 'Challan'}</th>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'पार्टी / गाड़ी' : 'Party / Vehicle'}</th>
                            <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'नोट / काम' : 'Remark'}</th>
                            <th className="px-2 py-2.5 text-center font-bold whitespace-nowrap">{hi ? 'क्रिया' : 'Act'}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((e, idx) => (
                            <tr
                              key={e.id}
                              className={`border-b border-[#E2DFD7] ${
                                e.cancelledAt ? 'bg-red-50/70 opacity-60 line-through' : idx % 2 === 0 ? 'bg-white' : 'bg-[#FAF9F6]'
                              }`}
                            >
                              <td className="px-2.5 py-2 whitespace-nowrap font-mono-num text-slate-700 border-r border-[#E2DFD7]">{e.entryDate}</td>
                              <td className="px-2.5 py-2 whitespace-nowrap font-bold text-slate-900 border-r border-[#E2DFD7]">
                                {hi ? MATERIAL_LABELS[e.materialType].hi : MATERIAL_LABELS[e.materialType].en}
                                {e.usageKind ? <span className="ml-1 text-[10px] font-semibold text-slate-500">({e.usageKind})</span> : null}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-num font-bold text-emerald-700 border-r border-[#E2DFD7] whitespace-nowrap">{e.direction === 'in' ? e.qtyNum : '—'}</td>
                              <td className="px-2.5 py-2 text-right font-mono-num font-bold text-red-700 border-r border-[#E2DFD7] whitespace-nowrap">{e.direction === 'out' ? e.qtyNum : '—'}</td>
                              <td className="px-2.5 py-2 whitespace-nowrap font-mono-num text-slate-700 border-r border-[#E2DFD7]">{e.challanNo || '—'}</td>
                              <td className="px-2.5 py-2 whitespace-nowrap text-slate-700 border-r border-[#E2DFD7]">
                                {[e.partyName, e.vehicleNo].filter(Boolean).join(' · ') || '—'}
                              </td>
                              <td className="px-2.5 py-2 text-slate-600 border-r border-[#E2DFD7] min-w-[160px] max-w-[240px]">
                                {e.cancelledAt ? `${hi ? 'रद्द:' : 'Cancelled:'} ${e.cancelReason}` : (e.remark || '—')}
                              </td>
                              <td className="px-2 py-1.5 text-center whitespace-nowrap">
                                <div className="inline-flex gap-1">
                                  {e.photoKey ? (
                                    <button
                                      type="button"
                                      onClick={() => onPreviewUrl(`/api/ops/materials/${e.id}/photo`)}
                                      className="px-2 py-1 rounded-md bg-slate-100 text-slate-800 text-[11px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                                    >
                                      <FileImage className="w-3 h-3" />
                                    </button>
                                  ) : null}
                                  {isOwner && !e.cancelledAt ? (
                                    <button
                                      type="button"
                                      onClick={() => setCancelTarget({ kind: 'material', id: e.id })}
                                      className="px-2 py-1 rounded-md bg-red-50 text-red-700 text-[11px] font-bold cursor-pointer"
                                    >
                                      {hi ? 'रद्द' : 'Cancel'}
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          ))}
                          {rows.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                                {hi ? 'कोई एंट्री नहीं है।' : 'No entries yet.'}
                              </td>
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      ) : null}

      {/* === 3. ATTENDANCE === */}
      {view === 'attendance' ? (
        <div className="space-y-3">
          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-600">{hi ? 'हाज़िरी तारीख:' : 'Date:'}</span>
            <input
              type="date"
              value={attDate}
              onChange={(e) => setAttDate(e.target.value)}
              className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-bold"
            />
          </div>

          {attData ? (
            <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 flex items-center justify-between gap-3">
              <div>
                <div className="font-bold text-sm text-slate-900">{hi ? 'आज के मज़दूर (Labour)' : 'Daily Labour Count'}</div>
                <div className="text-xs text-slate-500">
                  {attData.month}: <strong>{attData.monthLabourManDays}</strong> {hi ? 'कुल दिन' : 'man-days'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleLabourDelta(-1)}
                  aria-label="Decrease labour"
                  className="min-h-12 min-w-12 rounded-xl bg-red-100 text-red-800 flex items-center justify-center cursor-pointer"
                >
                  <Minus className="w-6 h-6" />
                </button>
                <span className="text-2xl font-bold font-mono-num w-10 text-center text-slate-900">
                  {attData.labourCount.headcount}
                </span>
                <button
                  type="button"
                  onClick={() => void handleLabourDelta(1)}
                  aria-label="Increase labour"
                  className="min-h-12 min-w-12 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center cursor-pointer"
                >
                  <Plus className="w-6 h-6" />
                </button>
              </div>
            </div>
          ) : null}

          <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto max-h-[60vh]">
              <table className="w-full border-collapse text-xs">
                <thead className="bg-[#1E293B] text-white sticky top-0 z-10">
                  <tr>
                    <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'नाम' : 'Name'}</th>
                    <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'काम' : 'Post'}</th>
                    <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'कुल दिन' : 'Month'}</th>
                    <th className="px-2.5 py-2.5 text-center font-bold whitespace-nowrap">{attDate}</th>
                  </tr>
                </thead>
                <tbody>
                  {(attData?.workers ?? []).filter((w) => w.isActive).map((w, idx) => (
                    <tr key={w.id} className={`border-b border-[#E2DFD7] ${idx % 2 === 0 ? 'bg-white' : 'bg-[#FAF9F6]'}`}>
                      <td className="px-2.5 py-2 font-bold text-slate-900 border-r border-[#E2DFD7] whitespace-nowrap">{w.name}</td>
                      <td className="px-2.5 py-2 text-slate-600 border-r border-[#E2DFD7] whitespace-nowrap">{w.roleLabel || '—'}</td>
                      <td className="px-2.5 py-2 text-right font-mono-num font-bold text-slate-900 border-r border-[#E2DFD7] whitespace-nowrap">{w.monthDays}</td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {([
                            { status: 'present' as const, label: hi ? 'आए' : 'P', active: 'bg-emerald-700 text-white border-emerald-800' },
                            { status: 'half' as const, label: '½', active: 'bg-amber-500 text-slate-950 border-amber-600' },
                            { status: 'absent' as const, label: hi ? 'नहीं' : 'A', active: 'bg-red-700 text-white border-red-800' },
                          ]).map((btn) => (
                            <button
                              key={btn.status}
                              type="button"
                              onClick={() => void handleMarkAttendance(w.id, btn.status)}
                              className={`min-h-10 min-w-10 px-2 rounded-lg border text-xs font-bold cursor-pointer ${
                                w.todayStatus === btn.status ? btn.active : 'bg-[#F7F5F0] text-slate-700 border-[#E2DFD7]'
                              }`}
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {(attData?.workers ?? []).filter((w) => w.isActive).length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                        {hi ? 'कोई स्टाफ नहीं जोड़ा गया है।' : 'No staff added yet.'}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>

          {isOwner ? (
            <form onSubmit={handleAddWorker} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
              <div className="text-xs font-bold text-slate-700">{hi ? '+ नया स्टाफ जोड़ें (विक्रम सर)' : '+ Add Staff (Vikram sir)'}</div>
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
                  placeholder={hi ? 'काम (गार्ड / कुक)' : 'Role (Guard / Cook)'}
                  className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="min-h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
              >
                {hi ? '+ स्टाफ जोड़ें' : '+ Add Staff'}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* === 4. FUEL STOCK & SUPPLIER ACCOUNT === */}
      {view === 'fuel' ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3">
              <div className="text-[11px] font-bold text-slate-500">{hi ? 'डीज़ल स्टॉक' : 'Diesel Stock'}</div>
              <div className="text-xl font-bold font-mono-num text-slate-900">{fmtLitres(dieselBal)}</div>
            </div>
            <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-3">
              <div className="text-[11px] font-bold text-slate-500">{hi ? 'पेट्रोल स्टॉक' : 'Petrol Stock'}</div>
              <div className="text-xl font-bold font-mono-num text-slate-900">{fmtLitres(petrolBal)}</div>
            </div>
          </div>

          {supSummaries.length > 0 ? (
            <div className="space-y-2">
              {supSummaries.map((s) => (
                <div key={s.supplierId} className="bg-[#1E293B] text-white rounded-2xl p-3.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm">
                      {s.name}{' '}
                      <span className="text-[10px] font-semibold text-slate-300">
                        ({hi ? 'सिर्फ असली बिल' : 'Excel bills only'})
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-300">
                      {hi ? 'बिल:' : 'Bill:'} {formatINR(s.totalBillPaise)} · {hi ? 'दिया:' : 'Paid:'} {formatINR(s.totalPaidPaise)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-amber-300 font-bold uppercase">{hi ? 'बाकी' : 'Due'}</div>
                    <div className="text-lg font-bold font-mono-num">{formatINR(s.duePaise)}</div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {panelMode === 'add' ? (
            <>
          <form onSubmit={handleSaveFuel} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-3">
            <div className={`grid gap-2 ${isOwner ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={() => setFuelKind('inward')}
                className={`min-h-12 rounded-xl border-2 text-sm font-bold cursor-pointer ${
                  fuelKind === 'inward' ? 'bg-emerald-700 border-emerald-800 text-white' : 'border-[#E2DFD7] text-slate-700'
                }`}
              >
                {hi ? '+ ईंधन आया' : '+ Fuel Received'}
              </button>
              {isOwner ? (
                <button
                  type="button"
                  onClick={() => setFuelKind('payment')}
                  className={`min-h-12 rounded-xl border-2 text-sm font-bold cursor-pointer ${
                    fuelKind === 'payment' ? 'bg-amber-500 border-amber-600 text-slate-950' : 'border-[#E2DFD7] text-slate-700'
                  }`}
                >
                  {hi ? '₹ पंप पेमेंट' : '₹ Pay Supplier'}
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={fuelSupplierId}
                onChange={(e) => setFuelSupplierId(e.target.value)}
                className="min-h-11 px-2 rounded-xl border-2 border-[#E2DFD7] text-sm bg-[#F7F5F0]"
              >
                <option value="">{hi ? 'नकद / पंप नहीं' : 'Cash / No pump'}</option>
                {boot.suppliers.filter((s) => s.isActive).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                type="date"
                value={fuelDate}
                onChange={(e) => setFuelDate(e.target.value)}
                className="min-h-11 px-2 rounded-xl border-2 border-[#E2DFD7] text-sm"
              />
            </div>

            {fuelKind === 'payment' ? (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  value={fuelAmountRs}
                  onChange={(e) => setFuelAmountRs(e.target.value)}
                  placeholder={hi ? 'रकम (₹)' : 'Amount (₹)'}
                  className="min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-base font-bold font-mono-num"
                  required
                />
                <select
                  value={fuelMode}
                  onChange={(e) => setFuelMode(e.target.value as 'cash' | 'upi' | 'bank')}
                  className="min-h-12 px-2 rounded-xl border-2 border-[#E2DFD7] text-sm bg-[#F7F5F0]"
                >
                  <option value="bank">{hi ? 'बैंक' : 'Bank'}</option>
                  <option value="upi">UPI</option>
                  <option value="cash">{hi ? 'नकद' : 'Cash'}</option>
                </select>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFuelType('diesel')}
                    className={`min-h-11 rounded-xl border-2 text-sm font-bold cursor-pointer ${
                      fuelType === 'diesel' ? 'bg-slate-800 border-slate-900 text-white' : 'border-[#E2DFD7] text-slate-700'
                    }`}
                  >
                    {hi ? 'डीज़ल' : 'Diesel'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFuelType('petrol')}
                    className={`min-h-11 rounded-xl border-2 text-sm font-bold cursor-pointer ${
                      fuelType === 'petrol' ? 'bg-slate-800 border-slate-900 text-white' : 'border-[#E2DFD7] text-slate-700'
                    }`}
                  >
                    {hi ? 'पेट्रोल' : 'Petrol'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={fuelQtyL}
                    onChange={(e) => setFuelQtyL(e.target.value)}
                    placeholder={hi ? 'लीटर' : 'Litres'}
                    className="min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-base font-bold font-mono-num"
                    required
                  />
                  <input
                    type="number"
                    step="0.01"
                    inputMode="decimal"
                    value={fuelRateRs}
                    onChange={(e) => setFuelRateRs(e.target.value)}
                    placeholder={hi ? 'रेट (₹/L)' : 'Rate (₹/L opt.)'}
                    className="min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-mono-num"
                  />
                </div>
              </div>
            )}

            <input
              type="text"
              value={fuelNote}
              onChange={(e) => setFuelNote(e.target.value)}
              placeholder={hi ? 'नोट (वैकल्पिक)' : 'Note (optional)'}
              className="w-full min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
            />
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-13 rounded-2xl bg-[#1E293B] hover:bg-slate-800 disabled:opacity-60 text-white text-base font-bold cursor-pointer"
            >
              {saving ? (hi ? 'सेव हो रहा है…' : 'Saving…') : (hi ? 'सेव करें' : 'Save')}
            </button>
          </form>

          {isOwner ? (
            <form onSubmit={handleAddSupplier} className="bg-white border-2 border-[#E2DFD7] rounded-2xl p-4 space-y-2.5">
              <div className="text-xs font-bold text-slate-700">{hi ? '+ नया पेट्रोल पंप जोड़ें (विक्रम सर)' : '+ Add Fuel Supplier (Vikram sir)'}</div>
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
                  value={newSupDiesel}
                  onChange={(e) => setNewSupDiesel(e.target.value)}
                  placeholder="Diesel ₹/L"
                  className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-mono-num"
                />
                <input
                  type="number"
                  step="0.01"
                  value={newSupPetrol}
                  onChange={(e) => setNewSupPetrol(e.target.value)}
                  placeholder="Petrol ₹/L"
                  className="min-h-11 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm font-mono-num"
                />
              </div>
              <button
                type="submit"
                disabled={saving}
                className="min-h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold cursor-pointer"
              >
                {hi ? '+ पंप जोड़ें' : '+ Add Supplier'}
              </button>
            </form>
          ) : null}
            </>
          ) : (
            <div className="bg-white border-2 border-[#E2DFD7] rounded-2xl overflow-hidden">
              <div className="px-3 py-2 bg-[#F7F5F0] border-b border-[#E2DFD7] flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-700">
                <span>{fuelEntries.length} {hi ? 'एंट्री' : 'rows'}</span>
                <span className="text-[11px] text-slate-500 font-semibold">
                  {hi ? '— = एक्सेल में रेट/बिल नहीं था' : '— = no rate/bill in Excel'}
                </span>
              </div>
              <div className="overflow-x-auto max-h-[60vh]">
                <table className="w-full border-collapse text-xs">
                  <thead className="bg-[#1E293B] text-white sticky top-0 z-10">
                    <tr>
                      <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'तारीख' : 'Date'}</th>
                      <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'प्रकार' : 'Type'}</th>
                      <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'मात्रा (L)' : 'Qty (L)'}</th>
                      <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'रेट (₹)' : 'Rate'}</th>
                      <th className="px-2.5 py-2.5 text-right font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'रकम (₹)' : 'Amount'}</th>
                      <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'गाड़ी / पंप' : 'Vehicle / Pump'}</th>
                      <th className="px-2.5 py-2.5 text-left font-bold whitespace-nowrap border-r border-slate-700">{hi ? 'नोट' : 'Note'}</th>
                      {isOwner ? <th className="px-2 py-2.5 text-center font-bold whitespace-nowrap">{hi ? 'क्रिया' : 'Act'}</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {fuelEntries.map((e, idx) => (
                      <tr
                        key={e.id}
                        className={`border-b border-[#E2DFD7] ${
                          e.cancelledAt ? 'bg-red-50/70 opacity-60 line-through' : idx % 2 === 0 ? 'bg-white' : 'bg-[#FAF9F6]'
                        }`}
                      >
                        <td className="px-2.5 py-2 whitespace-nowrap font-mono-num text-slate-700 border-r border-[#E2DFD7]">{e.entryDate}</td>
                        <td className="px-2.5 py-2 whitespace-nowrap font-bold border-r border-[#E2DFD7]">
                          {e.entryKind === 'payment' ? (
                            <span className="text-emerald-800">{hi ? 'पेमेंट' : 'Payment'}</span>
                          ) : e.entryKind === 'inward' ? (
                            <span className="text-emerald-700">{hi ? (e.fuelType === 'diesel' ? 'डीज़ल आया' : 'पेट्रोल आया') : `${e.fuelType === 'diesel' ? 'Diesel' : 'Petrol'} In`}</span>
                          ) : (
                            <span className="text-red-700">{hi ? (e.fuelType === 'diesel' ? 'डीज़ल लगा' : 'पेट्रोल लगा') : `${e.fuelType === 'diesel' ? 'Diesel' : 'Petrol'} Out`}</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono-num font-bold border-r border-[#E2DFD7] whitespace-nowrap">
                          {e.entryKind === 'payment' ? '—' : `${e.entryKind === 'inward' ? '+' : '-'}${(e.qtyMl / 1000).toFixed(2).replace(/\.?0+$/, '')}`}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono-num text-slate-700 border-r border-[#E2DFD7] whitespace-nowrap">
                          {e.ratePaise > 0 ? `₹${(e.ratePaise / 100).toFixed(2)}` : '—'}
                        </td>
                        <td className={`px-2.5 py-2 text-right font-mono-num font-bold border-r border-[#E2DFD7] whitespace-nowrap ${e.entryKind === 'payment' ? 'text-emerald-700' : 'text-slate-900'}`}>
                          {e.amountPaise > 0 ? `${e.entryKind === 'payment' ? '-' : ''}${formatINR(e.amountPaise)}` : '—'}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap text-slate-700 border-r border-[#E2DFD7]">
                          {[e.supplierName, e.vehicleNote].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-2.5 py-2 text-slate-600 border-r border-[#E2DFD7] min-w-[160px] max-w-[260px]">
                          {e.cancelledAt ? `${hi ? 'रद्द:' : 'Cancelled:'} ${e.cancelReason}` : (e.note || '—')}
                        </td>
                        {isOwner ? (
                          <td className="px-2 py-1.5 text-center whitespace-nowrap">
                            {!e.cancelledAt && !e.machineLogId ? (
                              <button
                                type="button"
                                onClick={() => setCancelTarget({ kind: 'fuel', id: e.id })}
                                className="px-2 py-1 rounded-md bg-red-50 text-red-700 text-[11px] font-bold cursor-pointer"
                              >
                                {hi ? 'रद्द' : 'Cancel'}
                              </button>
                            ) : '—'}
                          </td>
                        ) : null}
                      </tr>
                    ))}
                    {fuelEntries.length === 0 ? (
                      <tr>
                        <td colSpan={isOwner ? 8 : 7} className="px-4 py-6 text-center text-slate-500">
                          {hi ? 'कोई एंट्री नहीं है।' : 'No entries yet.'}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Owner Cancel Reason Dialog */}
      {cancelTarget ? (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl border-2 border-[#E2DFD7] max-w-sm w-full p-4 space-y-3">
            <div className="flex items-center gap-2 text-red-700 font-bold text-sm">
              <AlertTriangle className="w-5 h-5" />
              {hi ? 'एंट्री रद्द करने का कारण लिखें' : 'Reason for cancelling entry'}
            </div>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={hi ? 'कम से कम 3 अक्षर' : 'Min 3 characters'}
              className="w-full min-h-12 px-3 rounded-xl border-2 border-[#E2DFD7] text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setCancelTarget(null);
                  setCancelReason('');
                }}
                className="min-h-12 rounded-xl bg-slate-200 text-slate-900 text-sm font-bold cursor-pointer"
              >
                {hi ? 'नहीं' : 'Back'}
              </button>
              <button
                type="button"
                disabled={saving || cancelReason.trim().length < 3}
                onClick={() => void handleConfirmCancel()}
                className="min-h-12 rounded-xl bg-red-700 disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
              >
                {hi ? 'रद्द करें' : 'Cancel Entry'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
