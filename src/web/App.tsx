import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { apiUrl } from "./apiBase";
import { detectLanguage, speechLang } from "../server/language.ts";

type User = {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: string;
  allergens: string[];
  budget: number | null;
  mcp_token: string;
};

type Cart = {
  restaurant_name: string | null;
  items: Array<{ dish_id: string; name: string; quantity: number; line_total: number }>;
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number | null;
  address: string;
};

type GroupDish = {
  id: string;
  name: string;
  price: number;
  restaurant_name: string;
  veg_type: string;
  cuisine?: string;
};
const GROUP_CUISINES = [
  "All",
  "South Indian",
  "North Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Desserts",
  "Healthy",
  "Seafood",
];
type Group = {
  code: string;
  host_user_id: string;
  is_host: boolean;
  status: string;
  share_path: string;
  restaurant_id?: string | null;
  restaurant_name: string | null;
  members: Array<{
    user_id: string;
    name: string;
    is_host: boolean;
    items: Array<{
      user_id: string;
      user_name: string;
      dish_id: string;
      name: string;
      quantity: number;
      price: number;
      line_total: number;
    }>;
    item_count: number;
    subtotal: number;
    delivery_share: number;
    amount_due: number;
  }>;
  items: Array<{
    user_id: string;
    user_name: string;
    dish_id: string;
    name: string;
    quantity: number;
    price: number;
    line_total: number;
  }>;
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
};
type ToolTrace = {
  name: string;
  args?: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
  ms?: number;
};
type ChatItem = { role: "user" | "genie"; text: string; traces?: ToolTrace[]; awaiting?: string };
type TimelineStep = {
  status: string;
  label: string;
  expected_at: string;
  at: string | null;
  done: boolean;
  current: boolean;
};
type Order = {
  order_id: string;
  status: string;
  restaurant_name?: string;
  eta_minutes?: number;
  events?: Array<{ status: string; at: string }>;
  timeline?: TimelineStep[];
};

type HistoryOrder = {
  order_id: string;
  status: string;
  restaurant_name: string;
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number }>;
  subtotal: number;
  delivery_fee: number;
  total: number;
  address: string;
  city: string;
  created_at: string;
};

function formatClock(value?: string | null) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function traceSummary(trace: ToolTrace) {
  const result = trace.result as Record<string, unknown> | undefined;
  if (trace.isError) {
    const error = result && typeof result === "object" ? String(result.error ?? "could not complete") : "could not complete";
    return error;
  }
  if (!result || typeof result !== "object") return trace.ms != null ? `${trace.ms} ms` : "done";
  if (Array.isArray(result.restaurants)) return `${result.restaurants.length} restaurants`;
  if (Array.isArray(result.dishes)) return `${result.dishes.length} dishes`;
  if (Array.isArray(result.items)) {
    const names = result.items
      .map((item) => (item && typeof item === "object" && "name" in item ? String((item as { name?: string }).name ?? "") : ""))
      .filter(Boolean);
    return names.length ? names.join(", ") : "cart updated";
  }
  if (result.confirmation_ready) {
    const cart = result.cart && typeof result.cart === "object" ? (result.cart as { total?: number }) : null;
    const total = result.total ?? cart?.total;
    return total != null ? `preview ready · ₹${total}` : "preview ready";
  }
  if (result.order_id) return `${result.status ?? "order"} · ${result.restaurant_name ?? result.order_id}`;
  if (result.restaurant && typeof result.restaurant === "object" && "name" in result.restaurant) {
    return String((result.restaurant as { name?: string }).name ?? "menu");
  }
  return trace.ms != null ? `${trace.ms} ms` : "done";
}

function formatHistoryWhen(value?: string | null) {
  if (!value) return "";
  return new Date(value).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function historyStatus(status: string) {
  return status.replaceAll("_", " ").toLowerCase().replace(/^\w/, (letter) => letter.toUpperCase());
}

function isChatMiss(text: string) {
  return /could not complete|please try again|could not match|could not find|nothing was added|let's start fresh|पूरा नहीं हो सका|फिर कोशिश|नहीं मिला|कुछ नहीं जोड़ा|नए सिरे से|complete nahi|phir try|nahi mila|kuch add nahi|naye sire se/i.test(
    text,
  );
}

function startFreshReply(lastUserText: string) {
  const lang = detectLanguage(lastUserText);
  if (lang === "hi") {
    return "नए सिरे से शुरू करते हैं। डिश या क्यूज़ीन बताइए, और बजट या समय सीमा हो तो वह भी लिखिए।";
  }
  if (lang === "hinglish") {
    return "Naye sire se start karte hain. Dish ya cuisine batao, aur budget ya time limit ho to woh bhi likho.";
  }
  return "Let's start fresh. Tell me the dish or cuisine you want, plus any budget or time limit, and I will look again.";
}

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];
const DIETS = [
  { id: "veg", label: "Vegetarian", hint: "No meat, fish, or egg" },
  { id: "jain", label: "Jain", hint: "Jain-friendly meals only" },
  { id: "eggetarian", label: "Eggetarian", hint: "Vegetarian plus egg" },
  { id: "nonveg", label: "Non-veg", hint: "Includes meat and seafood" },
] as const;
const ALLERGEN_LABELS: Record<string, string> = {
  dairy: "Dairy",
  gluten: "Gluten",
  soy: "Soy",
  peanut: "Peanut",
  tree_nut: "Tree nut",
  egg: "Egg",
  shellfish: "Shellfish",
};

const SUGGESTIONS = [
  { title: "Chinese tonight", prompt: "order something chinese", hint: "List only Chinese dishes" },
  { title: "Spicy with rice", prompt: "i want to eat something spicy and with rice", hint: "Match both spice and rice" },
  { title: "Masala dosa", prompt: "show me masala dosa", hint: "Show only that dish" },
  { title: "Open restaurants", prompt: "which restaurants are open?", hint: "See what is open nearby" },
  { title: "Group order", prompt: "", hint: "Share a link so friends can add dishes", action: "group" as const },
];

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function CartIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.2 7h13.1l-1.3 8.2a2 2 0 0 1-2 1.7H9.1a2 2 0 0 1-2-1.6L5.4 4.8H3" />
      <circle cx="9.2" cy="19.2" r="1.3" />
      <circle cx="16.4" cy="19.2" r="1.3" />
    </svg>
  );
}

function GroupIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="9" cy="8.2" r="2.4" />
      <circle cx="16.2" cy="9" r="2" />
      <path d="M4.6 18.2c.5-2.8 2.5-4.3 4.4-4.3s3.9 1.5 4.4 4.3" />
      <path d="M13.8 14.4c1.5.2 2.9 1.3 3.5 3.8" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8.2" r="3" />
      <path d="M5.4 18.6c.8-3.2 3.2-4.8 6.6-4.8s5.8 1.6 6.6 4.8" />
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7.2 5.4h9.6A1.8 1.8 0 0 1 18.6 7.2v11.2l-2.2-1.3-2.2 1.3-2.2-1.3-2.2 1.3-2.2-1.3-2.2 1.3V7.2A1.8 1.8 0 0 1 7.2 5.4z" />
      <path d="M9.2 9.4h5.6" />
      <path d="M9.2 12.4h5.6" />
      <path d="M9.2 15.4h3.4" />
    </svg>
  );
}

function TrackIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 15.5h9.2l1.6-4.2H20" />
      <path d="M7.2 15.5V9.8h5.2" />
      <circle cx="8" cy="17.6" r="1.4" />
      <circle cx="16.2" cy="17.6" r="1.4" />
    </svg>
  );
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 7h14" />
      <path d="M5 12h14" />
      <path d="M5 17h14" />
    </svg>
  );
}

function ClearIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 7h14" />
      <path d="M9.2 7V5.4h5.6V7" />
      <path d="M7.4 7.2 8.2 19h7.6l.8-11.8" />
    </svg>
  );
}

function LogoutIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M10 7.2V5.8A1.8 1.8 0 0 1 11.8 4h6.4A1.8 1.8 0 0 1 20 5.8v12.4A1.8 1.8 0 0 1 18.2 20h-6.4A1.8 1.8 0 0 1 10 18.2v-1.4" />
      <path d="M4 12h10.2" />
      <path d="M7.1 8.7 3.8 12l3.3 3.3" />
    </svg>
  );
}

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4.8 9.2h3.1L12 5.8v12.4L7.9 14.8H4.8z" />
      {muted ? (
        <>
          <path d="M15.2 9.2 19.4 14.8" />
          <path d="M19.4 9.2 15.2 14.8" />
        </>
      ) : (
        <>
          <path d="M15.4 9.1a3.4 3.4 0 0 1 0 5.8" />
          <path d="M17.6 7.2a6 6 0 0 1 0 9.6" />
        </>
      )}
    </svg>
  );
}

function BrandLogo() {
  return <img className="brand-mark" src="/twiggy-mark.svg" alt="Twiggy" />;
}

function profileSetupKey(userId: string) {
  return `twiggy_profile_ready_${userId}`;
}

function clearSavedAuth() {
  localStorage.removeItem("twiggy_token");
  document.cookie = "twiggy_token=; Path=/; Max-Age=0; SameSite=Lax";
  document.cookie = "twiggy_token=; Path=/; Max-Age=0; SameSite=None; Secure";
}

