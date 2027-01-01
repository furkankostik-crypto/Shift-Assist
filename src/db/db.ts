import Dexie, { type EntityTable } from 'dexie';
import { resolveShiftIconName } from '../utils/shiftIcons';

export interface ShiftType {
  id: string;
  name: string; // e.g., "Sabah", "Öğle", "Gece", "Off", "Yıllık İzin", "Resmi Tatil"
  startTime: string; // e.g., "08:00"
  endTime: string; // e.g., "16:00"
  type: 'WORK' | 'REST';
  color: string; // e.g., "#3b82f6"
  icon?: string; // e.g., "Sun", "Moon", "Coffee", "Palmtree", "CalendarHeart"
  isDefault?: boolean;
  isSystem?: boolean; // System types cannot be deleted
  isFixed?: boolean; // Fixed default types (Sabah, Öğle, Gece, Off, Rapor)
  systemCategory?: 'VACATION' | 'HOLIDAY';
  order?: number;
}

export interface ShiftDay {
  id?: string; // unique identifier for reordering
  dayIndex: number; // 1-based index in the cycle
  shiftTypeId?: string;
  type: 'WORK' | 'REST';
  name: string; // e.g., "Sabah", "İstirahat"
  startTime?: string;
  endTime?: string;
  color: string; // e.g., "#3b82f6"
  icon?: string;
}

export interface ShiftPattern {
  id: string;
  name: string;
  cycleLength: number;
  days: ShiftDay[];
  columns?: number;
  startDate?: string; // Optional preferred start date for custom patterns
  createdAt?: string;
}

export interface ActivePattern {
  id: string;
  patternId: string;
  startDate: string; // YYYY-MM-DD
}

export interface ShiftException {
  id: string;
  date: string; // YYYY-MM-DD
  type: 'VACATION' | 'SICK' | 'DUTY' | 'EXCUSE' | 'HOLIDAY' | 'OTHER';
  name: string; // e.g., "Yıllık İzin", "Görev"
  color: string;
  weight?: number; // 1, 0.5, 0.25
  shiftTypeId?: string;
}

export interface UserSettings {
  id: string;
  theme: 'light' | 'dark' | 'system';
  language: 'tr' | 'en';
  calendarTheme?: string;
  employmentStartDate?: string; // YYYY-MM-DD
  annualLeaveEntitlement?: number; // User's total annual leave days for current year
}

export const FIXED_SHIFT_IDS = [
  'st-morning',
  'st-afternoon',
  'st-night',
  'st-off',
  'st-sick',
  'st-excuse',
] as const;

export type FixedShiftId = typeof FIXED_SHIFT_IDS[number];

export interface FixedShiftInfo {
  isFixed: boolean;
  fixedType: 'WORK' | 'REST';
  fixedHours?: { startTime: string; endTime: string };
  defaultName: string;
}

export function getFixedShiftInfo(
  st?: { id?: string; name?: string; isDefault?: boolean; isFixed?: boolean } | null
): FixedShiftInfo | null {
  if (!st) return null;
  const id = st.id || '';
  const lower = st.name?.trim().toLowerCase() || '';

  if (id === 'st-morning' || (st.isDefault && lower === 'sabah')) {
    return {
      isFixed: true,
      fixedType: 'WORK',
      fixedHours: { startTime: '06:30', endTime: '15:00' },
      defaultName: 'Sabah',
    };
  }
  if (id === 'st-afternoon' || (st.isDefault && (lower === 'öğle' || lower === 'ogle'))) {
    return {
      isFixed: true,
      fixedType: 'WORK',
      fixedHours: { startTime: '14:30', endTime: '23:00' },
      defaultName: 'Öğle',
    };
  }
  if (id === 'st-night' || (st.isDefault && lower === 'gece')) {
    return {
      isFixed: true,
      fixedType: 'WORK',
      fixedHours: { startTime: '22:30', endTime: '07:00' },
      defaultName: 'Gece',
    };
  }
  if (id === 'st-off' || (st.isDefault && lower === 'off')) {
    return {
      isFixed: true,
      fixedType: 'REST',
      fixedHours: { startTime: '', endTime: '' },
      defaultName: 'Off',
    };
  }
  if (id === 'st-sick' || (st.isDefault && lower === 'rapor')) {
    return {
      isFixed: true,
      fixedType: 'REST',
      fixedHours: { startTime: '', endTime: '' },
      defaultName: 'Rapor',
    };
  }
  if (id === 'st-excuse' || (st.isDefault && lower.includes('mazeret'))) {
    return {
      isFixed: true,
      fixedType: 'REST',
      fixedHours: { startTime: '', endTime: '' },
      defaultName: 'Mazeret',
    };
  }

  return null;
}

