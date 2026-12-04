import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../supabase";
import { events as staticEvents } from "../data/events";
const PostPage = lazy(() => import("./PostPage"));
import RequestsPage from "./RequestsPage";
import FollowListSheet from "./FollowListSheet";
import LegalPage from "./LegalPage";
import SettingsPage from "./SettingsPage";
const AdminPage = lazy(() => import("./AdminPage"));
import { ADMIN_EMAILS } from "../utils/admin";
import AvatarCropSheet from "./AvatarCropSheet";
import ConfirmSheet from "./ConfirmSheet";
import BlockedUsersPage from "./BlockedUsersPage";
import PhotoViewerModal from "./PhotoViewerModal";
import MyTicketsPage, { TicketQR } from "./MyTicketsPage";
const CheckinScannerSheet = lazy(() => import("./CheckinScannerSheet"));
import EventInsightsModal from "./EventInsightsModal";
import MyHistoryPage from "./MyHistoryPage";
import { filterActiveEvents, dropExpiredEvents, cleanupOwnExpiredEvents, formatPrice } from "../utils/eventTime";
import { rubberband } from "../utils/rubberband";
import { getPushStatus, subscribeToPush, unsubscribeFromPush } from "../utils/pushNotifications";
import {
  CheckCircleIcon, HeartOutlineIcon, OutboxIcon, MoonIcon, CameraIcon, RocketIcon,
  TargetIcon, EnvelopeIcon, ClockIcon, KeyIcon, ConfettiIcon, LightningIcon, HouseIcon,
  WarningIcon, GearIcon, PencilIcon, ScanIcon, InfoIcon, QrCodeIcon, CrossCircleIcon, MoreIcon, RefreshIcon,
} from "./Icons";

// Acceptă "ȘTERGE"/"ŞTERGE" scris cu sau fără diacritice, orice combinație de
// majuscule/minuscule (ex: "sterge", "STERGE", "șterge" trec toate la fel).
const ROMANIAN_DIACRITICS = { "Ă": "A", "Â": "A", "Î": "I", "Ș": "S", "Ş": "S", "Ț": "T", "Ţ": "T" };
const normalizeConfirmText = (s) =>
  s.trim().toUpperCase().split("").map(ch => ROMANIAN_DIACRITICS[ch] || ch).join("");

// Extrage din URL-ul public Supabase Storage doar calea fișierului (ex: "abc.jpg"),
// ca să-l putem șterge cu storage.remove([path]).
const extractStoragePath = (url, bucket) => {
  if (!url) return null;
  const marker = `/object/public/${bucket}/`;
  const idx = url.indexOf(marker);
  return idx === -1 ? null : url.slice(idx + marker.length);
};

// Format minimal pentru evenimentele postate, ca să apară în listele "Particip" / "Apreciate"
const convertPostedEventMinimal = (e) => ({
  id: `posted_${e.id}`,
  type: e.type || "homemade",
  title: e.title,
  date: e.date || "Data necunoscută",
  event_date: e.event_date || null,
  price: e.price || "Gratuit",
  color: e.type === "official" ? "#FF3366" : "#FFB800",
  bgColor: e.type === "official" ? "#1a0010" : "#110d00",
});

