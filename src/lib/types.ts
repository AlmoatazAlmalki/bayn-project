// بَين — domain types shared by the UI.
export type ChatRole = "user" | "assistant";
export type MessageStatus = "complete" | "streaming" | "error" | "cancelled";

export type Citation =
  | {
      tag: string;
      kind: "legal";
      chunkId: string;
      sourceId: string;
      sourceTitle: string;
      sourceUrl: string;
      issuer?: string | null;
      issuedOn?: string | null;
      versionLabel?: string | null;
      retrievedAt?: string | null;
      articleRef?: string | null;
      heading?: string | null;
      excerpt: string;
    }
  | {
      tag: string;
      kind: "document";
      documentId: string;
      documentName: string;
      page: number | null;
      pageLabel: "page" | "section";
      excerpt: string;
    };

export type AnswerWarning =
  | { type: "no_legal_sources" }
  | { type: "no_citations" }
  | { type: "invalid_citation"; tag: string }
  | { type: "unverified_article"; text: string }
  | { type: "article_from_document_only"; text: string }
  | { type: "removed_url"; url: string };

export interface MessageAttachment {
  documentId?: string;
  name: string;
  kind: string;
  legacy?: boolean;
}

export interface QuotedRef {
  id?: string;
  role: ChatRole;
  excerpt: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  status: MessageStatus;
  createdAt: string;
  requestId?: string | null;
  citations: Citation[];
  warnings: AnswerWarning[];
  attachments: MessageAttachment[];
  quote?: QuotedRef | null;
  errorCode?: string | null;
  /** client-only: localized error text for a failed request */
  errorMessage?: string;
  /** client-only: what the server retrieved for this answer while streaming */
  retrieval?: { sources: number; documents: number };
}

export interface ConversationSummary {
  id: string;
  title: string;
  summary: string | null;
  category: string;
  pinned: boolean;
  archived: boolean;
  locked: boolean;
  /** locked conversations that were opened with the PIN in this session */
  unlocked: boolean;
  messageCount: number;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type DocumentStatus = "processing" | "ready" | "partial" | "failed";

export interface DocumentInfo {
  id: string;
  name: string;
  kind: "pdf" | "image" | "text" | "docx";
  size: number;
  pageCount: number;
  pageLabel: "page" | "section";
  status: DocumentStatus;
  note?: string | null;
  unreadablePages?: number[];
}

export interface LockStatus {
  hasPin: boolean;
  failedAttempts: number;
  blockedUntil: string | null;
}
