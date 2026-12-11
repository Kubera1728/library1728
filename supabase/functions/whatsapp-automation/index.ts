import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const ALLOWED_TEMPLATES = new Set([
  'eka_admission_welcome',
  'eka_fee_renewal',
  'eka_expiry_reminder',
  'eka_schedule_notice',
  'eka_timing_update',
] as const);

type UtilityTemplateName =
  | 'eka_admission_welcome'
  | 'eka_fee_renewal'
  | 'eka_expiry_reminder'
  | 'eka_schedule_notice'
  | 'eka_timing_update';

const ALLOWED_EVENTS = new Set([
  'admission',
  'renewal',
  'expiry',
  'broadcast',
] as const);

type WhatsappEventType = 'admission' | 'renewal' | 'expiry' | 'broadcast';

interface DispatchItemInput {
  libraryId?: string;
  library_id?: string;
  memberId?: string | null;
  member_id?: string | null;
  phone: string;
  templateName?: UtilityTemplateName;
  template_name?: UtilityTemplateName;
  eventType?: WhatsappEventType;
  event_type?: WhatsappEventType;
  variables?: [string, string, string] | string[];
}

interface DispatchResultItem {
  memberId: string | null;
  phone: string;
  templateName: UtilityTemplateName;
  eventType: WhatsappEventType;
  status: 'sent' | 'failed';
  metaMessageId: string | null;
  errorMessage: string | null;
}

const DEFAULT_ALLOWED_ORIGIN = 'https://ekalibrary.xyz';

function buildCorsHeaders(req: Request): Record<string, string> {
  const requestOrigin = req.headers.get('origin') || '';
  let allowedOrigin = DEFAULT_ALLOWED_ORIGIN;

  if (requestOrigin) {
    try {
      const parsed = new URL(requestOrigin);
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'ekalibrary.xyz' ||
        host === 'www.ekalibrary.xyz' ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.endsWith('.vercel.app') ||
        host.endsWith('.run.app')
      ) {
        allowedOrigin = requestOrigin;
      }
    } catch {
      allowedOrigin = DEFAULT_ALLOWED_ORIGIN;
    }
  }

  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function normalizeIndianPhone(rawPhone: string): string | null {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return null;

  // Remove international 00 prefix if present
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Strip leading trunk 0 on 11-digit Indian mobile numbers (e.g. 09876543210)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  // Prefix India country code 91 for 10-digit numbers
  if (digits.length === 10) {
    digits = `91${digits}`;
  }

  // Validate 12-digit Indian E.164 (without +) or valid 11-15 digit E.164
  if (digits.length === 12 && digits.startsWith('91')) {
    if (!/^91[6-9]\d{9}$/.test(digits)) {
      return null;
    }
    return digits;
  }

  if (/^\d{11,15}$/.test(digits)) {
    return digits;
  }

  return null;
}

