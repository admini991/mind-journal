// 心事日记 — a private journal.
//
// The page opens on the writing box: catch the thought first, everything
// else is below. Entries arrive newest-first, grouped by day. Each entry
// can ask for one AI reply （疏导 + 建议）, stored on the entry itself.
// No reminders, no stats, no recap — just writing and replies.

import { useEffect, useRef, useState } from "react";
import {
useInfiniteQuery,
useMutation,
useQueryClient,
} from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

type Entry = ApiResponse<typeof api, "listEntries">["entries"][number];

const PAGE_SIZE = 30;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dayLabel(d: Date): string {
  const now = new Date();
  const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86400000);
  if (diffDays === 0) return "今天";
  if (diffDays === 1) return "昨天";
  const sameYear = d.getFullYear() === now.getFullYear();
  return `${sameYear ? "" : `${d.getFullYear()}年`}${d.getMonth() + 1}月${d.getDate()}日 · 星期${WEEKDAYS[d.getDay()]}`;
}

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

// ---------------------------------------------------------------------------
// Writing box — the hero. Always at the top, ready when a thought shows up.
// ---------------------------------------------------------------------------

function Composer() {
  const queryClient = useQueryClient();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // Grow with the text so a long thought never hides behind a scrollbar.
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  }, [draft]);

  const addEntry = useMutation({
    mutationFn: async (text: string) => await api.addEntry({ text }),
    onSuccess: () => {
      setDraft("");
      setSaveError(null);
      void queryClient.invalidateQueries({ queryKey: ["entries"] });
    },
    onError: (error) =>
      setSaveError(errorText(error, "没能保存下来，请再试一次")),
  });

  function handleSave() {
    const text = draft.trim();
    if (!text) {
      setHint("先写点什么吧，哪怕一句话。");
      return;
    }
    setHint(null);
    addEntry.mutate(text);
  }

  return (
    <section aria-label="写心事">
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 pt-3 pb-3 shadow-sm sm:px-5">
        <label htmlFor="new-entry" className="sr-only">
          写下此刻的想法
        </label>
        <textarea
          id="new-entry"
          ref={textareaRef}
          {...FIELDS.addEntry.text}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            if (hint) setHint(null);
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              handleSave();
            }
          }}
          rows={3}
          placeholder="此刻在想什么，写下来……"
          className="font-journal w-full resize-none bg-transparent text-lg leading-8 text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
        />
        <div className="mt-1 flex items-center justify-between gap-3">
          <p className="text-xs text-[var(--dim)]" role="status">
            {saveError ?? hint ?? ""}
          </p>
          <button
            type="button"
            onClick={handleSave}
            disabled={addEntry.isPending}
            className="shrink-0 rounded-full bg-[var(--accent)] px-5 py-1.5 text-sm font-medium text-white transition-opacity disabled:opacity-50 dark:text-[#221806]"
          >
            {addEntry.isPending ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// One entry, with its AI reply (if asked for) and quiet edit/delete controls.
// ---------------------------------------------------------------------------

function EntryCard({ entry }: { entry: Entry }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"view" | "edit" | "confirmDelete">("view");
  const [editText, setEditText] = useState(entry.text);
  const [editError, setEditError] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["entries"] });

  const requestReply = useMutation({
    mutationFn: async () => await api.requestAiReply({ id: entry.id }),
    onSuccess: () => {
      setReplyError(null);
      void invalidate();
    },
    onError: (error) =>
      setReplyError(errorText(error, "回应没能生成，请再试一次")),
  });

  const updateEntry = useMutation({
    mutationFn: async (text: string) =>
      await api.updateEntry({ id: entry.id, text }),
    onSuccess: () => {
      setMode("view");
      setEditError(null);
      void invalidate();
    },
    onError: (error) =>
      setEditError(errorText(error, "没能保存修改，请再试一次")),
  });

  const deleteEntry = useMutation({
    mutationFn: async () => await api.deleteEntry({ id: entry.id }),
    onSuccess: () => void invalidate(),
    onError: (error) =>
      setReplyError(errorText(error, "没能删掉，请再试一次")),
  });

  function handleUpdate() {
    const text = editText.trim();
    if (!text) {
      setEditError("内容不能为空。");
      return;
    }
    updateEntry.mutate(text);
  }

  const textButton =
    "px-2 py-1 text-sm text-[var(--dim)] underline-offset-4 hover:text-[var(--text)] hover:underline";

  return (
    <article className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 sm:px-5">
      <div className="flex items-baseline justify-between gap-2">
        <time
          dateTime={entry.created_at}
          className="text-xs tracking-wide text-[var(--dim)]"
        >
          {timeLabel(entry.created_at)}
        </time>
        {mode === "view" && (
          <div className="flex items-center">
            <button
              type="button"
              className={textButton}
              onClick={() => {
                setEditText(entry.text);
                setEditError(null);
                setMode("edit");
              }}
            >
              编辑
            </button>
            <button
              type="button"
              className={textButton}
              onClick={() => setMode("confirmDelete")}
            >
              删除
            </button>
          </div>
        )}
      </div>

      {mode === "edit" ? (
        <div className="mt-2">
          <label htmlFor={`edit-${entry.id}`} className="sr-only">
            修改这条心事
          </label>
          <textarea
            id={`edit-${entry.id}`}
            {...FIELDS.updateEntry.text}
            value={editText}
            onChange={(event) => setEditText(event.target.value)}
            rows={Math.max(3, editText.split("\n").length + 1)}
            className="font-journal w-full resize-y rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-lg leading-8 text-[var(--text)] outline-none"
          />
          {editError && (
            <p className="mt-1 text-xs text-[var(--dim)]" role="alert">
              {editError}
            </p>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              className="rounded-full px-4 py-1.5 text-sm text-[var(--dim)]"
              onClick={() => setMode("view")}
            >
              取消
            </button>
            <button
              type="button"
              className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:text-[#221806]"
              onClick={handleUpdate}
              disabled={updateEntry.isPending}
            >
              {updateEntry.isPending ? "保存中…" : "保存修改"}
            </button>
          </div>
        </div>
      ) : (
        <p className="font-journal mt-2 text-lg leading-8 whitespace-pre-wrap text-[var(--text)]">
          {entry.text}
        </p>
      )}

      {mode === "confirmDelete" && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--bg)] px-3 py-2">
          <p className="text-sm text-[var(--text)]">
            确定删掉这条吗？删了就找不回来了。
          </p>
          <div className="ml-auto flex gap-2">
            <button
              type="button"
              className="rounded-full px-3 py-1 text-sm text-[var(--dim)]"
              onClick={() => setMode("view")}
            >
              留着
            </button>
            <button
              type="button"
              className="rounded-full bg-red-700 px-3 py-1 text-sm font-medium text-white disabled:opacity-50"
              onClick={() => deleteEntry.mutate()}
              disabled={deleteEntry.isPending}
            >
              {deleteEntry.isPending ? "删除中…" : "确认删除"}
            </button>
          </div>
        </div>
      )}

      {mode === "view" && (
        <>
          {entry.ai_reply && (
            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xs font-medium tracking-wide text-[var(--accent)]">
                  给你的回应
                </p>
                {entry.ai_reply_at && (
                  <time
                    dateTime={entry.ai_reply_at}
                    className="text-xs text-[var(--dim)]"
                  >
                    {timeLabel(entry.ai_reply_at)}
                  </time>
                )}
              </div>
              <p className="font-journal mt-1.5 leading-7 whitespace-pre-wrap text-[var(--text)]">
                {entry.ai_reply}
              </p>
            </div>
          )}

          {requestReply.isPending ? (
            <p className="mt-3 text-sm text-[var(--dim)] motion-safe:animate-pulse">
              正在想怎么回应你…
            </p>
          ) : (
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                onClick={() => requestReply.mutate()}
                className="rounded-full border border-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--accent)]"
              >
                {entry.ai_reply ? "再回应一次" : "想听回应"}
              </button>
              {replyError && (
                <p className="text-xs text-[var(--dim)]" role="alert">
                  {replyError}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function App() {
  const entriesQuery = useInfiniteQuery({
    queryKey: ["entries"],
    initialPageParam: undefined as number | undefined,
    queryFn: async ({ pageParam }) =>
      await api.listEntries({ limit: PAGE_SIZE, before_id: pageParam }),
    getNextPageParam: (lastPage) =>
      lastPage.has_more && lastPage.entries.length > 0
        ? lastPage.entries[lastPage.entries.length - 1]?.id
        : undefined,
  });

  const entries = entriesQuery.data?.pages.flatMap((page) => page.entries) ?? [];

  // Group consecutive entries by local calendar day (list is newest-first).
  const groups: { key: string; label: string; items: Entry[] }[] = [];
  for (const entry of entries) {
    const d = new Date(entry.created_at);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.items.push(entry);
    } else {
      groups.push({ key, label: dayLabel(d), items: [entry] });
    }
  }

  const today = new Date();

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      <main className="mx-auto w-full max-w-2xl px-4 pt-5 pb-10 sm:px-6">
        <p className="mb-3 text-sm text-[var(--dim)]">
          {today.getMonth() + 1}月{today.getDate()}日 · 星期
          {WEEKDAYS[today.getDay()]}
        </p>

        <Composer />

        {entriesQuery.isPending ? (
          <p className="py-14 text-center text-sm text-[var(--dim)]">
            正在打开…
          </p>
        ) : entriesQuery.isError ? (
          <div className="py-14 text-center">
            <p className="text-sm text-[var(--dim)]">
              没能打开日记，请再试一次。
            </p>
            <button
              type="button"
              onClick={() => void entriesQuery.refetch()}
              className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-1.5 text-sm text-[var(--text)]"
            >
              重试
            </button>
          </div>
        ) : entries.length === 0 ? (
          <p className="font-journal py-14 text-center text-[var(--dim)]">
            还没有写下什么。上面的框，就是留给此刻的。
          </p>
        ) : (
          <>
            {groups.map((group) => (
              <section key={group.key} aria-label={group.label}>
                <h2 className="mt-7 mb-3 text-sm font-medium text-[var(--dim)]">
                  {group.label}
                </h2>
                <div className="flex flex-col gap-3">
                  {group.items.map((entry) => (
                    <EntryCard key={entry.id} entry={entry} />
                  ))}
                </div>
              </section>
            ))}

            {entriesQuery.hasNextPage && (
              <div className="mt-8 text-center">
                <button
                  type="button"
                  onClick={() => void entriesQuery.fetchNextPage()}
                  disabled={entriesQuery.isFetchingNextPage}
                  className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-6 py-2 text-sm text-[var(--text)] disabled:opacity-50"
                >
                  {entriesQuery.isFetchingNextPage ? "正在翻…" : "更早的心事"}
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
