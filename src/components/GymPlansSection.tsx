/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  Dumbbell,
  Gift,
  IndianRupee,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  GYM_PLAN_CATEGORIES,
  GymPlan,
  GymPlanCategory,
  Student,
} from '../types/database';
import {
  GYM_DURATION_PRESETS,
  GymPlanTemplateDraft,
  STARTER_GYM_PLAN_TEMPLATES,
  buildGymPlanId,
  computeGymPlanTotals,
  formatGymDurationLabel,
  supportsSessionsCategory,
} from '../lib/gymPlans';
import { dataService } from '../lib/supabase';
import { playSound } from '../lib/utils';

interface GymPlansSectionProps {
  venueId: string;
  plans: GymPlan[];
  activeMembers: Student[];
  onPlansChanged: (nextPlans: GymPlan[]) => void;
}

interface PlanFormState {
  name: string;
  category: GymPlanCategory;
  duration_days: number;
  bonus_days: number;
  total_sessions: string;
  registration_fee: number;
  registration_new_only: boolean;
  plan_fee: number;
  addon_fee: number;
}

const DEFAULT_PLAN_FORM: PlanFormState = {
  name: '',
  category: 'General Access',
  duration_days: 30,
  bonus_days: 0,
  total_sessions: '',
  registration_fee: 500,
  registration_new_only: true,
  plan_fee: 1000,
  addon_fee: 0,
};

