import { useCallback, useEffect, useState } from 'react';
import { Cog, Cylinder, Tractor, Truck, Vibrate, Zap, type LucideIcon } from 'lucide-react';
import type { Lang } from '@shared/i18n';
import { todayIST } from '@shared/money';
import { apiJson } from '../../lib/api';

export type MeterUnit = 'hrs' | 'km' | 'none';
export type MaterialType = 'cement' | 'metal_10mm' | 'metal_20mm' | 'metal_40mm';
export type AttendanceStatus = 'present' | 'half' | 'absent';

export interface OpsSite {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
}
export interface OpsMachine {
  id: string;
  siteId: string;
  name: string;
  machineType: string;
  meterUnit: MeterUnit;
  hasMeter: boolean;
  ownership: 'own' | 'rented';
  isActive: boolean;
  lastClosingTenths: number | null;
}
export interface OpsWorker {
  id: string;
  siteId: string;
  name: string;
  roleLabel: string;
  isActive: boolean;
}
export interface OpsSupplier {
  id: string;
  name: string;
  isActive: boolean;
}
export interface OpsBootstrap {
  sites: OpsSite[];
  activeSiteId?: string;
  suppliers: OpsSupplier[];
  machines: OpsMachine[];
  workers: OpsWorker[];
  fuelBalances: Array<{ fuelType: 'diesel' | 'petrol'; inwardMl: number; usedMl: number; balanceMl: number }>;
  materialBalances: Array<{ materialType: MaterialType; inQty: number; outQty: number; balanceQty: number }>;
}
export interface AttendanceDay {
  date: string;
  workers: Array<OpsWorker & { todayStatus: AttendanceStatus | null; monthDays: number }>;
  labourCount: { headcount: number; note: string };
}
export interface MachineLog {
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
  meterOverride: boolean;
  dieselMl: number;
  fuelSupplierId: string | null;
  workNote: string;
  cancelledAt: number | null;
  cancelReason: string | null;
  createdAt: number;
  workingTenths: number;
}
export interface FuelEntry {
  id: string;
  supplierName: string | null;
  machineLogId: string | null;
  supervisorName: string;
  entryDate: string;
  fuelType: 'diesel' | 'petrol';
  entryKind: 'inward' | 'used' | 'payment';
  qtyMl: number;
  vehicleNote: string;
  note: string;
  cancelledAt: number | null;
  createdAt: number;
}
export interface MaterialEntry {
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
  createdAt: number;
}

export const MATERIALS: Array<{ id: MaterialType; hi: string; en: string; unitHi: string; unitEn: string; color: string }> = [
  { id: 'cement', hi: 'सीमेंट', en: 'Cement', unitHi: 'बोरी', unitEn: 'bags', color: '#6B7280' },
  { id: 'metal_10mm', hi: 'गिट्टी 10mm', en: 'Metal 10 mm', unitHi: 'CFT', unitEn: 'CFT', color: '#8B5E34' },
  { id: 'metal_20mm', hi: 'गिट्टी 20mm', en: 'Metal 20 mm', unitHi: 'CFT', unitEn: 'CFT', color: '#7C4A1E' },
  { id: 'metal_40mm', hi: 'गिट्टी 40mm', en: 'Metal 40 mm', unitHi: 'CFT', unitEn: 'CFT', color: '#5C3714' },
];

export function material(id: MaterialType) {
  return MATERIALS.find((m) => m.id === id) ?? MATERIALS[0]!;
}

export function machineIcon(type: string): LucideIcon {
  switch (type) {
    case 'hyva':
      return Truck;
    case 'generator':
      return Zap;
    case 'vibrator':
      return Vibrate;
    case 'ajax':
      return Cylinder;
    case 'jcb':
    case 'excavator':
    case 'tractor':
      return Tractor;
    default:
      return Cog;
  }
}

export function meterUnitLabel(unit: MeterUnit, lang: Lang): string {
  if (unit === 'km') return lang === 'hi' ? 'किमी' : 'km';
  return lang === 'hi' ? 'घंटे' : 'hours';
}

export function litres(ml: number): string {
  return (ml / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function meter(tenths: number): string {
  return (tenths / 10).toLocaleString('en-IN', { maximumFractionDigits: 1 });
}

export function currentMonth(): string {
  return todayIST().slice(0, 7);
}

export interface SiteWorkData {
  boot: OpsBootstrap;
  attendance: AttendanceDay | null;
  todayLogs: MachineLog[];
}

const cache = new Map<string, SiteWorkData>();
let lastSiteId: string | null = null;

/** Site work data for one site, kept in memory so screens open instantly; reload() after every save. */
export function useSiteWork(siteId: string | null) {
  const key = siteId ?? '';
  const [data, setData] = useState<SiteWorkData | null>(() => cache.get(key) ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const boot = await apiJson<OpsBootstrap>(`/api/ops/bootstrap${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`);
      const realSite = boot.activeSiteId ?? siteId;
      let attendance: AttendanceDay | null = null;
      let todayLogs: MachineLog[] = [];
      if (realSite) {
        const today = todayIST();
        const [att, logs] = await Promise.all([
          apiJson<AttendanceDay>(`/api/ops/attendance?siteId=${encodeURIComponent(realSite)}&date=${today}`),
          apiJson<{ logs: MachineLog[] }>(`/api/ops/machine-logs?siteId=${encodeURIComponent(realSite)}&month=${today.slice(0, 7)}`),
        ]);
        attendance = att;
        todayLogs = logs.logs.filter((l) => l.logDate === today && !l.cancelledAt);
      }
      const next = { boot, attendance, todayLogs };
      cache.set(key, next);
      if (realSite) {
        cache.set(realSite, next);
        lastSiteId = realSite;
      }
      setData(next);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [key, siteId]);

  useEffect(() => {
    setData(cache.get(key) ?? null);
    void reload();
  }, [key, reload]);

  return { data, loading, error, reload };
}

/** Already loaded data for a site, if any (no network call) */
export function cachedSiteWork(siteId: string): SiteWorkData | null {
  return cache.get(siteId) ?? null;
}

/** Last site opened in site work on this phone (used as the default next time). */
export function rememberedSite(userId: string): string | null {
  return lastSiteId ?? localStorage.getItem(`vk_site_work_site:${userId}`);
}
export function rememberSite(userId: string, siteId: string): void {
  lastSiteId = siteId;
  localStorage.setItem(`vk_site_work_site:${userId}`, siteId);
}

/** Forget cached site data (after logout) */
export function clearSiteWorkCache(): void {
  cache.clear();
  lastSiteId = null;
}
