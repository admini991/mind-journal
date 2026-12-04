# Data Plan

## Context provenance
- `记录每天自己想的事情，然后由ai来疏导或者是建议` (prior user statement; defines the two core capabilities: free-form journaling + AI 疏导/建议 replies)
- `想什么时候写就什么时候写，随时都能打开写，把瞬间的想法都写进去` (prior user statement; entries are timestamped fragments, multiple per day, NOT one-entry-per-day; the write box is the always-ready hero)
- `回应的话就做疏导跟建议` (prior user statement; AI reply mode is fixed to 疏导+建议 — no 只听 mode selector in v1)
- `不用提醒，不用复盘` (prior user statement; explicitly NO reminder cron, NO weekly review/recap feature, NO mood-score tracking — the earlier assistant proposal for reminders/recap/mood was declined by the user)
- `隐私最关键……不能有一点的泄露，谁都不能看，只能是自己` (prior user statement; entries live only in this Space's own per-artifact DB; no share/export/social surface; no content copied into long-term memory)
- `这个工具的源代码之后要能公开上传到 GitHub 让大家一起优化` (supplementary user requirement confirmed during build; code ships with zero real diary content, zero personal info, zero secrets, empty initial data; data layer cleanly separated from UI; no code path sends diary content to any external service — the only processing of entry text is the platform's own ctx.inference inside this artifact's server action, which is the requested AI-reply feature itself)
- Scaffold finding: the starter already provides an `entries` table (id, text, created_at) and listEntries/addEntry actions; the plan extends that table with a nullable `ai_reply` column rather than replacing it.

## Tested sources
### ctx.inference (platform model inference, server-action only)
**Used by**: `requestAiReply` action — generates the 疏导+建议 reply for one entry
**Test command**: `bun /opt/muse/assets/spaces/ts-runtime/dist/probe-ctx.js < /tmp/probe-inference.ts` (snippet calls ctx.inference.complete with a Chinese 疏导 prompt and a zod schema `{ reply: string }`)
**Sample output**: `{"reply":"准备了很久却被当众否掉，难受和生气都很正常，那不只是方案被否，更像努力没被看见。先别急着上升到适不适合……今晚先好好吃饭、洗个澡，让情绪落一落；明天再把领导否定的具体点记下来……"}` — warm, non-clinical, empathy first then concrete suggestions, ~150 chars, exactly the requested tone
**Processing**: prompt instructs: 共情疏导 first (name the feeling, untangle the thought, offer another angle), then 1–2 concrete doable suggestions; no diagnosis, no labels, no lecturing; if an entry expresses self-harm intent, respond with care and encourage reaching out to a trusted person or professional help. Reply stored on the entry row so it persists and can be re-read.

### Per-artifact DB (ctx.db / drizzle, scaffold-provided)
**Used by**: all actions (listEntries, addEntry, updateEntry, deleteEntry, requestAiReply)
**Test command**: read of scaffold `server/src/schema.ts`, `server/src/actions.ts`, `drizzle/0001_initial.sql` — entries table exists and matches the scaffold actions
**Sample output**: entries(id INTEGER PK, text TEXT, created_at INTEGER timestamp_ms)
**Processing**: one new migration adds `ai_reply TEXT NULL` and `ai_reply_at INTEGER NULL`. No seed rows — the DB starts empty; the user's first entry is the first row ever written.

## Web-search sources
None — no external web data is used anywhere in this artifact.

## Agent-task sources
None — no browsing or agent retrieval; all content is user-written plus model replies.

## Long-term data behavior
- **Refresh policy**: none. No cron, no scheduled refresh (user explicitly declined reminders). Data changes only when the user writes, edits, deletes, or requests an AI reply.
- **Growth**: append-only by the user; entries list paginates by cursor/limit (newest first, load-more). AI replies are generated on demand per entry, one stored reply per entry (re-requesting replaces it).
- **Ordering**: newest first, grouped visually by local calendar day （今天 / 昨天 / date) in the client.
- **Time semantics**: created_at stored as timestamp_ms instant; rendered viewer-local (user is Asia/Shanghai). Day grouping uses the viewer's local date.

## Rejected approaches
- **Tried**: one-entry-per-day diary with mood score, three reply modes （只听/疏导/建议）, 22:00 reminder, weekly recap — proposed by the assistant in the parent conversation.
  **Why rejected**: the user explicitly overrode all of it in their defaults message: write anytime as fragments, replies are 疏导+建议， no reminders, no recap. The build follows the user's stated defaults, not the earlier proposal.
- **Tried**: streaming AI reply via defineStreamingAction.
  **Why rejected**: a single bounded ctx.inference.complete call is simpler, stores atomically with the entry, and the reply is short (~200 chars); a pending state on the button covers the wait.

## Imagery
Imagery not needed: a private text journal — the user asked for a quiet writing tool; no photos, illustrations, or decorative imagery serve the workflow, and stock/generated imagery would work against the private, unadorned character of the page.
