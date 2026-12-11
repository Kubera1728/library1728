import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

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

function getIstDateInfo(baseNow = new Date()): {
  todayIst: string;
  threeDaysIst: string;
  todayStartUtcIso: string;
} {
  const istNow = new Date(baseNow.getTime() + IST_OFFSET_MS);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();

  const pad = (n: number) => String(n).padStart(2, '0');
  const todayIst = `${y}-${pad(m + 1)}-${pad(d)}`;

  const plusThree = new Date(Date.UTC(y, m, d + 3));
  const threeDaysIst = `${plusThree.getUTCFullYear()}-${pad(plusThree.getUTCMonth() + 1)}-${pad(plusThree.getUTCDate())}`;

  // Midnight IST expressed in UTC ISO timestamp for deduplicating today's expiry reminders
  const istMidnightUtcMs = Date.UTC(y, m, d, 0, 0, 0) - IST_OFFSET_MS;
  const todayStartUtcIso = new Date(istMidnightUtcMs).toISOString();

  return { todayIst, threeDaysIst, todayStartUtcIso };
}

function formatUtilityDate(isoDate: string): string {
  const match = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const mon = MONTHS_SHORT[monthIdx] || match[2];
  return `${String(day).padStart(2, '0')} ${mon} ${year}`;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(
      JSON.stringify({ error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { todayIst, threeDaysIst, todayStartUtcIso } = getIstDateInfo();

  try {
    // 1. Fetch active libraries
    const { data: libraries, error: libErr } = await supabaseAdmin
      .from('libraries')
      .select('id, name, subscription_status')
      .eq('subscription_status', 'active');

    if (libErr) {
      throw new Error(`Failed loading libraries: ${libErr.message}`);
    }

    const activeLibraryMap = new Map<string, string>();
    for (const lib of libraries || []) {
      if (lib?.id) {
        activeLibraryMap.set(String(lib.id), String(lib.name || 'Ekā Study Library'));
      }
    }

    if (activeLibraryMap.size === 0) {
      return new Response(
        JSON.stringify({
          dateIst: todayIst,
          targetDates: [todayIst, threeDaysIst],
          eligibleCount: 0,
          dispatchedCount: 0,
          message: 'No active libraries found.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 2. Query active students whose subscription_end is today or in 3 days (IST)
    const { data: students, error: stuErr } = await supabaseAdmin
      .from('students')
      .select('id, library_id, name, phone, subscription_end, is_active, notes')
      .eq('is_active', true)
      .in('subscription_end', [todayIst, threeDaysIst]);

    if (stuErr) {
      throw new Error(`Failed loading expiring students: ${stuErr.message}`);
    }

    const activeStudents = (students || []).filter((stu) => {
      const libName = activeLibraryMap.get(String(stu.library_id || ''));
      if (!libName) return false;
      const notes = String(stu.notes || '').toUpperCase();
      if (notes.includes('[EXITED')) return false;
      return Boolean(String(stu.phone || '').trim());
    });

    if (activeStudents.length === 0) {
      return new Response(
        JSON.stringify({
          dateIst: todayIst,
          targetDates: [todayIst, threeDaysIst],
          eligibleCount: 0,
          dispatchedCount: 0,
          message: 'No memberships expiring today or in 3 days.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 3. Deduplicate: skip members who already received a sent expiry reminder today (IST)
    const { data: existingLogs } = await supabaseAdmin
      .from('whatsapp_logs')
      .select('member_id')
      .eq('event_type', 'expiry')
      .eq('status', 'sent')
      .gte('created_at', todayStartUtcIso);

    const alreadySentMemberIds = new Set<string>(
      (existingLogs || [])
        .map((row) => String(row.member_id || ''))
        .filter(Boolean),
    );

    const pendingMessages = activeStudents
      .filter((stu) => !alreadySentMemberIds.has(String(stu.id)))
      .map((stu) => {
        const libraryName = activeLibraryMap.get(String(stu.library_id)) || 'Ekā Study Library';
        return {
          libraryId: String(stu.library_id),
          memberId: String(stu.id),
          phone: String(stu.phone),
          templateName: 'eka_expiry_reminder' as const,
          eventType: 'expiry' as const,
          variables: [
            String(stu.name || 'Member').trim(),
            libraryName.trim(),
            formatUtilityDate(String(stu.subscription_end)),
          ],
        };
      });

    if (pendingMessages.length === 0) {
      return new Response(
        JSON.stringify({
          dateIst: todayIst,
          targetDates: [todayIst, threeDaysIst],
          eligibleCount: activeStudents.length,
          skippedAlreadySentCount: activeStudents.length,
          dispatchedCount: 0,
          message: 'All eligible expiry reminders for today were already sent.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 4. Dispatch bulk batch through whatsapp-automation Edge Function
    const automationUrl = `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/whatsapp-automation`;
    const dispatchRes = await fetch(automationUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({
        templateName: 'eka_expiry_reminder',
        eventType: 'expiry',
        messages: pendingMessages,
      }),
    });

    const dispatchJson = await dispatchRes.json().catch(() => ({}));

    return new Response(
      JSON.stringify({
        dateIst: todayIst,
        targetDates: [todayIst, threeDaysIst],
        eligibleCount: activeStudents.length,
        skippedAlreadySentCount: activeStudents.length - pendingMessages.length,
        dispatchedCount: pendingMessages.length,
        automationStatus: dispatchRes.status,
        dispatchResult: dispatchJson,
      }),
      {
        status: dispatchRes.ok ? 200 : 502,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : 'Unexpected cron error';
    console.error('[daily-expiry-check] Error:', errMsg);
    return new Response(
      JSON.stringify({ error: errMsg, dateIst: todayIst }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
});