async function api(path: string, token?: string, init?: RequestInit) {
  const response = await fetch(apiUrl(path), {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "Request failed");
  return data;
}

export function App() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [mode, setMode] = useState<"welcome" | "login" | "signup">("welcome");
  const [needsProfileSetup, setNeedsProfileSetup] = useState(false);
  const [setupDiet, setSetupDiet] = useState("veg");
  const [setupAllergens, setSetupAllergens] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [cart, setCart] = useState<Cart | null>(null);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [order, setOrder] = useState<Order | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceOn, setVoiceOn] = useState(() => localStorage.getItem("twiggy_voice") !== "off");
  const [speaking, setSpeaking] = useState(false);
  const [groupCode, setGroupCode] = useState("");
  const [group, setGroup] = useState<Group | null>(null);
  const [groupQuery, setGroupQuery] = useState("");
  const [groupCuisine, setGroupCuisine] = useState("All");
  const [groupHits, setGroupHits] = useState<GroupDish[]>([]);
  const [groupCuisines, setGroupCuisines] = useState<string[]>(GROUP_CUISINES);
  const [groupError, setGroupError] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [groupView, setGroupView] = useState<"order" | "details">("order");
  const [activeGroups, setActiveGroups] = useState<Group[]>([]);
  const [sheet, setSheet] = useState<"cart" | "group" | "menu" | "history" | null>(null);
  const [historyOrders, setHistoryOrders] = useState<HistoryOrder[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [trackerOpen, setTrackerOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const chatEnd = useRef<HTMLDivElement>(null);
  const chatStage = useRef<HTMLElement>(null);
  const groupSheet = useRef<HTMLElement>(null);
  const groupSearch = useRef<HTMLInputElement>(null);
  const groupListEnd = useRef<HTMLDivElement>(null);
  const chatMisses = useRef(0);
  const watchingOrder = useRef<string>("");
  const voiceOnRef = useRef(voiceOn);

  const authHeaders = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  useEffect(() => {
    clearSavedAuth();
    const code = new URLSearchParams(window.location.search).get("group");
    if (code) sessionStorage.setItem("twiggy_pending_group", code.trim().toUpperCase());
  }, []);

  useEffect(() => {
    if (!token) return;
    api("/api/me", token)
      .then((data) => {
        setUser(data.user);
        setSetupDiet(data.user.diet);
        setSetupAllergens(data.user.allergens ?? []);
      })
      .catch(() => {
        clearSavedAuth();
        setToken("");
        setUser(null);
      });
  }, [token]);

  useEffect(() => {
    if (sheet !== "history" || !token) return;
    setHistoryLoading(true);
    setHistoryError("");
    api("/api/orders/history?limit=100", token)
      .then((data) => setHistoryOrders((data.orders ?? []) as HistoryOrder[]))
      .catch((err) => setHistoryError(err instanceof Error ? err.message : "Could not load order history."))
      .finally(() => setHistoryLoading(false));
  }, [sheet, token, chat.length]);

  useEffect(() => {
    if (!token) return;
    api("/api/cart", token).then(setCart).catch(() => undefined);
    api("/api/orders", token)
      .then((data) => {
        const latest = data.orders?.[0] ?? null;
        if (!latest) {
          setOrder(null);
          return;
        }
        setOrder(latest);
        if (latest.status !== "DELIVERED" && latest.status !== "CANCELLED") watchOrder(latest.order_id);
        else setTrackerOpen(false);
      })
      .catch(() => undefined);
  }, [token, chat.length]);

  useEffect(() => {
    const stage = chatStage.current;
    if (!stage) return;
    stage.scrollTo({ top: stage.scrollHeight, behavior: "smooth" });
  }, [chat, busy]);

  const groupItemsKey = (group?.items ?? [])
    .map((item) => `${item.user_id}:${item.dish_id}:${item.quantity}`)
    .join("|");

  useEffect(() => {
    if (sheet !== "group" || groupView === "details") return;
    const panel = groupSheet.current;
    const search = groupSearch.current;
    if (!panel || !search) return;
    panel.scrollTo({ top: Math.max(0, search.offsetTop - 12), behavior: "smooth" });
  }, [sheet, groupItemsKey, groupView]);

  useEffect(() => {
    if (!token || !user || needsProfileSetup) return;
    const pending = sessionStorage.getItem("twiggy_pending_group");
    const saved = pending || localStorage.getItem("twiggy_group_code");
    if (!saved) return;
    const path = pending ? `/api/groups/${saved}/join` : `/api/groups/${saved}`;
    api(path, token, pending ? { method: "POST", body: "{}" } : undefined)
      .then((data) => {
        applyGroup(data);
        if (pending) {
          sessionStorage.removeItem("twiggy_pending_group");
          setGroupView("order");
          setSheet("group");
        }
      })
      .catch((err) => {
        if (pending) sessionStorage.removeItem("twiggy_pending_group");
        else localStorage.removeItem("twiggy_group_code");
        setGroupError(err instanceof Error ? err.message : "Could not open that group.");
      });
  }, [token, user, needsProfileSetup]);

  useEffect(() => {
    if (sheet !== "group" || !token) return;
    void refreshActiveGroups();
    const timer = window.setInterval(() => {
      if (group?.code) {
        api(`/api/groups/${group.code}`, token)
          .then((data) => applyGroup(data))
          .catch(() => undefined);
      }
      void refreshActiveGroups();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [sheet, group?.code, token]);

  useEffect(() => {
    if (sheet !== "group" || !group || !token || group.status !== "open") {
      setGroupHits([]);
      return;
    }
    const query = groupQuery.trim() || (groupCuisine === "All" ? "" : groupCuisine);
    const timer = window.setTimeout(() => {
      api(`/api/groups/${group.code}/dishes?query=${encodeURIComponent(query)}`, token)
        .then((data) => {
          const dishes = (data.dishes ?? []) as GroupDish[];
          const cuisines = Array.isArray(data.cuisines) ? (data.cuisines as string[]) : [];
          if (cuisines.length) setGroupCuisines(["All", ...cuisines]);
          setGroupHits(
            groupCuisine === "All" || groupQuery.trim()
              ? dishes
              : dishes.filter((dish) => !dish.cuisine || dish.cuisine === groupCuisine),
          );
        })
        .catch((err) => setGroupError(err instanceof Error ? err.message : "Could not search dishes."));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [sheet, group?.code, group?.status, group?.restaurant_id, groupQuery, groupCuisine, token]);

  async function onAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const path = mode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const body =
        mode === "signup"
          ? {
              email: form.get("email"),
              password: form.get("password"),
              name: form.get("name"),
              city: form.get("city"),
              address: form.get("address"),
            }
          : { email: form.get("email"), password: form.get("password") };
      const data = await api(path, undefined, { method: "POST", credentials: "include", body: JSON.stringify(body) });
      setToken(data.token);
      setUser(data.user);
      setSetupDiet(data.user.diet);
      setSetupAllergens(data.user.allergens ?? []);
      if (mode === "signup") {
        setNeedsProfileSetup(true);
      } else {
        localStorage.setItem(profileSetupKey(data.user.id), "1");
        setNeedsProfileSetup(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Auth failed");
    }
  }

  async function saveSetupProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    const form = new FormData(event.currentTarget);
    setError("");
    try {
      const data = await api("/api/me", token, {
        method: "PATCH",
        body: JSON.stringify({
          name: form.get("name"),
          city: form.get("city"),
          address: form.get("address"),
          diet: setupDiet,
          allergens: setupAllergens,
          budget: form.get("budget") ? Number(form.get("budget")) : null,
        }),
      });
      localStorage.setItem(profileSetupKey(data.user.id), "1");
      setUser(data.user);
      setCart(data.cart ?? (await api("/api/cart", token)));
      setNeedsProfileSetup(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile");
    }
  }

  function openProfileEditor() {
    if (!user) return;
    setSetupDiet(user.diet);
    setSetupAllergens(user.allergens ?? []);
    setError("");
    setNeedsProfileSetup(true);
  }

  async function sendMessage(event?: FormEvent, spoken?: string) {
    event?.preventDefault();
    const message = (spoken ?? draft).trim();
    if (!message || busy) return;
    setDraft("");
    setBusy(true);
    setChat((items) => [...items, { role: "user", text: message }]);
    try {
      const response = await fetch(apiUrl("/api/genie/chat"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ message }),
      });
      if (!response.ok) throw new Error("CHAT_FAILED");
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let reply = "";
      let traces: ToolTrace[] = [];
      let awaiting = "none";
      setChat((items) => [...items, { role: "genie", text: "" }]);
      while (reader) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const eventName = chunk.match(/^event: (.+)$/m)?.[1];
          const dataLine = chunk.match(/^data: (.+)$/m)?.[1];
          if (!eventName || !dataLine) continue;
          const data = JSON.parse(dataLine);
          if (eventName === "tool") traces = [...traces, data as ToolTrace];
          if (eventName === "token") reply += data.text;
          if (eventName === "cart") setCart(data);
          if (eventName === "order") {
            setOrder(data);
            watchOrder(data.order_id);
          }
          if (eventName === "error") reply = "I could not complete that just now. Please try again.";
          if (eventName === "done") {
            if (data.reply) reply = data.reply;
            awaiting = data.awaiting ?? awaiting;
          }
          setChat((items) => {
            const next = [...items];
            next[next.length - 1] = { role: "genie", text: reply, traces, awaiting };
            return next;
          });
        }
      }
      if (/let's start fresh|नए सिरे से|naye sire se/i.test(reply)) {
        chatMisses.current = 0;
      } else if (isChatMiss(reply)) {
        chatMisses.current += 1;
        if (chatMisses.current >= 2) {
          reply = startFreshReply(message);
          setChat((items) => {
            const next = [...items];
            next[next.length - 1] = { role: "genie", text: reply };
            return next;
          });
          chatMisses.current = 0;
        }
      } else if (reply) {
        chatMisses.current = 0;
      }
      speakReply(reply);
    } catch (err) {
      chatMisses.current += 1;
      const text =
        chatMisses.current >= 2
          ? startFreshReply(message)
          : detectLanguage(message) === "hi"
            ? "अभी यह पूरा नहीं हो सका। कृपया फिर कोशिश करें।"
            : detectLanguage(message) === "hinglish"
              ? "Abhi yeh complete nahi ho saka. Please phir try karo."
              : "I could not complete that just now. Please try again.";
      if (chatMisses.current >= 2) chatMisses.current = 0;
      setChat((items) => [...items, { role: "genie", text }]);
    } finally {
      setBusy(false);
    }
  }

  async function setCartQuantity(dishId: string, nextQuantity: number) {
    const current = cart?.items.find((item) => item.dish_id === dishId);
    if (!current) return;
    const quantity = Math.max(0, Math.floor(Number(nextQuantity) || 0));
    if (quantity === current.quantity) return;
    try {
      const next = await api("/api/cart/items", token, {
        method: "POST",
        body: JSON.stringify({ dish_id: dishId, quantity: quantity - current.quantity }),
      });
      setCart(next);
    } catch {
      const refreshed = await api("/api/cart", token).catch(() => null);
      if (refreshed) setCart(refreshed);
    }
  }

  async function clearChat() {
    if (busy) return;
    setChat([]);
    setDraft("");
    chatMisses.current = 0;
    stopSpeaking();
    try {
      await api("/api/genie/reset", token, { method: "POST", body: "{}" });
    } catch {
      // The visible chat is already empty even if the session reset fails.
    }
  }

  function watchOrder(orderId: string) {
    if (watchingOrder.current === orderId) return;
    watchingOrder.current = orderId;
    const seen = new Set<string>();
    void (async () => {
      try {
        const response = await fetch(apiUrl(`/api/orders/${orderId}/stream`), {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!response.ok || !response.body) throw new Error("stream failed");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (watchingOrder.current === orderId) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n\n");
          buffer = parts.pop() ?? "";
          for (const part of parts) {
            const dataLine = part.split("\n").find((line) => line.startsWith("data: "));
            if (!dataLine) continue;
            const latest = JSON.parse(dataLine.slice(6));
            setOrder(latest);
            for (const item of latest.events ?? []) {
              const key = `${item.status}-${item.at}`;
              if (seen.has(key)) continue;
              seen.add(key);
              if (item.status === "PLACED") continue;
              if (item.status === "DELIVERED" || item.status === "CANCELLED") {
                setChat((items) => [
                  ...items,
                  {
                    role: "genie",
                    text:
                      item.status === "DELIVERED"
                        ? `Order ${latest.order_id} has been delivered.`
                        : `Order ${latest.order_id} was cancelled.`,
                  },
                ]);
              }
            }
            if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
              watchingOrder.current = "";
              setTrackerOpen(false);
              await reader.cancel();
              return;
            }
          }
        }
      } catch {
        watchingOrder.current = "";
      }
    })();
  }

  function stopSpeaking() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  function speakReply(reply: string) {
    if (!reply || !voiceOnRef.current || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(reply);
    utterance.lang = speechLang(reply);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  function toggleSpokenReplies() {
    if (voiceOnRef.current) {
      voiceOnRef.current = false;
      setVoiceOn(false);
      localStorage.setItem("twiggy_voice", "off");
      stopSpeaking();
      return;
    }
    voiceOnRef.current = true;
    setVoiceOn(true);
    localStorage.setItem("twiggy_voice", "on");
  }

  function startVoice() {
    const Speech = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Speech) {
      setChat((items) => [...items, { role: "genie", text: "Voice input is not supported in this browser." }]);
      return;
    }
    const recognition = new Speech();
    const lastUser = [...chat].reverse().find((item) => item.role === "user");
    recognition.lang = lastUser ? speechLang(lastUser.text) : "en-IN";
    recognition.onresult = (event: any) => {
      const transcript = event.results[0][0].transcript;
      setDraft(transcript);
      void sendMessage(undefined, transcript);
    };
    recognition.onend = () => setListening(false);
    setListening(true);
    recognition.start();
  }

  function applyGroup(data: Group) {
    setGroup(data);
    setGroupCode(data.code);
    setGroupError("");
    localStorage.setItem("twiggy_group_code", data.code);
  }

  function clearCurrentGroup() {
    setGroup(null);
    setGroupCode("");
    setGroupQuery("");
    setGroupCuisine("All");
    setGroupHits([]);
    localStorage.removeItem("twiggy_group_code");
  }

  async function refreshActiveGroups() {
    if (!token) return;
    try {
      const data = await api("/api/groups", token);
      setActiveGroups((data.active_groups ?? data.groups ?? []).filter((item: Group) => item.status === "open"));
    } catch {
      // Keep the last known active groups if a refresh fails.
    }
  }

  async function openActiveGroup(code: string) {
    try {
      const data = await api(`/api/groups/${code}`, token);
      applyGroup(data);
      setGroupView("order");
      await refreshActiveGroups();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not open that group.");
    }
  }

  async function createGroup() {
    try {
      const data = await api("/api/groups", token, { method: "POST", body: "{}" });
      applyGroup(data);
      await refreshActiveGroups();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not create a group.");
    }
  }

  async function joinGroup() {
    try {
      const data = await api(`/api/groups/${groupCode}/join`, token, { method: "POST", body: "{}" });
      applyGroup(data);
      await refreshActiveGroups();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not join that group.");
    }
  }

  async function leaveGroup(code = group?.code) {
    if (!code) return;
    try {
      const data = await api(`/api/groups/${code}/leave`, token, { method: "POST", body: "{}" });
      if (group?.code === code) clearCurrentGroup();
      setActiveGroups((data.active_groups ?? data.groups ?? []).filter((item: Group) => item.status === "open"));
      setGroupView("details");
      setGroupError("");
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not leave that group.");
    }
  }

  async function addGroupDish(dishId: string) {
    if (!group) return;
    try {
      const data = await api(`/api/groups/${group.code}/items`, token, {
        method: "POST",
        body: JSON.stringify({ dish_id: dishId, quantity: 1 }),
      });
      applyGroup(data);
      setGroupQuery("");
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not add that dish.");
    }
  }

  async function setGroupQuantity(dishId: string, quantity: number) {
    if (!group) return;
    try {
      const data = await api(`/api/groups/${group.code}/items`, token, {
        method: "PATCH",
        body: JSON.stringify({ dish_id: dishId, quantity }),
      });
      applyGroup(data);
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not update that dish.");
    }
  }

  async function copyGroupLink() {
    if (!group) return;
    const url = `${window.location.origin}${group.share_path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1600);
    } catch {
      setGroupError("Copy the link from the address bar after opening the group.");
    }
  }

  async function checkoutGroup() {
    if (!group) return;
    try {
      const data = await api(`/api/groups/${group.code}/checkout`, token, { method: "POST", body: "{}" });
      setCart(data.cart);
      applyGroup(data.group);
      setSheet(null);
      await sendMessage(undefined, "preview my cart");
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : "Could not checkout the group.");
    }
  }

  if (user && needsProfileSetup) {
    return (
      <main className="landing setup-shell">
        <div className="hero-photo setup-photo" />
        <div className="landing-shade" />
        <section className="setup-card glass">
          <div className="setup-top">
            <div>
              <p className="eyebrow">Twiggy Genie · Profile setup</p>
              <h1>Hello {firstName(user.name)}. How do you eat?</h1>
              <p className="lede">Diet, allergies, and delivery details stay with every order.</p>
            </div>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                clearSavedAuth();
                setToken("");
                setUser(null);
                setChat([]);
                setCart(null);
                setOrder(null);
                setMode("welcome");
                setNeedsProfileSetup(false);
                setError("");
              }}
            >
              Log out
            </button>
          </div>

          <form onSubmit={saveSetupProfile} className="setup-form">
            <section className="setup-block glass-soft">
              <h2>Delivery details</h2>
              <div className="setup-grid">
                <label>
                  Name
                  <input name="name" defaultValue={user.name} required />
                </label>
                <label>
                  City
                  <select name="city" defaultValue={user.city} required>
                    {CITIES.map((city) => (
                      <option key={city}>{city}</option>
                    ))}
                  </select>
                </label>
                <label className="span-2">
                  Location
                  <input name="address" defaultValue={user.address} required />
                </label>
              </div>
            </section>

            <section className="setup-block glass-soft">
              <h2>Food needs</h2>
              <div className="choice-grid">
                {DIETS.map((diet) => (
                  <button
                    key={diet.id}
                    type="button"
                    className={`choice ${setupDiet === diet.id ? "active" : ""}`}
                    onClick={() => setSetupDiet(diet.id)}
                  >
                    <strong>{diet.label}</strong>
                    <span>{diet.hint}</span>
                  </button>
                ))}
              </div>
              <label className="budget-field">
                Budget per order
                <input name="budget" type="number" min="50" placeholder="Optional, in ₹" defaultValue={user.budget ?? ""} />
              </label>
            </section>

            <section className="setup-block glass-soft">
              <h2>Allergies</h2>
              <p className="lede">Select anything Genie must never add to your cart.</p>
              <div className="allergy-grid">
                <button
                  type="button"
                  className={`choice ${setupAllergens.length === 0 ? "active" : ""}`}
                  onClick={() => setSetupAllergens([])}
                >
                  <strong>No allergies</strong>
                  <span>Show every safe dish for your diet</span>
                </button>
                {ALLERGENS.map((allergen) => {
                  const selected = setupAllergens.includes(allergen);
                  return (
                    <button
                      key={allergen}
                      type="button"
                      className={`choice ${selected ? "active" : ""}`}
                      onClick={() =>
                        setSetupAllergens((current) =>
                          selected ? current.filter((item) => item !== allergen) : [...current, allergen],
                        )
                      }
                    >
                      <strong>{ALLERGEN_LABELS[allergen]}</strong>
                      <span>{selected ? "Avoid this" : "Tap to avoid"}</span>
                    </button>
                  );
                })}
              </div>
            </section>

            {error && <p className="error">{error}</p>}
            <button type="submit">Save profile and continue</button>
            {localStorage.getItem(profileSetupKey(user.id)) === "1" && (
              <button type="button" className="ghost" onClick={() => setNeedsProfileSetup(false)}>
                Cancel
              </button>
            )}
          </form>
        </section>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="landing">
        <div className="hero-photo landing-photo" />
        <div className="landing-shade" />
        <section className="landing-stage">
          <div className="landing-copy">
            <div className="brand-lockup">
              <BrandLogo />
              <span>Twiggy Genie</span>
            </div>
            <h1>Come hungry. Leave delighted.</h1>
            <p className="lede">A food genie for six cities. Ask for a cuisine, a dish, or tonight’s order.</p>
            {sessionStorage.getItem("twiggy_pending_group") && (
              <p className="hint">
                You’re invited to group {sessionStorage.getItem("twiggy_pending_group")}. Log in to add dishes from the
                shared link.
              </p>
            )}
            <blockquote>“A good meal is remembered long after the last bite.”</blockquote>
          </div>
          <section className="landing-card glass">
            {mode === "welcome" ? (
              <>
                <p className="eyebrow">Start ordering</p>
                <h2>May I help you?</h2>
                <div className="landing-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setMode("login");
                    }}
                  >
                    Log in
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setError("");
                      setMode("signup");
                    }}
                  >
                    Sign up
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={onAuth} className="stack">
                <p className="eyebrow">{mode === "login" ? "Welcome back" : "New table"}</p>
                <h2>{mode === "login" ? "Log in to continue" : "Create your table"}</h2>
                {mode === "signup" && (
                  <>
                    <label className="field">
                      Name
                      <input name="name" placeholder="Name" required />
                    </label>
                    <label className="field">
                      City
                      <select name="city" defaultValue="Bengaluru" required>
                        {CITIES.map((city) => (
                          <option key={city}>{city}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      Location
                      <input name="address" placeholder="Location" required />
                    </label>
                  </>
                )}
                <label className="field">
                  Email
                  <input name="email" type="email" placeholder="Email" required />
                </label>
                <label className="field">
                  Password
                  <input name="password" type="password" placeholder="Password" required minLength={6} />
                </label>
                {error && <p className="error">{error}</p>}
                <button type="submit">{mode === "signup" ? "Sign up" : "Log in"}</button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    setError("");
                    setMode("welcome");
                  }}
                >
                  Back
                </button>
              </form>
            )}
          </section>
        </section>
      </main>
    );
  }

  const cartCount = cart?.items?.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
  const trackingOrder =
    order && order.status !== "DELIVERED" && order.status !== "CANCELLED" ? order : null;
  const currentStep =
    trackingOrder?.timeline?.find((step) => step.current) ?? trackingOrder?.timeline?.filter((step) => step.done).at(-1);

  function logOut() {
    clearSavedAuth();
    setToken("");
    setUser(null);
    setChat([]);
    setCart(null);
    setOrder(null);
    setSheet(null);
    setHistoryOrders([]);
    setHistoryError("");
    setHistoryLoading(false);
    setMode("welcome");
    setNeedsProfileSetup(false);
    setError("");
    setGroup(null);
    setGroupCode("");
    setGroupQuery("");
    setGroupCuisine("All");
    setGroupHits([]);
    setGroupError("");
    setGroupView("order");
    setActiveGroups([]);
    localStorage.removeItem("twiggy_group_code");
  }

  function closeNav() {
    setNavOpen(false);
  }

  return (
    <div className={`chat-shell ${navOpen ? "nav-open" : ""}`}>
      <div className="chat-gradient" />
      <aside className={`side-nav ${navOpen ? "open" : ""}`}>
        <div className="side-nav-top">
          <BrandLogo />
          <button
            type="button"
            className="icon-btn nav-toggle"
            onClick={() => setNavOpen((open) => !open)}
            aria-label={navOpen ? "Collapse menu" : "Expand menu"}
          >
            <MenuIcon />
          </button>
        </div>
        <nav className="side-nav-list" aria-label="Main menu">
          <button
            type="button"
            className={sheet === "cart" ? "active" : ""}
            onClick={() => {
              setSheet("cart");
              closeNav();
            }}
            aria-label="Cart"
          >
            <CartIcon />
            <span>Cart{cartCount ? ` · ${cartCount}` : ""}</span>
            {cartCount > 0 && <em className="nav-badge">{cartCount}</em>}
          </button>
          <button
            type="button"
            className={sheet === "group" ? "active" : ""}
            onClick={() => {
              setGroupView("order");
              setSheet("group");
              closeNav();
            }}
            aria-label="Group order"
          >
            <GroupIcon />
            <span>Group order</span>
          </button>
          <button
            type="button"
            className={sheet === "group" && groupView === "details" ? "active" : ""}
            onClick={() => {
              setGroupView("details");
              setSheet("group");
              closeNav();
            }}
            aria-label="Group details"
          >
            <GroupIcon />
            <span>Group details</span>
          </button>
          <button
            type="button"
            className={sheet === "history" ? "active" : ""}
            onClick={() => {
              setSheet("history");
              closeNav();
            }}
            aria-label="Order history"
          >
            <HistoryIcon />
            <span>Order history</span>
          </button>
          <button
            type="button"
            className={sheet === "menu" ? "active" : ""}
            onClick={() => {
              setSheet("menu");
              closeNav();
            }}
            aria-label="Profile"
          >
            <UserIcon />
            <span>Profile</span>
          </button>
          <button
            type="button"
            aria-label="Clear chat"
            onClick={() => {
              void clearChat();
              closeNav();
            }}
            disabled={busy || chat.length === 0}
          >
            <ClearIcon />
            <span>Clear chat</span>
          </button>
        </nav>
        <button type="button" className="ghost side-logout" onClick={logOut} aria-label="Log out">
          <LogoutIcon />
          <span>Log out</span>
        </button>
      </aside>
      <button
        type="button"
        className={`nav-scrim ${navOpen ? "show" : ""}`}
        aria-label="Close menu"
        onClick={() => setNavOpen(false)}
      />
      <header className="chat-top">
        <button type="button" className="icon-btn mobile-menu" onClick={() => setNavOpen(true)} aria-label="Open menu">
          <MenuIcon />
        </button>
        <div className="brand-lockup mobile-brand">
          <BrandLogo />
        </div>
        <button type="button" className="cart-chip" onClick={() => setSheet("cart")} aria-label="Open cart">
          Cart{cartCount ? ` · ${cartCount}` : ""}
        </button>
        <button type="button" className="avatar" onClick={() => setSheet("menu")} aria-label="Open profile menu">
          {initials(user.name)}
        </button>
      </header>

      <section ref={chatStage} className={`chat-stage ${trackingOrder ? "has-track" : ""}`}>
        {chat.length === 0 ? (
          <div className="chat-hero">
            <h1>
              Hello {firstName(user.name)}
              <br />
              May I help you?
            </h1>
            <p className="hint">
              {user.city} · {DIETS.find((diet) => diet.id === user.diet)?.label ?? user.diet}
            </p>
            <div className="suggest-grid">
              {SUGGESTIONS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  className="suggest-card"
                  disabled={busy}
                  onClick={() => {
                    if ("action" in item && item.action === "group") {
                      setGroupView("order");
                      setSheet("group");
                      return;
                    }
                    void sendMessage(undefined, item.prompt);
                  }}
                >
                  <strong>{item.title}</strong>
                  <span>{item.hint}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="messages" aria-live="polite">
            {chat.map((item, index) => (
              <article key={index} className={`bubble ${item.role}`}>
                <strong>{item.role === "user" ? "You" : "Genie"}</strong>
                <p>{item.text}</p>
                {item.role === "genie" && item.traces && item.traces.length > 0 && (
                  <details className="tool-trace">
                    <summary>
                      {item.traces.length} tool call{item.traces.length === 1 ? "" : "s"}
                    </summary>
                    <ol>
                      {item.traces.map((trace, traceIndex) => (
                        <li key={`${trace.name}-${traceIndex}`}>
                          <strong>{trace.name}</strong>
                          <span>{traceSummary(trace)}</span>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                {item.role === "genie" &&
                  index === chat.length - 1 &&
                  !busy &&
                  (item.awaiting === "confirm" || item.awaiting === "high_value") && (
                    <div className="confirm-actions">
                      <button type="button" onClick={() => void sendMessage(undefined, "yes")}>
                        Yes
                      </button>
                      <button type="button" className="ghost" onClick={() => void sendMessage(undefined, "no")}>
                        No
                      </button>
                    </div>
                  )}
              </article>
            ))}
            {busy && <p className="hint">Genie is checking the live catalogue…</p>}
            <div ref={chatEnd} />
          </div>
        )}
      </section>

      {trackingOrder && (
        <aside className={`side-track ${trackerOpen ? "open" : ""}`}>
          <button
            type="button"
            className="track-fab"
            onClick={() => setTrackerOpen((open) => !open)}
            aria-expanded={trackerOpen}
            aria-label="Toggle delivery tracking"
          >
            <TrackIcon />
            <span className="track-eta">{`${trackingOrder.eta_minutes ?? "—"}m`}</span>
          </button>
          {trackerOpen && (
            <div className="track-card">
              <div className="track-card-head">
                <div>
                  <p className="eyebrow">Delivery</p>
                  <h3>{trackingOrder.order_id}</h3>
                </div>
                <button type="button" className="ghost" onClick={() => setTrackerOpen(false)}>
                  Close
                </button>
              </div>
              <p className="track-status">{(currentStep?.label ?? trackingOrder.status).replaceAll("_", " ")}</p>
              {trackingOrder.restaurant_name && <p className="hint">{trackingOrder.restaurant_name}</p>}
              {trackingOrder.eta_minutes != null && (
                <p className="hint">About {trackingOrder.eta_minutes} min</p>
              )}
              <ol className="timeline">
                {(trackingOrder.timeline ?? []).map((step) => (
                  <li key={step.status} className={`${step.done ? "done" : ""} ${step.current ? "current" : ""}`}>
                    <span className="dot" />
                    <div>
                      <strong>{step.label}</strong>
                      <em>{formatClock(step.at ?? step.expected_at)}</em>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </aside>
      )}

      <form onSubmit={sendMessage} className="composer glass">
        <label className="sr-only" htmlFor="genie-composer">
          Message Genie
        </label>
        <input
          id="genie-composer"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="English, Hindi, or Hinglish"
        />
        <button
          type="button"
          className={`icon-btn voice-toggle ${voiceOn ? "" : "muted"} ${speaking ? "speaking" : ""}`}
          onClick={toggleSpokenReplies}
          aria-label={speaking ? "Stop speaking" : voiceOn ? "Mute spoken replies" : "Turn spoken replies on"}
          aria-pressed={!voiceOn}
        >
          <SpeakerIcon muted={!voiceOn} />
          <span>{speaking ? "Stop" : voiceOn ? "Voice" : "Muted"}</span>
        </button>
        <button type="button" className="icon-btn" onClick={startVoice} disabled={busy || listening} aria-label="Voice">
          {listening ? "…" : "Mic"}
        </button>
        <button type="submit" disabled={busy}>
          Send
        </button>
      </form>

      {sheet && (
        <div className="sheet-layer">
          <button type="button" className="sheet-scrim" aria-label="Close panel" onClick={() => setSheet(null)} />
          <section
            ref={sheet === "group" ? groupSheet : undefined}
            className={`sheet glass${sheet === "group" || sheet === "history" ? " group-sheet" : ""}`}
          >
            {sheet === "cart" && (
              <>
                <div className="chat-head">
                  <h2>Live cart</h2>
                  <button type="button" className="ghost" onClick={() => setSheet(null)}>
                    Close
                  </button>
                </div>
                <div className="metric-grid">
                  <div className="metric-tile">
                    <span>Items</span>
                    <strong>{cartCount}</strong>
                  </div>
                  <div className="metric-tile orange">
                    <span>ETA</span>
                    <strong>{cart?.eta_minutes != null ? `${cart.eta_minutes}m` : "—"}</strong>
                  </div>
                  <div className="metric-tile wide">
                    <span>Total</span>
                    <strong>₹{cart?.total ?? 0}</strong>
                  </div>
                </div>
                {!cart?.items?.length && <p className="hint">Cart is empty.</p>}
                {cart?.restaurant_name && <p className="restaurant">{cart.restaurant_name}</p>}
                <ul className="cart-list">
                  {cart?.items?.map((item) => (
                    <li key={item.dish_id}>
                      <span className="cart-item-name">{item.name}</span>
                      <div className="qty-control">
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Decrease ${item.name}`}
                          onClick={() => void setCartQuantity(item.dish_id, item.quantity - 1)}
                        >
                          −
                        </button>
                        <input
                          className="qty-input"
                          type="number"
                          min="0"
                          inputMode="numeric"
                          aria-label={`${item.name} quantity`}
                          value={item.quantity}
                          onChange={(event) => void setCartQuantity(item.dish_id, Number(event.target.value))}
                        />
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Increase ${item.name}`}
                          onClick={() => void setCartQuantity(item.dish_id, item.quantity + 1)}
                        >
                          +
                        </button>
                      </div>
                      <span className="cart-item-price">₹{item.line_total}</span>
                    </li>
                  ))}
                </ul>
                {cart && cart.items.length > 0 && (
                  <div className="totals">
                    <p>
                      <span>Subtotal</span>
                      <span>₹{cart.subtotal}</span>
                    </p>
                    <p>
                      <span>Delivery</span>
                      <span>₹{cart.delivery_fee}</span>
                    </p>
                    <p className="totals-address">{cart.address}</p>
                    <button type="button" onClick={() => { setSheet(null); void sendMessage(undefined, "preview my cart"); }}>
                      Preview order
                    </button>
                  </div>
                )}
              </>
            )}

            {sheet === "group" && (
              <>
                <div className="chat-head">
                  <h2>{groupView === "details" ? "Group details" : "Group order"}</h2>
                  <button type="button" className="ghost" onClick={() => setSheet(null)}>
                    Close
                  </button>
                </div>
                <p className="hint">
                  {groupView === "details"
                    ? "See your active groups, who is present, what they added, and how the bill is split."
                    : "Create a table, share the link, and let friends add dishes from the same restaurant."}
                </p>
                {groupError && <p className="error">{groupError}</p>}
                {groupView === "details" && (
                  <div className="group-details">
                    <section className="group-member">
                      <header>
                        <strong>Active groups</strong>
                        <span>{activeGroups.length}</span>
                      </header>
                      {!activeGroups.length && <p className="hint">You have no open groups right now.</p>}
                      {activeGroups.map((item) => (
                        <div key={item.code} className="active-group">
                          <div>
                            <strong>{item.code}</strong>
                            <p className="hint">
                              {item.restaurant_name ?? "No restaurant locked yet"} · {item.members.length} present ·{" "}
                              {item.item_count} item{item.item_count === 1 ? "" : "s"} · ₹{item.total}
                            </p>
                          </div>
                          <div className="active-group-actions">
                            <button type="button" className="ghost" onClick={() => void openActiveGroup(item.code)}>
                              Open
                            </button>
                            <button type="button" className="ghost" onClick={() => void leaveGroup(item.code)}>
                              Leave
                            </button>
                          </div>
                        </div>
                      ))}
                    </section>
                    {group && (
                      <>
                        <p className="hint">
                          Each person pays for their own dishes. Delivery ₹{group.delivery_fee} is split equally among
                          everyone present.
                        </p>
                        {group.members.map((member) => (
                          <section key={member.user_id} className="group-member">
                            <header>
                              <strong>
                                {member.name}
                                {member.is_host ? " · Host" : ""}
                              </strong>
                              <span>₹{member.amount_due}</span>
                            </header>
                            {!member.items.length && <p className="hint">No dishes added yet.</p>}
                            <ul className="cart-list">
                              {member.items.map((item) => (
                                <li key={`${member.user_id}-${item.dish_id}`}>
                                  <span className="cart-item-name">
                                    {item.quantity} × {item.name}
                                  </span>
                                  <span className="cart-item-price">₹{item.line_total}</span>
                                </li>
                              ))}
                            </ul>
                            <p className="hint">
                              Dishes ₹{member.subtotal} + delivery share ₹{member.delivery_share}
                            </p>
                          </section>
                        ))}
                        <div className="metric-tile wide">
                          <span>Group total</span>
                          <strong>₹{group.total}</strong>
                          <em>
                            Subtotal ₹{group.subtotal} + delivery ₹{group.delivery_fee}
                          </em>
                        </div>
                        {group.status === "open" && (
                          <button type="button" className="ghost" onClick={() => void leaveGroup(group.code)}>
                            Leave group
                          </button>
                        )}
                        <button type="button" className="ghost" onClick={() => setGroupView("order")}>
                          Back to group order
                        </button>
                      </>
                    )}
                    {!group && (
                      <button type="button" className="ghost" onClick={() => setGroupView("order")}>
                        Create or join a group
                      </button>
                    )}
                  </div>
                )}
                {groupView !== "details" && !group && (
                  <div className="stack">
                    <button type="button" onClick={() => void createGroup()}>
                      Create group
                    </button>
                    <label className="field">
                      Group code
                      <input
                        value={groupCode}
                        onChange={(event) => setGroupCode(event.target.value.toUpperCase())}
                        placeholder="ABC123"
                      />
                    </label>
                    <button type="button" className="ghost" onClick={() => void joinGroup()} disabled={!groupCode.trim()}>
                      Join group
                    </button>
                  </div>
                )}
                {groupView !== "details" && group && (
                  <div className="group-panel">
                    <div className="metric-grid">
                      <div className="metric-tile orange">
                        <span>Group code</span>
                        <strong>{group.code}</strong>
                        <em>{group.status === "open" ? "Open for friends" : "Checked out"}</em>
                      </div>
                      <div className="metric-tile">
                        <span>Items</span>
                        <strong>{group.item_count}</strong>
                      </div>
                      <div className="metric-tile wide">
                        <span>Subtotal</span>
                        <strong>₹{group.subtotal}</strong>
                      </div>
                    </div>
                    <div className="group-share">
                      <p className="hint">
                        {group.restaurant_name ? group.restaurant_name : "Pick the first dish to lock the restaurant."}
                      </p>
                      <button type="button" className="ghost" onClick={() => void copyGroupLink()}>
                        {copiedLink ? "Link copied" : "Copy shared link"}
                      </button>
                    </div>
                    <p className="hint">
                      Members present: {group.members.map((member) => member.name).join(", ")}
                    </p>
                    <button type="button" className="ghost" onClick={() => setGroupView("details")}>
                      Group details
                    </button>
                    {group.status === "open" && (
                      <>
                        <p className="hint">
                          {group.restaurant_name
                            ? `Add dishes from ${group.restaurant_name}. Names, prices, and veg labels are listed below.`
                            : "Pick a dish by name. The first dish locks the restaurant for everyone."}
                        </p>
                        <div className="cuisine-chips">
                          {groupCuisines.map((cuisine) => (
                            <button
                              key={cuisine}
                              type="button"
                              className={groupCuisine === cuisine ? "chip active" : "chip"}
                              onClick={() => setGroupCuisine(cuisine)}
                            >
                              {cuisine}
                            </button>
                          ))}
                        </div>
                        <label className="field">
                          Search by dish name
                          <input
                            ref={groupSearch}
                            value={groupQuery}
                            onChange={(event) => setGroupQuery(event.target.value)}
                            placeholder="Masala dosa, chicken biryani, gulab jamun"
                          />
                        </label>
                      </>
                    )}
                    {!group.items.length && (
                      <p className="hint">No dishes in the group yet. Tap Add next to a dish name.</p>
                    )}
                    <ul className="cart-list">
                      {group.items.map((item) => (
                        <li key={`${item.user_id}-${item.dish_id}`}>
                          <span className="cart-item-name">
                            {item.name}
                            <em className="hint"> · {item.user_name}</em>
                          </span>
                          {item.user_id === user.id && group.status === "open" ? (
                            <div className="qty-control">
                              <button
                                type="button"
                                className="qty-btn"
                                aria-label={`Decrease ${item.name}`}
                                onClick={() => void setGroupQuantity(item.dish_id, item.quantity - 1)}
                              >
                                −
                              </button>
                              <span>{item.quantity}</span>
                              <button
                                type="button"
                                className="qty-btn"
                                aria-label={`Increase ${item.name}`}
                                onClick={() => void setGroupQuantity(item.dish_id, item.quantity + 1)}
                              >
                                +
                              </button>
                            </div>
                          ) : (
                            <span>{item.quantity}</span>
                          )}
                          <span className="cart-item-price">₹{item.line_total}</span>
                        </li>
                      ))}
                    </ul>
                    <div ref={groupListEnd} />
                    {groupView !== "details" && groupHits.length > 0 && (
                      <>
                        <p className="hint">
                          {groupHits.length} dish{groupHits.length === 1 ? "" : "es"} available
                          {groupQuery.trim() ? ` for “${groupQuery.trim()}”` : ""}.
                        </p>
                      <ul className="dish-hits">
                        {groupHits.map((dish) => (
                          <li key={dish.id}>
                            <div>
                              <strong>{dish.name}</strong>
                              <span>
                                {dish.veg_type === "veg" ? "Veg" : dish.veg_type === "egg" ? "Egg" : "Non-veg"}
                                {dish.cuisine ? ` · ${dish.cuisine}` : ""} · {dish.restaurant_name} · ₹{dish.price}
                              </span>
                            </div>
                            <button type="button" onClick={() => void addGroupDish(dish.id)}>
                              Add
                            </button>
                          </li>
                        ))}
                      </ul>
                      </>
                    )}
                    {groupView !== "details" && group.status === "open" && !groupHits.length && (
                      <p className="hint">
                        {groupQuery.trim()
                          ? group.restaurant_name
                            ? `No ${groupQuery.trim()} at ${group.restaurant_name}. Clear the search to see that restaurant’s dishes, or remove the added items to pick another restaurant.`
                            : `No ${groupQuery.trim()} dishes in ${user.city}. Try dosa, paneer, or a cuisine chip.`
                          : "Loading dishes you can add…"}
                      </p>
                    )}
                    {groupView !== "details" &&
                      (group.is_host && group.status === "open" ? (
                        <button type="button" onClick={() => void checkoutGroup()} disabled={!group.items.length}>
                          Checkout group
                        </button>
                      ) : (
                        <p className="hint">
                          {group.status === "open"
                            ? "The host will checkout when everyone has added dishes."
                            : "This group is checked out. The host can preview and place the order."}
                        </p>
                      ))}
                    {group.status === "open" && (
                      <button type="button" className="ghost" onClick={() => void leaveGroup(group.code)}>
                        Leave group
                      </button>
                    )}
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => {
                        clearCurrentGroup();
                        setGroupView("order");
                      }}
                    >
                      Start another group
                    </button>
                  </div>
                )}
              </>
            )}

            {sheet === "history" && (
              <>
                <div className="chat-head">
                  <h2>Order history</h2>
                  <button type="button" className="ghost" onClick={() => setSheet(null)}>
                    Close
                  </button>
                </div>
                <p className="hint">Every previous order on this account, newest first.</p>
                {historyError && <p className="error">{historyError}</p>}
                {historyLoading && <p className="hint">Loading previous orders…</p>}
                {!historyLoading && !historyError && !historyOrders.length && (
                  <p className="hint">No previous orders yet. Place an order and it will show up here.</p>
                )}
                <div className="history-list">
                  {historyOrders.map((item) => (
                    <section key={item.order_id} className="history-order">
                      <header>
                        <strong>{item.restaurant_name}</strong>
                        <span>₹{item.total}</span>
                      </header>
                      <p className="hint">
                        {historyStatus(item.status)} · {formatHistoryWhen(item.created_at)}
                      </p>
                      <ul className="cart-list">
                        {item.items.map((dish) => (
                          <li key={`${item.order_id}-${dish.dish_id}`}>
                            <span className="cart-item-name">
                              {dish.quantity} × {dish.name}
                            </span>
                            <span className="cart-item-price">₹{Number(dish.quantity) * Number(dish.unit_price)}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="hint">
                        Subtotal ₹{item.subtotal} + delivery ₹{item.delivery_fee} · {item.address}, {item.city}
                      </p>
                    </section>
                  ))}
                </div>
              </>
            )}

            {sheet === "menu" && (
              <>
                <div className="chat-head">
                  <h2>You</h2>
                  <button type="button" className="ghost" onClick={() => setSheet(null)}>
                    Close
                  </button>
                </div>
                <p className="hint">
                  {user.city} · {user.address} · {DIETS.find((diet) => diet.id === user.diet)?.label ?? user.diet}
                </p>
                <div className="stack">
                  <button
                    type="button"
                    onClick={() => {
                      setSheet(null);
                      openProfileEditor();
                    }}
                  >
                    Edit profile
                  </button>
                  <button type="button" className="ghost" onClick={() => void clearChat()} disabled={busy || chat.length === 0}>
                    Clear chat
                  </button>
                  <button type="button" className="ghost logout-action" onClick={logOut}>
                    <LogoutIcon />
                    Log out
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
