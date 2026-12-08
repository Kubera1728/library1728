/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Shift, Student } from '../types/database';
import { normalizeSeatLabel } from './seatQrGenerator';
import { parseShiftTimeWindow } from './shiftTiming';
import { isStudentExited } from './utils';

export function normalizeShiftCoreLabel(shiftStr: string): string {
  return (shiftStr || '')
    .split('(')[0]
    .toLowerCase()
    .replace(/\b(shift|batch|slot|hours|hour|access)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isFullDayShiftString(shiftStr: string, shifts?: Shift[]): boolean {
  const lower = (shiftStr || '').toLowerCase();
  if (lower.includes('full') || lower.includes('24') || lower.includes('all day')) {
    return true;
  }
  const parsed = parseShiftTimeWindow(shiftStr, shifts);
  return Boolean(parsed?.is24Hour);
}

function intervalsOverlapPeriodic24h(
  startA: number,
  endA: number,
  startB: number,
  endB: number
): boolean {
  const normEndA = endA <= startA ? endA + 1440 : endA;
  const normEndB = endB <= startB ? endB + 1440 : endB;
  const overlaps = (a1: number, a2: number, b1: number, b2: number) => a1 < b2 && b1 < a2;

  return (
    overlaps(startA, normEndA, startB, normEndB) ||
    overlaps(startA + 1440, normEndA + 1440, startB, normEndB) ||
    overlaps(startA, normEndA, startB + 1440, normEndB + 1440)
  );
}

/**
 * Checks whether two shift assignments conflict on the same physical desk.
 * - Full Day / 24-hour shifts conflict with all other shifts.
 * - Identical shifts or shifts with identical core names conflict.
 * - Shifts with explicit/resolved clock ranges conflict only when their daily time intervals overlap
 *   (adjacent boundaries like 07:00 AM - 01:00 PM and 01:00 PM - 07:00 PM do NOT overlap).
 */
export function doShiftsOverlapForSeat(
  shiftA: string,
  shiftB: string,
  shifts?: Shift[]
): boolean {
  const cleanA = (shiftA || '').trim();
  const cleanB = (shiftB || '').trim();
  if (!cleanA || !cleanB) return true;

  if (isFullDayShiftString(cleanA, shifts) || isFullDayShiftString(cleanB, shifts)) {
    return true;
  }

  if (cleanA.toLowerCase() === cleanB.toLowerCase()) {
    return true;
  }

  const coreA = normalizeShiftCoreLabel(cleanA);
  const coreB = normalizeShiftCoreLabel(cleanB);
  if (coreA && coreB && coreA === coreB) {
    return true;
  }

  const winA = parseShiftTimeWindow(cleanA, shifts);
  const winB = parseShiftTimeWindow(cleanB, shifts);

  if (winA && winB) {
    if (winA.is24Hour || winB.is24Hour) return true;
    return intervalsOverlapPeriodic24h(winA.startMin, winA.endMin, winB.startMin, winB.endMin);
  }

  if (coreA && coreB && (coreA.includes(coreB) || coreB.includes(coreA))) {
    return true;
  }

  return false;
}

/**
 * Computes the maximum number of mutually non-overlapping shifts that can share a single desk.
 * Example: [Morning (7a-1p), Evening (1p-7p), Full Day (7a-7p)] => 2 (Morning + Evening).
 */
export function computeMaxNonOverlappingShiftCount(
  candidateShiftStrings: string[],
  shifts?: Shift[]
): number {
  const n = candidateShiftStrings.length;
  if (n === 0) return 0;
  if (n === 1) return 1;

  // Exact Maximum Independent Set via bitmask backtracking (safe up to 24 shifts)
  if (n <= 24) {
    const conflictMask = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (doShiftsOverlapForSeat(candidateShiftStrings[i], candidateShiftStrings[j], shifts)) {
          conflictMask[i] |= 1 << j;
          conflictMask[j] |= 1 << i;
        }
      }
    }

    let best = 0;
    const dfs = (idx: number, chosenMask: number, chosenCount: number) => {
      if (chosenCount + (n - idx) <= best) return;
      if (idx === n) {
        if (chosenCount > best) best = chosenCount;
        return;
      }
      if ((conflictMask[idx] & chosenMask) === 0) {
        dfs(idx + 1, chosenMask | (1 << idx), chosenCount + 1);
      }
      dfs(idx + 1, chosenMask, chosenCount);
    };

    dfs(0, 0, 0);
    return Math.max(1, best);
  }

  // Greedy fallback for unusually large shift catalogs (>24)
  const chosen: string[] = [];
  for (const cand of candidateShiftStrings) {
    if (!chosen.some((existing) => doShiftsOverlapForSeat(existing, cand, shifts))) {
      chosen.push(cand);
    }
  }
  return Math.max(1, chosen.length);
}

export interface DeskOccupancyInfo {
  seatLabel: string;
  students: Student[];
  openSlots: number;
  usedSlots: number;
  maxSlots: number;
  openShiftNames: string[];
  isEmpty: boolean;
  isPartial: boolean;
  isFull: boolean;
}

