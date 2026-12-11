/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Student,
  UtilityTemplateName,
  WhatsappEventType,
  WhatsappLog,
} from '../types/database';
import { getStoredSupabaseConfig, getSupabaseClient } from './supabase';

export interface UtilityTemplateSpec {
  name: UtilityTemplateName;
  label: string;
  eventType: WhatsappEventType;
  category: 'UTILITY';
  languageCode: 'en';
  variableLabels: [string, string, string];
  bodyTemplate: string;
}

export const UTILITY_TEMPLATE_SPECS: Record<UtilityTemplateName, UtilityTemplateSpec> = {
  eka_admission_welcome: {
    name: 'eka_admission_welcome',
    label: 'Admission Confirmation',
    eventType: 'admission',
    category: 'UTILITY',
    languageCode: 'en',
    variableLabels: ['Member Name', 'Library Name', 'Valid Till Date'],
    bodyTemplate:
      'Hello {{1}}, your study seat membership at {{2}} has been activated. Your current validity period is till {{3}}. Please retain this confirmation for your library records.',
  },
  eka_fee_renewal: {
    name: 'eka_fee_renewal',
    label: 'Fee Renewal Receipt',
    eventType: 'renewal',
    category: 'UTILITY',
    languageCode: 'en',
    variableLabels: ['Member Name', 'Fee Amount', 'New Expiry Date'],
    bodyTemplate:
      'Hello {{1}}, payment of Rs. {{2}} has been recorded for your library seat renewal. Your updated membership validity date is {{3}}.',
  },
  eka_expiry_reminder: {
    name: 'eka_expiry_reminder',
    label: 'Membership Expiry Notice',
    eventType: 'expiry',
    category: 'UTILITY',
    languageCode: 'en',
    variableLabels: ['Member Name', 'Library Name', 'Expiry Date'],
    bodyTemplate:
      'Hello {{1}}, your membership at {{2}} is scheduled to expire on {{3}}. Please complete your renewal at the library desk to continue uninterrupted seat access.',
  },
  eka_schedule_notice: {
    name: 'eka_schedule_notice',
    label: 'Facility Closure / Holiday Notice',
    eventType: 'broadcast',
    category: 'UTILITY',
    languageCode: 'en',
    variableLabels: ['Member Name', 'Library Name', 'Closure Date'],
    bodyTemplate:
      'Notice for {{1}}: {{2}} will remain closed on {{3}} for scheduled holiday or facility maintenance. Normal study hours will resume thereafter.',
  },
  eka_timing_update: {
    name: 'eka_timing_update',
    label: 'Shift Timing Update',
    eventType: 'broadcast',
    category: 'UTILITY',
    languageCode: 'en',
    variableLabels: ['Member Name', 'Library Name', 'Updated Shift Time'],
    bodyTemplate:
      'Schedule notice for {{1}}: Study shift timings at {{2}} have been updated to {{3}}. Please plan your library check-in accordingly.',
  },
};

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function normalizeIndianWhatsAppPhone(rawPhone?: string | null): string | null {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return null;

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return /^91[6-9]\d{9}$/.test(digits) ? digits : null;
  }
  if (/^\d{11,15}$/.test(digits)) {
    return digits;
  }
  return null;
}

export function formatUtilityDate(isoDate?: string | null): string {
  const raw = String(isoDate || '').trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return raw || '-';
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const mon = MONTHS_SHORT[monthIdx] || match[2];
  return `${String(day).padStart(2, '0')} ${mon} ${year}`;
}

export function formatUtilityFee(amount: number): string {
  const numeric = Math.max(0, Math.round(Number(amount) || 0));
  return numeric.toLocaleString('en-IN');
}

export function renderUtilityTemplatePreview(
  templateName: UtilityTemplateName,
  variables: [string, string, string]
): string {
  const spec = UTILITY_TEMPLATE_SPECS[templateName];
  return spec.bodyTemplate
    .replace('{{1}}', variables[0] || '-')
    .replace('{{2}}', variables[1] || '-')
    .replace('{{3}}', variables[2] || '-');
}

