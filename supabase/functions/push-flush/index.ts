// Edge Function: golește coada de push scrisă de baza de date (anulări,
// schimbări de dată, mementouri — vezi 2026-12-04b_cancel_reminder_block.sql).
//
// Apelată de un trigger prin pg_net, fără sesiune de user, deci se publică cu
// --no-verify-jwt. E în regulă: nu acceptă niciun conținut din cerere, doar
// trimite rândurile pe care baza le-a pus deja în coadă, o singură dată.
//
//   supabase functions deploy push-flush --no-verify-jwt --use-api
//   (folosește aceleași secrete VAPID ca send-push)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
webpush.setVapidDetails("mailto:contact@nightfeed.ro", Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);

type Row = { user_id: string; title: string; body: string | null; url: string | null };

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  let sent = 0;
  try {
    // Maxim 10 ture a câte 200, ca o rulare să nu depășească limita de timp.
    for (let i = 0; i < 10; i++) {
      const { data, error } = await admin.rpc("claim_push_queue");
      if (error) throw error;
      const rows = (data || []) as Row[];
      if (!rows.length) break;

      const userIds = [...new Set(rows.map((r) => r.user_id))];
      const { data: subs, error: subsError } = await admin
        .from("push_subscriptions").select("user_id, endpoint, p256dh, auth").in("user_id", userIds);
      if (subsError) throw subsError;

      await Promise.allSettled(rows.flatMap((r) =>
        (subs || []).filter((s) => s.user_id === r.user_id).map(async (s) => {
          try {
            await webpush.sendNotification(
              { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
              JSON.stringify({ title: r.title, body: r.body || "", url: r.url || "/" }),
            );
            sent++;
          } catch (err) {
            // Abonament expirat sau revocat — îl ștergem.
            if (err?.statusCode === 404 || err?.statusCode === 410) {
              await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
            }
          }
        })
      ));
    }
    return Response.json({ sent });
  } catch (err) {
    console.error(err);
    return Response.json({ error: "flush failed", sent }, { status: 500 });
  }
});
