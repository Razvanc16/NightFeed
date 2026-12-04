import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "../supabase";
import { unblockUser } from "../utils/blocks";
import { NoEntryIcon } from "./Icons";

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

export default function BlockedUsersPage({ user, onClose }) {
  const [people, setPeople] = useState(null); // null = se încarcă
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    (async () => {
      const { data: blocks, error } = await supabase.from("user_blocks").select("blocked_id").eq("blocker_id", user.id).order("created_at", { ascending: false });
      if (error) { setError("Lista nu s-a putut încărca."); setPeople([]); return; }
      const ids = (blocks || []).map(b => b.blocked_id);
      const { data: profiles } = ids.length
        ? await supabase.from("profiles").select("user_id, nume, prenume, avatar_url").in("user_id", ids)
        : { data: [] };
      const byId = Object.fromEntries((profiles || []).map(p => [p.user_id, p]));
      // Dacă și celălalt m-a blocat, profilul lui nu se mai vede — îl arătăm generic.
      setPeople(ids.map(id => ({ id, avatar_url: byId[id]?.avatar_url, name: [byId[id]?.prenume, byId[id]?.nume].filter(Boolean).join(" ") || "Utilizator" })));
    })();
  }, []);

  const unblock = async (id) => {
    setBusyId(id);
    setError("");
    const problem = await unblockUser(user.id, id);
    setBusyId(null);
    if (problem) setError(problem);
    else setPeople(prev => prev.filter(p => p.id !== id));
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 10150, background: "#080808", overflowY: "auto", animation: "pageSlideInRight 0.3s cubic-bezier(0.16,1,0.3,1)", fontFamily: FONT }}>
      <div style={{ padding: "calc(50px + env(safe-area-inset-top, 0px)) 20px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: "#fff" }}>Utilizatori blocați</div>
        <button onClick={onClose} style={{ background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 10, padding: "7px 12px", color: "rgba(255,255,255,0.6)", fontSize: 12, fontFamily: FONT, cursor: "pointer" }}>Închide</button>
      </div>

      <div style={{ padding: "16px 16px 60px" }}>
        {error && <div role="alert" style={{ fontSize: 13, color: "#FF6B8A", marginBottom: 12 }}>{error}</div>}
        {people === null ? (
          <div style={{ textAlign: "center", color: "rgba(255,255,255,0.4)", padding: "40px 0", fontSize: 14 }}>Se încarcă…</div>
        ) : people.length === 0 && !error ? (
          <div style={{ textAlign: "center", padding: "60px 24px", color: "rgba(255,255,255,0.45)" }}>
            <div style={{ display: "flex", justifyContent: "center", marginBottom: 12 }}><NoEntryIcon size={30} /></div>
            <div style={{ fontSize: 14, lineHeight: 1.5 }}>Nu ai blocat pe nimeni. Poți bloca pe cineva din profilul lui.</div>
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {people.map(p => (
              <motion.div key={p.id} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25 }} style={{ overflow: "hidden" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 4px" }}>
                  <div style={{ width: 42, height: 42, borderRadius: "50%", overflow: "hidden", flexShrink: 0, background: "#26262c", display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 700 }}>
                    {p.avatar_url ? <img src={p.avatar_url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : p.name.charAt(0).toUpperCase()}
                  </div>
                  <div style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</div>
                  <button onClick={() => unblock(p.id)} disabled={busyId === p.id} style={{ flexShrink: 0, height: 36, padding: "0 14px", borderRadius: 10, background: "transparent", border: "1px solid rgba(255,255,255,0.16)", color: "#fff", fontSize: 13, fontWeight: 600, fontFamily: FONT, cursor: "pointer", opacity: busyId === p.id ? 0.5 : 1 }}>Deblochează</button>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}