export interface AutomationRecipientPayload {
  libraryId: string;
  memberId?: string | null;
  phone: string;
  templateName: UtilityTemplateName;
  eventType: WhatsappEventType;
  variables: [string, string, string];
}

export interface AutomationDispatchItemResult {
  memberId: string | null;
  phone: string;
  templateName: UtilityTemplateName;
  eventType: WhatsappEventType;
  status: 'sent' | 'failed';
  metaMessageId: string | null;
  errorMessage: string | null;
}

export interface AutomationDispatchResponse {
  success: boolean;
  total: number;
  sentCount: number;
  failedCount: number;
  results: AutomationDispatchItemResult[];
  error?: string;
}

export async function invokeWhatsappAutomation(
  payload:
    | AutomationRecipientPayload
    | {
        libraryId: string;
        templateName: UtilityTemplateName;
        eventType: WhatsappEventType;
        messages: AutomationRecipientPayload[];
      }
): Promise<AutomationDispatchResponse> {
  const client = getSupabaseClient();
  const cfg = getStoredSupabaseConfig();

  if (!client || !cfg.url || !cfg.anonKey) {
    return {
      success: false,
      total: 'messages' in payload ? payload.messages.length : 1,
      sentCount: 0,
      failedCount: 'messages' in payload ? payload.messages.length : 1,
      results: [],
      error:
        'Supabase is not configured. Configure Supabase URL and Anon Key to trigger Edge Functions.',
    };
  }

  try {
    const { data, error } = await client.functions.invoke('whatsapp-automation', {
      body: payload,
    });

    if (error) {
      return {
        success: false,
        total: 'messages' in payload ? payload.messages.length : 1,
        sentCount: 0,
        failedCount: 'messages' in payload ? payload.messages.length : 1,
        results: [],
        error: error.message || 'Edge Function invocation failed.',
      };
    }

    const res = data as Partial<AutomationDispatchResponse> | null;
    if (!res) {
      return {
        success: false,
        total: 0,
        sentCount: 0,
        failedCount: 0,
        results: [],
        error: 'Empty response from whatsapp-automation Edge Function.',
      };
    }

    return {
      success: Boolean(res.success),
      total: Number(res.total || 0),
      sentCount: Number(res.sentCount || 0),
      failedCount: Number(res.failedCount || 0),
      results: Array.isArray(res.results) ? res.results : [],
      error: res.error,
    };
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : 'Network error calling whatsapp-automation';
    return {
      success: false,
      total: 'messages' in payload ? payload.messages.length : 1,
      sentCount: 0,
      failedCount: 'messages' in payload ? payload.messages.length : 1,
      results: [],
      error: msg,
    };
  }
}

export async function triggerAdmissionWelcomeWhatsApp(params: {
  libraryId: string;
  libraryName: string;
  student: Pick<Student, 'id' | 'name' | 'phone' | 'subscription_end'>;
}): Promise<AutomationDispatchResponse> {
  const normalizedPhone = normalizeIndianWhatsAppPhone(params.student.phone);
  if (!normalizedPhone) {
    return {
      success: false,
      total: 1,
      sentCount: 0,
      failedCount: 1,
      results: [],
      error: 'Valid 10-digit WhatsApp mobile number is required for automated dispatch.',
    };
  }

  return invokeWhatsappAutomation({
    libraryId: params.libraryId,
    memberId: params.student.id,
    phone: normalizedPhone,
    templateName: 'eka_admission_welcome',
    eventType: 'admission',
    variables: [
      params.student.name.trim() || 'Member',
      params.libraryName.trim() || 'Ekā Study Library',
      formatUtilityDate(params.student.subscription_end),
    ],
  });
}

