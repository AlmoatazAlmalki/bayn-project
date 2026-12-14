import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertCircle, FileDown, History, KeyRound, Loader2, Lock, LockOpen, Menu, Moon, RotateCcw, ShieldCheck, Sun } from "lucide-react";
import { Sidebar } from "@/components/Sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { HomeHero } from "@/components/HomeHero";
import { MessageBubble } from "@/components/MessageBubble";
import { Composer, type ComposerHandle } from "@/components/Composer";
import { LockGate, PinConfirmDialog, PrivacyDialog } from "@/components/LockPanels";
import { CompareDialog } from "@/components/CompareDialog";
import { RegulationsDialog } from "@/components/RegulationsDialog";
import { ExportPdfDialog } from "@/components/ExportPdfDialog";
import { AuthDialog } from "@/components/AuthDialog";
import { UserMenu } from "@/components/UserMenu";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { inferCategory } from "@/lib/templates";
import { ApiError } from "@/lib/api/client";
import { cancelChat, streamChat } from "@/lib/api/chat";
import {
  createConversation,
  deleteConversation,
  fetchMessages,
  getLockStatus,
  importLegacyConversations,
  listConversations,
  lockConversation,
  lockErrorMessage,
  relockAll,
  relockConversation,
  removeConversationLock,
  unlockConversation,
  updateConversation,
} from "@/lib/api/conversations";
import type { ChatMessage, ConversationSummary, DocumentInfo, QuotedRef } from "@/lib/types";

interface Flight {
  conversationId: string;
  requestId: string;
  controller: AbortController;
  accepted: boolean;
  /** the user moved to another conversation: the answer keeps generating server-side, the UI stops following it */
  detached: boolean;
  /** resolves the composer's send promise (true = keep the message in the conversation, clear the input) */
  settle: (v: boolean) => void;
}

const HIDDEN_RELOCK_MS = 60_000;
const STALE_STREAMING_MS = 3 * 60_000;
const ATTACHMENT_ONLY_PROMPT = "لخّص المستند المرفق وبيّن أهم ما ورد فيه.";

const errMessage = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

const LOCKED_MASK: Partial<ConversationSummary> = { title: "جلسة مقفلة", summary: null, category: "مقفلة", messageCount: 0 };

/**
 * Messages kept locally ("local-…" ids) because the server's answer was not confirmed
 * (stopped or connection lost before acceptance). The server copy wins once it exists;
 * otherwise the local one stays so the user can retry with the same request id (no duplicates).
 */
function mergeWithLocal(server: ChatMessage[], local: ChatMessage[]): ChatMessage[] {
  const pending = local.filter((m) => m.id.startsWith("local-"));
  if (!pending.length) return server;
  const key = (m: ChatMessage) => `${m.role}:${m.requestId}`;
  const have = new Set(server.map(key));
  const out = [...server];
  for (const m of pending) {
    if (have.has(key(m))) continue;
    if (m.role === "assistant") {
      const i = out.findIndex((x) => x.role === "user" && x.requestId === m.requestId);
      if (i >= 0) {
        out.splice(i + 1, 0, m);
        continue;
      }
    }
    out.push(m);
  }
  return out;
}

/** A reply still marked "streaming" long after it started was interrupted server-side. */
function markStale(ms: ChatMessage[]): ChatMessage[] {
  const now = Date.now();
  return ms.map((m) =>
    m.role === "assistant" && m.status === "streaming" && now - Date.parse(m.createdAt) > STALE_STREAMING_MS
      ? { ...m, status: "error", errorCode: "interrupted", errorMessage: "انقطع توليد هذا الرد قبل اكتماله. يمكنك إعادة المحاولة." }
      : m,
  );
}

