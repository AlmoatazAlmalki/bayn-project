import type { Conversation, ChatMessage, TimelineEvent, RiskLevel, ActivityEvent } from "./types";

const STORAGE_KEY = "bain.conversations.v1";

function read(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as Conversation[];
  } catch {
    return [];
  }
}

function write(list: Conversation[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

export const store = {
  listAll(): Conversation[] {
    return read();
  },
  list(): Conversation[] {
    return read()
      .filter((c) => !c.archived)
      .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  },
  listArchived(): Conversation[] {
    return read()
      .filter((c) => c.archived)
      .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  },
  toggleLock(id: string) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    c.locked = !c.locked;
    c.updatedAt = new Date().toISOString();
    write(list);
  },
  get(id: string): Conversation | undefined {
    return read().find((c) => c.id === id);
  },
  upsert(conv: Conversation) {
    const list = read();
    const idx = list.findIndex((c) => c.id === conv.id);
    if (idx >= 0) list[idx] = conv;
    else list.push(conv);
    write(list);
  },
  remove(id: string) {
    write(read().filter((c) => c.id !== id));
  },
  archive(id: string, archived = true) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (c) {
      c.archived = archived;
      c.updatedAt = new Date().toISOString();
      pushActivity(c, archived ? "archived" : "restored");
      write(list);
    }
  },
  markOpened(id: string) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    c.lastSeenAt = new Date().toISOString();
    pushActivity(c, "opened");
    write(list);
  },
  logActivity(id: string, type: ActivityEvent["type"], detail?: string) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    pushActivity(c, type, detail);
    write(list);
  },
  togglePin(id: string) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (c) {
      c.pinned = !c.pinned;
      write(list);
    }
  },
  appendMessage(id: string, msg: ChatMessage) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    c.messages.push(msg);
    c.updatedAt = new Date().toISOString();
    write(list);
  },
  patchMessage(id: string, msgId: string, patch: Partial<ChatMessage>) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    const m = c.messages.find((x) => x.id === msgId);
    if (!m) return;
    Object.assign(m, patch);
    c.updatedAt = new Date().toISOString();
    write(list);
  },
  patchConversation(id: string, patch: Partial<Conversation>) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    Object.assign(c, patch, { updatedAt: new Date().toISOString() });
    write(list);
  },
  addTimelineEvent(id: string, ev: TimelineEvent) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    c.timeline.push(ev);
    c.timeline.sort((a, b) => +new Date(a.date) - +new Date(b.date));
    write(list);
  },
  removeTimelineEvent(id: string, evId: string) {
    const list = read();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    c.timeline = c.timeline.filter((e) => e.id !== evId);
    write(list);
  },
  create(title = "جلسة جديدة"): Conversation {
    const now = new Date().toISOString();
    const conv: Conversation = {
      id: crypto.randomUUID(),
      title,
      summary: "",
      category: "استشارة عامة",
      riskLevel: "low" as RiskLevel,
      pinned: false,
      archived: false,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: now,
      messages: [],
      timeline: [],
      activity: [{ id: crypto.randomUUID(), at: now, type: "created" }],
    };
    const list = read();
    list.push(conv);
    write(list);
    return conv;
  },
};

function pushActivity(c: Conversation, type: ActivityEvent["type"], detail?: string) {
  if (!c.activity) c.activity = [];
  c.activity.push({ id: crypto.randomUUID(), at: new Date().toISOString(), type, detail });
  if (c.activity.length > 50) c.activity = c.activity.slice(-50);
}
