# legacy — retired code kept for reference

Nothing here is built, linted or imported by the app (`tsconfig.app.json` includes `src` only; `eslint.config.js` ignores `legacy`).

| Path | Why it was retired |
|---|---|
| `src/lib/store.ts`, `src/lib/cloudSync.ts` | Conversations lived in `localStorage` with optional cloud sync. Replaced by server-side tables with RLS (`src/lib/api/conversations.ts`). Guest data is imported once on first sign-in (`importLegacyConversations`). |
| `src/lib/ai.ts`, `src/lib/attachments.ts` | The browser built the model prompt and sent files as base64. Replaced by the `legal-advisor` and `documents` functions. |
| `src/lib/regulations.ts` | Static summaries of regulations with no verifiable source or date. **Not a legal source — do not import it into the knowledge base.** |
| `src/components/ActivityLogDialog.tsx`, `CaseTimeline.tsx`, `StatsPanel.tsx`, `TemplateGrid.tsx` | Depended on the old local data model (activity log, risk level, timeline); not used by the current UI. |

`baseline-2026-12-14.zip` is a snapshot of the project (`src`, `supabase`, configs) taken before the 2026-12-14 changes, for diffing or rollback.