function getCategoryStyle(category: GymPlanCategory): string {
  switch (category) {
    case 'Personal Training (PT)':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    case 'Combo (General + PT)':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Strength Only':
      return 'bg-slate-100 text-slate-800 border-slate-300';
    case 'Cardio Only':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    default:
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
}

export const GymPlansSection: React.FC<GymPlansSectionProps> = ({
  venueId,
  plans,
  activeMembers,
  onPlansChanged,
}) => {
  const [showBuilderModal, setShowBuilderModal] = useState(false);
  const [editingPlan, setEditingPlan] = useState<GymPlan | null>(null);
  const [form, setForm] = useState<PlanFormState>(DEFAULT_PLAN_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seedingTemplates, setSeedingTemplates] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const showSessionsField = supportsSessionsCategory(form.category);

  const liveNewTotals = useMemo(
    () =>
      computeGymPlanTotals(
        {
          registration_fee: form.registration_fee,
          registration_new_only: form.registration_new_only,
          plan_fee: form.plan_fee,
          addon_fee: form.addon_fee,
          duration_days: form.duration_days,
          bonus_days: form.bonus_days,
        },
        false
      ),
    [form]
  );

  const liveRenewalTotals = useMemo(
    () =>
      computeGymPlanTotals(
        {
          registration_fee: form.registration_fee,
          registration_new_only: form.registration_new_only,
          plan_fee: form.plan_fee,
          addon_fee: form.addon_fee,
          duration_days: form.duration_days,
          bonus_days: form.bonus_days,
        },
        true
      ),
    [form]
  );

  const openCreateModal = (template?: GymPlanTemplateDraft) => {
    playSound('pop');
    setEditingPlan(null);
    setFormError(null);
    if (template) {
      setForm({
        name: template.name,
        category: template.category,
        duration_days: template.duration_days,
        bonus_days: template.bonus_days,
        total_sessions: template.total_sessions ? String(template.total_sessions) : '',
        registration_fee: template.registration_fee,
        registration_new_only: template.registration_new_only,
        plan_fee: template.plan_fee,
        addon_fee: template.addon_fee,
      });
    } else {
      setForm(DEFAULT_PLAN_FORM);
    }
    setShowBuilderModal(true);
  };

  const openEditModal = (plan: GymPlan) => {
    playSound('pop');
    setEditingPlan(plan);
    setFormError(null);
    setForm({
      name: plan.name,
      category: plan.category,
      duration_days: plan.duration_days,
      bonus_days: plan.bonus_days,
      total_sessions:
        plan.total_sessions !== null && plan.total_sessions !== undefined
          ? String(plan.total_sessions)
          : '',
      registration_fee: plan.registration_fee,
      registration_new_only: plan.registration_new_only !== false,
      plan_fee: plan.plan_fee,
      addon_fee: plan.addon_fee,
    });
    setShowBuilderModal(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanName = form.name.trim();
    if (!cleanName) {
      setFormError('Please enter a plan name.');
      return;
    }
    const cleanDuration = Math.max(0, Math.round(Number(form.duration_days) || 0));
    if (cleanDuration < 1) {
      setFormError('Duration must be at least 1 day.');
      return;
    }

    const cleanSessions =
      showSessionsField && form.total_sessions.trim() !== ''
        ? Math.max(0, Math.round(Number(form.total_sessions) || 0))
        : null;

    setSaving(true);
    try {
      const payload: GymPlan = {
        id: editingPlan?.id || buildGymPlanId(venueId),
        venue_id: venueId,
        name: cleanName,
        category: form.category,
        duration_days: cleanDuration,
        bonus_days: Math.max(0, Math.round(Number(form.bonus_days) || 0)),
        total_sessions: cleanSessions,
        registration_fee: Math.max(0, Math.round(Number(form.registration_fee) || 0)),
        registration_new_only: form.registration_new_only,
        plan_fee: Math.max(0, Math.round(Number(form.plan_fee) || 0)),
        addon_fee: Math.max(0, Math.round(Number(form.addon_fee) || 0)),
        is_active: true,
        created_at: editingPlan?.created_at,
      };

      if (editingPlan) {
        const updated = await dataService.updateGymPlan(payload);
        onPlansChanged(plans.map((p) => (p.id === updated.id ? updated : p)));
      } else {
        const created = await dataService.createGymPlan(payload);
        onPlansChanged([...plans, created]);
      }

      playSound('success');
      setShowBuilderModal(false);
    } catch (err: any) {
      setFormError(err?.message || 'Could not save gym plan. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedStarterTemplates = async () => {
    if (seedingTemplates) return;
    setSeedingTemplates(true);
    playSound('pop');
    try {
      const createdList: GymPlan[] = [];
      for (const tpl of STARTER_GYM_PLAN_TEMPLATES) {
        const created = await dataService.createGymPlan({
          ...tpl,
          id: buildGymPlanId(venueId),
          venue_id: venueId,
        });
        createdList.push(created);
      }
      onPlansChanged([...plans, ...createdList]);
      playSound('success');
    } catch (err: any) {
      setFormError(err?.message || 'Could not add starter plans.');
    } finally {
      setSeedingTemplates(false);
    }
  };

  const handleDeletePlan = async (plan: GymPlan) => {
    if (deletingId) return;
    setDeletingId(plan.id);
    playSound('pop');
    try {
      await dataService.deleteGymPlan(plan.id, venueId);
      onPlansChanged(plans.filter((p) => p.id !== plan.id));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3">
      {/* Header Toolbar */}
      <div className="bg-white p-3 sm:p-4 duo-card flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="min-w-0">
          <h2 className="font-display text-base sm:text-lg font-black text-[#3c3c3c] truncate flex items-center gap-2">
            <Dumbbell className="w-4 h-4 text-[#a855f7] shrink-0" />
            <span>Gym Plans ({plans.length})</span>
          </h2>
          <p className="text-[11px] font-semibold text-slate-500 truncate">
            Build custom memberships with new vs. renewal pricing and bonus days
          </p>
        </div>

        <button
          type="button"
          onClick={() => openCreateModal()}
          className="px-4 py-2.5 rounded-xl text-xs font-black duo-btn-purple flex items-center gap-1.5 cursor-pointer shrink-0 min-h-[42px]"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>Make Your Own Plan</span>
        </button>
      </div>

      {/* Saved Plans OR Editable Starter Templates */}
      <div className="flex-1 min-h-0 overflow-y-auto pr-0.5 space-y-3 pb-2">
        {plans.length === 0 ? (
          <div className="space-y-3">
            <div className="bg-gradient-to-br from-purple-50 to-white border-2 border-purple-200 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wide text-purple-700">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Quick Starter Templates</span>
                </div>
                <p className="text-xs font-semibold text-slate-600">
                  Add all 4 starter templates in one tap, or customize any template below to fit your gym.
                </p>
              </div>
              <button
                type="button"
                disabled={seedingTemplates}
                onClick={() => void handleSeedStarterTemplates()}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
              >
                {seedingTemplates ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>Add Starter Templates</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {STARTER_GYM_PLAN_TEMPLATES.map((tpl) => {
                const newTot = computeGymPlanTotals(tpl, false);
                const renewTot = computeGymPlanTotals(tpl, true);
                return (
                  <div
                    key={tpl.name}
                    className="bg-white duo-card p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-black uppercase tracking-wide ${getCategoryStyle(
                              tpl.category
                            )}`}
                          >
                            {tpl.category}
                          </span>
                          <h3 className="font-display text-sm sm:text-base font-black text-[#3c3c3c] mt-1 truncate">
                            {tpl.name}
                          </h3>
                        </div>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 shrink-0">
                          Template
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {formatGymDurationLabel(tpl.duration_days, tpl.bonus_days)}
                        </span>
                        {tpl.total_sessions ? (
                          <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-black">
                            {tpl.total_sessions} Sessions
                          </span>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200/80">
                          <span className="text-[9.5px] font-black uppercase text-emerald-700 block">
                            New Member
                          </span>
                          <span className="font-mono text-sm font-black text-emerald-900 tabular-nums">
                            ₹{newTot.totalBeforeDiscount.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="p-2 rounded-xl bg-sky-50 border border-sky-200/80">
                          <span className="text-[9.5px] font-black uppercase text-sky-700 block">
                            Renewal
                          </span>
                          <span className="font-mono text-sm font-black text-sky-900 tabular-nums">
                            ₹{renewTot.totalBeforeDiscount.toLocaleString('en-IN')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openCreateModal(tpl)}
                      className="w-full py-2 px-3 rounded-xl duo-btn-white text-xs font-black text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#a855f7]" />
                      <span>Use &amp; Customize</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {plans.map((plan) => {
              const newTot = computeGymPlanTotals(plan, false);
              const renewTot = computeGymPlanTotals(plan, true);
              const enrolledCount = activeMembers.filter((m) =>
                m.shift.toLowerCase().includes(plan.name.toLowerCase())
              ).length;

              return (
                <div
                  key={plan.id}
                  className="bg-white duo-card p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-black uppercase tracking-wide ${getCategoryStyle(
                            plan.category
                          )}`}
                        >
                          {plan.category}
                        </span>
                        <h3 className="font-display text-base font-black text-[#3c3c3c] mt-1 truncate">
                          {plan.name}
                        </h3>
                      </div>

                      <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-[11px] font-black text-slate-700 shrink-0 tabular-nums">
                        <Users className="w-3 h-3 text-slate-500" />
                        <span>{enrolledCount}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {formatGymDurationLabel(plan.duration_days, plan.bonus_days)}
                      </span>
                      {plan.bonus_days > 0 && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-black">
                          <Gift className="w-3 h-3" />+{plan.bonus_days}d Free
                        </span>
                      )}
                      {plan.total_sessions ? (
                        <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 text-[10px] font-black">
                          {plan.total_sessions} Sessions
                        </span>
                      ) : null}
                    </div>

                    {/* New vs Renewal Totals */}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200/80">
                        <span className="text-[9.5px] font-black uppercase text-emerald-700 block">
                          New Member Total
                        </span>
                        <span className="font-mono text-sm sm:text-base font-black text-emerald-900 tabular-nums">
                          ₹{newTot.totalBeforeDiscount.toLocaleString('en-IN')}
                        </span>
                      </div>
                      <div className="p-2 rounded-xl bg-sky-50 border border-sky-200/80">
                        <span className="text-[9.5px] font-black uppercase text-sky-700 block">
                          Renewal Total
                        </span>
                        <span className="font-mono text-sm sm:text-base font-black text-sky-900 tabular-nums">
                          ₹{renewTot.totalBeforeDiscount.toLocaleString('en-IN')}
                        </span>
                      </div>
                    </div>

                    {/* Mini Fee Breakdown */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] font-semibold text-slate-500 tabular-nums border-t border-slate-100 pt-2">
                      <span>
                        Reg: ₹{plan.registration_fee.toLocaleString('en-IN')}
                        {plan.registration_new_only ? ' (New only)' : ''}
                      </span>
                      <span>Plan: ₹{plan.plan_fee.toLocaleString('en-IN')}</span>
                      {plan.addon_fee > 0 && (
                        <span>PT/Add-on: ₹{plan.addon_fee.toLocaleString('en-IN')}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(plan)}
                      className="flex-1 py-2 px-3 rounded-xl duo-btn-white text-xs font-black text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer min-h-[38px]"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#1cb0f6]" />
                      <span>Edit Plan</span>
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === plan.id}
                      onClick={() => void handleDeletePlan(plan)}
                      className="py-2 px-3 rounded-xl duo-btn-white text-xs font-black text-red-600 flex items-center justify-center cursor-pointer min-h-[38px] disabled:opacity-50"
                      aria-label={`Delete ${plan.name}`}
                    >
                      {deletingId === plan.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Make Your Own Plan Builder Modal */}
      {showBuilderModal && (
        <div
          className="fixed inset-0 z-[75] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
          onClick={() => setShowBuilderModal(false)}
        >
          <div
            className="bg-white border-3 border-[#e5e5e5] rounded-3xl max-w-lg w-full duo-card shadow-2xl overflow-hidden flex flex-col max-h-[94dvh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#a855f7] text-white flex items-center justify-center shrink-0">
                  <Dumbbell className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-black text-[#3c3c3c] truncate">
                    {editingPlan ? 'Edit Gym Plan' : 'Make Your Own Plan'}
                  </h3>
                  <p className="text-[11px] font-bold text-slate-500 truncate">
                    Custom validity, bonus days &amp; pricing breakdown
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBuilderModal(false)}
                className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Close plan builder"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSavePlan(e)}
              className="overflow-y-auto px-4 py-3 space-y-3 flex-1 text-slate-800"
            >
              {formError && (
                <div className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Plan Name */}
              <div>
                <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                  Plan Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Monthly General, 3-Month Transformation, Annual Pro + PT"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-bold"
                />
              </div>

              {/* Plan Category */}
              <div>
                <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                  Plan Category / Type
                </label>
                <select
                  value={form.category}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      category: e.target.value as GymPlanCategory,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-bold"
                >
                  {GYM_PLAN_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              {/* Duration Quick Buttons + Custom Days */}
              <div className="space-y-1.5">
                <label className="block text-[10px] font-black uppercase text-slate-500">
                  Duration / Validity *
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {GYM_DURATION_PRESETS.map((preset) => {
                    const active = form.duration_days === preset.days;
                    return (
                      <button
                        key={preset.days}
                        type="button"
                        onClick={() => {
                          playSound('pop');
                          setForm((prev) => ({ ...prev, duration_days: preset.days }));
                        }}
                        className={`py-2 px-1 rounded-xl text-[11px] font-black border-2 cursor-pointer transition-all whitespace-nowrap ${
                          active
                            ? 'bg-[#a855f7] border-[#9333ea] text-white'
                            : 'bg-white border-[#e5e5e5] text-slate-700 hover:border-[#a855f7]/60'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="block text-[10px] font-black uppercase text-slate-500 mb-0.5">
                      Custom Days *
                    </label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={form.duration_days}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          duration_days: Math.max(1, parseInt(e.target.value, 10) || 1),
                        }))
                      }
                      className="w-full px-3 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-black tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase text-slate-500 mb-0.5">
                      Extra Free / Bonus Days
                    </label>
                    <input
                      type="number"
                      min="0"
                      placeholder="0"
                      value={form.bonus_days}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          bonus_days: Math.max(0, parseInt(e.target.value, 10) || 0),
                        }))
                      }
                      className="w-full px-3 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-black tabular-nums"
                    />
                  </div>
                </div>
              </div>

              {/* Optional Total Sessions (PT / Combo only) */}
              {showSessionsField && (
                <div>
                  <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                    Total Sessions (Optional)
                  </label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 12, 24, 36"
                    value={form.total_sessions}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, total_sessions: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-black tabular-nums"
                  />
                </div>
              )}

              {/* Pricing Breakdown */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-black uppercase tracking-wide text-slate-600">
                    Pricing Breakdown (₹)
                  </span>
                  <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                    Total Validity: {liveNewTotals.totalDays} days
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-black uppercase text-slate-500 mb-0.5">
                      Registration Fee (₹)
                    </label>
                    <div className="relative">
                      <IndianRupee className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="number"
                        min="0"
                        value={form.registration_fee}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            registration_fee: Math.max(0, parseInt(e.target.value, 10) || 0),
                          }))
                        }
                        className="w-full pl-7 pr-2 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-black tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase text-slate-500 mb-0.5">
                      Plan / Gym Fee (₹) *
                    </label>
                    <div className="relative">
                      <IndianRupee className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="number"
                        min="0"
                        required
                        value={form.plan_fee}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            plan_fee: Math.max(0, parseInt(e.target.value, 10) || 0),
                          }))
                        }
                        className="w-full pl-7 pr-2 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-black tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase text-slate-500 mb-0.5">
                      PT / Add-on (₹)
                    </label>
                    <div className="relative">
                      <IndianRupee className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="number"
                        min="0"
                        value={form.addon_fee}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            addon_fee: Math.max(0, parseInt(e.target.value, 10) || 0),
                          }))
                        }
                        className="w-full pl-7 pr-2 py-1.5 rounded-xl border-2 border-[#e5e5e5] bg-white focus:border-[#a855f7] focus:outline-hidden text-xs font-black tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Only for New Members Toggle */}
                <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer select-none">
                  <div>
                    <span className="text-xs font-black text-slate-800 block leading-tight">
                      Only for New Members
                    </span>
                    <span className="text-[10.5px] font-semibold text-slate-500">
                      Renewals skip Registration Fee automatically
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.registration_new_only}
                    onClick={() => {
                      playSound('pop');
                      setForm((prev) => ({
                        ...prev,
                        registration_new_only: !prev.registration_new_only,
                      }));
                    }}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                      form.registration_new_only ? 'bg-[#58cc02]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        form.registration_new_only ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </label>
              </div>

              {/* Live Auto-Total Preview */}
              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-2xl bg-emerald-50 border-2 border-emerald-200">
                  <span className="text-[10px] font-black uppercase text-emerald-700 block">
                    New Member Total
                  </span>
                  <span className="font-mono text-lg font-black text-emerald-900 tabular-nums">
                    ₹{liveNewTotals.totalBeforeDiscount.toLocaleString('en-IN')}
                  </span>
                  <span className="text-[10px] font-semibold text-emerald-700/80 block truncate">
                    Reg + Plan + Add-on
                  </span>
                </div>
                <div className="p-3 rounded-2xl bg-sky-50 border-2 border-sky-200">
                  <span className="text-[10px] font-black uppercase text-sky-700 block">
                    Renewal Total
                  </span>
                  <span className="font-mono text-lg font-black text-sky-900 tabular-nums">
                    ₹{liveRenewalTotals.totalBeforeDiscount.toLocaleString('en-IN')}
                  </span>
                  <span className="text-[10px] font-semibold text-sky-700/80 block truncate">
                    {form.registration_new_only ? 'Plan + Add-on' : 'Reg + Plan + Add-on'}
                  </span>
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowBuilderModal(false)}
                  className="px-4 py-2 rounded-xl duo-btn-white text-xs font-black cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl duo-btn-green text-xs font-black uppercase flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4 stroke-[3]" />
                  )}
                  <span>{editingPlan ? 'Save Plan' : 'Create Plan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
