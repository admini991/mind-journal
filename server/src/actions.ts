// Actions for 心事日记 (private journal).
//
// Data layer only: every action reads/writes this Space's own database
// (the `entries` table) and nothing else. No entry text is ever sent to an
// external service from this code. The single exception is `requestAiReply`,
// which passes one entry's text to the platform's built-in model inference
// (ctx.inference) — that is the AI-reply feature itself, running inside this
// artifact's own server runtime.
//
// The client picks up types from this file via
// `import type { Actions } from "../../server/src/actions"`.

import { defineAction, z, type ActionsModule } from "@hatch/space-sdk";
import { desc, eq, lt } from "drizzle-orm";
import * as schema from "./schema";

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

const entryShape = z.object({
  id: z.number(),
  text: z.string(),
  created_at: z.string(),
  ai_reply: z.string().nullable(),
  ai_reply_at: z.string().nullable(),
});

type EntryRow = typeof schema.entries.$inferSelect;

function toEntry(row: EntryRow): z.infer<typeof entryShape> {
  return {
    id: row.id,
    text: row.text,
    created_at: row.createdAt.toISOString(),
    ai_reply: row.aiReply,
    ai_reply_at: row.aiReplyAt ? row.aiReplyAt.toISOString() : null,
  };
}

const okResponse = z.object({ ok: z.literal(true) });

// ---------------------------------------------------------------------------
// AI reply prompt
//
// The reply always does both things the journal promises: 疏导 (untangle the
// feeling, offer another angle) and 建议 (one or two small, doable next
// steps). Warm and restrained — a steady friend, not a clinician: no
// diagnosis, no labels, no lecturing. If an entry hints at self-harm, the
// reply slows down, takes the pain seriously, and points toward a trusted
// person or professional help.
// ---------------------------------------------------------------------------

const AI_REPLY_SYSTEM = [
  "你是一位温和、克制的倾听者，陪用户梳理心事。",
  "你的回应分两部分：先疏导——接住情绪，帮他把纷乱的想法捋清楚，换个角度看这件事；再给一到两条具体、温和、当下就能做的小建议。",
  "语气像深夜里靠谱的朋友：真诚、具体、不说教、不评判、不贴标签。",
  "你不是心理医生，不要做任何诊断，也不要使用心理学术语吓唬人。",
  "用简体中文，150 到 300 字，不要用标题、列表或表情符号，一段或两段连贯的话即可。",
  "如果文字里流露出伤害自己或不想活下去的念头，先认真、温和地回应这份痛苦，明确说这不是矫情，鼓励他联系信任的人或专业心理援助，不要轻描淡写地带过，也不要只给日常建议。",
].join("\n");

const aiReplyResult = z.object({ reply: z.string().min(1) });

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export const Actions = {
  listEntries: defineAction({
    description:
      "Lists journal entries, newest first, optionally only those older than a given entry id (for paging).",
    request: z.object({
      limit: z.number().int().positive().max(100).default(30),
      before_id: z.number().int().positive().optional(),
    }),
    response: z.object({
      entries: z.array(entryShape),
      has_more: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // Fetch one extra row to learn whether an older page exists.
      const rows = await db
        .select()
        .from(schema.entries)
        .where(
          args.before_id ? lt(schema.entries.id, args.before_id) : undefined,
        )
        .orderBy(desc(schema.entries.id))
        .limit(args.limit + 1);
      const hasMore = rows.length > args.limit;
      const page = hasMore ? rows.slice(0, args.limit) : rows;
      return { entries: page.map(toEntry), has_more: hasMore };
    },
  }),

  addEntry: defineAction({
    description: "Saves one new journal entry with the given text.",
    request: z.object({
      text: z.string().trim().min(1).max(20000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const result = await db
        .insert(schema.entries)
        .values({ text: args.text })
        .returning({ id: schema.entries.id });
      const inserted = result[0];
      if (!inserted) {
        throw new Error("没能保存下来，请再试一次");
      }
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateEntry: defineAction({
    description: "Replaces the text of one existing journal entry.",
    request: z.object({
      id: z.number().int().positive(),
      text: z.string().trim().min(1).max(20000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.entries)
        .set({ text: args.text })
        .where(eq(schema.entries.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteEntry: defineAction({
    description: "Permanently deletes one journal entry and its AI reply.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.entries)
        .where(eq(schema.entries.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  requestAiReply: defineAction({
    description:
      "Generates (or regenerates) the AI 疏导+建议 reply for one entry and stores it on the entry.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({
      ai_reply: z.string(),
      ai_reply_at: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.entries)
        .where(eq(schema.entries.id, args.id))
        .limit(1);
      const entry = rows[0];
      if (!entry) {
        throw new Error("这条心事已经不在了");
      }
      const { reply } = await ctx.inference.complete(
        `这是我刚写下的一段心事，请你回应：\n\n${entry.text}`,
        { system: AI_REPLY_SYSTEM, schema: aiReplyResult },
      );
      const now = new Date();
      await db
        .update(schema.entries)
        .set({ aiReply: reply, aiReplyAt: now })
        .where(eq(schema.entries.id, args.id));
      ctx.invalidateQueries();
      return { ai_reply: reply, ai_reply_at: now.toISOString() };
    },
  }),
} satisfies ActionsModule;