export function isFixedShiftType(
  st?: { id?: string; name?: string; isDefault?: boolean; isFixed?: boolean; isSystem?: boolean } | null
): boolean {
  if (!st) return false;
  if (st.isSystem) return true;
  return getFixedShiftInfo(st) !== null;
}

export const DEFAULT_SHIFT_TYPES: ShiftType[] = [
  {
    id: 'st-morning',
    name: 'Sabah',
    startTime: '06:30',
    endTime: '15:00',
    type: 'WORK',
    color: '#3b82f6',
    icon: 'Sun',
    isDefault: true,
    isFixed: true,
    order: 0,
  },
  {
    id: 'st-afternoon',
    name: 'Öğle',
    startTime: '14:30',
    endTime: '23:00',
    type: 'WORK',
    color: '#f97316',
    icon: 'Sunset',
    isDefault: true,
    isFixed: true,
    order: 1,
  },
  {
    id: 'st-night',
    name: 'Gece',
    startTime: '22:30',
    endTime: '07:00',
    type: 'WORK',
    color: '#8b5cf6',
    icon: 'Moon',
    isDefault: true,
    isFixed: true,
    order: 2,
  },
  {
    id: 'st-off',
    name: 'Off',
    startTime: '',
    endTime: '',
    type: 'REST',
    color: '#10b981',
    icon: 'Coffee',
    isDefault: true,
    isFixed: true,
    order: 3,
  },
  {
    id: 'st-vacation',
    name: 'Senelik İzin',
    startTime: '',
    endTime: '',
    type: 'REST',
    color: '#f59e0b',
    icon: 'Palmtree',
    isDefault: true,
    isSystem: true,
    systemCategory: 'VACATION',
    order: 4,
  },
  {
    id: 'st-sick',
    name: 'Rapor',
    startTime: '',
    endTime: '',
    type: 'REST',
    color: '#ef4444',
    icon: 'HeartPulse',
    isDefault: true,
    isFixed: true,
    order: 5,
  },
  {
    id: 'st-excuse',
    name: 'Mazeret',
    startTime: '',
    endTime: '',
    type: 'REST',
    color: '#06b6d4',
    icon: 'CalendarCheck',
    isDefault: true,
    isFixed: true,
    order: 6,
  },
  {
    id: 'st-holiday',
    name: 'Resmi Tatil / Özel Gün',
    startTime: '',
    endTime: '',
    type: 'REST',
    color: '#e11d48',
    icon: 'CalendarHeart',
    isDefault: true,
    isSystem: true,
    systemCategory: 'HOLIDAY',
    order: 7,
  },
];

export const LEGACY_PATTERN_START_DATE = '2026-01-12';
export const DEFAULT_PATTERN_START_DATE = '2026-12-28';
export const BUILT_IN_TEAM_PATTERN_REGEX = /^pattern-[a-d](?:[1-6]|x)$/i;

const MORNING_SHIFT_DEF = {
  shiftTypeId: 'st-morning',
  type: 'WORK' as const,
  name: 'Sabah',
  startTime: '06:30',
  endTime: '15:00',
  color: '#3b82f6',
  icon: 'Sun',
};

const AFTERNOON_SHIFT_DEF = {
  shiftTypeId: 'st-afternoon',
  type: 'WORK' as const,
  name: 'Öğle',
  startTime: '14:30',
  endTime: '23:00',
  color: '#f97316',
  icon: 'Sunset',
};

const NIGHT_SHIFT_DEF = {
  shiftTypeId: 'st-night',
  type: 'WORK' as const,
  name: 'Gece',
  startTime: '22:30',
  endTime: '07:00',
  color: '#8b5cf6',
  icon: 'Moon',
};

const REST_SHIFT_DEF = {
  shiftTypeId: 'st-off',
  type: 'REST' as const,
  name: 'Off',
  startTime: '',
  endTime: '',
  color: '#10b981',
  icon: 'Coffee',
};

