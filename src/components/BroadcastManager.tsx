/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { Shift, Student, WhatsappLog } from '../types/database';
import { calculateDaysRemaining, isStudentExited, playSound, fireDuolingoConfetti } from '../lib/utils';
import {
  AutomationDispatchResponse,
  fetchWhatsappLogs,
  formatUtilityDate,
  normalizeIndianWhatsAppPhone,
  renderUtilityTemplatePreview,
  subscribeToWhatsappLogs,
  triggerUtilityBroadcastWhatsApp,
  UTILITY_TEMPLATE_SPECS,
} from '../lib/whatsappAutomation';

export type BroadcastAudienceType = 'all_active' | 'expiring_3_days' | 'expired';
export type UtilityBroadcastTemplate = 'eka_schedule_notice' | 'eka_timing_update';

interface BroadcastManagerProps {
  libraryId: string;
  libraryName: string;
  students: Student[];
  shifts: Shift[];
  onBackToOverview: () => void;
}

const PRESET_TIMING_SLOTS = [
  '06:00 AM - 12:00 PM',
  '07:00 AM - 01:00 PM',
  '08:00 AM - 02:00 PM',
  '01:00 PM - 07:00 PM',
  '02:00 PM - 08:00 PM',
  '06:00 AM - 10:00 PM',
  '07:00 AM - 11:00 PM',
  '24 Hours Open',
];