export default function Index() {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const { theme, toggle: toggleTheme } = useTheme();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [known, setKnown] = useState<Record<string, ConversationSummary>>({});
  const [listState, setListState] = useState<"idle" | "loading" | "error">("idle");
  const [showArchived, setShowArchived] = useState(false);
  const [activeId, setActiveId] = useState<string | undefined>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [msgState, setMsgState] = useState<"idle" | "loading" | "error">("idle");
  const [msgReload, setMsgReload] = useState(0);
  const [flight, setFlight] = useState<Flight | null>(null);
  const [quote, setQuote] = useState<QuotedRef | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [regulationsOpen, setRegulationsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [privacy, setPrivacy] = useState<{ open: boolean; tab: "pin" | "scope" | "data" }>({ open: false, tab: "pin" });
  const [removeLockOpen, setRemoveLockOpen] = useState(false);
  // bumped on conversation switch / new session / sign-out / lock: drafts and attachment chips never carry over
  const [composerEpoch, setComposerEpoch] = useState(0);
  const resetComposer = useCallback(() => setComposerEpoch((n) => n + 1), []);

  const flightRef = useRef<Flight | null>(null);
  const allFlights = useRef(new Set<Flight>());
  const activeIdRef = useRef<string | undefined>();
  const knownRef = useRef(known);
  const showArchivedRef = useRef(showArchived);
  const freshConversations = useRef(new Set<string>());
  const creating = useRef<Promise<string> | null>(null);
  const pendingLock = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const composerRef = useRef<ComposerHandle>(null);

  knownRef.current = known;
  showArchivedRef.current = showArchived;

  const active = activeId ? known[activeId] : undefined;
  const gated = !!active && active.locked && !active.unlocked;
  const busy = !!flight && flight.conversationId === activeId;

  const setActive = useCallback((id: string | undefined) => {
    activeIdRef.current = id;
    setActiveId(id);
  }, []);

  const patchConv = useCallback((id: string, patch: Partial<ConversationSummary>) => {
    setKnown((k) => (k[id] ? { ...k, [id]: { ...k[id], ...patch } } : k));
    setConversations((list) => list.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);

  // ------------------------------------------------------------ conversation list
  const refreshList = useCallback(
    async (opts: { quiet?: boolean } = {}) => {
      if (!userId) return;
      if (!opts.quiet) setListState("loading");
      try {
        const list = await listConversations(showArchivedRef.current);
        setConversations(list);
        setKnown((k) => {
          const next = { ...k };
          for (const c of list) next[c.id] = c;
          return next;
        });
        setListState("idle");
      } catch (e) {
        setListState("error");
        if (!opts.quiet) toast.error(errMessage(e, "تعذّر تحميل الجلسات."));
      }
    },
    [userId],
  );

  const detachFlight = useCallback(() => {
    const f = flightRef.current;
    if (f) f.detached = true;
    flightRef.current = null;
    setFlight(null);
  }, []);

  // sign-in / sign-out
  useEffect(() => {
    if (!userId) {
      allFlights.current.forEach((f) => f.controller.abort());
      allFlights.current.clear();
      flightRef.current = null;
      setFlight(null);
      setConversations([]);
      setKnown({});
      setMessages([]);
      setActive(undefined);
      setQuote(null);
      resetComposer();
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = await importLegacyConversations();
        if (r.imported > 0) toast.success(`تم نقل ${r.imported} من الجلسات المحفوظة في هذا المتصفح إلى حسابك (النصوص فقط).`);
        if (r.hiddenBefore > 0)
          toast.warning(`${r.hiddenBefore} من الجلسات المنقولة كانت مخفية بصرياً في الإصدار السابق ولم تكن محمية برمز. أقفلها برمز من قائمة الخصوصية في كل جلسة.`, { duration: 12000 });
      } catch (e) {
        toast.error(errMessage(e, "تعذّر نقل الجلسات المحفوظة في المتصفح."));
      }
      if (!cancelled) refreshList({ quiet: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshList, setActive, resetComposer]);

  useEffect(() => {
    if (userId) refreshList();
  }, [userId, showArchived, refreshList]);

  // ------------------------------------------------------------ messages of the active conversation
  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      setMsgState("idle");
      return;
    }
    if (freshConversations.current.has(activeId)) {
      freshConversations.current.delete(activeId);
      return;
    }
    if (gated) {
      setMessages([]);
      setMsgState("idle");
      return;
    }
    let cancelled = false;
    setMsgState("loading");
    setMessages([]);
    fetchMessages(activeId)
      .then((ms) => {
        if (cancelled) return;
        stickToBottom.current = true;
        setMessages(markStale(ms));
        setMsgState("idle");
      })
      .catch(() => {
        if (!cancelled) setMsgState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, gated, msgReload]);

  // A reply that is generating server-side without this tab following it (page reload,
  // came back to the conversation): poll until it settles.
  const followingServer = !busy && messages.some((m) => m.status === "streaming");
  useEffect(() => {
    if (!followingServer || !activeId || gated) return;
    const cid = activeId;
    const started = Date.now();
    const t = window.setInterval(async () => {
      if (Date.now() - started > STALE_STREAMING_MS) {
        window.clearInterval(t);
        return;
      }
      try {
        const ms = await fetchMessages(cid);
        if (activeIdRef.current === cid) setMessages((local) => mergeWithLocal(markStale(ms), local));
      } catch {
        /* keep polling */
      }
    }, 3000);
    return () => window.clearInterval(t);
  }, [followingServer, activeId, gated]);

  // keep the newest message in view unless the user scrolled up to read
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  // ------------------------------------------------------------ lock expiry and hidden-tab relock
  const anyUnlocked = Object.values(known).some((c) => c.locked && c.unlocked);
  useEffect(() => {
    if (!anyUnlocked) return;
    // the server ends a PIN unlock after 15 minutes; refresh so the UI follows
    const t = window.setInterval(() => refreshList({ quiet: true }), 60_000);
    return () => window.clearInterval(t);
  }, [anyUnlocked, refreshList]);

  useEffect(() => {
    if (!userId) return;
    let timer: number | undefined;
    let hiddenAt = 0;
    const relockHidden = async () => {
      if (!Object.values(knownRef.current).some((c) => c.locked && c.unlocked)) return;
      setKnown((k) => Object.fromEntries(Object.entries(k).map(([id, c]) => [id, c.locked ? { ...c, ...LOCKED_MASK, unlocked: false } : c])));
      setConversations((list) => list.map((c) => (c.locked ? { ...c, ...LOCKED_MASK, unlocked: false } : c)));
      await relockAll().catch(() => {});
      refreshList({ quiet: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        timer = window.setTimeout(relockHidden, HIDDEN_RELOCK_MS);
      } else {
        if (timer) window.clearTimeout(timer);
        timer = undefined;
        // timers do not run while a phone/laptop is suspended: check the elapsed time on return
        if (hiddenAt && Date.now() - hiddenAt >= HIDDEN_RELOCK_MS) relockHidden();
        hiddenAt = 0;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer) window.clearTimeout(timer);
    };
  }, [userId, refreshList]);

  // ------------------------------------------------------------ create on demand
  const ensureConversation = useCallback(
    async (titleHint?: string): Promise<string> => {
      if (!userId) {
        setAuthOpen(true);
        throw new ApiError("سجّل الدخول أولاً.", "unauthenticated", 401);
      }
      if (activeIdRef.current) return activeIdRef.current;
      if (creating.current) return creating.current;
      const hint = (titleHint ?? "").replace(/\s+/g, " ").trim();
      const title = hint ? hint.slice(0, 60) : "جلسة جديدة";
      const category = inferCategory(hint);
      const p = (async () => {
        const id = await createConversation(userId, title, category);
        const now = new Date().toISOString();
        const summary: ConversationSummary = {
          id, title, summary: null, category, pinned: false, archived: false, locked: false, unlocked: false,
          messageCount: 0, lastSeenAt: now, createdAt: now, updatedAt: now,
        };
        freshConversations.current.add(id);
        setKnown((k) => ({ ...k, [id]: summary }));
        if (!showArchivedRef.current) setConversations((list) => [summary, ...list]);
        setActive(id);
        return id;
      })();
      creating.current = p;
      try {
        return await p;
      } finally {
        creating.current = null;
      }
    },
    [userId, setActive],
  );

  // ------------------------------------------------------------ chat
  /** Turns the optimistic pair of a request into local messages that count as part of the conversation. */
  const keepLocal = (rid: string, assistantPatch: Partial<ChatMessage>) =>
    setMessages((ms) =>
      ms.map((m) => {
        if (m.requestId !== rid) return m;
        const id = m.id.startsWith("tmp-") ? m.id.replace(/^tmp-/, "local-") : m.id;
        return m.role === "assistant" ? { ...m, id, ...assistantPatch } : { ...m, id };
      }),
    );

  /** Re-reads the conversation from the server and keeps local messages the server does not have. */
  const reconcile = (cid: string) => {
    fetchMessages(cid)
      .then((ms) => {
        if (activeIdRef.current === cid) setMessages((local) => mergeWithLocal(markStale(ms), local));
      })
      .catch(() => {});
  };

  const runChat = useCallback(
    (cid: string, req: { requestId: string; content: string; attachmentIds: string[]; quote: QuotedRef | null }, mode: "new" | "retry") =>
      new Promise<boolean>((resolve) => {
        const rid = req.requestId;
        let settled = false;
        const settle = (v: boolean) => {
          if (!settled) {
            settled = true;
            resolve(v);
          }
        };
        const f: Flight = { conversationId: cid, requestId: rid, controller: new AbortController(), accepted: false, detached: false, settle };
        flightRef.current = f;
        allFlights.current.add(f);
        setFlight(f);
        const following = () => !f.detached && !f.controller.signal.aborted && activeIdRef.current === cid;
        const finish = () => {
          allFlights.current.delete(f);
          if (flightRef.current === f) {
            flightRef.current = null;
            setFlight(null);
          }
        };
        const patchAssistant = (p: Partial<ChatMessage> | ((m: ChatMessage) => Partial<ChatMessage>)) =>
          setMessages((ms) =>
            ms.map((m) => (m.role === "assistant" && m.requestId === rid ? { ...m, ...(typeof p === "function" ? p(m) : p) } : m)),
          );
        const replaceUser = (u: ChatMessage) => setMessages((ms) => ms.map((m) => (m.role === "user" && m.requestId === rid ? u : m)));

        streamChat(
          { conversationId: cid, requestId: rid, content: req.content, attachmentIds: req.attachmentIds, quote: req.quote },
          {
            onAccepted: (u, assistantId, retrieval) => {
              f.accepted = true;
              settle(true);
              if (!following()) return;
              replaceUser(u);
              patchAssistant({ id: assistantId, retrieval, status: "streaming" });
            },
            onDelta: (t) => {
              if (following()) patchAssistant((m) => ({ content: m.content + t }));
            },
            onDone: (final) => {
              finish();
              if (following()) {
                patchAssistant({ content: final.content, citations: final.citations, warnings: final.warnings, status: "complete", retrieval: undefined });
              }
              refreshList({ quiet: true });
              // the server names the conversation shortly after its first answer
              window.setTimeout(() => refreshList({ quiet: true }), 5000);
            },
            onReplay: (u, a) => {
              f.accepted = true;
              settle(true);
              finish();
              if (!following()) return;
              replaceUser(u);
              setMessages((ms) => ms.map((m) => (m.role === "assistant" && m.requestId === rid ? a : m)));
            },
            onFailedAfterAccept: (err, info) => {
              f.accepted = true;
              settle(true);
              finish();
              if (!following()) return;
              if (info.userMessage) replaceUser(info.userMessage);
              patchAssistant({
                ...(info.assistantMessageId ? { id: info.assistantMessageId } : {}),
                status: "error",
                errorCode: err.code,
                errorMessage: err.message,
                retrieval: undefined,
              });
            },
          },
          f.controller.signal,
        ).catch((e: unknown) => {
          finish();
          if ((e as Error)?.name === "AbortError") {
            settle(false);
            return;
          }
          const err = e instanceof ApiError ? e : new ApiError("تعذّر إرسال السؤال.", "unknown", 0);
          if (err.status === 409 && err.code === "in_progress") {
            // the server already has this request and is still answering it: follow it instead of sending again
            settle(true);
            if (activeIdRef.current === cid) {
              keepLocal(rid, { status: "streaming", errorMessage: undefined, retrieval: undefined });
              reconcile(cid);
            }
            return;
          }
          // a definite refusal (validation, lock, quota, auth): the question was not stored
          const refused = err.status >= 400 && err.status < 500 && err.status !== 408;
          if (!refused) {
            // network / server failure: the question may or may not be stored — keep it with a retry
            // button that reuses the same request id, so a retry can never store it twice
            settle(true);
            if (activeIdRef.current === cid) {
              keepLocal(rid, { status: "error", errorCode: err.code, errorMessage: err.message, retrieval: undefined });
              window.setTimeout(() => reconcile(cid), 2500);
            }
            return;
          }
          if (mode === "new") setMessages((ms) => ms.filter((m) => m.requestId !== rid));
          else patchAssistant({ status: "error", errorCode: err.code, errorMessage: err.message, retrieval: undefined });
          if (err.status === 423) {
            toast.error("الجلسة مقفلة. افتحها برمز القفل أولاً.");
            patchConv(cid, { ...LOCKED_MASK, locked: true, unlocked: false });
            refreshList({ quiet: true });
          } else if (err.status === 401) {
            toast.error("انتهت جلسة الدخول. سجّل الدخول من جديد.");
            setAuthOpen(true);
          } else {
            toast.error(err.message);
          }
          settle(false);
        });
      }),
    [refreshList, patchConv],
  );

  const handleSend = useCallback(
    async (text: string, docs: DocumentInfo[], q: QuotedRef | null): Promise<boolean> => {
      if (!userId) {
        setAuthOpen(true);
        return false;
      }
      if (flightRef.current) return false;
      const content = text.trim() || (docs.length ? ATTACHMENT_ONLY_PROMPT : "");
      if (!content) return false;
      let cid: string;
      try {
        cid = await ensureConversation(content);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) toast.error(errMessage(e, "تعذّر إنشاء الجلسة."));
        return false;
      }
      const rid = crypto.randomUUID();
      const now = new Date().toISOString();
      stickToBottom.current = true;
      setMessages((ms) => [
        ...ms,
        {
          id: `tmp-u-${rid}`, role: "user", content, status: "complete", createdAt: now, requestId: rid,
          citations: [], warnings: [], attachments: docs.map((d) => ({ documentId: d.id, name: d.name, kind: d.kind })), quote: q,
        },
        { id: `tmp-a-${rid}`, role: "assistant", content: "", status: "streaming", createdAt: now, requestId: rid, citations: [], warnings: [], attachments: [] },
      ]);
      const ok = await runChat(cid, { requestId: rid, content, attachmentIds: docs.map((d) => d.id), quote: q }, "new");
      if (ok) setQuote(null);
      return ok;
    },
    [userId, ensureConversation, runChat],
  );

  const stop = useCallback(() => {
    const f = flightRef.current;
    if (!f) return;
    f.controller.abort();
    flightRef.current = null;
    setFlight(null);
    allFlights.current.delete(f);
    // always ask the server to stop: the question may already be stored even before it confirmed
    cancelChat(f.conversationId, f.requestId);
    if (f.accepted) {
      setMessages((ms) =>
        ms.map((m) => (m.role === "assistant" && m.requestId === f.requestId && m.status === "streaming" ? { ...m, status: "cancelled", retrieval: undefined } : m)),
      );
    } else {
      // not confirmed yet: keep the question with "regenerate" (same request id), then sync with the server
      f.settle(true);
      keepLocal(f.requestId, { status: "cancelled", retrieval: undefined });
      const cid = f.conversationId;
      window.setTimeout(() => reconcile(cid), 2500);
    }
  }, []);

  const retry = useCallback(
    (assistant: ChatMessage) => {
      if (flightRef.current || !activeIdRef.current) return;
      const rid = assistant.requestId;
      const idx = messages.findIndex((m) => m.id === assistant.id);
      const question = rid
        ? messages.find((m) => m.role === "user" && m.requestId === rid)
        : [...messages.slice(0, idx)].reverse().find((m) => m.role === "user");
      if (!question) return;
      if (!rid) {
        // imported from the old app: no server request to repeat — put the question back for review
        composerRef.current?.setText(question.content);
        return;
      }
      setMessages((ms) =>
        ms.map((m) =>
          m.id === assistant.id
            ? { ...m, status: "streaming", content: "", citations: [], warnings: [], errorCode: null, errorMessage: undefined, retrieval: undefined }
            : m,
        ),
      );
      stickToBottom.current = true;
      runChat(
        activeIdRef.current,
        {
          requestId: rid,
          content: question.content,
          attachmentIds: question.attachments.map((a) => a.documentId).filter((x): x is string => !!x),
          quote: question.quote ?? null,
        },
        "retry",
      );
    },
    [messages, runChat],
  );

  // ------------------------------------------------------------ navigation
  const openConversation = (id: string) => {
    setHistoryOpen(false);
    if (id === activeIdRef.current) return;
    detachFlight();
    setQuote(null);
    resetComposer();
    setActive(id);
    const c = knownRef.current[id];
    if (c && !(c.locked && !c.unlocked)) updateConversation(id, { last_seen_at: new Date().toISOString() }).catch(() => {});
  };

  const goHome = () => {
    detachFlight();
    setQuote(null);
    resetComposer();
    setActive(undefined);
    setHistoryOpen(false);
  };

  const requireAuth = (fn: () => void) => () => (userId ? fn() : setAuthOpen(true));

  // ------------------------------------------------------------ lock actions
  const clearSensitive = () => {
    setMessages([]);
    setQuote(null);
    setExportOpen(false);
    resetComposer();
  };

  const lockNow = async (id: string) => {
    try {
      const st = await getLockStatus();
      if (!st.hasPin) {
        pendingLock.current = id;
        setPrivacy({ open: true, tab: "pin" });
        toast.info("عيّن رمز القفل أولاً، ثم تُقفل الجلسة مباشرة.");
        return;
      }
      if (flightRef.current?.conversationId === id) detachFlight();
      const r = await lockConversation(id);
      if (!r.ok) {
        toast.error(lockErrorMessage(r));
        return;
      }
      if (id === activeIdRef.current) clearSensitive();
      patchConv(id, { ...LOCKED_MASK, locked: true, unlocked: false });
      refreshList({ quiet: true });
      toast.success("تم قفل الجلسة. يلزم رمز القفل لعرض محتواها.");
    } catch (e) {
      toast.error(errMessage(e, "تعذّر قفل الجلسة."));
    }
  };

  const relockNow = async (id: string) => {
    try {
      if (flightRef.current?.conversationId === id) detachFlight();
      await relockConversation(id);
      if (id === activeIdRef.current) clearSensitive();
      patchConv(id, { ...LOCKED_MASK, unlocked: false });
      refreshList({ quiet: true });
    } catch (e) {
      toast.error(errMessage(e, "تعذّر إعادة القفل."));
    }
  };

  const unlockActive = async (pin: string) => {
    const id = activeIdRef.current!;
    const r = await unlockConversation(id, pin);
    if (r.ok) {
      patchConv(id, { unlocked: true });
      refreshList({ quiet: true });
      updateConversation(id, { last_seen_at: new Date().toISOString() }).catch(() => {});
    }
    return r;
  };

  const removeLock = async (pin: string) => {
    const id = activeIdRef.current!;
    const r = await removeConversationLock(id, pin);
    if (r.ok) {
      patchConv(id, { locked: false, unlocked: false });
      refreshList({ quiet: true });
      toast.success("أُزيل القفل عن هذه الجلسة.");
    }
    return r;
  };

  const onPinSet = () => {
    refreshList({ quiet: true });
    const id = pendingLock.current;
    pendingLock.current = null;
    if (id) {
      setPrivacy((p) => ({ ...p, open: false }));
      lockNow(id);
    }
  };

  // ------------------------------------------------------------ list actions
  const togglePin = async (c: ConversationSummary) => {
    patchConv(c.id, { pinned: !c.pinned });
    try {
      await updateConversation(c.id, { pinned: !c.pinned });
    } catch (e) {
      patchConv(c.id, { pinned: c.pinned });
      toast.error(errMessage(e, "تعذّر تحديث الجلسة."));
    }
  };

  const archive = async (c: ConversationSummary, archived: boolean) => {
    try {
      await updateConversation(c.id, { archived });
      if (activeIdRef.current === c.id) goHome();
      toast.success(archived ? "نُقلت الجلسة إلى الأرشيف." : "استُعيدت الجلسة.");
      refreshList({ quiet: true });
    } catch (e) {
      toast.error(errMessage(e, "تعذّر تحديث الجلسة."));
    }
  };

  const remove = async (c: ConversationSummary) => {
    try {
      await deleteConversation(c.id);
      if (activeIdRef.current === c.id) goHome();
      setKnown((k) => {
        const next = { ...k };
        delete next[c.id];
        return next;
      });
      setConversations((list) => list.filter((x) => x.id !== c.id));
      toast.success("حُذفت الجلسة ومستنداتها.");
    } catch (e) {
      toast.error(errMessage(e, "تعذّر حذف الجلسة."));
    }
  };

  // ------------------------------------------------------------ view
  const settledMessages = useMemo(() => messages.filter((m) => !m.id.startsWith("tmp-")), [messages]);
  const showHero = !activeId || (!gated && msgState === "idle" && settledMessages.length === 0);
  const headerTitle = !active ? (activeId ? "جلسة جديدة" : "المستشار القانوني العسكري") : gated ? "جلسة مقفلة" : active.title;
  const canExport = !!active && !gated && settledMessages.some((m) => m.content.trim());

  if (authLoading) {
    return (
      <div className="h-[100dvh] w-full flex items-center justify-center bg-hero" dir="rtl" role="status">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden />
        <span className="sr-only">جارٍ التحميل…</span>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full flex bg-hero overflow-hidden" dir="rtl">
      <div className="hidden lg:flex h-full w-[230px] flex-shrink-0 order-2">
        <AppSidebar
          onHome={goHome}
          onNew={goHome}
          onOpenHistory={requireAuth(() => setHistoryOpen(true))}
          onOpenRegulations={requireAuth(() => setRegulationsOpen(true))}
          onOpenCompare={requireAuth(() => setCompareOpen(true))}
          onOpenPrivacy={requireAuth(() => setPrivacy({ open: true, tab: "pin" }))}
          showArchived={showArchived}
          onToggleArchived={requireAuth(() => {
            setShowArchived((v) => !v);
            setHistoryOpen(true);
          })}
        />
      </div>

      {historyOpen && <div className="fixed inset-0 bg-background/70 backdrop-blur-sm z-30" onClick={() => setHistoryOpen(false)} aria-hidden />}
      <div
        className={cn(
          "fixed z-40 h-full w-[min(320px,88vw)] right-0 top-0 transition-transform duration-300",
          historyOpen ? "translate-x-0" : "translate-x-full invisible",
        )}
        role="dialog"
        aria-modal={historyOpen}
        aria-label="سجل الجلسات"
        onKeyDown={(e) => e.key === "Escape" && setHistoryOpen(false)}
      >
        <Sidebar
          conversations={conversations}
          activeId={activeId}
          state={userId ? listState : "idle"}
          signedIn={!!userId}
          showArchived={showArchived}
          onToggleArchived={() => setShowArchived((v) => !v)}
          onRetry={() => refreshList()}
          onSelect={openConversation}
          onNew={goHome}
          onTogglePin={togglePin}
          onArchive={archive}
          onDelete={remove}
          onClose={() => setHistoryOpen(false)}
          onOpenRegulations={requireAuth(() => setRegulationsOpen(true))}
          onOpenCompare={() => {
            setHistoryOpen(false);
            setCompareOpen(true);
          }}
          onSignIn={() => setAuthOpen(true)}
        />
      </div>

      <main className="flex-1 flex flex-col min-w-0 relative order-1">
        <header className="flex items-center justify-between gap-2 px-3 sm:px-5 py-2.5 border-b border-border bg-background/40 backdrop-blur-xl">
          <div className="flex items-center gap-2 min-w-0">
            <Button size="icon" variant="ghost" className="lg:hidden h-9 w-9" onClick={() => setHistoryOpen(true)} aria-label="سجل الجلسات والقائمة">
              <Menu className="h-5 w-5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={requireAuth(() => setHistoryOpen(true))}
              aria-label="سجل الجلسات"
              title="سجل الجلسات"
              className="hidden lg:inline-flex h-8 w-8"
            >
              <History className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <h1 className="text-sm font-extrabold text-foreground truncate flex items-center gap-1.5">
                {active?.locked && <Lock className="h-3.5 w-3.5 text-primary flex-shrink-0" aria-label="مقفلة" />}
                <span className="truncate">{headerTitle}</span>
              </h1>
              <div className="text-[10px] text-muted-foreground truncate">
                {active && !gated ? active.category : userId ? "رأي استشاري أولي مبني على المصادر المتاحة" : "يلزم تسجيل الدخول لبدء استشارة"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <Button size="icon" variant="ghost" onClick={toggleTheme} aria-label={theme === "dark" ? "الوضع الفاتح" : "الوضع الداكن"} className="h-8 w-8 lg:hidden">
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            {active && userId && (
              <DropdownMenu dir="rtl">
                <DropdownMenuTrigger asChild>
                  <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="قفل الجلسة وخيارات الخصوصية">
                    {active.locked ? (active.unlocked ? <LockOpen className="h-4 w-4 text-primary" /> : <Lock className="h-4 w-4 text-primary" />) : <ShieldCheck className="h-4 w-4" />}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  {!active.locked && (
                    <DropdownMenuItem onClick={() => lockNow(active.id)}>
                      <Lock className="h-4 w-4 ms-2" /> قفل هذه الجلسة
                    </DropdownMenuItem>
                  )}
                  {active.locked && active.unlocked && (
                    <>
                      <DropdownMenuItem onClick={() => relockNow(active.id)}>
                        <Lock className="h-4 w-4 ms-2" /> إعادة القفل الآن
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setRemoveLockOpen(true)}>
                        <KeyRound className="h-4 w-4 ms-2" /> إزالة القفل نهائياً…
                      </DropdownMenuItem>
                    </>
                  )}
                  {active.locked && !active.unlocked && (
                    <DropdownMenuItem disabled>الجلسة مقفلة — أدخل الرمز لفتحها</DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setPrivacy({ open: true, tab: "scope" })}>
                    <ShieldCheck className="h-4 w-4 ms-2" /> نطاق الحماية ومعالجة البيانات
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button size="sm" variant="ghost" onClick={() => setExportOpen(true)} disabled={!canExport} className="gap-1.5 text-xs h-8" aria-label="تصدير PDF">
              <FileDown className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">تصدير</span>
            </Button>
            <UserMenu onOpenPrivacy={() => setPrivacy({ open: true, tab: "pin" })} />
          </div>
        </header>

        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {gated ? (
            <LockGate key={activeId} onUnlock={unlockActive} onForgot={() => setPrivacy({ open: true, tab: "pin" })} />
          ) : showHero ? (
            <HomeHero
              key={`hero-${composerEpoch}`}
              composerRef={composerRef}
              signedIn={!!userId}
              busy={busy}
              onSend={handleSend}
              onStop={stop}
              ensureConversation={ensureConversation}
              onSignIn={() => setAuthOpen(true)}
              onOpenRegulations={requireAuth(() => setRegulationsOpen(true))}
              onOpenHistory={requireAuth(() => setHistoryOpen(true))}
            />
          ) : (
            <>
              <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-3 sm:px-6 py-5" aria-live="polite" aria-busy={busy}>
                <div className="max-w-3xl mx-auto space-y-5">
                  {msgState === "loading" && (
                    <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground" role="status">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> جارٍ تحميل الرسائل…
                    </div>
                  )}
                  {msgState === "error" && (
                    <div className="flex flex-col items-center gap-3 py-16 text-center" role="alert">
                      <AlertCircle className="h-6 w-6 text-destructive" aria-hidden />
                      <p className="text-sm">تعذّر تحميل رسائل هذه الجلسة.</p>
                      <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setMsgReload((n) => n + 1)}>
                        <RotateCcw className="h-3.5 w-3.5" /> إعادة المحاولة
                      </Button>
                    </div>
                  )}
                  {msgState === "idle" &&
                    messages.map((m) => (
                      <MessageBubble key={m.id} msg={m} onReply={m.status === "complete" ? (x) => setQuote({ id: x.id, role: x.role, excerpt: excerpt(x.content) }) : undefined} onRetry={busy ? undefined : retry} />
                    ))}
                </div>
              </div>

              <div className="px-3 sm:px-6 pb-3 pt-2 pb-safe bg-gradient-to-t from-background to-transparent">
                <div className="max-w-3xl mx-auto">
                  <Composer
                    key={`chat-${activeId}-${composerEpoch}`}
                    ref={composerRef}
                    busy={busy}
                    disabled={msgState !== "idle"}
                    quote={quote}
                    onClearQuote={() => setQuote(null)}
                    onStop={stop}
                    onSend={handleSend}
                    ensureConversation={ensureConversation}
                    placeholder="اكتب سؤالك أو متابعة على ما سبق…"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </main>

      <CompareDialog open={compareOpen} onOpenChange={setCompareOpen} conversations={conversations} />
      <RegulationsDialog open={regulationsOpen} onOpenChange={setRegulationsOpen} />
      {canExport && active && <ExportPdfDialog open={exportOpen} onOpenChange={setExportOpen} conversation={active} messages={settledMessages} />}
      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} />
      <PrivacyDialog
        open={privacy.open}
        initialTab={privacy.tab}
        onOpenChange={(open) => {
          setPrivacy((p) => ({ ...p, open }));
          if (!open) pendingLock.current = null;
        }}
        onPinSet={onPinSet}
      />
      <PinConfirmDialog
        open={removeLockOpen}
        onOpenChange={setRemoveLockOpen}
        title="إزالة القفل نهائياً"
        description="بعد الإزالة يظهر عنوان الجلسة ومحتواها دون رمز. أدخل رمز القفل للتأكيد."
        confirmLabel="إزالة القفل"
        onConfirm={removeLock}
      />
    </div>
  );
}

function excerpt(text: string) {
  return text.replace(/\[(?:S|D)\d+(?::\d+)?\]/g, "").replace(/[#*>`_-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
}