export interface LibrarySeatOccupancySummary {
  totalSeats: number;
  maxSlotsPerDesk: number;
  isMultiShiftEnabled: boolean;
  totalShiftCapacity: number;
  usedShiftSlots: number;
  availableSeatSlots: number;
  occupancyPercent: number;
  emptyDesks: number;
  partiallyOccupiedDesks: number;
  fullyOccupiedDesks: number;
  occupiedPhysicalDesks: number;
  desksWithOpenSlots: number;
  highestOccupiedSeatNumber: number;
  deskInfoMap: Record<string, DeskOccupancyInfo>;
}

export function calculateLibrarySeatOccupancy(params: {
  totalSeats: number;
  shifts: Shift[];
  students: Student[];
}): LibrarySeatOccupancySummary {
  const safeTotalSeats = Math.max(0, Math.floor(Number(params.totalSeats) || 0));
  const allShifts = params.shifts || [];
  const activeShiftDefs = allShifts.filter((s) => s.is_active !== false);
  const shiftEntries = activeShiftDefs.map((s) => ({
    name: s.name,
    fullString: `${s.name} (${s.timing})`.trim(),
  }));
  const shiftStrings = shiftEntries.map((s) => s.fullString);

  const maxSlotsPerDesk =
    shiftStrings.length > 0
      ? Math.max(1, computeMaxNonOverlappingShiftCount(shiftStrings, allShifts))
      : 1;

  const activeStudents = (params.students || []).filter((s) => !isStudentExited(s));
  const studentsBySeat = new Map<string, Student[]>();
  let highestOccupiedSeatNumber = 0;

  for (const st of activeStudents) {
    const cleanSeat = normalizeSeatLabel(st.seat_number);
    if (!cleanSeat) continue;
    const list = studentsBySeat.get(cleanSeat);
    if (list) {
      list.push(st);
    } else {
      studentsBySeat.set(cleanSeat, [st]);
    }
    const numMatch = cleanSeat.match(/^A-(\d+)$/);
    if (numMatch) {
      const n = parseInt(numMatch[1], 10);
      if (Number.isFinite(n) && n > highestOccupiedSeatNumber) {
        highestOccupiedSeatNumber = n;
      }
    }
  }

  let totalShiftCapacity = 0;
  let usedShiftSlots = 0;
  let availableSeatSlots = 0;
  let emptyDesks = 0;
  let partiallyOccupiedDesks = 0;
  let fullyOccupiedDesks = 0;
  const deskInfoMap: Record<string, DeskOccupancyInfo> = {};

  for (let i = 1; i <= safeTotalSeats; i++) {
    const seatLabel = `A-${i}`;
    const deskStudents = studentsBySeat.get(seatLabel) || [];
    let openSlots = maxSlotsPerDesk;
    let openShiftNames: string[] = shiftEntries.map((s) => s.name);

    if (deskStudents.length === 0) {
      openSlots = maxSlotsPerDesk;
    } else if (deskStudents.some((st) => isFullDayShiftString(st.shift, allShifts))) {
      openSlots = 0;
      openShiftNames = [];
    } else if (shiftStrings.length > 0) {
      const openEntries = shiftEntries.filter(
        (entry) =>
          !deskStudents.some((st) => doShiftsOverlapForSeat(entry.fullString, st.shift, allShifts))
      );
      openShiftNames = openEntries.map((e) => e.name);
      const rawOpen = computeMaxNonOverlappingShiftCount(
        openEntries.map((e) => e.fullString),
        allShifts
      );
      if (rawOpen === maxSlotsPerDesk) {
        openSlots = Math.max(0, maxSlotsPerDesk - deskStudents.length);
      } else {
        openSlots = Math.min(maxSlotsPerDesk, Math.max(0, rawOpen));
      }
    } else {
      openSlots = 0;
      openShiftNames = [];
    }

    const usedSlots = Math.max(0, maxSlotsPerDesk - openSlots);
    const isEmpty = deskStudents.length === 0;
    const isFull = openSlots === 0;
    const isPartial = deskStudents.length > 0 && openSlots > 0;

    totalShiftCapacity += maxSlotsPerDesk;
    usedShiftSlots += usedSlots;
    availableSeatSlots += openSlots;

    if (isEmpty) {
      emptyDesks++;
    } else if (isFull) {
      fullyOccupiedDesks++;
    } else {
      partiallyOccupiedDesks++;
    }

    deskInfoMap[seatLabel] = {
      seatLabel,
      students: deskStudents,
      openSlots,
      usedSlots,
      maxSlots: maxSlotsPerDesk,
      openShiftNames,
      isEmpty,
      isPartial,
      isFull,
    };
  }

  const occupancyPercent =
    totalShiftCapacity > 0
      ? Math.min(100, Math.round((usedShiftSlots / totalShiftCapacity) * 100))
      : 0;

  return {
    totalSeats: safeTotalSeats,
    maxSlotsPerDesk,
    isMultiShiftEnabled: maxSlotsPerDesk > 1,
    totalShiftCapacity,
    usedShiftSlots,
    availableSeatSlots,
    occupancyPercent,
    emptyDesks,
    partiallyOccupiedDesks,
    fullyOccupiedDesks,
    occupiedPhysicalDesks: fullyOccupiedDesks + partiallyOccupiedDesks,
    desksWithOpenSlots: emptyDesks + partiallyOccupiedDesks,
    highestOccupiedSeatNumber,
    deskInfoMap,
  };
}
