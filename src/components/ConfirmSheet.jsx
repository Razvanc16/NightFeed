import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

// Confirmare pentru acțiuni cu urmări (anulare, blocare). onConfirm poate fi
// async și întoarce un mesaj de eroare (text) dacă n-a mers — atunci rămâne deschis.
export default function ConfirmSheet({ open, title, body, confirmLabel, cancelLabel = "Renunță", onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancelRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    setError("");
    cancelRef.current?.focus();
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const confirm = async () => {
    setBusy(true);
    setError("");
    const problem = await onConfirm();
    setBusy(false);
    if (problem) setError(problem); else onClose();
  };

  const button = { flex: 1, height: 48, borderRadius: 14, fontSize: 15, fontWeight: 600, fontFamily: FONT, cursor: "pointer" };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}
          onClick={() => !busy && onClose()}
          style={{ position: "fixed", inset: 0, zIndex: 10400, background: "rgba(0,0,0,0.65)", display: "flex", alignItems: "flex-end", justifyContent: "center", padding: "0 12px calc(12px + env(safe-area-inset-bottom, 0px))" }}
        >
          <motion.div
            role="alertdialog" aria-modal="true" aria-label={title}
            initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            style={{ width: "100%", maxWidth: 420, background: "#141418", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 24, padding: "24px 20px 20px", fontFamily: FONT }}
          >
            <div style={{ fontSize: 19, fontWeight: 800, color: "#fff", letterSpacing: "-0.01em" }}>{title}</div>
            <div style={{ fontSize: 14, lineHeight: 1.55, color: "rgba(255,255,255,0.6)", marginTop: 8 }}>{body}</div>
            {error && <div role="alert" style={{ fontSize: 13, color: "#FF6B8A", marginTop: 12 }}>{error}</div>}
            <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
              <button ref={cancelRef} onClick={onClose} disabled={busy} style={{ ...button, background: "transparent", border: "1px solid rgba(255,255,255,0.14)", color: "#fff" }}>{cancelLabel}</button>
              <button onClick={confirm} disabled={busy} style={{ ...button, background: "#FF3366", border: "none", color: "#fff", opacity: busy ? 0.6 : 1 }}>{busy ? "Un moment…" : confirmLabel}</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