export function createTeamPattern(teamId: string): ShiftPattern {
  const teamGroup = teamId[0].toUpperCase() as 'A' | 'B' | 'C' | 'D';
  const subKey = teamId[1].toUpperCase();
  const isNoThreeOff = subKey === 'X';
  const cycleLength = isNoThreeOff ? 8 : 48;

  // Base 8-day rotation offsets aligned to 2026-12-28 (Dengeli Off Excel Day 1)
  const groupOffsets: Record<'A' | 'B' | 'C' | 'D', number> = {
    A: 0,
    B: 2,
    C: 4,
    D: 6,
  };
  // Day index (0..47) of sub-team 1's dropped 1st morning shift; each next sub-team shifts +8 days
  const firstMorningBaseByGroup: Record<'A' | 'B' | 'C' | 'D', number> = {
    A: 2,
    B: 8,
    C: 38,
    D: 4,
  };

  const offset = groupOffsets[teamGroup];
  const extras = new Set<number>();
  if (!isNoThreeOff) {
    const subTeam = parseInt(subKey, 10) as 1 | 2 | 3 | 4 | 5 | 6;
    const firstMorningOff = (firstMorningBaseByGroup[teamGroup] + (subTeam - 1) * 8) % 48;
    const secondNightOff = (firstMorningOff + 21) % 48;
    extras.add(firstMorningOff);
    extras.add(secondNightOff);
  }
  const days: ShiftDay[] = [];

  for (let i = 0; i < cycleLength; i++) {
    const dayInBlock = (i + offset) % 8;
    let template:
      | typeof REST_SHIFT_DEF
      | typeof MORNING_SHIFT_DEF
      | typeof AFTERNOON_SHIFT_DEF
      | typeof NIGHT_SHIFT_DEF = REST_SHIFT_DEF;

    if (dayInBlock === 0 || dayInBlock === 1) {
      template = REST_SHIFT_DEF;
    } else if (dayInBlock === 2 || dayInBlock === 3) {
      template = MORNING_SHIFT_DEF;
    } else if (dayInBlock === 4 || dayInBlock === 5) {
      template = AFTERNOON_SHIFT_DEF;
    } else if (dayInBlock === 6 || dayInBlock === 7) {
      template = NIGHT_SHIFT_DEF;
    }

    if (extras.has(i)) {
      template = REST_SHIFT_DEF;
    }

    days.push({
      id: `${teamId.toLowerCase()}-day-${i + 1}`,
      dayIndex: i + 1,
      shiftTypeId: template.shiftTypeId,
      type: template.type,
      name: template.name,
      startTime: template.startTime,
      endTime: template.endTime,
      color: template.color,
      icon: template.icon,
    });
  }

  return {
    id: `pattern-${teamId.toLowerCase()}`,
    name: isNoThreeOff
      ? `${teamGroup}X Ekibi (3 Off Yok)`
      : `${teamId.toUpperCase()} Ekibi (HAT)`,
    cycleLength,
    columns: 8,
    days,
    createdAt: new Date().toISOString(),
  };
}

export const DEFAULT_PATTERNS: ShiftPattern[] = [
  createTeamPattern('A1'), createTeamPattern('A2'), createTeamPattern('A3'), createTeamPattern('A4'), createTeamPattern('A5'), createTeamPattern('A6'), createTeamPattern('AX'),
  createTeamPattern('B1'), createTeamPattern('B2'), createTeamPattern('B3'), createTeamPattern('B4'), createTeamPattern('B5'), createTeamPattern('B6'), createTeamPattern('BX'),
  createTeamPattern('C1'), createTeamPattern('C2'), createTeamPattern('C3'), createTeamPattern('C4'), createTeamPattern('C5'), createTeamPattern('C6'), createTeamPattern('CX'),
  createTeamPattern('D1'), createTeamPattern('D2'), createTeamPattern('D3'), createTeamPattern('D4'), createTeamPattern('D5'), createTeamPattern('D6'), createTeamPattern('DX'),
];

const db = new Dexie('VardiyaTakipDB') as Dexie & {
  shiftTypes: EntityTable<ShiftType, 'id'>;
  patterns: EntityTable<ShiftPattern, 'id'>;
  activePatterns: EntityTable<ActivePattern, 'id'>;
  exceptions: EntityTable<ShiftException, 'id'>;
  settings: EntityTable<UserSettings, 'id'>;
};