export async function triggerFeeRenewalWhatsApp(params: {
  libraryId: string;
  student: Pick<Student, 'id' | 'name' | 'phone' | 'subscription_end'>;
  paidAmount: number;
  validTill?: string;
}): Promise<AutomationDispatchResponse> {
  const normalizedPhone = normalizeIndianWhatsAppPhone(params.student.phone);
  if (!normalizedPhone) {
    return {
      success: false,
      total: 1,
      sentCount: 0,
      failedCount: 1,
      results: [],
      error: 'Valid 10-digit WhatsApp mobile number is required for automated dispatch.',
    };
  }

  return invokeWhatsappAutomation({
    libraryId: params.libraryId,
    memberId: params.student.id,
    phone: normalizedPhone,
    templateName: 'eka_fee_renewal',
    eventType: 'renewal',
    variables: [
      params.student.name.trim() || 'Member',
      formatUtilityFee(params.paidAmount),
      formatUtilityDate(params.validTill || params.student.subscription_end),
    ],
  });
}

export async function triggerUtilityBroadcastWhatsApp(params: {
  libraryId: string;
  libraryName: string;
  templateName: 'eka_schedule_notice' | 'eka_timing_update';
  scheduleValue: string;
  members: Array<Pick<Student, 'id' | 'name' | 'phone'>>;
}): Promise<AutomationDispatchResponse> {
  const formattedSchedule =
    params.templateName === 'eka_schedule_notice'
      ? formatUtilityDate(params.scheduleValue)
      : params.scheduleValue.trim();

  const messages: AutomationRecipientPayload[] = [];
  for (const m of params.members) {
    const normalizedPhone = normalizeIndianWhatsAppPhone(m.phone);
    if (!normalizedPhone) continue;
    messages.push({
      libraryId: params.libraryId,
      memberId: m.id,
      phone: normalizedPhone,
      templateName: params.templateName,
      eventType: 'broadcast',
      variables: [
        m.name.trim() || 'Member',
        params.libraryName.trim() || 'Ekā Study Library',
        formattedSchedule,
      ],
    });
  }

  if (messages.length === 0) {
    return {
      success: false,
      total: 0,
      sentCount: 0,
      failedCount: 0,
      results: [],
      error: 'No audience members have a valid 10-digit WhatsApp number.',
    };
  }

  return invokeWhatsappAutomation({
    libraryId: params.libraryId,
    templateName: params.templateName,
    eventType: 'broadcast',
    messages,
  });
}

export async function fetchWhatsappLogs(
  libraryId: string,
  limit = 50
): Promise<{ logs: WhatsappLog[]; tableMissing: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { logs: [], tableMissing: false, error: 'Supabase not configured' };
  }

  try {
    const { data, error } = await client
      .from('whatsapp_logs')
      .select('*')
      .eq('library_id', libraryId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      const msg = (error.message || '').toLowerCase();
      const code = (error.code || '').toUpperCase();
      const tableMissing =
        code === 'PGRST205' ||
        code === '42P01' ||
        msg.includes('whatsapp_logs') ||
        msg.includes('schema cache');
      return { logs: [], tableMissing, error: error.message };
    }

    return { logs: (data as WhatsappLog[]) || [], tableMissing: false };
  } catch (err: unknown) {
    return {
      logs: [],
      tableMissing: false,
      error: err instanceof Error ? err.message : 'Failed to load WhatsApp logs',
    };
  }
}

export function subscribeToWhatsappLogs(
  libraryId: string,
  onChange: () => void
): () => void {
  const client = getSupabaseClient();
  if (!client || !libraryId) return () => {};

  const channel = client
    .channel(`whatsapp_logs_${libraryId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'whatsapp_logs',
        filter: `library_id=eq.${libraryId}`,
      },
      () => onChange()
    )
    .subscribe();

  return () => {
    try {
      void client.removeChannel(channel);
    } catch {
      // ignore cleanup error
    }
  };
}
