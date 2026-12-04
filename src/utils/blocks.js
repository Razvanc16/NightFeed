import { supabase } from "../supabase";

// Baza de date face restul la blocare: ascunde evenimentele și comentariile în
// ambele sensuri și șterge follow-urile, cererile și participările dintre cei
// doi (vezi supabase/2026-12-04b_cancel_reminder_block.sql).
export const BLOCKS_CHANGED = "nf:blocks-changed";
const changed = () => window.dispatchEvent(new Event(BLOCKS_CHANGED));

export async function blockUser(myId, userId) {
  const { error } = await supabase.from("user_blocks").insert([{ blocker_id: myId, blocked_id: userId }]);
  if (error && error.code !== "23505") return "Nu s-a putut bloca. Încearcă din nou.";
  changed();
  return null;
}

export async function unblockUser(myId, userId) {
  const { error } = await supabase.from("user_blocks").delete().eq("blocker_id", myId).eq("blocked_id", userId);
  if (error) return "Nu s-a putut debloca. Încearcă din nou.";
  changed();
  return null;
}