// Schema declaration
db.version(2).stores({
  shiftTypes: 'id, name, type',
  patterns: 'id',
  activePatterns: 'id, patternId, startDate',
  exceptions: 'id, date',
  settings: 'id',
});

db.version(3).stores({
  shiftTypes: 'id, name, type, order',
  patterns: 'id',
  activePatterns: 'id, patternId, startDate',
  exceptions: 'id, date',
  settings: 'id',
});

let seedingPromise: Promise<void> | null = null;
const LEGACY_SHIFT_IDS = ['st-day12', 'st-night12', 'st-24h'] as const;

function arePatternsEqual(existing: ShiftPattern, expected: ShiftPattern): boolean {
  if (
    existing.name !== expected.name ||
    existing.cycleLength !== expected.cycleLength ||
    existing.columns !== expected.columns ||
    (existing.days?.length ?? 0) !== expected.days.length
  ) {
    return false;
  }
  for (let i = 0; i < expected.days.length; i++) {
    const a = existing.days[i];
    const b = expected.days[i];
    if (
      !a ||
      a.id !== b.id ||
      a.dayIndex !== b.dayIndex ||
      a.shiftTypeId !== b.shiftTypeId ||
      a.type !== b.type ||
      a.name !== b.name ||
      a.startTime !== b.startTime ||
      a.endTime !== b.endTime ||
      a.color !== b.color ||
      a.icon !== b.icon
    ) {
      return false;
    }
  }
  return true;
}