function sanitizeTemplateVar(value: unknown): string {
  const cleaned = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.slice(0, 512) || '-';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

Deno.serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders });
  }

  // 1. Meta Webhook Verification (GET)
  if (req.method === 'GET') {
    const url = new URL(req.url);
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    const expectedToken = Deno.env.get('WHATSAPP_VERIFY_TOKEN') || '';

    if (
      mode === 'subscribe' &&
      expectedToken.length > 0 &&
      token === expectedToken &&
      challenge !== null
    ) {
      return new Response(challenge, {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'text/plain' },
      });
    }

    return new Response('Forbidden: Webhook verification failed', {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'text/plain' },
    });
  }

  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({ error: 'Method not allowed' }),
      {
        status: 405,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const whatsappAccessToken = Deno.env.get('WHATSAPP_ACCESS_TOKEN') || '';
  const phoneNumberId =
    Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') || '1551941011325789';

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'Missing Supabase server environment keys' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ error: 'Invalid JSON request body' }),
      {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }

  // Handle incoming Meta WhatsApp webhook event notifications cleanly
  if (body?.object === 'whatsapp_business_account' && Array.isArray(body.entry)) {
    try {
      for (const entry of body.entry as Array<Record<string, unknown>>) {
        const changes = Array.isArray(entry?.changes)
          ? (entry.changes as Array<Record<string, unknown>>)
          : [];
        for (const change of changes) {
          const value = (change?.value || {}) as Record<string, unknown>;
          const statuses = Array.isArray(value.statuses)
            ? (value.statuses as Array<Record<string, unknown>>)
            : [];
          for (const st of statuses) {
            const metaId = typeof st?.id === 'string' ? st.id : null;
            const statusValue = typeof st?.status === 'string' ? st.status : '';
            if (metaId && statusValue === 'failed') {
              const errs = Array.isArray(st.errors)
                ? (st.errors as Array<Record<string, unknown>>)
                : [];
              const errMsg = errs[0]
                ? `${errs[0].title || 'Delivery error'}: ${errs[0].message || ''}`.trim()
                : 'Meta delivery status reported failed';
              await supabaseAdmin
                .from('whatsapp_logs')
                .update({ status: 'failed', error_message: errMsg })
                .eq('meta_message_id', metaId);
            }
          }
        }
      }
    } catch (webhookErr) {
      console.error('[whatsapp-automation] Webhook parse error:', webhookErr);
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Normalize single or bulk dispatch items
  const defaultLibraryId =
    (typeof body.libraryId === 'string' && body.libraryId) ||
    (typeof body.library_id === 'string' && body.library_id) ||
    '';
  const defaultTemplateName =
    (typeof body.templateName === 'string' && body.templateName) ||
    (typeof body.template_name === 'string' && body.template_name) ||
    '';
  const defaultEventType =
    (typeof body.eventType === 'string' && body.eventType) ||
    (typeof body.event_type === 'string' && body.event_type) ||
    '';

  let rawItems: DispatchItemInput[] = [];
  if (Array.isArray(body.messages)) {
    rawItems = body.messages as DispatchItemInput[];
  } else if (Array.isArray(body.recipients)) {
    rawItems = body.recipients as DispatchItemInput[];
  } else if (Array.isArray(body)) {
    rawItems = body as unknown as DispatchItemInput[];
  } else {
    rawItems = [body as unknown as DispatchItemInput];
  }

  if (rawItems.length === 0) {
    return new Response(
      JSON.stringify({ error: 'No message recipients provided' }),
      {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }

  if (!whatsappAccessToken) {
    return new Response(
      JSON.stringify({
        error:
          'WHATSAPP_ACCESS_TOKEN secret is not configured in Supabase Edge Function secrets.',
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }

  const graphUrl = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;
  const results: DispatchResultItem[] = [];
  const logRows: Array<Record<string, unknown>> = [];

  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    const libraryId = String(
      item.libraryId || item.library_id || defaultLibraryId || '',
    ).trim();
    const memberIdRaw = item.memberId ?? item.member_id ?? null;
    const memberId = memberIdRaw ? String(memberIdRaw).trim() : null;
    const templateName = String(
      item.templateName || item.template_name || defaultTemplateName || '',
    ).trim() as UtilityTemplateName;
    const eventType = String(
      item.eventType || item.event_type || defaultEventType || '',
    ).trim() as WhatsappEventType;
    const rawPhone = String(item.phone || '').trim();
    const normalizedPhone = normalizeIndianPhone(rawPhone);
    const vars = Array.isArray(item.variables) ? item.variables : [];

    if (!libraryId) {
      results.push({
        memberId,
        phone: rawPhone,
        templateName,
        eventType,
        status: 'failed',
        metaMessageId: null,
        errorMessage: 'Missing libraryId',
      });
      continue;
    }

    if (!ALLOWED_TEMPLATES.has(templateName)) {
      const errMsg = `Rejected non-utility or unknown template "${templateName}"`;
      results.push({
        memberId,
        phone: normalizedPhone || rawPhone,
        templateName,
        eventType,
        status: 'failed',
        metaMessageId: null,
        errorMessage: errMsg,
      });
      continue;
    }

    if (!ALLOWED_EVENTS.has(eventType)) {
      const errMsg = `Invalid event_type "${eventType}"`;
      results.push({
        memberId,
        phone: normalizedPhone || rawPhone,
        templateName,
        eventType,
        status: 'failed',
        metaMessageId: null,
        errorMessage: errMsg,
      });
      continue;
    }

    if (!normalizedPhone) {
      const errMsg = `Invalid phone number "${rawPhone || 'empty'}"`;
      results.push({
        memberId,
        phone: rawPhone || 'invalid',
        templateName,
        eventType,
        status: 'failed',
        metaMessageId: null,
        errorMessage: errMsg,
      });
      logRows.push({
        library_id: libraryId,
        member_id: memberId,
        phone: rawPhone || 'invalid',
        template_name: templateName,
        event_type: eventType,
        status: 'failed',
        meta_message_id: null,
        error_message: errMsg,
      });
      continue;
    }

    if (vars.length !== 3) {
      const errMsg = `Template "${templateName}" requires exactly 3 variables ({{1}}, {{2}}, {{3}})`;
      results.push({
        memberId,
        phone: normalizedPhone,
        templateName,
        eventType,
        status: 'failed',
        metaMessageId: null,
        errorMessage: errMsg,
      });
      logRows.push({
        library_id: libraryId,
        member_id: memberId,
        phone: normalizedPhone,
        template_name: templateName,
        event_type: eventType,
        status: 'failed',
        meta_message_id: null,
        error_message: errMsg,
      });
      continue;
    }

    const v1 = sanitizeTemplateVar(vars[0]);
    const v2 = sanitizeTemplateVar(vars[1]);
    const v3 = sanitizeTemplateVar(vars[2]);

    const metaPayload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: normalizedPhone,
      type: 'template',
      template: {
        name: templateName,
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: v1 },
              { type: 'text', text: v2 },
              { type: 'text', text: v3 },
            ],
          },
        ],
      },
    };

    try {
      const metaRes = await fetch(graphUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${whatsappAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(metaPayload),
      });

      const metaJson = await metaRes.json().catch(() => ({}));

      if (metaRes.ok && Array.isArray(metaJson?.messages) && metaJson.messages[0]?.id) {
        const metaMessageId = String(metaJson.messages[0].id);
        results.push({
          memberId,
          phone: normalizedPhone,
          templateName,
          eventType,
          status: 'sent',
          metaMessageId,
          errorMessage: null,
        });
        logRows.push({
          library_id: libraryId,
          member_id: memberId,
          phone: normalizedPhone,
          template_name: templateName,
          event_type: eventType,
          status: 'sent',
          meta_message_id: metaMessageId,
          error_message: null,
        });
      } else {
        const metaErr =
          metaJson?.error?.error_user_msg ||
          metaJson?.error?.message ||
          `Meta API HTTP ${metaRes.status}`;
        results.push({
          memberId,
          phone: normalizedPhone,
          templateName,
          eventType,
          status: 'failed',
          metaMessageId: null,
          errorMessage: String(metaErr).slice(0, 500),
        });
        logRows.push({
          library_id: libraryId,
          member_id: memberId,
          phone: normalizedPhone,
          template_name: templateName,
          event_type: eventType,
          status: 'failed',
          meta_message_id: null,
          error_message: String(metaErr).slice(0, 500),
        });
      }
    } catch (networkErr: unknown) {
      const errMsg =
        networkErr instanceof Error
          ? networkErr.message
          : 'Network failure calling Meta Cloud API';
      results.push({
        memberId,
        phone: normalizedPhone,
        templateName,
        eventType,
        status: 'failed',
        metaMessageId: null,
        errorMessage: errMsg.slice(0, 500),
      });
      logRows.push({
        library_id: libraryId,
        member_id: memberId,
        phone: normalizedPhone,
        template_name: templateName,
        event_type: eventType,
        status: 'failed',
        meta_message_id: null,
        error_message: errMsg.slice(0, 500),
      });
    }

    // Pace bulk calls cleanly to avoid Meta API throttling
    if (i < rawItems.length - 1) {
      await delay(85);
    }
  }

  if (logRows.length > 0) {
    const { error: logInsertError } = await supabaseAdmin
      .from('whatsapp_logs')
      .insert(logRows);
    if (logInsertError) {
      console.error(
        '[whatsapp-automation] Failed to persist whatsapp_logs:',
        logInsertError.message,
      );
    }
  }

  const sentCount = results.filter((r) => r.status === 'sent').length;
  const failedCount = results.length - sentCount;

  return new Response(
    JSON.stringify({
      success: sentCount > 0 || failedCount === 0,
      total: results.length,
      sentCount,
      failedCount,
      results,
    }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    },
  );
});
