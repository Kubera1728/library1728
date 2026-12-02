/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Shift } from '../types/database';

export const APP_TIME_ZONE = 'Asia/Kolkata';
export const CHECK_IN_EARLY_GRACE_MINUTES = 15;
export const CHECK_OUT_LATE_GRACE_MINUTES = 10;

export interface ShiftTimingValidation {
  valid: boolean;
  reason: string;
  shiftWindow: string;
  errorTitle?: string;
}

export interface ParsedShiftWindow {
  startMin: number;
  endMin: number;
  is24Hour: boolean;
  isOvernight: boolean;
  displayWindow: string;
}

interface ExtractedTimeToken {
  hour: number;
  min: number;
  meridiem: string;
}

export function getIstDateTimeParts(date: Date = new Date()): {
  dateKey: string;
  minutesOfDay: number;
  hour24: number;
  minute: number;
} {
  try {
    const dtf = new Intl.DateTimeFormat('en-CA', {
      timeZone: APP_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = dtf.formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value || '';
    const year = get('year');
    const month = get('month');
    const day = get('day');
    let hour24 = parseInt(get('hour'), 10);
    if (!Number.isFinite(hour24)) hour24 = 0;
    if (hour24 === 24) hour24 = 0;
    const minute = parseInt(get('minute'), 10) || 0;
    if (year && month && day) {
      return {
        dateKey: `${year}-${month}-${day}`,
        minutesOfDay: hour24 * 60 + minute,
        hour24,
        minute,
      };
    }
  } catch {
    // Fallback to deterministic UTC+05:30 offset if Intl timezone data is unavailable
  }

  const istDate = new Date(date.getTime() + 330 * 60 * 1000);
  const y = istDate.getUTCFullYear();
  const m = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(istDate.getUTCDate()).padStart(2, '0');
  const hour24 = istDate.getUTCHours();
  const minute = istDate.getUTCMinutes();
  return {
    dateKey: `${y}-${m}-${d}`,
    minutesOfDay: hour24 * 60 + minute,
    hour24,
    minute,
  };
}

export function getShiftLocalDateKey(date: Date = new Date()): string {
  return getIstDateTimeParts(date).dateKey;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

/**
 * Formats shift cutoff clock time cleanly without leading zero on hour (e.g., "7:00 PM").
 */
export function formatShiftCutoffTime(totalMinutes: number): string {
  const norm = ((totalMinutes % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function normalizeTimePunctuation(str: string): string {
  return (str || '')
    .replace(/[\u2012-\u2015\u2212]/g, '-')
    .replace(/\b([ap])\s*\.\s*m\.?\b/gi, (_, ap: string) => `${ap.toUpperCase()}M`);
}

function extractShiftTimeTokens(str: string): ExtractedTimeToken[] {
  const normalized = normalizeTimePunctuation(str);
  const regex = /(?:\b(\d{1,2})[:.](\d{2})\s*(AM|PM)?\b|\b(\d{1,2})\s*(AM|PM)\b)/gi;
  const tokens: ExtractedTimeToken[] = [];
  for (const m of normalized.matchAll(regex)) {
    if (m[1] !== undefined) {
      tokens.push({
        hour: parseInt(m[1], 10),
        min: parseInt(m[2], 10),
        meridiem: (m[3] || '').toUpperCase(),
      });
    } else if (m[4] !== undefined) {
      tokens.push({
        hour: parseInt(m[4], 10),
        min: 0,
        meridiem: (m[5] || '').toUpperCase(),
      });
    }
  }

  // Handle compact ranges like "7 - 1 PM" where start hour omits AM/PM and ":00"
  if (tokens.length < 2) {
    const compactMatch = normalized.match(
      /\b(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*(?:-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/i
    );
    if (compactMatch) {
      return [
        {
          hour: parseInt(compactMatch[1], 10),
          min: compactMatch[2] ? parseInt(compactMatch[2], 10) : 0,
          meridiem: (compactMatch[3] || '').toUpperCase(),
        },
        {
          hour: parseInt(compactMatch[4], 10),
          min: compactMatch[5] ? parseInt(compactMatch[5], 10) : 0,
          meridiem: (compactMatch[6] || '').toUpperCase(),
        },
      ];
    }
  }

  return tokens;
}

function normalizeShiftCoreLabel(str: string): string {
  return (str || '')
    .split('(')[0]
    .toLowerCase()
    .replace(/\b(shift|batch|slot|hours|hour|access)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves a student's stored shift string against the library's configured Shift schedules
 * (so shifts stored only by name like "Day Shift" or "Full Day" pick up custom timings).
 */
export function resolveEffectiveShiftString(shiftStr: string, shifts?: Shift[]): string {
  const cleanShift = (shiftStr || '').trim();
  const explicitTokens = extractShiftTimeTokens(cleanShift);
  if (explicitTokens.length >= 2 || !shifts || shifts.length === 0) {
    return cleanShift;
  }

  const lowerShift = cleanShift.toLowerCase();
  const coreShift = normalizeShiftCoreLabel(cleanShift);
  const candidates = [
    ...shifts.filter((s) => s.is_active !== false),
    ...shifts.filter((s) => s.is_active === false),
  ];

  const matched = candidates.find((sh) => {
    const shFull = `${sh.name} (${sh.timing})`.trim().toLowerCase();
    const shName = (sh.name || '').trim().toLowerCase();
    const shCore = normalizeShiftCoreLabel(sh.name);
    if (lowerShift === shFull || lowerShift === shName) return true;
    if (
      coreShift &&
      shCore &&
      (coreShift === shCore || coreShift.includes(shCore) || shCore.includes(coreShift))
    ) {
      return true;
    }
    return false;
  });

  if (matched && matched.timing) {
    const timingTokens = extractShiftTimeTokens(matched.timing);
    if (timingTokens.length >= 2) {
      return `${matched.name} (${matched.timing})`;
    }
  }

  return cleanShift;
}

/**
 * Parses any shift string ("Morning Shift (07:00 AM - 01:00 PM)", "Full Day (07:00 AM - 07:00 PM)",
 * "7 AM to 1 PM", "07:00 - 13:00", "Full Day (24 Hours)", etc.) into a normalized start/end minute window.
 */
export function parseShiftTimeWindow(
  shiftStr: string,
  shifts?: Shift[]
): ParsedShiftWindow | null {
  const effectiveShift = resolveEffectiveShiftString(shiftStr, shifts);
  const lower = effectiveShift.toLowerCase();
  const tokens = extractShiftTimeTokens(effectiveShift);

  // 1. Prefer explicit start/end clock times whenever present (even on "Full Day" or "24" labels)
  if (tokens.length >= 2) {
    const toMinutes = (tok: ExtractedTimeToken, inferredMeridiem?: string): number => {
      let hour = tok.hour;
      const min = Math.min(59, Math.max(0, tok.min));
      const meridiem = tok.meridiem || inferredMeridiem || '';
      if (meridiem === 'PM' && hour < 12) hour += 12;
      if (meridiem === 'AM' && hour === 12) hour = 0;
      return Math.max(0, Math.min(1440, hour * 60 + min));
    };

    const startTok = tokens[0];
    const endTok = tokens[1];

    let inferredStartMeridiem = startTok.meridiem;
    let inferredEndMeridiem = endTok.meridiem;

    // Infer start AM/PM cleanly if omitted (e.g. "1 - 7 PM" => PM, "7 - 1 PM" => AM)
    if (!inferredStartMeridiem && inferredEndMeridiem === 'PM' && startTok.hour >= 1 && startTok.hour <= 11) {
      if (startTok.hour < endTok.hour && startTok.hour <= 6 && !lower.includes('morning')) {
        inferredStartMeridiem = 'PM';
      } else {
        inferredStartMeridiem = 'AM';
      }
    }
    // Infer end PM cleanly if omitted on daytime ranges like "07:00 - 01:00"
    if (
      !inferredStartMeridiem &&
      !inferredEndMeridiem &&
      endTok.hour < startTok.hour &&
      endTok.hour >= 1 &&
      endTok.hour <= 11 &&
      !lower.includes('night')
    ) {
      inferredEndMeridiem = 'PM';
    }

    const startMin = toMinutes(startTok, inferredStartMeridiem);
    let endMin = toMinutes(endTok, inferredEndMeridiem);

    // Handle "07:00 AM - 12:00 AM" (12:00 AM as midnight end-of-day cutoff)
    if (startMin > 0 && endMin === 0 && (inferredEndMeridiem === 'AM' || endTok.meridiem === 'AM')) {
      endMin = 1440;
    }

    if (startMin === endMin) {
      return {
        startMin,
        endMin,
        is24Hour: true,
        isOvernight: false,
        displayWindow: `${formatMinutesAsClock(startMin)} - ${formatMinutesAsClock(endMin)}`,
      };
    }

    const endDisplay = endMin === 1440 ? '12:00 AM' : formatMinutesAsClock(endMin);
    return {
      startMin,
      endMin,
      is24Hour: false,
      isOvernight: endMin < startMin,
      displayWindow: `${formatMinutesAsClock(startMin)} - ${endDisplay}`,
    };
  }

  // 2. Explicit 24-hour / 24x7 open access shifts with no fixed cutoff time
  if (
    /\b24\s*(?:hr|hrs|hour|hours|\/\s*7|x\s*7)\b/i.test(effectiveShift) ||
    lower.includes('24-hour') ||
    lower.includes('24/7') ||
    lower.includes('24x7')
  ) {
    return {
      startMin: 0,
      endMin: 1440,
      is24Hour: true,
      isOvernight: false,
      displayWindow: '24 Hours Open Access',
    };
  }

  // 3. Named fallback schedules without explicit clock times
  if (lower.includes('full day') || lower.includes('all day') || /\bday\b/i.test(lower)) {
    return {
      startMin: 7 * 60,
      endMin: 19 * 60,
      is24Hour: false,
      isOvernight: false,
      displayWindow: '07:00 AM - 07:00 PM',
    };
  }
  if (lower.includes('morning')) {
    return {
      startMin: 6 * 60,
      endMin: 14 * 60,
      is24Hour: false,
      isOvernight: false,
      displayWindow: '06:00 AM - 02:00 PM',
    };
  }
  if (lower.includes('afternoon')) {
    return {
      startMin: 12 * 60,
      endMin: 19 * 60,
      is24Hour: false,
      isOvernight: false,
      displayWindow: '12:00 PM - 07:00 PM',
    };
  }
  if (lower.includes('evening')) {
    return {
      startMin: 13 * 60,
      endMin: 22 * 60 + 30,
      is24Hour: false,
      isOvernight: false,
      displayWindow: '01:00 PM - 10:30 PM',
    };
  }
  if (lower.includes('night')) {
    return {
      startMin: 20 * 60,
      endMin: 7 * 60,
      is24Hour: false,
      isOvernight: true,
      displayWindow: '08:00 PM - 07:00 AM',
    };
  }

  return null;
}

function getCalendarDayDiff(earlierDateStr?: string, laterDateStr?: string): number | null {
  if (
    !earlierDateStr ||
    !laterDateStr ||
    !/^\d{4}-\d{2}-\d{2}$/.test(earlierDateStr) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(laterDateStr)
  ) {
    return null;
  }
  const earlierDt = new Date(`${earlierDateStr}T00:00:00`);
  const laterDt = new Date(`${laterDateStr}T00:00:00`);
  if (Number.isNaN(earlierDt.getTime()) || Number.isNaN(laterDt.getTime())) {
    return null;
  }
  return Math.round((laterDt.getTime() - earlierDt.getTime()) / 86400000);
}

/**
 * Strictly validates student Check-In and Check-Out timing against their assigned shift in IST (Asia/Kolkata):
 * - Check-In: permitted from 15 minutes before shift start up to shift end time.
 * - Check-Out: permitted up to 10 minutes after shift end time (grace buffer); blocked thereafter
 *   or on stale previous-day sessions with "Shift Expired. Your shift ended at [Time]...".
 */
export function validateStudentShiftTiming(
  shiftStr: string,
  now: Date = new Date(),
  isCheckOut: boolean = false,
  shifts?: Shift[],
  activeSessionDate?: string
): ShiftTimingValidation {
  const cleanShift = (shiftStr || '').trim();
  const parsed = parseShiftTimeWindow(cleanShift, shifts);

  if (!parsed) {
    return {
      valid: true,
      reason: 'Shift schedule verified.',
      shiftWindow: cleanShift || 'Standard Shift',
    };
  }

  if (parsed.is24Hour) {
    return {
      valid: true,
      reason: '24-hour shift active.',
      shiftWindow: parsed.displayWindow,
    };
  }

  const { minutesOfDay: nowMin, dateKey: todayStr } = getIstDateTimeParts(now);
  const endCutoffLabel = formatShiftCutoffTime(parsed.endMin);
  const shiftExpiredMessage = `Shift Expired. Your shift ended at ${endCutoffLabel}. Please contact the library admin for assistance.`;

  if (!parsed.isOvernight) {
    const allowedCheckInStart = Math.max(0, parsed.startMin - CHECK_IN_EARLY_GRACE_MINUTES);
    const allowedCheckOutEnd = parsed.endMin + CHECK_OUT_LATE_GRACE_MINUTES;

    if (isCheckOut) {
      const dayDiff = getCalendarDayDiff(activeSessionDate, todayStr);
      if (dayDiff !== null) {
        if (dayDiff > 1) {
          return {
            valid: false,
            errorTitle: 'Shift Expired',
            reason: shiftExpiredMessage,
            shiftWindow: parsed.displayWindow,
          };
        }
        if (dayDiff === 1) {
          const withinMidnightGrace =
            parsed.endMin === 1440 && nowMin <= CHECK_OUT_LATE_GRACE_MINUTES;
          if (!withinMidnightGrace) {
            return {
              valid: false,
              errorTitle: 'Shift Expired',
              reason: shiftExpiredMessage,
              shiftWindow: parsed.displayWindow,
            };
          }
          return {
            valid: true,
            reason: `Active shift (${parsed.displayWindow}) verified.`,
            shiftWindow: parsed.displayWindow,
          };
        }
      }

      if (nowMin > allowedCheckOutEnd) {
        return {
          valid: false,
          errorTitle: 'Shift Expired',
          reason: shiftExpiredMessage,
          shiftWindow: parsed.displayWindow,
        };
      }

      return {
        valid: true,
        reason: `Active shift (${parsed.displayWindow}) verified.`,
        shiftWindow: parsed.displayWindow,
      };
    }

    // Check-In validation for standard daytime/evening shifts
    if (nowMin > parsed.endMin) {
      return {
        valid: false,
        errorTitle: 'Shift Expired',
        reason: shiftExpiredMessage,
        shiftWindow: parsed.displayWindow,
      };
    }

    if (nowMin < allowedCheckInStart) {
      return {
        valid: false,
        errorTitle: 'Outside Assigned Shift Timing',
        reason: `Check-in opens 15 minutes before your shift (${parsed.displayWindow}). Current time: ${formatShiftCutoffTime(nowMin)}.`,
        shiftWindow: parsed.displayWindow,
      };
    }

    return {
      valid: true,
      reason: `Active shift (${parsed.displayWindow}) verified.`,
      shiftWindow: parsed.displayWindow,
    };
  }

  // Overnight shift (e.g., 08:00 PM - 07:00 AM)
  const allowedNightStart =
    (parsed.startMin - CHECK_IN_EARLY_GRACE_MINUTES + 1440) % 1440;
  const allowedMorningEnd = parsed.endMin + CHECK_OUT_LATE_GRACE_MINUTES;

  if (isCheckOut) {
    const dayDiff = getCalendarDayDiff(activeSessionDate, todayStr);
    if (dayDiff !== null) {
      if (dayDiff === 0) {
        const sameDayOk = nowMin >= allowedNightStart || nowMin <= allowedMorningEnd;
        if (!sameDayOk) {
          return {
            valid: false,
            errorTitle: 'Shift Expired',
            reason: shiftExpiredMessage,
            shiftWindow: parsed.displayWindow,
          };
        }
        return {
          valid: true,
          reason: `Active overnight shift (${parsed.displayWindow}) verified.`,
          shiftWindow: parsed.displayWindow,
        };
      }

      if (dayDiff === 1 && nowMin <= allowedMorningEnd) {
        return {
          valid: true,
          reason: `Active overnight shift (${parsed.displayWindow}) verified.`,
          shiftWindow: parsed.displayWindow,
        };
      }

      return {
        valid: false,
        errorTitle: 'Shift Expired',
        reason: shiftExpiredMessage,
        shiftWindow: parsed.displayWindow,
      };
    }

    const overnightCheckoutOk = nowMin >= allowedNightStart || nowMin <= allowedMorningEnd;
    if (!overnightCheckoutOk) {
      return {
        valid: false,
        errorTitle: 'Shift Expired',
        reason: shiftExpiredMessage,
        shiftWindow: parsed.displayWindow,
      };
    }

    return {
      valid: true,
      reason: `Active overnight shift (${parsed.displayWindow}) verified.`,
      shiftWindow: parsed.displayWindow,
    };
  }

  // Check-In validation for overnight shifts
  const overnightCheckInOk = nowMin >= allowedNightStart || nowMin <= parsed.endMin;
  if (!overnightCheckInOk) {
    const shortlyAfterMorningEnd = nowMin > parsed.endMin && nowMin <= parsed.endMin + 180;
    return {
      valid: false,
      errorTitle: shortlyAfterMorningEnd ? 'Shift Expired' : 'Outside Assigned Shift Timing',
      reason: shortlyAfterMorningEnd
        ? shiftExpiredMessage
        : `Check-in is only allowed during your shift (${parsed.displayWindow}, 15m early grace). Current time: ${formatShiftCutoffTime(nowMin)}.`,
      shiftWindow: parsed.displayWindow,
    };
  }

  return {
    valid: true,
    reason: `Active overnight shift (${parsed.displayWindow}) verified.`,
    shiftWindow: parsed.displayWindow,
  };
}