// Auto seed default shift types if empty and ensure system shift types exist
export async function ensureDefaultShiftTypes(): Promise<void> {
  if (seedingPromise) return seedingPromise;
  seedingPromise = (async () => {
    const existing = await db.shiftTypes.toArray();
    if (existing.length === 0) {
      await db.shiftTypes.bulkPut(DEFAULT_SHIFT_TYPES);
    } else {
      const pendingUpdates: Array<{ id: string; changes: Partial<ShiftType> }> = [];
      const existingIds = new Set<string>();

      // 1. Diff standard default shift types to compute required updates only
      for (let idx = 0; idx < existing.length; idx++) {
        const item = existing[idx];
        existingIds.add(item.id);
        const updates: Partial<ShiftType> = {};
        const lowerName = (item.name || '').toLowerCase();

        if (item.id === 'st-morning' || lowerName === 'sabah') {
          if (!item.startTime && !item.endTime) {
            updates.startTime = '06:30';
            updates.endTime = '15:00';
          }
          if (!item.type) updates.type = 'WORK';
          if (!item.isFixed) updates.isFixed = true;
          if (!item.isDefault) updates.isDefault = true;
          if (!item.name) updates.name = 'Sabah';
          if (!item.color) updates.color = '#3b82f6';
          if (!item.icon) updates.icon = 'Sun';
        } else if (item.id === 'st-afternoon' || lowerName === 'öğle' || lowerName === 'ogle') {
          if (!item.startTime && !item.endTime) {
            updates.startTime = '14:30';
            updates.endTime = '23:00';
          }
          if (!item.type) updates.type = 'WORK';
          if (!item.isFixed) updates.isFixed = true;
          if (!item.isDefault) updates.isDefault = true;
          if (!item.name) updates.name = 'Öğle';
          if (!item.color) updates.color = '#f97316';
          if (!item.icon) updates.icon = 'Sunset';
        } else if (item.id === 'st-night' || lowerName === 'gece') {
          if (!item.startTime && !item.endTime) {
            updates.startTime = '22:30';
            updates.endTime = '07:00';
          }
          if (!item.type) updates.type = 'WORK';
          if (!item.isFixed) updates.isFixed = true;
          if (!item.isDefault) updates.isDefault = true;
          if (!item.name) updates.name = 'Gece';
          if (!item.color) updates.color = '#8b5cf6';
          if (!item.icon) updates.icon = 'Moon';
        } else if (item.id === 'st-off' || lowerName === 'off') {
          if (!item.type) updates.type = 'REST';
          if (item.startTime === undefined) updates.startTime = '';
          if (item.endTime === undefined) updates.endTime = '';
          if (!item.isFixed) updates.isFixed = true;
          if (!item.isDefault) updates.isDefault = true;
          if (!item.name) updates.name = 'Off';
          if (!item.color) updates.color = '#10b981';
          if (!item.icon) updates.icon = 'Coffee';
        } else if (item.id === 'st-sick' || lowerName.includes('rapor')) {
          if (!item.type) updates.type = 'REST';
          if (item.startTime === undefined) updates.startTime = '';
          if (item.endTime === undefined) updates.endTime = '';
          if (!item.isFixed) updates.isFixed = true;
          if (!item.isDefault) updates.isDefault = true;
          if (!item.name) updates.name = 'Rapor';
          if (!item.color) updates.color = '#ef4444';
          if (!item.icon) updates.icon = 'HeartPulse';
        } else if (item.id === 'st-excuse' || lowerName.includes('mazeret')) {
          if (!item.type) updates.type = 'REST';
          if (item.startTime === undefined) updates.startTime = '';
          if (item.endTime === undefined) updates.endTime = '';
          if (!item.isFixed) updates.isFixed = true;
          if (!item.isDefault) updates.isDefault = true;
          if (!item.name) updates.name = 'Mazeret';
          if (!item.color) updates.color = '#06b6d4';
          if (!item.icon) updates.icon = 'CalendarCheck';
        } else if (item.id === 'st-vacation' || item.id === 'st-leave') {
          if (!item.isSystem) updates.isSystem = true;
          if (!item.systemCategory) updates.systemCategory = 'VACATION';
          if (!item.name) updates.name = 'Senelik İzin';
          if (!item.color) updates.color = '#f59e0b';
          if (!item.icon) updates.icon = 'Palmtree';
        }

        if (item.order === undefined) {
          updates.order = idx;
        }
        if (!item.icon) {
          updates.icon = resolveShiftIconName(undefined, item.type, item.name);
        }

        if (Object.keys(updates).length > 0) {
          pendingUpdates.push({ id: item.id, changes: updates });
        }
      }

      // 2. Only scan patterns when a legacy shift type actually exists
      const presentLegacyIds = LEGACY_SHIFT_IDS.filter((id) => existingIds.has(id));
      let legacyIdsToDelete: string[] = [];
      if (presentLegacyIds.length > 0) {
        const allPatterns = await db.patterns.toArray();
        const usedShiftTypeIds = new Set(
          allPatterns.flatMap((p) => (p.days || []).map((d) => d.shiftTypeId))
        );
        legacyIdsToDelete = presentLegacyIds.filter((id) => !usedShiftTypeIds.has(id));
      }

      // 3-6. Collect missing required defaults
      const missingDefaults: ShiftType[] = [];

      const hasSick = existing.some(
        (st) => st.id === 'st-sick' || (st.name || '').toLowerCase().includes('rapor')
      );
      if (!hasSick) {
        missingDefaults.push({
          id: 'st-sick',
          name: 'Rapor',
          startTime: '',
          endTime: '',
          type: 'REST',
          color: '#ef4444',
          icon: 'HeartPulse',
          isDefault: true,
          isFixed: true,
          order: 5,
        });
      }

      const hasExcuse = existing.some(
        (st) => st.id === 'st-excuse' || (st.name || '').toLowerCase().includes('mazeret')
      );
      if (!hasExcuse) {
        missingDefaults.push({
          id: 'st-excuse',
          name: 'Mazeret',
          startTime: '',
          endTime: '',
          type: 'REST',
          color: '#06b6d4',
          icon: 'CalendarCheck',
          isDefault: true,
          isFixed: true,
          order: 6,
        });
      }

      const hasVacation = existing.some(
        (st) => st.systemCategory === 'VACATION' || st.id === 'st-vacation' || st.id === 'st-leave'
      );
      if (!hasVacation) {
        missingDefaults.push({
          id: 'st-vacation',
          name: 'Senelik İzin',
          startTime: '',
          endTime: '',
          type: 'REST',
          color: '#f59e0b',
          icon: 'Palmtree',
          isDefault: true,
          isSystem: true,
          systemCategory: 'VACATION',
          order: 4,
        });
      }

      const hasHoliday = existing.some(
        (st) => st.systemCategory === 'HOLIDAY' || st.id === 'st-holiday'
      );
      if (!hasHoliday) {
        missingDefaults.push({
          id: 'st-holiday',
          name: 'Resmi Tatil / Özel Gün',
          startTime: '',
          endTime: '',
          type: 'REST',
          color: '#e11d48',
          icon: 'CalendarHeart',
          isDefault: true,
          isSystem: true,
          systemCategory: 'HOLIDAY',
          order: 7,
        });
      }

      if (
        pendingUpdates.length > 0 ||
        legacyIdsToDelete.length > 0 ||
        missingDefaults.length > 0
      ) {
        await db.transaction('rw', db.shiftTypes, async () => {
          for (const { id, changes } of pendingUpdates) {
            await db.shiftTypes.update(id, changes);
          }
          for (const legacyId of legacyIdsToDelete) {
            await db.shiftTypes.delete(legacyId);
          }
          if (missingDefaults.length > 0) {
            await db.shiftTypes.bulkPut(missingDefaults);
          }
        });
      }
    }

    // Ensure default team patterns exist and activate D1 by default
    await ensureDefaultPatterns();
  })().finally(() => {
    seedingPromise = null;
  });
  return seedingPromise;
}