function getTomorrowIsoDate(): string {
  const d = new Date(Date.now() + 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const BroadcastManager: React.FC<BroadcastManagerProps> = ({
  libraryId,
  libraryName,
  students,
  shifts,
  onBackToOverview,
}) => {
  const [audience, setAudience] = useState<BroadcastAudienceType>('all_active');
  const [selectedTemplate, setSelectedTemplate] =
    useState<UtilityBroadcastTemplate>('eka_schedule_notice');
  const [closureDate, setClosureDate] = useState<string>(getTomorrowIsoDate);

  const timingOptions = useMemo(() => {
    const items: string[] = [];
    const seen = new Set<string>();
    for (const sh of shifts) {
      const label = `${sh.name}: ${sh.timing}`.trim();
      if (label && !seen.has(label.toLowerCase())) {
        seen.add(label.toLowerCase());
        items.push(label);
      }
    }
    for (const preset of PRESET_TIMING_SLOTS) {
      if (!seen.has(preset.toLowerCase())) {
        seen.add(preset.toLowerCase());
        items.push(preset);
      }
    }
    return items;
  }, [shifts]);

  const [selectedTiming, setSelectedTiming] = useState<string>(
    () => timingOptions[0] || '07:00 AM - 01:00 PM'
  );

  useEffect(() => {
    if (timingOptions.length > 0 && !timingOptions.includes(selectedTiming)) {
      setSelectedTiming(timingOptions[0]);
    }
  }, [timingOptions, selectedTiming]);

  const [sending, setSending] = useState(false);
  const [dispatchResult, setDispatchResult] = useState<AutomationDispatchResponse | null>(null);
  const [logs, setLogs] = useState<WhatsappLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [logsTableMissing, setLogsTableMissing] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  const nonExitedStudents = useMemo(
    () => students.filter((s) => !isStudentExited(s)),
    [students]
  );

  const studentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const stu of students) {
      map.set(stu.id, stu.name);
    }
    return map;
  }, [students]);

  const audienceGroups = useMemo(() => {
    const allActive: Student[] = [];
    const expiring3Days: Student[] = [];
    const expired: Student[] = [];

    for (const s of nonExitedStudents) {
      const daysLeft = calculateDaysRemaining(s.subscription_end);
      if (s.is_active && daysLeft >= 0) {
        allActive.push(s);
      }
      if (s.is_active && daysLeft >= 0 && daysLeft <= 3) {
        expiring3Days.push(s);
      }
      if (daysLeft < 0 || !s.is_active) {
        expired.push(s);
      }
    }

    return {
      all_active: allActive,
      expiring_3_days: expiring3Days,
      expired,
    };
  }, [nonExitedStudents]);

  const selectedMembers = audienceGroups[audience];
  const validPhoneMembers = useMemo(
    () => selectedMembers.filter((m) => Boolean(normalizeIndianWhatsAppPhone(m.phone))),
    [selectedMembers]
  );

  const sampleMember = validPhoneMembers[0] || selectedMembers[0] || null;
  const resolvedScheduleParam =
    selectedTemplate === 'eka_schedule_notice'
      ? formatUtilityDate(closureDate)
      : selectedTiming;

  const previewText = useMemo(
    () =>
      renderUtilityTemplatePreview(selectedTemplate, [
        sampleMember?.name?.trim() || 'Aarav Sharma',
        libraryName.trim() || 'Ekā Study Library',
        resolvedScheduleParam || '-',
      ]),
    [selectedTemplate, sampleMember, libraryName, resolvedScheduleParam]
  );

  const loadLogs = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoadingLogs(true);
      const res = await fetchWhatsappLogs(libraryId, 60);
      setLogs(res.logs);
      setLogsTableMissing(res.tableMissing);
      setLogsError(res.error || null);
      setLoadingLogs(false);
    },
    [libraryId]
  );

  useEffect(() => {
    void loadLogs(true);
    const unsubscribe = subscribeToWhatsappLogs(libraryId, () => {
      void loadLogs(false);
    });
    return () => unsubscribe();
  }, [libraryId, loadLogs]);

  const handleDispatchBroadcast = async () => {
    if (sending || validPhoneMembers.length === 0) return;
    if (selectedTemplate === 'eka_schedule_notice' && !closureDate) return;
    if (selectedTemplate === 'eka_timing_update' && !selectedTiming) return;

    playSound('pop');
    setSending(true);
    setDispatchResult(null);

    const response = await triggerUtilityBroadcastWhatsApp({
      libraryId,
      libraryName,
      templateName: selectedTemplate,
      scheduleValue:
        selectedTemplate === 'eka_schedule_notice' ? closureDate : selectedTiming,
      members: validPhoneMembers,
    });

    setDispatchResult(response);
    setSending(false);

    if (response.sentCount > 0) {
      playSound('success');
      fireDuolingoConfetti();
    }
    void loadLogs(false);
  };

  const templateSpec = UTILITY_TEMPLATE_SPECS[selectedTemplate];

  const sentLogsCount = logs.filter((l) => l.status === 'sent').length;
  const failedLogsCount = logs.filter((l) => l.status === 'failed').length;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3.5 overflow-y-auto pr-0.5 pb-4">
      {/* Top Header */}
      <div className="bg-white border-2 border-[#e5e5e5] rounded-2xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackToOverview}
            className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            title="Back to Overview"
            aria-label="Back to Overview"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-base sm:text-lg font-black text-[#18181B] truncate">
                Automated Utility Broadcasts
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[#1B4332] text-[10px] font-black uppercase tracking-wider">
                <ShieldCheck className="w-3 h-3 text-emerald-600" />
                Meta Cloud API · 100% Utility
              </span>
            </div>
            <p className="text-[11px] font-semibold text-slate-500 mt-0.5 truncate">
              Zero manual typing · Approved transactional templates dispatched directly via Supabase
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            playSound('pop');
            void loadLogs(true);
          }}
          className="px-3 py-2 rounded-xl duo-btn-white text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
          <span>Refresh Logs</span>
        </button>
      </div>

      {/* Main 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        {/* Left: Structured 3-Step Utility Broadcast Builder (Zero Text Input) */}
        <div className="xl:col-span-6 bg-white border-2 border-[#e5e5e5] rounded-2xl p-4 sm:p-5 space-y-4 shadow-2xs">
          {/* STEP 1: AUDIENCE */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#1899d6]" />
                Step 1 · Select Target Audience
              </span>
              <span className="text-[11px] font-black text-emerald-700 tabular-nums">
                {validPhoneMembers.length} reachable on WhatsApp
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'all_active' as const,
                    title: 'All Active Members',
                    count: audienceGroups.all_active.length,
                    hint: 'Valid seat plans',
                  },
                  {
                    id: 'expiring_3_days' as const,
                    title: 'Expiring in 3 Days',
                    count: audienceGroups.expiring_3_days.length,
                    hint: 'Due soon',
                  },
                  {
                    id: 'expired' as const,
                    title: 'Expired Members',
                    count: audienceGroups.expired.length,
                    hint: 'Plan lapsed',
                  },
                ]
              ).map((opt) => {
                const isSelected = audience === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      playSound('pop');
                      setAudience(opt.id);
                      setDispatchResult(null);
                    }}
                    className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/80 border-[#1B4332] shadow-2xs'
                        : 'bg-slate-50/70 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`text-xs font-black ${
                          isSelected ? 'text-[#1B4332]' : 'text-slate-700'
                        }`}
                      >
                        {opt.title}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-black tabular-nums ${
                          isSelected
                            ? 'bg-[#1B4332] text-white'
                            : 'bg-white border border-slate-200 text-slate-700'
                        }`}
                      >
                        {opt.count}
                      </span>
                    </div>
                    <div className="text-[10px] font-semibold text-slate-500 mt-1">
                      {opt.hint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* STEP 2: PRESET UTILITY NOTICE TYPE */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500">
              Step 2 · Choose Utility Notice &amp; Schedule
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  setSelectedTemplate('eka_schedule_notice');
                  setDispatchResult(null);
                }}
                className={`p-3 rounded-xl border-2 text-left flex items-start gap-2.5 cursor-pointer transition-all ${
                  selectedTemplate === 'eka_schedule_notice'
                    ? 'bg-sky-50/80 border-[#1899d6]'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-[#1cb0f6]/15 text-[#1899d6] flex items-center justify-center shrink-0">
                  <Calendar className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800">
                    Facility Closure / Holiday
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                    eka_schedule_notice
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  playSound('pop');
                  setSelectedTemplate('eka_timing_update');
                  setDispatchResult(null);
                }}
                className={`p-3 rounded-xl border-2 text-left flex items-start gap-2.5 cursor-pointer transition-all ${
                  selectedTemplate === 'eka_timing_update'
                    ? 'bg-sky-50/80 border-[#1899d6]'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-800">
                    Shift Timing Update
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                    eka_timing_update
                  </div>
                </div>
              </button>
            </div>

            {selectedTemplate === 'eka_schedule_notice' ? (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <label
                  htmlFor="utility-closure-date"
                  className="block text-[11px] font-black uppercase tracking-wider text-slate-600"
                >
                  Select Closure / Holiday Date (Variable {'{{3}}'})
                </label>
                <input
                  id="utility-closure-date"
                  type="date"
                  value={closureDate}
                  onChange={(e) => setClosureDate(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border-2 border-[#e5e5e5] focus:border-[#1B4332] focus:outline-hidden text-xs sm:text-sm font-bold text-[#18181B] bg-white tabular-nums"
                />
              </div>
            ) : (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                <label
                  htmlFor="utility-shift-timing"
                  className="block text-[11px] font-black uppercase tracking-wider text-slate-600"
                >
                  Select Updated Shift Timing (Variable {'{{3}}'})
                </label>
                <select
                  id="utility-shift-timing"
                  value={selectedTiming}
                  onChange={(e) => setSelectedTiming(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border-2 border-[#e5e5e5] focus:border-[#1B4332] focus:outline-hidden text-xs sm:text-sm font-bold text-[#18181B] bg-white cursor-pointer"
                >
                  {timingOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* STEP 3: READ-ONLY PREVIEW & AUTOMATED SEND */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                Step 3 · Locked Template Preview (Read-Only)
              </span>
              <span className="text-[10px] font-mono font-bold text-slate-400">
                lang: {templateSpec.languageCode} · {templateSpec.category}
              </span>
            </div>

            <div className="rounded-xl border-2 border-emerald-200/80 bg-[#efeae2] p-3.5 space-y-2.5">
              <div className="bg-white rounded-xl rounded-tl-xs p-3 shadow-2xs border border-emerald-100">
                <p className="text-xs sm:text-[13px] font-semibold text-[#111b21] leading-relaxed select-none">
                  {previewText}
                </p>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                <div className="bg-white/90 rounded-lg px-2 py-1 border border-slate-200/80 truncate">
                  <span className="font-black text-slate-400">{'{{1}}'} </span>
                  <span className="font-bold text-slate-700">
                    {sampleMember?.name || 'Member Name'}
                  </span>
                </div>
                <div className="bg-white/90 rounded-lg px-2 py-1 border border-slate-200/80 truncate">
                  <span className="font-black text-slate-400">{'{{2}}'} </span>
                  <span className="font-bold text-slate-700">{libraryName}</span>
                </div>
                <div className="bg-white/90 rounded-lg px-2 py-1 border border-slate-200/80 truncate">
                  <span className="font-black text-slate-400">{'{{3}}'} </span>
                  <span className="font-bold text-slate-700">{resolvedScheduleParam}</span>
                </div>
              </div>
            </div>

            {selectedMembers.length > validPhoneMembers.length && (
              <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {selectedMembers.length - validPhoneMembers.length} member(s) skipped due to missing or invalid 10-digit mobile numbers.
                </span>
              </div>
            )}

            {dispatchResult && (
              <div
                className={`p-3 rounded-xl border text-xs font-bold flex items-start gap-2 ${
                  dispatchResult.sentCount > 0 && dispatchResult.failedCount === 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : dispatchResult.sentCount > 0
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {dispatchResult.sentCount > 0 ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <div>
                    Broadcast processed: {dispatchResult.sentCount} sent,{' '}
                    {dispatchResult.failedCount} failed (out of {dispatchResult.total}).
                  </div>
                  {(dispatchResult.error ||
                    dispatchResult.results.find((r) => r.errorMessage)?.errorMessage) && (
                    <div className="text-[11px] font-semibold opacity-90 break-words">
                      {dispatchResult.error ||
                        dispatchResult.results.find((r) => r.errorMessage)?.errorMessage}
                    </div>
                  )}
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={sending || validPhoneMembers.length === 0}
              onClick={() => void handleDispatchBroadcast()}
              className="w-full py-3 px-4 rounded-2xl bg-[#1B4332] hover:bg-[#143326] disabled:bg-slate-300 text-white font-display text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-all shadow-sm"
            >
              {sending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Sending via Meta Cloud API...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>
                    Send Automated Broadcast ({validPhoneMembers.length})
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right: Real-Time WhatsApp Delivery Audit Log */}
        <div className="xl:col-span-6 bg-white border-2 border-[#e5e5e5] rounded-2xl p-4 sm:p-5 space-y-3 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm sm:text-base font-black text-[#18181B]">
                Automated Delivery Log
              </h3>
              <p className="text-[11px] font-semibold text-slate-500">
                Live audit trail from <span className="font-mono">whatsapp_logs</span>
              </p>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-black tabular-nums">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800">
                {sentLogsCount} Sent
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
                {failedLogsCount} Failed
              </span>
            </div>
          </div>

          {logsTableMissing && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                The <span className="font-mono">whatsapp_logs</span> table is not migrated in Supabase yet. Run the SQL migration to view delivery receipts.
              </span>
            </div>
          )}

          {!logsTableMissing && logsError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
              {logsError}
            </div>
          )}

          {loadingLogs && logs.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-400 gap-2">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-xs font-bold">Loading delivery logs...</span>
            </div>
          ) : logs.length === 0 ? (
            <div className="py-10 px-4 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-center space-y-1">
              <p className="text-xs font-black text-slate-700">No Automated Logs Yet</p>
              <p className="text-[11px] font-semibold text-slate-500">
                Admissions, fee renewals, daily expiry reminders, and utility broadcasts will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[470px] overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
                  <tr className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                    <th className="px-3 py-2.5">Member</th>
                    <th className="px-3 py-2.5">Template</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((log) => {
                    const memberName =
                      (log.member_id && studentNameById.get(log.member_id)) || null;
                    const createdLabel = (() => {
                      try {
                        return new Date(log.created_at).toLocaleString('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        });
                      } catch {
                        return log.created_at;
                      }
                    })();

                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 align-top">
                          <div className="font-bold text-slate-800 truncate max-w-[140px]">
                            {memberName || `+${log.phone}`}
                          </div>
                          {memberName && (
                            <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                              +{log.phone}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          <div className="font-mono text-[11px] font-bold text-slate-700">
                            {log.template_name}
                          </div>
                          <div className="text-[10px] font-bold uppercase text-slate-400">
                            {log.event_type}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          {log.status === 'sent' ? (
                            <div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase">
                                <CheckCircle2 className="w-3 h-3" />
                                Sent
                              </span>
                              {log.meta_message_id && (
                                <div className="text-[9.5px] font-mono text-slate-400 truncate max-w-[120px] mt-0.5">
                                  {log.meta_message_id}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black uppercase">
                                <XCircle className="w-3 h-3" />
                                Failed
                              </span>
                              {log.error_message && (
                                <div className="text-[10px] font-semibold text-rose-600 max-w-[160px] break-words mt-0.5">
                                  {log.error_message}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top text-[10.5px] font-semibold text-slate-500 whitespace-nowrap tabular-nums">
                          {createdLabel}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