// Meniu "⋮" pentru acțiunile pe un card (Postate / Particip) — înainte erau
// 3 butoane înghesuite unul sub altul pe fiecare card, acum o singură
// iconiță care deschide lista de acțiuni.
const ActionMenu = ({ items }) => {
  const [open, setOpen] = useState(false);
  // Rămâne montat câteva zeci de ms peste închidere, ca tranziția de ieșire
  // (scale+fade) chiar să apuce să se joace — altfel React demontează
  // instant și dropdown-ul dispare fără nicio animație.
  const [rendered, setRendered] = useState(false);
  // Dacă nu încape jos (sub buton, până la bara de navigare de jos), se
  // deschide în sus în schimb — altfel, pe carduri din partea de jos a
  // ecranului, meniul ieșea pur și simplu sub bara de navigare, invizibil.
  const [openUpward, setOpenUpward] = useState(false);
  const closeTimer = useRef(null);
  const ref = useRef(null);

  const openMenu = () => {
    clearTimeout(closeTimer.current);
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      const estimatedMenuHeight = items.length * 40 + 16;
      const NAVBAR_RESERVED = 90; // bara de jos + safe-area + puțină respirație
      const spaceBelow = window.innerHeight - rect.bottom - NAVBAR_RESERVED;
      setOpenUpward(spaceBelow < estimatedMenuHeight);
    }
    setRendered(true);
    requestAnimationFrame(() => requestAnimationFrame(() => setOpen(true)));
  };
  const closeMenu = () => {
    setOpen(false);
    closeTimer.current = setTimeout(() => setRendered(false), 160);
  };

  useEffect(() => {
    if (!rendered) return;
    const onDocClick = (e) => { if (ref.current && !ref.current.contains(e.target)) closeMenu(); };
    document.addEventListener("pointerdown", onDocClick);
    return () => document.removeEventListener("pointerdown", onDocClick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendered]);

  return (
    <div ref={ref} style={{ position: "relative", flexShrink: 0 }}>
      <button onClick={(e) => { e.stopPropagation(); open ? closeMenu() : openMenu(); }} style={{ width: 30, height: 30, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 8, color: "rgba(255,255,255,0.6)", cursor: "pointer" }}>
        <MoreIcon size={16} />
      </button>
      {rendered && (
        <div style={{
          position: "absolute", right: 0, background: "#15151a", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 12, overflow: "hidden", zIndex: 200, minWidth: 170, boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
          ...(openUpward ? { bottom: "100%", marginBottom: 4 } : { top: "100%", marginTop: 4 }),
          transformOrigin: openUpward ? "bottom right" : "top right",
          transform: open ? "scale(1)" : "scale(0.9)",
          opacity: open ? 1 : 0,
          transition: "transform 0.16s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.14s ease",
        }}>
          {items.map((it, i) => (
            <button
              key={i}
              onClick={(e) => { e.stopPropagation(); closeMenu(); it.onClick(); }}
              style={{ width: "100%", padding: "11px 14px", display: "flex", alignItems: "center", gap: 9, background: "none", border: "none", borderTop: i > 0 ? "1px solid rgba(255,255,255,0.06)" : "none", color: it.color || "rgba(255,255,255,0.8)", fontSize: 13, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: "pointer", textAlign: "left" }}
            >
              {it.icon} {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default function ProfilePage({ user, onLogout, onViewProfile, onOpenEvent, onProfileSaved, pendingAction, onPendingActionHandled }) {
  const [view, setView] = useState("loading");
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState(null);
  const [editing, setEditing] = useState(false);
  // Notificările au acum tab propriu în bara de jos (vezi App.jsx) — Profilul
  // se deschide implicit pe Postate.
  const [activeTab, setActiveTab] = useState("posted");
  const [attendingEvents, setAttendingEvents] = useState([]);
  const [likedEvents, setLikedEvents] = useState([]);
  const [myCheckins, setMyCheckins] = useState({}); // { [eventId]: { token, checked_in } }
  const [ticketFor, setTicketFor] = useState(null); // token string | null
  const [myPostedEvents, setMyPostedEvents] = useState([]);
  const [archivedEvents, setArchivedEvents] = useState([]);
  const [postedView, setPostedView] = useState("active"); // "active" | "archived"
  const [editingEvent, setEditingEvent] = useState(null);
  const [copiedCode, setCopiedCode] = useState(null);
  const [followerCount, setFollowerCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);

  // Pe mouse (desktop), pull-to-refresh n-are echivalent — vezi explicația
  // identică din App.jsx (Feed).
  const [isMouseDevice, setIsMouseDevice] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: fine)");
    setIsMouseDevice(mq.matches);
    const onChange = (e) => setIsMouseDevice(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Pull-to-refresh — aceeași mecanică (fizică + indicator) ca pe Feed.
  const scrollRef = useRef(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const pullStartY = useRef(null);
  const pullDistanceRef = useRef(0);
  const refreshingRef = useRef(false);
  const PULL_THRESHOLD = 70;
  const PULL_MAX = 110;

  const copyCode = (code) => {
    navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1500);
  };

  const loadFollowCounts = async () => {
    if (!user) return;
    const { count: f } = await supabase.from("follows").select("*", { count: "exact", head: true }).eq("following_id", user.id);
    setFollowerCount(f || 0);
    const { count: g } = await supabase.from("follows").select("*", { count: "exact", head: true }).eq("follower_id", user.id);
    setFollowingCount(g || 0);
  };

  const loadPendingRequestsCount = async () => {
    if (!user) return;
    const { count } = await supabase.from("attendance_requests").select("*", { count: "exact", head: true }).eq("host_id", user.id).eq("status", "pending");
    setPendingRequestsCount(count || 0);
  };

  const [showRequests, setShowRequests] = useState(false); // false | true (toate) | event_id (scopat la o singură petrecere)
  // Deschis din Setări ("Cererile mele trimise") sare direct pe "Trimise" —
  // altfel RequestsPage se deschidea mereu pe "Primite" (perspectiva de host),
  // fără niciun loc din aplicație din care un simplu participant (nu neapărat
  // host) să-și vadă cererile trimise și starea lor.
  const [requestsInitialTab, setRequestsInitialTab] = useState("incoming");
  const [followSheet, setFollowSheet] = useState(null); // "followers" | "following" | null
  const [showLegal, setShowLegal] = useState(false);
  // Necesare doar la prima creare de profil — cine s-a înregistrat cu Google
  // nu trece prin bifele astea din AuthPage (OAuth-ul sare direct la
  // SIGNED_IN), deci le confirmăm aici, singurul loc prin care TREBUIE să
  // treacă orice cont nou înainte să aibă un rând în "profiles".
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [confirmedAge, setConfirmedAge] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [adminInitial, setAdminInitial] = useState(null);
  const [showTickets, setShowTickets] = useState(false);
  const [scannerEvent, setScannerEvent] = useState(null);
  const [showOwnPhoto, setShowOwnPhoto] = useState(false);
  const [infoEvent, setInfoEvent] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showBlocked, setShowBlocked] = useState(false);
  const [cancelEvent, setCancelEvent] = useState(null); // evenimentul pentru care cerem confirmarea anulării
  const cancelTitleRef = useRef("");
  if (cancelEvent) cancelTitleRef.current = cancelEvent.title; // rămâne afișat cât se închide foaia
  const cancelTitle = cancelTitleRef.current;
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const isDeleteConfirmMatch = normalizeConfirmText(deleteConfirmText) === "STERGE";
  const [pushStatus, setPushStatus] = useState("checking"); // unsupported | denied | not-subscribed | subscribed
  const [pushBusy, setPushBusy] = useState(false);
  const fileRef = useRef(null);
  const [form, setForm] = useState({ nume: "", prenume: "", varsta: "", gen: "", hobby: "", prompt_answer: "", instagram: "", avatar_url: "" });
  // Data nașterii nu se salvează separat (profiles n-are o coloană pentru
  // ea) — e doar un mod mai natural de a introduce vârsta decât să tastezi
  // direct un număr; din ea calculăm form.varsta, care e ce se salvează
  // efectiv, la fel ca înainte. La editarea unui profil existent rămâne
  // goală (nu știm data exactă din vârsta deja salvată) — dacă n-o atingi,
  // form.varsta rămâne cea încărcată din profil.
  const [birthdate, setBirthdate] = useState("");
  const todayISO = new Date().toISOString().slice(0, 10);
  const calcAge = (dateStr) => {
    if (!dateStr) return "";
    const b = new Date(dateStr);
    if (isNaN(b.getTime())) return "";
    const now = new Date();
    let age = now.getFullYear() - b.getFullYear();
    if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) age--;
    return age;
  };
  // Pasul curent din wizard-ul de creare cont (unul câte unul, ca la Tinder)
  // — doar la crearea inițială; editarea unui profil existent rămâne
  // formularul clasic, cu toate câmpurile una sub alta.
  const [wizardStep, setWizardStep] = useState(0);
  const [avatarPreview, setAvatarPreview] = useState(null);
  const [avatarFile, setAvatarFile] = useState(null);
  const [cropSource, setCropSource] = useState(null); // { file } sau { url } — vezi handleAvatarChange

  useEffect(() => {
    getPushStatus().then(setPushStatus);
  }, []);

  const toggleNotifPref = async (key) => {
    if (!profile) return;
    const next = !(profile[key] ?? true);
    setProfile(p => ({ ...p, [key]: next })); // optimist
    const { error } = await supabase.from("profiles").update({ [key]: next }).eq("id", profile.id);
    if (error) setProfile(p => ({ ...p, [key]: !next })); // revert dacă a eșuat
  };

  const handleTogglePush = async () => {
    setPushBusy(true);
    if (pushStatus === "subscribed") {
      await unsubscribeFromPush();
      setPushStatus("not-subscribed");
    } else {
      const { error } = await subscribeToPush(user.id);
      setPushStatus(await getPushStatus());
      if (error) alert(error);
    }
    setPushBusy(false);
  };

  // Arhiva se încarcă abia când o deschizi (majoritatea userilor n-o ating
  // niciodată) — nu are rost un query în plus la fiecare vizită pe profil.
  useEffect(() => {
    if (postedView === "archived") loadArchivedEvents();
  }, [postedView]);

  // Postate/Particip/Apreciate trăiesc în ACELAȘI container scrollabil
  // (schimbat doar intern) — fără resetul ăsta, comutarea unui sub-tab te
  // lăsa exact la scroll-ul unde rămăsesei pe cel anterior (chiar dacă noul
  // conținut e mult mai scurt), ceea ce și lăsa bara de jos plutitoare din
  // App.jsx "agățată" ascunsă dacă scrolaseși jos pe sub-tab-ul precedent.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [activeTab, postedView]);

  useEffect(() => {
    if (!user) return;
    loadProfileByUserId();
    loadAttendingAndLiked();
    loadMyPostedEvents();
    loadFollowCounts();
    loadPendingRequestsCount();

    // Realtime: actualizează numărul de urmăritori/urmăriri, cereri și lista
    // "Postate" instant. Ultima e necesară fiindcă butonul "+" de postare
    // trăiește la nivel de App (nu în Profil) — dacă postai stând deja pe
    // tab-ul Profil, Profilul rămânea montat tot timpul (nu se remonta la
    // navigare), deci loadMyPostedEvents() de mai sus (rulează o singură
    // dată, la montare) nu mai apuca niciodată evenimentul nou creat; doar
    // Feed-ul din App.jsx se reîmprospăta după închiderea formularului de
    // postare. Evenimentul chiar se salva în bază, dar Profilul tău arăta
    // "nu apare nicăieri" până navigai afară și înapoi (remontare).
    const channel = supabase
      .channel(`my_follows_${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "follows" }, () => loadFollowCounts())
      .on("postgres_changes", { event: "*", schema: "public", table: "attendance_requests", filter: `host_id=eq.${user.id}` }, () => loadPendingRequestsCount())
      .on("postgres_changes", { event: "*", schema: "public", table: "posted_events", filter: `user_id=eq.${user.id}` }, () => loadMyPostedEvents())
      .subscribe();
    return () => supabase.removeChannel(channel);
  }, [user]);

  // Acțiune cerută din tab-ul Notificări (din bara de jos, nu mai trăiește
  // aici) — deschide direct sub-tab-ul/sheet-ul relevant din Profil odată ce
  // acesta se montează. Rulează și la montare (pendingAction ajunge deja
  // populat ca prop), nu doar la schimbări ulterioare.
  useEffect(() => {
    if (!pendingAction) return;
    if (pendingAction.type === "attending") setActiveTab("attending");
    else if (pendingAction.type === "posted") { setActiveTab("posted"); setRequestsInitialTab("incoming"); setShowRequests(pendingAction.eventId); }
    else if (pendingAction.type === "admin") { setAdminInitial({ tab: "events", navState: { status: "pending" } }); setShowAdmin(true); }
    onPendingActionHandled && onPendingActionHandled();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAction]);

  useEffect(() => { refreshingRef.current = refreshing; }, [refreshing]);

  const setPull = (v) => { pullDistanceRef.current = v; setPullDistance(v); };

  const doRefresh = async () => {
    setRefreshing(true);
    const start = Date.now();
    await Promise.all([
      loadProfileByUserId(),
      loadAttendingAndLiked(),
      loadMyPostedEvents(),
      loadFollowCounts(),
      loadPendingRequestsCount(),
      postedView === "archived" ? loadArchivedEvents() : Promise.resolve(),
    ]);
    const elapsed = Date.now() - start;
    if (elapsed < 700) await new Promise((r) => setTimeout(r, 700 - elapsed));
    setRefreshing(false);
    setPull(0);
  };

  // Ascultătorii de touch se atașează manual (nu prin props JSX), ca touchmove
  // să poată fi non-pasiv — vezi explicația identică din App.jsx (Feed).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onTouchStart = (e) => {
      pullStartY.current = el.scrollTop <= 0 && !refreshingRef.current ? e.touches[0].clientY : null;
    };
    const onTouchMove = (e) => {
      if (pullStartY.current === null) return;
      const delta = e.touches[0].clientY - pullStartY.current;
      if (delta > 6 && el.scrollTop <= 0) {
        e.preventDefault();
        setPull(rubberband(delta, PULL_MAX));
      } else if (delta <= 0) {
        pullStartY.current = null;
        setPull(0);
      }
    };
    const onTouchEnd = () => {
      if (pullStartY.current === null) return;
      pullStartY.current = null;
      if (pullDistanceRef.current >= PULL_THRESHOLD) {
        setPull(PULL_THRESHOLD);
        doRefresh();
      } else {
        setPull(0);
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
    };
    // "view" e esențial aici, nu doar "postedView" — cât timp view==="loading",
    // return-ul de mai jos randează alt JSX (fără scrollRef), deci la montare
    // scrollRef.current e null și efectul iese fără să atașeze nimic. Fără
    // "view" în deps, odată ce profilul se încarcă și apare containerul real,
    // ascultătorii nu se mai atașau NICIODATĂ — pull-to-refresh nu pornea deloc.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postedView, view]);

  // Scoate live evenimentele care expiră cât timp userul stă pe profil (Particip /
  // Apreciate / Evenimentele mele).
  useEffect(() => {
    const interval = setInterval(() => {
      setAttendingEvents(dropExpiredEvents);
      setLikedEvents(dropExpiredEvents);
      setMyPostedEvents(dropExpiredEvents);
    }, 3000);
    return () => clearInterval(interval);
  }, []);

  const loadProfileByUserId = async () => {
    if (!user?.id) { setView("setup"); return; }
    // .maybeSingle() + limit(1) în loc de .single(): dacă din orice motiv
    // există (temporar) mai mult de un rând pentru user_id — ex. un
    // double-submit la crearea profilului — .single() arunca eroare la orice
    // vizită ulterioară a paginii, trimițându-te înapoi la formularul de
    // creare la nesfârșit, în loc să afișeze pur și simplu profilul existent.
    const { data } = await supabase.from("profiles").select("*").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (data) {
      setProfile(data);
      // Instagramul nu mai e în profilul public, ci într-o tabelă privată.
      const { data: priv } = await supabase.from("profile_private").select("instagram").eq("user_id", user.id).maybeSingle();
      const instagram = priv?.instagram || data.instagram || "";
      savedInstagramRef.current = instagram;
      setForm({ nume: data.nume || "", prenume: data.prenume || "", varsta: data.varsta || "", gen: data.gen || "", hobby: data.hobby || "", prompt_answer: data.prompt_answer || "", instagram, avatar_url: data.avatar_url || "" });
      setView("profile");
    } else {
      setView("setup");
    }
  };

  // Particip / Apreciate — acum din Supabase (tabelele "attendances" și "likes"),
  // valabil pentru evenimente statice ȘI postate de alți useri, sincronizat cross-device.
  const loadAttendingAndLiked = async () => {
    const { data: postedRaw } = await supabase.from("posted_events_feed").select("*").eq("archived", false).or("type.neq.official,verified.eq.true");
    const posted = filterActiveEvents(postedRaw).map(convertPostedEventMinimal);
    const allEvents = [...staticEvents, ...posted];

    const { data: myAttendances } = await supabase.from("attendances").select("event_id").eq("user_id", user.id);
    const { data: myLikes } = await supabase.from("likes").select("event_id").eq("user_id", user.id);
    // Evenimentele neoficiale cu locație ascunsă merg prin cerere de aprobare
    // (attendance_requests), nu prin attendances — fără asta, cele acceptate
    // nu apăreau niciodată la "Particip". event_id de-acolo e uuid-ul brut.
    const { data: myAcceptedRequests } = await supabase.from("attendance_requests").select("event_id").eq("requester_id", user.id).eq("status", "accepted");

    const attendingIds = new Set([
      ...(myAttendances || []).map(r => r.event_id),
      ...(myAcceptedRequests || []).map(r => `posted_${r.event_id}`),
    ]);
    const likedIds = new Set((myLikes || []).map(r => r.event_id));

    const attending = allEvents.filter(e => attendingIds.has(String(e.id)));
    setAttendingEvents(attending);
    setLikedEvents(allEvents.filter(e => likedIds.has(String(e.id))));
    loadMyCheckins(attending);
  };

  // Biletul QR (dacă există) pentru fiecare eveniment la care participi —
  // afișat direct în lista "Particip", ca să nu mai fie nevoie să cauți
  // separat prin Bilete/Cereri.
  const loadMyCheckins = async (attendingList) => {
    const postedIds = attendingList.map(e => String(e.id)).filter(id => id.startsWith("posted_"));
    if (!postedIds.length) { setMyCheckins({}); return; }
    const { data } = await supabase.from("event_checkins").select("event_id, token, checked_in").eq("user_id", user.id).in("event_id", postedIds);
    const map = {};
    (data || []).forEach(c => { map[c.event_id] = c; });
    setMyCheckins(map);
  };

  const loadMyPostedEvents = async () => {
    if (!user) return;
    const { data } = await supabase.from("posted_events_feed").select("*").eq("user_id", user.id).eq("archived", false).order("created_at", { ascending: false });
    const active = filterActiveEvents(data);
    setMyPostedEvents(active);
    // Curăță din Supabase evenimentele mele expirate (best-effort, în fundal) —
    // așa dispar efectiv din bază, nu doar din ce afișează ecranul.
    cleanupOwnExpiredEvents(supabase, data);
  };

  const loadArchivedEvents = async () => {
    if (!user) return;
    const { data } = await supabase.from("posted_events_feed").select("*").eq("user_id", user.id).eq("archived", true).order("created_at", { ascending: false });
    setArchivedEvents(data || []);
  };

  const handleAvatarChange = (e) => {
    const file = e.target.files[0];
    e.target.value = ""; // altfel re-selectarea aceluiași fișier nu mai declanșează onChange
    if (!file) return;
    // Poza trece oricum printr-un canvas la crop (re-codificată în jpeg, deci
    // conținutul brut nu ajunge niciodată în Storage) — dar tot verificăm
    // aici ca să nu încercăm să decodăm un fișier uriaș sau de alt tip direct
    // în canvas, ceea ce ar putea îngheța tab-ul pe telefoane slabe.
    if (!file.type.startsWith("image/")) {
      alert("Te rog alege o poză (jpg, png, webp...).");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      alert("Poza e prea mare — maxim 15MB.");
      return;
    }
    setCropSource({ file });
  };

  const handleCropConfirm = (blob) => {
    const file = new File([blob], "avatar.jpg", { type: "image/jpeg" });
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(blob));
    setCropSource(null);
  };

  const uploadAvatar = async (profileId) => {
    if (!avatarFile) return form.avatar_url;
    const ext = avatarFile.name.split(".").pop();
    // Fără upsert:true — la fel ca la bucket-ul "covers" (vezi PostPage.jsx),
    // upsert pe o cale existentă declanșa constant "new row violates
    // row-level security policy" la Storage, eșuând silențios upload-ul
    // (eroarea era doar înghițită mai jos) — de-aici plângerile că poza de
    // profil pur și simplu nu se schimbă. Un path unic + insert simplu
    // ocolește problema complet.
    const path = `${profileId}_${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("avatars").upload(path, avatarFile);
    if (error) throw error;
    const { data } = supabase.storage.from("avatars").getPublicUrl(path);
    // Best-effort: ștergem poza veche, ca să nu rămână fișiere orfane în bucket.
    const oldPath = extractStoragePath(form.avatar_url, "avatars");
    if (oldPath) supabase.storage.from("avatars").remove([oldPath]).catch(() => {});
    return data.publicUrl;
  };

  // Ultimul Instagram citit/salvat. Îl trimitem doar dacă s-a schimbat — altfel,
  // dacă citirea lui a eșuat, salvarea profilului l-ar șterge.
  const savedInstagramRef = useRef("");

  const handleSave = async () => {
    if (!form.nume || !form.prenume) { alert("Completează cel puțin numele și prenumele!"); return; }
    if (!profile && (!acceptedTerms || !confirmedAge)) { alert("Trebuie să confirmi vârsta (16+) și să accepți Termenii și Politica de Confidențialitate!"); return; }
    setSaving(true);
    try {
      // Check if profile already exists for this user
      const { data: existing } = await supabase.from("profiles").select("id").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1).maybeSingle();

      let profileId = existing?.id;
      let avatarUrl = form.avatar_url;

      if (profileId) {
        // Update existing
        avatarUrl = await uploadAvatar(profileId);
        const payload = { ...form, varsta: Number(form.varsta) || null, avatar_url: avatarUrl, user_id: user.id };
        if (form.instagram === savedInstagramRef.current) delete payload.instagram;
        const { data, error } = await supabase.from("profiles").update(payload).eq("id", profileId).select().single();
        if (error) throw error;
        setProfile(data);
      } else {
        // Create new
        const { data, error } = await supabase.from("profiles").insert([{ ...form, varsta: Number(form.varsta) || null, user_id: user.id }]).select().single();
        if (error) throw error;
        profileId = data.id;
        avatarUrl = await uploadAvatar(profileId);
        if (avatarUrl !== form.avatar_url) {
          await supabase.from("profiles").update({ avatar_url: avatarUrl }).eq("id", profileId);
          data.avatar_url = avatarUrl;
        }
        setProfile(data);
      }

      savedInstagramRef.current = form.instagram;

      // Sincronizăm numele și în user_metadata (nu doar în profiles) — mai
      // multe locuri din aplicație (texte de notificare etc.) au nevoie de un
      // nume afișabil sincron, fără un query separat către profiles.
      supabase.auth.updateUser({ data: { prenume: form.prenume, nume: form.nume } }).catch(() => {});

      setEditing(false);
      setView("profile");
      onProfileSaved && onProfileSaved();
    } catch (err) {
      alert("Eroare la salvare: " + err.message);
    }
    setSaving(false);
  };

  const handleRemoveAttending = async (eventId) => {
    const idStr = String(eventId);
    await supabase.from("attendances").delete().eq("event_id", idStr).eq("user_id", user.id);
    // Evenimentele la care participi printr-o cerere acceptată (locație
    // ascunsă) nu au niciodată un rând în "attendances" (vezi
    // loadAttendingAndLiked) — ștergerea de mai sus nu are ce șterge pentru
    // ele, deci fără asta "Renunț" nu făcea nimic real, evenimentul revenea
    // la următorul refresh.
    if (idStr.startsWith("posted_")) {
      await supabase.from("attendance_requests").delete()
        .eq("event_id", idStr.slice("posted_".length))
        .eq("requester_id", user.id)
        .eq("status", "accepted");
    }
    setAttendingEvents(prev => prev.filter(e => e.id !== eventId));
  };

  // "Șterge" arhivează, nu mai șterge definitiv — evenimentul dispare din
  // feed/căutare/hartă, dar rămâne recuperabil din Arhivă.
  // Baza de date îi anunță singură pe participanți că nu mai are loc.
  const handleArchivePosted = async (id) => {
    const event = myPostedEvents.find(e => e.id === id);
    const { error } = await supabase.from("posted_events").update({ archived: true }).eq("id", id);
    if (error) return "Nu s-a putut anula. Încearcă din nou.";
    setMyPostedEvents(prev => prev.filter(e => e.id !== id));
    if (event) setArchivedEvents(prev => [{ ...event, archived: true }, ...prev]);
  };

  const handleRestorePosted = async (id) => {
    const event = archivedEvents.find(e => e.id === id);
    await supabase.from("posted_events").update({ archived: false }).eq("id", id);
    setArchivedEvents(prev => prev.filter(e => e.id !== id));
    if (event) setMyPostedEvents(prev => [{ ...event, archived: false }, ...prev]);
  };

  const handlePermanentDeletePosted = async (id) => {
    if (!window.confirm("Ștergi definitiv acest eveniment? Nu mai poate fi recuperat.")) return;
    await supabase.from("posted_events").delete().eq("id", id);
    setArchivedEvents(prev => prev.filter(e => e.id !== id));
  };

  // Șterge definitiv contul. ORDINEA CONTEAZĂ: ștergem întâi datele proprii
  // (storage + tabele), cât timp sesiunea curentă e încă validă. Abia la final
  // apelăm Edge Function-ul care șterge rândul din auth.users — asta invalidează
  // sesiunea, deci orice cerere ulterioară cu ea ar eșua (silențios, fiindcă
  // .delete() din Supabase nu aruncă eroare, doar o returnează necitit — dacă
  // ștergeam contul de autentificare primul, tot ce urma mai jos părea că merge,
  // dar nu ștergea de fapt nimic).
  const handleDeleteAccount = async () => {
    if (normalizeConfirmText(deleteConfirmText) !== "STERGE") return;
    setDeletingAccount(true);
    try {
      const avatarPath = extractStoragePath(profile?.avatar_url, "avatars");
      if (avatarPath) await supabase.storage.from("avatars").remove([avatarPath]);

      const coverPaths = myPostedEvents.map(e => extractStoragePath(e.cover_url, "covers")).filter(Boolean);
      if (coverPaths.length) await supabase.storage.from("covers").remove(coverPaths);

      // Ștergere explicită pe fiecare tabel, fără să ne bazăm doar pe cascadă
      // din auth.users — comentariile, cererile de participare și abonamentele
      // push conțin date personale (text scris de user, mesaj către host,
      // identificator de dispozitiv) și trebuie să dispară garantat la
      // ștergerea contului (drept la ștergere, GDPR art. 17).
      const results = await Promise.all([
        supabase.from("posted_events").delete().eq("user_id", user.id),
        supabase.from("attendances").delete().eq("user_id", user.id),
        supabase.from("likes").delete().eq("user_id", user.id),
        supabase.from("follows").delete().eq("follower_id", user.id),
        supabase.from("follows").delete().eq("following_id", user.id),
        supabase.from("comments").delete().eq("user_id", user.id),
        supabase.from("comment_likes").delete().eq("user_id", user.id),
        supabase.from("attendance_requests").delete().eq("requester_id", user.id),
        supabase.from("attendance_requests").delete().eq("host_id", user.id),
        supabase.from("push_subscriptions").delete().eq("user_id", user.id),
        supabase.from("notifications").delete().eq("user_id", user.id),
        supabase.from("event_checkins").delete().eq("user_id", user.id),
        supabase.from("usernames").delete().eq("user_id", user.id),
        supabase.from("profiles").delete().eq("user_id", user.id),
      ]);
      const firstError = results.find(r => r.error)?.error;
      if (firstError) throw firstError;

      // Ăsta e pasul care chiar șterge contul de autentificare (auth.users) —
      // dacă eșuează, userul rămâne cu login funcțional deși crede că "nu mai
      // poate fi anulat", deci NU mai ignorăm eroarea silențios ca înainte.
      const { error: fnError } = await supabase.functions.invoke("delete-account");
      if (fnError) {
        alert("Datele tale au fost șterse, dar contul de autentificare încă nu — te rugăm scrie-ne la contact@nightfeed.ro ca să finalizăm ștergerea.");
        setDeletingAccount(false);
        return;
      }

      await supabase.auth.signOut();
      onLogout && onLogout();
    } catch (err) {
      alert("Eroare la ștergerea contului: " + err.message);
      setDeletingAccount(false);
    }
  };

  const avatarSrc = avatarPreview || profile?.avatar_url;

  if (view === "loading") return (
    <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#080808" }}>
      <div style={{ color: "rgba(255,255,255,0.6)", animation: "pulse 1.5s ease-in-out infinite" }}><MoonIcon size={32} /></div>
    </div>
  );

  const isSetup = view === "setup" || editing;

  return (
    <div ref={scrollRef} style={{
      width: "100%", height: "100%", background: "#080808", overflowY: "auto", paddingBottom: 80, position: "relative",
      transform: pullDistance > 0 ? `translateY(${pullDistance}px)` : "none",
      transition: pullStartY.current ? "none" : "transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1)",
    }}>
      {(pullDistance > 0 || refreshing) && (
        <div style={{
          position: "absolute", top: 0, left: 0, right: 0, height: 90, zIndex: 5, pointerEvents: "none",
          display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: 12,
          opacity: Math.min(pullDistance / 24, 1),
        }}>
          <div style={{
            width: 42, height: 42, borderRadius: "50%", position: "relative",
            background: "rgba(10,10,12,0.9)", border: "1px solid rgba(255,255,255,0.1)",
            display: "flex", alignItems: "center", justifyContent: "center",
            boxShadow: "none",
            animation: !refreshing && pullDistance >= PULL_THRESHOLD ? "ptrPop 0.4s ease-out" : "none",
          }}>
            <svg width="42" height="42" viewBox="0 0 42 42" style={{ position: "absolute", inset: 0, animation: refreshing ? "ptrSpin 0.9s linear infinite" : "none" }}>
              <defs>
                <linearGradient id="ptrGradProfile" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#FF3366" />
                  <stop offset="100%" stopColor="#FF3366" />
                </linearGradient>
              </defs>
              <circle cx="21" cy="21" r="17" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="2.5" />
              <circle
                cx="21" cy="21" r="17" fill="none" stroke="url(#ptrGradProfile)" strokeWidth="2.5" strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 17}
                strokeDashoffset={refreshing ? 2 * Math.PI * 17 * 0.25 : 2 * Math.PI * 17 * (1 - Math.min(pullDistance / PULL_THRESHOLD, 1))}
                transform="rotate(-90 21 21)"
                style={{ transition: pullStartY.current ? "none" : "stroke-dashoffset 0.25s ease-out" }}
              />
            </svg>
            <div style={{
              display: "flex", color: pullDistance >= PULL_THRESHOLD || refreshing ? "#FF3366" : "rgba(255,255,255,0.5)",
              transform: `scale(${refreshing ? 1 : 0.6 + Math.min(pullDistance / PULL_THRESHOLD, 1) * 0.4}) rotate(${refreshing ? 0 : Math.min(pullDistance / PULL_THRESHOLD, 1) * 360}deg)`,
              transition: pullStartY.current ? "none" : "transform 0.25s ease-out, color 0.2s",
            }}>
              <MoonIcon size={18} />
            </div>
          </div>
        </div>
      )}

      {view === "setup" && (() => {
        const steps = [
          {
            key: "avatar", title: "Adaugă o poză", subtitle: "Opțional, dar profilele cu poză primesc mult mai multă încredere",
            required: false,
            render: () => (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 8 }}>
                <div style={{ position: "relative" }}>
                  <div onClick={() => fileRef.current?.click()} style={{ width: 120, height: 120, borderRadius: "50%", background: avatarSrc ? "transparent" : "rgba(255,51,102,0.15)", border: "2px dashed rgba(255,51,102,0.4)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", overflow: "hidden" }}>
                    {avatarSrc ? <img src={avatarSrc} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ color: "rgba(255,51,102,0.6)" }}><CameraIcon size={38} /></span>}
                  </div>
                  {avatarSrc && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setCropSource({ url: avatarSrc }); }}
                      title="Ajustează poza actuală"
                      style={{ position: "absolute", bottom: -2, right: -2, width: 32, height: 32, borderRadius: "50%", background: "#FF3366", border: "2px solid #080808", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "#fff" }}
                    >
                      <PencilIcon size={14} />
                    </button>
                  )}
                </div>
                <input ref={fileRef} type="file" accept="image/*" onChange={handleAvatarChange} style={{ display: "none" }} />
                <div style={{ fontSize: 12, color: "rgba(255,255,255,0.3)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginTop: 10 }}>Apasă pentru poză</div>
              </div>
            ),
          },
          {
            key: "prenume", title: "Cum te cheamă?", subtitle: "Prenumele tău",
            required: true, valid: !!form.prenume,
            render: () => (
              <input autoFocus type="text" placeholder="ex: Ion" value={form.prenume} onChange={e => setForm(f => ({ ...f, prenume: e.target.value }))}
                style={{ width: "100%", padding: "16px 18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "#fff", fontSize: 18, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none" }} />
            ),
          },
          {
            key: "nume", title: "Și numele de familie?", subtitle: "Apare pe profilul tău",
            required: true, valid: !!form.nume,
            render: () => (
              <input autoFocus type="text" placeholder="ex: Popescu" value={form.nume} onChange={e => setForm(f => ({ ...f, nume: e.target.value }))}
                style={{ width: "100%", padding: "16px 18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "#fff", fontSize: 18, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none" }} />
            ),
          },
          {
            key: "varsta", title: "Data nașterii", subtitle: "Calculăm automat vârsta, vizibilă pe profil",
            required: false,
            render: () => (
              <>
                <input
                  autoFocus type="date" max={todayISO} value={birthdate}
                  onChange={e => { setBirthdate(e.target.value); setForm(f => ({ ...f, varsta: calcAge(e.target.value) })); }}
                  style={{ width: "100%", padding: "16px 18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "#fff", fontSize: 18, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none", colorScheme: "dark" }}
                />
                {birthdate && form.varsta < 16 && (
                  <div style={{ fontSize: 12, color: "#FF3366", marginTop: 8 }}>NightFeed e doar pentru 16+.</div>
                )}
              </>
            ),
          },
          {
            key: "gen", title: "Genul tău", subtitle: null,
            required: false,
            render: () => (
              <div style={{ display: "flex", gap: 10 }}>
                {["Masculin", "Feminin"].map(g => (
                  <button key={g} onClick={() => setForm(f => ({ ...f, gen: g }))} style={{ flex: 1, padding: "16px 0", borderRadius: 14, background: form.gen === g ? "rgba(255,51,102,0.2)" : "rgba(255,255,255,0.06)", border: `1px solid ${form.gen === g ? "rgba(255,51,102,0.5)" : "rgba(255,255,255,0.1)"}`, color: form.gen === g ? "#FF3366" : "rgba(255,255,255,0.5)", fontSize: 15, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontWeight: form.gen === g ? 700 : 400, cursor: "pointer" }}>
                    {g}
                  </button>
                ))}
              </div>
            ),
          },
          {
            key: "hobby", title: "Bio", subtitle: "Câteva cuvinte despre tine",
            required: false,
            render: () => (
              <textarea
                autoFocus rows={4} placeholder="Câteva cuvinte despre tine" value={form.hobby}
                onChange={e => setForm(f => ({ ...f, hobby: e.target.value }))}
                style={{ width: "100%", padding: "16px 18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "#fff", fontSize: 16, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none", resize: "none" }}
              />
            ),
          },
          {
            // Prompt gen Hinge/Tinder — arată direct pe cererea de participare
            // trimisă unui host, ca să-și dea seama repede cui îi acceptă
            // cererea, nu doar un nume și o poză generică.
            key: "prompt_answer", title: "Ce cauți la o ieșire?", subtitle: "Apare hosturilor când ceri să participi la o petrecere",
            required: false,
            render: () => (
              <textarea
                autoFocus rows={3} placeholder="ex: cunoscut oameni noi, dans, o bere relaxată..." value={form.prompt_answer}
                onChange={e => setForm(f => ({ ...f, prompt_answer: e.target.value }))}
                style={{ width: "100%", padding: "16px 18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "#fff", fontSize: 16, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none", resize: "none" }}
              />
            ),
          },
          {
            key: "instagram", title: "Instagram", subtitle: "Opțional — ajută hosturile să te verifice înainte să te accepte",
            required: false,
            render: () => (
              <input autoFocus type="text" placeholder="ex: @nume.prenume" value={form.instagram} onChange={e => setForm(f => ({ ...f, instagram: e.target.value }))}
                style={{ width: "100%", padding: "16px 18px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "#fff", fontSize: 18, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none" }} />
            ),
          },
          {
            key: "final", title: "Ultimul pas", subtitle: "Confirmă și ești gata de NightFeed",
            required: false, isFinal: true,
            render: () => (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
                  <input type="checkbox" checked={acceptedTerms} onChange={e => setAcceptedTerms(e.target.checked)} style={{ marginTop: 2, width: 16, height: 16, accentColor: "#FF3366", flexShrink: 0 }} />
                  <span style={{ fontSize: 13, color: "rgba(255,255,255,0.5)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", lineHeight: 1.5 }}>
                    Am citit și accept <span onClick={() => setShowLegal(true)} style={{ color: "#FF3366", textDecoration: "underline", cursor: "pointer" }}>Termenii și Politica de Confidențialitate</span>
                  </span>
                </label>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
                  <input type="checkbox" checked={confirmedAge} onChange={e => setConfirmedAge(e.target.checked)} style={{ marginTop: 2, width: 16, height: 16, accentColor: "#FF3366", flexShrink: 0 }} />
                  <span style={{ fontSize: 13, color: "rgba(255,255,255,0.5)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", lineHeight: 1.5 }}>Confirm că am cel puțin 16 ani</span>
                </label>
              </div>
            ),
          },
        ];
        const step = steps[wizardStep];
        const canAdvance = !step.required || step.valid;
        return (
          <div style={{ padding: "calc(50px + env(safe-area-inset-top, 0px)) 20px 20px", display: "flex", flexDirection: "column", minHeight: "100%", boxSizing: "border-box" }}>
            {/* Fără asta, cineva ajuns aici din greșeală (cont greșit, s-a
                răzgândit) rămânea complet blocat — Navbar-ul și orice altă
                ieșire sunt ascunse intenționat cât timp nu există un profil. */}
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
              <button onClick={() => { if (window.confirm("Te deloghezi? Poți relua crearea profilului oricând.")) onLogout && onLogout(); }} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.35)", fontSize: 12, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: "pointer", padding: "4px 0" }}>
                Nu ești tu? Delogare
              </button>
            </div>

            {/* Progres — puncte, unul per pas, ca la Tinder */}
            <div style={{ display: "flex", gap: 5, marginBottom: 28 }}>
              {steps.map((s, i) => (
                <div key={s.key} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= wizardStep ? "#FF3366" : "rgba(255,255,255,0.1)" }} />
              ))}
            </div>

            <div key={step.key} style={{ animation: "tabSlideFromRight 0.3s cubic-bezier(0.16,1,0.3,1)", flex: 1 }}>
              <div style={{ fontSize: 24, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: step.subtitle ? 6 : 24 }}>{step.title}</div>
              {step.subtitle && <div style={{ fontSize: 13, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 24, lineHeight: 1.5 }}>{step.subtitle}</div>}
              {step.render()}
            </div>

            <div style={{ display: "flex", gap: 8, marginTop: 24 }}>
              {wizardStep > 0 && (
                <button onClick={() => setWizardStep(s => s - 1)} style={{ flex: 1, padding: "14px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "rgba(255,255,255,0.6)", fontSize: 15, fontWeight: 600, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: "pointer" }}>
                  Înapoi
                </button>
              )}
              {step.isFinal ? (
                <button onClick={handleSave} disabled={saving} style={{ flex: 2, padding: "14px", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, background: saving ? "rgba(255,51,102,0.4)" : "#FF3366", border: "none", borderRadius: 14, color: "#fff", fontSize: 16, fontWeight: 700, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: saving ? "not-allowed" : "pointer", boxShadow: "none" }}>
                  {saving ? "Se salvează..." : <>Creează profilul <RocketIcon size={16} /></>}
                </button>
              ) : (
                <button onClick={() => canAdvance && setWizardStep(s => s + 1)} disabled={!canAdvance} style={{ flex: 2, padding: "14px", background: canAdvance ? "#FF3366" : "rgba(255,255,255,0.06)", border: "none", borderRadius: 14, color: canAdvance ? "#fff" : "rgba(255,255,255,0.3)", fontSize: 16, fontWeight: 700, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: canAdvance ? "pointer" : "not-allowed" }}>
                  Continuă
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {editing && (
        <div style={{ padding: "calc(50px + env(safe-area-inset-top, 0px)) 20px 20px", animation: "slideUp 0.3s ease-out" }}>
          <div style={{ fontSize: 22, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 4 }}>Editează profilul</div>
          <div style={{ fontSize: 12, color: "rgba(255,255,255,0.35)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 28 }}>Apare pe NightFeed</div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginBottom: 28 }}>
            <div style={{ position: "relative" }}>
              <div onClick={() => fileRef.current?.click()} style={{ width: 90, height: 90, borderRadius: "50%", background: avatarSrc ? "transparent" : "rgba(255,51,102,0.15)", border: "2px dashed rgba(255,51,102,0.4)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", overflow: "hidden" }}>
                {avatarSrc ? <img src={avatarSrc} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ color: "rgba(255,51,102,0.6)" }}><CameraIcon size={30} /></span>}
              </div>
              {avatarSrc && (
                <button
                  onClick={(e) => { e.stopPropagation(); setCropSource({ url: avatarSrc }); }}
                  title="Ajustează poza actuală"
                  style={{ position: "absolute", bottom: -2, right: -2, width: 28, height: 28, borderRadius: "50%", background: "#FF3366", border: "2px solid #080808", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "#fff" }}
                >
                  <PencilIcon size={13} />
                </button>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*" onChange={handleAvatarChange} style={{ display: "none" }} />
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.3)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginTop: 8 }}>Apasă pentru poză</div>
          </div>

          {[
            { key: "prenume", label: "Prenume", placeholder: "ex: Ion", type: "text" },
            { key: "nume", label: "Nume", placeholder: "ex: Popescu", type: "text" },
          ].map(field => (
            <div key={field.key} style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6, }}>{field.label}</div>
              <input type={field.type} placeholder={field.placeholder} value={form[field.key]} onChange={e => setForm(f => ({ ...f, [field.key]: e.target.value }))}
                style={{ width: "100%", padding: "12px 16px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, color: "#fff", fontSize: 15, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none" }} />
            </div>
          ))}

          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6, }}>Data nașterii</div>
            <input
              type="date" max={todayISO} value={birthdate}
              onChange={e => { setBirthdate(e.target.value); setForm(f => ({ ...f, varsta: calcAge(e.target.value) })); }}
              style={{ width: "100%", padding: "12px 16px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, color: "#fff", fontSize: 15, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none", colorScheme: "dark" }}
            />
            {/* Nu știm data exactă din vârsta deja salvată — arătăm doar
                vârsta curentă ca reper, cât timp nu alegi o dată nouă aici. */}
            {!birthdate && form.varsta ? (
              <div style={{ fontSize: 11, color: "rgba(255,255,255,0.3)", marginTop: 6 }}>Vârstă actuală: {form.varsta} ani</div>
            ) : birthdate && form.varsta < 16 ? (
              <div style={{ fontSize: 11, color: "#FF3366", marginTop: 6 }}>NightFeed e doar pentru 16+.</div>
            ) : null}
          </div>

          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6, }}>Bio</div>
            <textarea
              rows={3} placeholder="Câteva cuvinte despre tine" value={form.hobby}
              onChange={e => setForm(f => ({ ...f, hobby: e.target.value }))}
              style={{ width: "100%", padding: "12px 16px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, color: "#fff", fontSize: 15, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none", resize: "none" }}
            />
          </div>

          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6, }}>Ce cauți la o ieșire?</div>
            <textarea
              rows={3} placeholder="ex: cunoscut oameni noi, dans, o bere relaxată..." value={form.prompt_answer}
              onChange={e => setForm(f => ({ ...f, prompt_answer: e.target.value }))}
              style={{ width: "100%", padding: "12px 16px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, color: "#fff", fontSize: 15, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none", resize: "none" }}
            />
          </div>

          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6, }}>Instagram</div>
            <input type="text" placeholder="ex: @nume.prenume" value={form.instagram} onChange={e => setForm(f => ({ ...f, instagram: e.target.value }))}
              style={{ width: "100%", padding: "12px 16px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 12, color: "#fff", fontSize: 15, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none" }} />
          </div>

          <div style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 8, }}>Gen</div>
            <div style={{ display: "flex", gap: 8 }}>
              {["Masculin", "Feminin"].map(g => (
                <button key={g} onClick={() => setForm(f => ({ ...f, gen: g }))} style={{ flex: 1, padding: "10px 0", borderRadius: 12, background: form.gen === g ? "rgba(255,51,102,0.2)" : "rgba(255,255,255,0.06)", border: `1px solid ${form.gen === g ? "rgba(255,51,102,0.5)" : "rgba(255,255,255,0.1)"}`, color: form.gen === g ? "#FF3366" : "rgba(255,255,255,0.5)", fontSize: 13, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", fontWeight: form.gen === g ? 700 : 400, cursor: "pointer" }}>
                  {g}
                </button>
              ))}
            </div>
          </div>

          <button onClick={handleSave} disabled={saving} style={{ width: "100%", padding: "14px", background: saving ? "rgba(255,51,102,0.4)" : "#FF3366", border: "none", borderRadius: 14, color: "#fff", fontSize: 16, fontWeight: 700, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: saving ? "not-allowed" : "pointer", boxShadow: "none" }}>
            {saving ? "Se salvează..." : "Salvează modificările"}
          </button>
          <button onClick={() => { setEditing(false); setAvatarPreview(null); }} style={{ width: "100%", padding: "12px", background: "none", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14, color: "rgba(255,255,255,0.4)", fontSize: 14, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: "pointer", marginTop: 10 }}>Anulează</button>
        </div>
      )}

      {!isSetup && profile && (
        <div style={{ position: "relative", animation: "slideUp 0.3s ease-out" }}>
          <div style={{ position: "absolute", top: 14, right: 16, zIndex: 6, display: "flex", gap: 8 }}>
            {/* Clopoțelul separat a dispărut — Notificări e acum un tab propriu
                (implicit la deschiderea Profilului), nu mai are sens un al
                doilea acces la același conținut. */}
            {/* Pe desktop (fără pull-to-refresh) — butonul de refresh stă în
                același rând cu Setările, nu mai e fix peste ele în colț. */}
            {isMouseDevice && (
              <button
                onClick={doRefresh}
                disabled={refreshing}
                title="Reîmprospătează"
                style={{
                  width: 32, height: 32, borderRadius: 10, padding: 0, cursor: refreshing ? "default" : "pointer",
                  background: "#141418", border: "1px solid rgba(255,255,255,0.12)",
                  color: "rgba(255,255,255,0.75)", display: "flex", alignItems: "center", justifyContent: "center",
                  animation: "fadeIn 0.3s ease-out",
                }}
              >
                <RefreshIcon size={15} style={{ animation: refreshing ? "ptrSpin 0.9s linear infinite" : "none" }} />
              </button>
            )}
            <button onClick={() => setShowSettings(true)} style={{
              width: 32, height: 32, borderRadius: 10, color: "rgba(255,255,255,0.85)",
              display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0,
              border: "1px solid rgba(255,255,255,0.12)", background: "#141418",
            }}>
              <GearIcon size={15} />
            </button>
          </div>
          <div style={{ padding: "calc(50px + env(safe-area-inset-top, 0px)) 20px 20px", borderBottom: "1px solid rgba(255,255,255,0.06)", display: "flex", alignItems: "center", gap: 16 }}>
            <div
              onClick={() => profile.avatar_url && setShowOwnPhoto(true)}
              style={{ width: 70, height: 70, borderRadius: "50%", background: "#26262c", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, overflow: "hidden", flexShrink: 0, border: "2px solid rgba(255,51,102,0.4)", cursor: profile.avatar_url ? "pointer" : "default" }}
            >
              {profile.avatar_url ? <img src={profile.avatar_url} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <MoonIcon size={26} style={{ color: "#fff" }} />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>{profile.prenume} {profile.nume}</div>
              <div style={{ display: "flex", gap: 14, marginTop: 6 }}>
                <button onClick={() => setFollowSheet("followers")} style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex", alignItems: "baseline", gap: 4 }}>
                  <span style={{ fontSize: 15, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>{followerCount}</span>
                  <span style={{ fontSize: 13.5, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>urmăritori</span>
                </button>
                <button onClick={() => setFollowSheet("following")} style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex", alignItems: "baseline", gap: 4 }}>
                  <span style={{ fontSize: 15, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>{followingCount}</span>
                  <span style={{ fontSize: 13.5, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>urmărește</span>
                </button>
              </div>
              <div style={{ fontSize: 12, color: "rgba(255,255,255,0.35)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginTop: 6 }}>
                {profile.varsta ? `${profile.varsta} ani` : ""}{profile.gen ? ` · ${profile.gen}` : ""}
              </div>
              {profile.hobby && <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "rgba(255,255,255,0.4)", marginTop: 4 }}><TargetIcon size={12} /> {profile.hobby}</div>}
              {user?.email && <div style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: "rgba(255,255,255,0.25)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginTop: 4 }}><EnvelopeIcon size={11} /> {user.email}</div>}
            </div>
          </div>

          {/* 2 secțiuni ale Profilului — Postate (implicit la deschidere, unde
              trăiește și accesul la Cereri, per eveniment — vezi meniul ⋮ din
              fiecare card) și Particip. Notificările au acum tab propriu în
              bara de jos (vezi App.jsx). Chip-uri, în același stil cu
              filtrele de pe Hartă (Toate/Oficial/Neoficial/...). */}
          <div style={{ display: "flex", justifyContent: "center", padding: "16px 20px", gap: 8, borderBottom: "1px solid rgba(255,255,255,0.06)", overflowX: "auto" }}>
            {[
              { id: "posted", label: "Postate", Icon: OutboxIcon, badge: pendingRequestsCount },
              { id: "attending", label: "Particip", Icon: CheckCircleIcon },
            ].map(tab => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    flexShrink: 0, padding: "6px 12px", borderRadius: 20, cursor: "pointer",
                    background: isActive ? "rgba(255,51,102,0.9)" : "rgba(8,8,10,0.92)",
                    border: `1px solid ${isActive ? "#FF3366" : "rgba(255,255,255,0.25)"}`,
                    color: isActive ? "#fff" : "rgba(255,255,255,0.85)",
                    fontSize: 12, fontWeight: 700, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
                    backdropFilter: "blur(10px)", display: "flex", alignItems: "center", gap: 5,
                    transition: "all 0.2s", boxShadow: isActive ? "0 0 16px rgba(255,51,102,0.5)" : "none",
                  }}
                >
                  <tab.Icon size={13} /> {tab.label}
                  {!!tab.badge && (
                    <span style={{ minWidth: 16, height: 16, padding: "0 4px", borderRadius: 8, background: isActive ? "rgba(255,255,255,0.3)" : "#FF3366", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9, fontWeight: 800, color: "#fff" }}>
                      {tab.badge > 9 ? "9+" : tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div key={activeTab + postedView} style={{ padding: "8px 16px", display: "flex", flexDirection: "column", gap: 10, animation: "fadeIn 0.2s ease-out" }}>
            {activeTab === "posted" && (
              <div style={{ display: "flex", gap: 8, marginBottom: 2 }}>
                {[{ id: "active", label: "Active" }, { id: "archived", label: `Arhivă${archivedEvents.length ? ` (${archivedEvents.length})` : ""}` }].map(v => (
                  <button
                    key={v.id}
                    onClick={() => setPostedView(v.id)}
                    style={{
                      flex: 1, padding: "8px 10px", borderRadius: 10, cursor: "pointer",
                      background: postedView === v.id ? "rgba(255,51,102,0.12)" : "rgba(255,255,255,0.03)",
                      border: `1px solid ${postedView === v.id ? "rgba(255,51,102,0.35)" : "rgba(255,255,255,0.07)"}`,
                      color: postedView === v.id ? "#FF3366" : "rgba(255,255,255,0.5)",
                      fontSize: 12, fontWeight: postedView === v.id ? 700 : 500, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
                    }}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            )}
            {activeTab === "posted" ? (
              postedView === "active" ? (
              myPostedEvents.length === 0 ? (
                <div style={{ textAlign: "center", padding: "50px 24px", color: "rgba(255,255,255,0.4)" }}>
                  <div style={{ width: 64, height: 64, borderRadius: 20, margin: "0 auto 16px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,0.4)" }}><OutboxIcon size={28} /></div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "rgba(255,255,255,0.7)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6 }}>Niciun eveniment postat</div>
                  <div style={{ fontSize: 13, color: "rgba(255,255,255,0.4)", lineHeight: 1.5 }}>Creează primul tău eveniment din butonul + de jos.</div>
                </div>
              ) : myPostedEvents.map(event => (
                <div key={event.id} style={{ borderRadius: 14, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", padding: "14px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <div style={{ width: 44, height: 44, borderRadius: 10, background: event.type === "official" ? "rgba(255,51,102,0.2)" : "rgba(255,184,0,0.2)", display: "flex", alignItems: "center", justifyContent: "center", color: event.type === "official" ? "#FF3366" : "#FFB800", flexShrink: 0 }}>
                      {event.type === "official" ? <LightningIcon size={18} /> : <HouseIcon size={18} />}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 15, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>{event.title}</div>
                      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginTop: 2 }}>{event.date} · {formatPrice(event.price) || "Gratuit"}</div>
                      <div style={{ marginTop: 4, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        {/* verified privește doar evenimentele oficiale (au nevoie
                            de aprobare manuală înainte să apară în feed) — cele
                            neoficiale sunt deja live indiferent de acest flag, deci
                            "În așteptare" pe ele era doar confuz, fără nicio bază reală. */}
                        {event.type === "official" && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 3, padding: "2px 8px", borderRadius: 10, background: event.verified ? "rgba(0,200,100,0.15)" : "rgba(255,184,0,0.15)", border: `1px solid ${event.verified ? "rgba(0,200,100,0.3)" : "rgba(255,184,0,0.3)"}`, fontSize: 10, color: event.verified ? "#00C864" : "#FFB800", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
                            {event.verified ? <><CheckCircleIcon size={11} /> Verificat</> : <><ClockIcon size={11} /> În așteptare</>}
                          </span>
                        )}
                        {event.code && (
                          <button
                            onClick={() => copyCode(event.code)}
                            style={{ padding: "2px 8px", borderRadius: 10, background: copiedCode === event.code ? "rgba(0,200,100,0.15)" : "rgba(255,51,102,0.12)", border: `1px solid ${copiedCode === event.code ? "rgba(0,200,100,0.3)" : "rgba(255,51,102,0.25)"}`, fontSize: 10, color: copiedCode === event.code ? "#00C864" : "#FF3366", fontFamily: "ui-monospace, 'SF Mono', Menlo, Monaco, monospace", letterSpacing: "0.1em", cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}
                          >
                            {copiedCode === event.code ? <><CheckCircleIcon size={11} /> Copiat!</> : <><KeyIcon size={11} /> {event.code}</>}
                          </button>
                        )}
                      </div>
                    </div>
                    <ActionMenu items={[
                      { label: "Insights", icon: <InfoIcon size={14} />, onClick: () => setInfoEvent(event) },
                      // "Cereri" doar la homemade cu locație ascunsă (singurele
                      // care chiar folosesc attendance_requests) — "Scanează"
                      // doar la oficiale (singurele cu bilete QR reale, vezi
                      // 2026-08-19c_official_qr_and_max_participants.sql).
                      // Înainte apăreau la orice eveniment postat, indiferent
                      // de tip, deși cealaltă jumătate nu făcea nimic real.
                      ...(event.type === "homemade" && !event.location_visible
                        ? [{ label: "Cereri", icon: <EnvelopeIcon size={14} />, onClick: () => { setRequestsInitialTab("incoming"); setShowRequests(event.id); } }]
                        : []),
                      ...(event.type === "official"
                        ? [{ label: "Scanează", icon: <ScanIcon size={14} />, onClick: () => setScannerEvent(event), color: "#00C864" }]
                        : []),
                      { label: "Editează", icon: <PencilIcon size={14} />, onClick: () => setEditingEvent(event) },
                      { label: "Anulează", icon: <OutboxIcon size={14} />, onClick: () => setCancelEvent(event), color: "#FF3366" },
                    ]} />
                  </div>
                </div>
              ))
              ) : (
                archivedEvents.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "50px 24px", color: "rgba(255,255,255,0.4)" }}>
                    <div style={{ width: 64, height: 64, borderRadius: 20, margin: "0 auto 16px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,0.4)" }}><OutboxIcon size={28} /></div>
                    <div style={{ fontSize: 16, fontWeight: 700, color: "rgba(255,255,255,0.7)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6 }}>Arhiva e goală</div>
                    <div style={{ fontSize: 13, color: "rgba(255,255,255,0.4)", lineHeight: 1.5 }}>Evenimentele pe care le anulezi apar aici.</div>
                  </div>
                ) : archivedEvents.map(event => (
                  <div key={event.id} style={{ borderRadius: 14, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)", padding: "14px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <div style={{ width: 44, height: 44, borderRadius: 10, background: event.type === "official" ? "rgba(255,51,102,0.2)" : "rgba(255,184,0,0.2)", display: "flex", alignItems: "center", justifyContent: "center", color: event.type === "official" ? "#FF3366" : "#FFB800", flexShrink: 0 }}>
                        {event.type === "official" ? <LightningIcon size={18} /> : <HouseIcon size={18} />}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 15, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>{event.title}</div>
                        <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginTop: 2 }}>{event.date} · {formatPrice(event.price) || "Gratuit"}</div>
                      </div>
                      <ActionMenu items={[
                        { label: "Info", icon: <InfoIcon size={14} />, onClick: () => setInfoEvent(event) },
                        { label: "Restaurează", icon: <CheckCircleIcon size={14} />, onClick: () => handleRestorePosted(event.id), color: "#00C864" },
                        { label: "Șterge definitiv", icon: <WarningIcon size={14} />, onClick: () => handlePermanentDeletePosted(event.id), color: "#FF3366" },
                      ]} />
                    </div>
                  </div>
                ))
              )
            ) : (
              (activeTab === "attending" ? attendingEvents : likedEvents).length === 0 ? (
                <div style={{ textAlign: "center", padding: "50px 24px", color: "rgba(255,255,255,0.4)" }}>
                  <div style={{ width: 64, height: 64, borderRadius: 20, margin: "0 auto 16px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,0.4)" }}>{activeTab === "attending" ? <ConfettiIcon size={28} /> : <HeartOutlineIcon size={28} />}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "rgba(255,255,255,0.7)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 6 }}>
                    {activeTab === "attending" ? "Încă nu participi nicăieri" : "Nimic apreciat încă"}
                  </div>
                  <div style={{ fontSize: 13, color: "rgba(255,255,255,0.4)", lineHeight: 1.5 }}>
                    {activeTab === "attending" ? "Explorează feed-ul și înscrie-te la ce-ți place." : "Dă like la evenimentele care te atrag din feed."}
                  </div>
                </div>
              ) : (activeTab === "attending" ? attendingEvents : likedEvents).map(event => (
                <div
                  key={event.id}
                  onClick={() => onOpenEvent && onOpenEvent(event.id)}
                  style={{ borderRadius: 14, background: event.bgColor, border: `1px solid ${event.color}30`, padding: "14px", position: "relative", cursor: onOpenEvent ? "pointer" : "default" }}
                >
                  {/* borderRadius pe gradient (nu overflow:hidden pe card) —
                      altfel meniul de 3 puncte, deschis tot ca position:absolute
                      în același card, era tăiat de overflow:hidden al părintelui. */}
                  <div style={{ position: "absolute", inset: 0, borderRadius: 14, background: `radial-gradient(ellipse at top left, ${event.color}15 0%, transparent 60%)`, pointerEvents: "none" }} />
                  <div style={{ display: "flex", alignItems: "center", gap: 12, position: "relative" }}>
                    <div style={{ width: 44, height: 44, borderRadius: 10, background: `${event.color}20`, border: `1px solid ${event.color}40`, display: "flex", alignItems: "center", justifyContent: "center", color: event.color, flexShrink: 0 }}>
                      {event.type === "official" ? <LightningIcon size={18} /> : <HouseIcon size={18} />}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 15, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>{event.title}</div>
                      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginTop: 2 }}>{event.date} · {formatPrice(event.price)}</div>
                    </div>
                    {activeTab === "attending" && (
                      <ActionMenu items={[
                        ...(myCheckins[event.id] ? [{ label: "Biletul meu", icon: <QrCodeIcon size={14} />, onClick: () => setTicketFor(myCheckins[event.id].token) }] : []),
                        { label: "Renunț", icon: <CrossCircleIcon size={14} />, onClick: () => handleRemoveAttending(event.id), color: "#FF3366" },
                      ]} />
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

        </div>
      )}

      {showSettings && createPortal(
        <SettingsPage
          onClose={() => setShowSettings(false)}
          onEditProfile={() => { setShowSettings(false); setEditing(true); }}
          onShowLiked={() => { setShowSettings(false); setActiveTab("liked"); }}
          onShowLegal={() => setShowLegal(true)}
          onShowTickets={() => { setShowSettings(false); setShowTickets(true); }}
          onShowHistory={() => { setShowSettings(false); setShowHistory(true); }}
          onShowMyRequests={() => { setShowSettings(false); setRequestsInitialTab("outgoing"); setShowRequests(true); }}
          onShowBlocked={() => setShowBlocked(true)}
          onDeleteAccount={() => setShowDeleteConfirm(true)}
          onLogout={onLogout}
          profile={profile}
          pushStatus={pushStatus}
          pushBusy={pushBusy}
          onTogglePush={handleTogglePush}
          onToggleNotifPref={toggleNotifPref}
          isAdmin={ADMIN_EMAILS.includes(user?.email)}
          onShowAdmin={() => { setShowSettings(false); setShowAdmin(true); }}
        />,
        document.body
      )}

      {showAdmin && createPortal(
        <Suspense fallback={null}><AdminPage
          onClose={() => { setShowAdmin(false); setAdminInitial(null); }}
          initialTab={adminInitial?.tab}
          initialNavState={adminInitial?.navState}
          currentUser={user}
        /></Suspense>,
        document.body
      )}

      {showLegal && createPortal(<LegalPage onClose={() => setShowLegal(false)} />, document.body)}

      {showTickets && createPortal(<MyTicketsPage user={user} onClose={() => setShowTickets(false)} onOpenEvent={onOpenEvent} />, document.body)}

      {showBlocked && createPortal(<BlockedUsersPage user={user} onClose={() => setShowBlocked(false)} />, document.body)}

      <ConfirmSheet
        open={!!cancelEvent}
        title={`Anulezi „${cancelTitle}”?`}
        body="Dispare din feed și de pe hartă, iar cei care participă sau au trimis o cerere primesc o notificare. Îl poți restaura din Arhivă."
        confirmLabel="Da, anulează"
        onConfirm={() => handleArchivePosted(cancelEvent.id)}
        onClose={() => setCancelEvent(null)}
      />

      {showHistory && createPortal(<MyHistoryPage user={user} onClose={() => setShowHistory(false)} onOpenEvent={onOpenEvent} />, document.body)}

      {showOwnPhoto && createPortal(<PhotoViewerModal src={profile?.avatar_url} onClose={() => setShowOwnPhoto(false)} />, document.body)}

      {scannerEvent && createPortal(<Suspense fallback={null}><CheckinScannerSheet event={scannerEvent} onClose={() => setScannerEvent(null)} /></Suspense>, document.body)}

      {infoEvent && createPortal(
        <EventInsightsModal
          event={infoEvent}
          rawId={infoEvent.id}
          onClose={() => setInfoEvent(null)}
          onViewProfile={onViewProfile}
          onOpenEvent={onOpenEvent}
        />,
        document.body
      )}

      {ticketFor && createPortal(
        <div onClick={() => setTicketFor(null)} style={{ position: "fixed", inset: 0, zIndex: 10350, background: "rgba(0,0,0,0.75)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, animation: "backdropIn 0.2s ease-out" }}>
          <div onClick={e => e.stopPropagation()} style={{ background: "#0f0f12", borderRadius: 24, padding: "24px", width: "100%", maxWidth: 320, textAlign: "center", border: "1px solid rgba(255,255,255,0.1)", animation: "modalPop 0.22s cubic-bezier(0.34, 1.56, 0.64, 1)" }}>
            <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
              <TicketQR token={ticketFor} />
            </div>
            <button onClick={() => setTicketFor(null)} style={{ width: "100%", padding: "12px", borderRadius: 12, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.6)", fontSize: 13, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
              <CrossCircleIcon size={13} /> Închide
            </button>
          </div>
        </div>,
        document.body
      )}

      {showDeleteConfirm && createPortal(
        <div style={{ position: "fixed", inset: 0, zIndex: 10250, background: "rgba(0,0,0,0.7)", display: "flex", alignItems: "flex-end", animation: "backdropIn 0.2s ease-out" }} onClick={() => !deletingAccount && setShowDeleteConfirm(false)}>
          <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxHeight: "85vh", overflowY: "auto", background: "#0f0f12", borderRadius: "24px 24px 0 0", padding: "22px 20px", paddingBottom: "calc(32px + env(safe-area-inset-bottom, 0px))", borderTop: "1px solid rgba(255,51,102,0.2)", animation: "slideUp 0.25s ease-out" }}>
            <div style={{ marginBottom: 12, color: "#FFB800" }}><WarningIcon size={36} /></div>
            <div style={{ fontSize: 18, fontWeight: 800, color: "#fff", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", marginBottom: 8 }}>Ștergi contul definitiv?</div>
            <div style={{ fontSize: 13, color: "rgba(255,255,255,0.5)", lineHeight: 1.6, marginBottom: 18, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
              Se șterg permanent profilul, evenimentele postate, like-urile, participările și urmăritorii tăi. Acțiunea nu poate fi anulată. Scrie <strong style={{ color: "#FF3366" }}>STERGE</strong> ca să confirmi.
            </div>
            <input
              value={deleteConfirmText}
              onChange={e => setDeleteConfirmText(e.target.value)}
              placeholder="STERGE"
              style={{ width: "100%", padding: "12px 16px", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,51,102,0.3)", borderRadius: 12, color: "#fff", fontSize: 15, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", outline: "none", marginBottom: 14, }}
            />
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(""); }} disabled={deletingAccount} style={{ flex: 1, padding: "13px", borderRadius: 14, background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.6)", fontSize: 14, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", cursor: "pointer" }}>Anulează</button>
              <button
                onClick={handleDeleteAccount}
                disabled={!isDeleteConfirmMatch || deletingAccount}
                style={{
                  flex: 1, padding: "13px", borderRadius: 14, border: "none",
                  background: isDeleteConfirmMatch ? "#FF3366" : "rgba(255,51,102,0.25)",
                  color: "#fff", fontSize: 14, fontWeight: 700, fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
                  cursor: (isDeleteConfirmMatch && !deletingAccount) ? "pointer" : "not-allowed",
                }}
              >
                {deletingAccount ? "Se șterge..." : "Șterge definitiv"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {showRequests && createPortal(
        <RequestsPage user={user} onClose={() => setShowRequests(false)} initialEventId={typeof showRequests === "string" ? showRequests : undefined} initialTab={requestsInitialTab} />,
        document.body
      )}

      {followSheet && createPortal(
        <FollowListSheet
          userId={user.id}
          mode={followSheet}
          onClose={() => setFollowSheet(null)}
          onViewProfile={(uid) => onViewProfile && onViewProfile(uid)}
        />,
        document.body
      )}

      {cropSource && createPortal(
        <AvatarCropSheet file={cropSource.file} imageUrl={cropSource.url} onCancel={() => setCropSource(null)} onConfirm={handleCropConfirm} />,
        document.body
      )}

      {editingEvent && (
        <div style={{ position: "fixed", inset: 0, zIndex: 500, background: "#080808", animation: "tabEnter 0.3s cubic-bezier(0.16,1,0.3,1)" }}>
          <Suspense fallback={null}><PostPage user={user} editEvent={editingEvent} onClose={() => { setEditingEvent(null); loadMyPostedEvents(); }} /></Suspense>
        </div>
      )}
    </div>
  );
}