export async function ensureDefaultPatterns() {
  const [allPatterns, activePatterns] = await Promise.all([
    db.patterns.toArray(),
    db.activePatterns.toArray(),
  ]);

  const existingById = new Map<string, ShiftPattern>();
  for (const p of allPatterns) {
    existingById.set(p.id, p);
  }

  const toWrite: ShiftPattern[] = [];
  for (const defaultPattern of DEFAULT_PATTERNS) {
    const existing = existingById.get(defaultPattern.id);
    if (!existing) {
      toWrite.push(defaultPattern);
    } else if (!arePatternsEqual(existing, defaultPattern)) {
      toWrite.push({
        ...existing,
        name: defaultPattern.name,
        cycleLength: defaultPattern.cycleLength,
        columns: defaultPattern.columns,
        days: defaultPattern.days,
      });
    }
  }

  const currentActive = activePatterns[0];
  const currentActiveId = currentActive?.patternId;
  const patternExists = Boolean(
    currentActiveId &&
      (existingById.has(currentActiveId) || toWrite.some((p) => p.id === currentActiveId))
  );

  // Only fallback to D1 if there is truly no active pattern or it points to a missing/deleted pattern
  const needsActiveReset = !currentActiveId || !patternExists;
  // Migrate built-in team patterns still on the old 32-day anchor date to the new 48-day anchor
  const needsLegacyStartDateMigration = Boolean(
    !needsActiveReset &&
      currentActiveId &&
      BUILT_IN_TEAM_PATTERN_REGEX.test(currentActiveId) &&
      currentActive?.startDate === LEGACY_PATTERN_START_DATE
  );
  const needsD1Fix = Boolean(
    !needsActiveReset &&
      !needsLegacyStartDateMigration &&
      currentActiveId === 'pattern-d1' &&
      currentActive?.startDate !== DEFAULT_PATTERN_START_DATE &&
      !localStorage.getItem('d_team_start_date_fixed') &&
      !localStorage.getItem('vardiya_last_local_modified')
  );

  if (toWrite.length === 0 && !needsActiveReset && !needsLegacyStartDateMigration && !needsD1Fix) {
    return;
  }

  await db.transaction('rw', [db.patterns, db.activePatterns], async () => {
    if (toWrite.length > 0) {
      await db.patterns.bulkPut(toWrite);
    }
    if (needsActiveReset) {
      await db.activePatterns.clear();
      await db.activePatterns.put({
        id: 'default-active-pattern',
        patternId: 'pattern-d1',
        startDate: DEFAULT_PATTERN_START_DATE,
      });
    } else if ((needsLegacyStartDateMigration || needsD1Fix) && currentActive) {
      await db.activePatterns.update(currentActive.id, {
        startDate: DEFAULT_PATTERN_START_DATE,
      });
    }
  });

  if (needsD1Fix) {
    localStorage.setItem('d_team_start_date_fixed', 'true');
  }
}

export async function putExceptionByDate(exception: ShiftException): Promise<string> {
  return db.transaction('rw', db.exceptions, async () => {
    await db.exceptions.where('date').equals(exception.date).delete();
    return db.exceptions.put(exception);
  });
}

// Ensure defaults are populated on init
ensureDefaultShiftTypes().catch(console.error);

export { db };
