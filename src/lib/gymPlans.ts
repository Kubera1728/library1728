/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GymPlan, GymPlanCategory, Student } from '../types/database';

export interface GymDurationPreset {
  label: string;
  days: number;
}

export const GYM_DURATION_PRESETS: GymDurationPreset[] = [
  { label: '1 Day', days: 1 },
  { label: '15 Days', days: 15 },
  { label: '1 Month', days: 30 },
  { label: '3 Months', days: 90 },
  { label: '6 Months', days: 180 },
  { label: '12 Months', days: 365 },
];

export type GymPlanTemplateDraft = Omit<
  GymPlan,
  'id' | 'venue_id' | 'created_at' | 'updated_at'
>;

export const STARTER_GYM_PLAN_TEMPLATES: GymPlanTemplateDraft[] = [
  {
    name: '1 Month General',
    category: 'General Access',
    duration_days: 30,
    bonus_days: 0,
    total_sessions: null,
    registration_fee: 500,
    registration_new_only: true,
    plan_fee: 1000,
    addon_fee: 0,
    is_active: true,
  },
  {
    name: '3 Months General',
    category: 'General Access',
    duration_days: 90,
    bonus_days: 10,
    total_sessions: null,
    registration_fee: 500,
    registration_new_only: true,
    plan_fee: 2700,
    addon_fee: 0,
    is_active: true,
  },
  {
    name: 'Personal Training (12 Sessions)',
    category: 'Personal Training (PT)',
    duration_days: 30,
    bonus_days: 0,
    total_sessions: 12,
    registration_fee: 500,
    registration_new_only: true,
    plan_fee: 1000,
    addon_fee: 3500,
    is_active: true,
  },
  {
    name: 'Combo (3 Mo General + PT)',
    category: 'Combo (General + PT)',
    duration_days: 90,
    bonus_days: 15,
    total_sessions: 24,
    registration_fee: 500,
    registration_new_only: true,
    plan_fee: 2500,
    addon_fee: 6000,
    is_active: true,
  },
];

export function supportsSessionsCategory(category: GymPlanCategory | string): boolean {
  return category === 'Personal Training (PT)' || category === 'Combo (General + PT)';
}

export interface ComputedGymPlanTotals {
  registrationFee: number;
  planFee: number;
  addonFee: number;
  totalBeforeDiscount: number;
  durationDays: number;
  bonusDays: number;
  totalDays: number;
}

export function computeGymPlanTotals(
  plan: Pick<
    GymPlan,
    | 'registration_fee'
    | 'registration_new_only'
    | 'plan_fee'
    | 'addon_fee'
    | 'duration_days'
    | 'bonus_days'
  >,
  isRenewal: boolean
): ComputedGymPlanTotals {
  const rawReg = Math.max(0, Math.round(Number(plan.registration_fee) || 0));
  const registrationFee = isRenewal && plan.registration_new_only ? 0 : rawReg;
  const planFee = Math.max(0, Math.round(Number(plan.plan_fee) || 0));
  const addonFee = Math.max(0, Math.round(Number(plan.addon_fee) || 0));
  const durationDays = Math.max(1, Math.round(Number(plan.duration_days) || 30));
  const bonusDays = Math.max(0, Math.round(Number(plan.bonus_days) || 0));

  return {
    registrationFee,
    planFee,
    addonFee,
    totalBeforeDiscount: registrationFee + planFee + addonFee,
    durationDays,
    bonusDays,
    totalDays: durationDays + bonusDays,
  };
}

export function addDaysToIsoDate(dateIso: string, days: number): string {
  const match = String(dateIso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const base = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();
  base.setDate(base.getDate() + Math.max(0, Math.round(days)));
  return [
    base.getFullYear(),
    String(base.getMonth() + 1).padStart(2, '0'),
    String(base.getDate()).padStart(2, '0'),
  ].join('-');
}

export function getLocalTodayIsoDate(): string {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

export function computeGymExpiryDate(
  startDateIso: string,
  durationDays: number,
  bonusDays = 0
): string {
  const totalDays = Math.max(1, Math.round(durationDays)) + Math.max(0, Math.round(bonusDays));
  return addDaysToIsoDate(startDateIso || getLocalTodayIsoDate(), totalDays);
}

export function computeGymRenewalDatesFromPlan(
  student: Pick<Student, 'subscription_start' | 'subscription_end'>,
  durationDays: number,
  bonusDays = 0,
  customStartStr?: string
): { nextStartStr: string; nextEndStr: string } {
  const todayStr = getLocalTodayIsoDate();
  const currentEnd = student.subscription_end || todayStr;
  const isStillActiveOrToday = currentEnd >= todayStr;
  const baseStr =
    customStartStr && !isStillActiveOrToday
      ? customStartStr
      : isStillActiveOrToday
      ? currentEnd
      : todayStr;
  const nextEndStr = computeGymExpiryDate(baseStr, durationDays, bonusDays);
  const nextStartStr =
    customStartStr || (isStillActiveOrToday ? student.subscription_start || todayStr : todayStr);
  return { nextStartStr, nextEndStr };
}

export function formatGymDurationLabel(durationDays: number, bonusDays = 0): string {
  const d = Math.max(1, Math.round(Number(durationDays) || 30));
  const b = Math.max(0, Math.round(Number(bonusDays) || 0));

  let base = `${d} ${d === 1 ? 'Day' : 'Days'}`;
  if (d === 365 || d === 360) base = '12 Months';
  else if (d === 180) base = '6 Months';
  else if (d === 90) base = '3 Months';
  else if (d === 30) base = '1 Month';
  else if (d % 30 === 0 && d > 30) base = `${d / 30} Months`;

  return b > 0 ? `${base} + ${b} Free ${b === 1 ? 'Day' : 'Days'}` : base;
}

export function formatGymPlanSummaryLabel(plan: GymPlan): string {
  return `${plan.name} (${formatGymDurationLabel(plan.duration_days, plan.bonus_days)})`;
}

export function buildGymPlanId(venueId: string): string {
  const cleanVenue = (venueId || 'gym').replace(/[^a-zA-Z0-9]/g, '').slice(-6) || 'gym';
  const rand = Math.random().toString(36).slice(2, 8);
  return `gplan_${cleanVenue}_${rand}`;
}
