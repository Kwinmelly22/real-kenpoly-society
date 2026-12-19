import { useState, type FormEvent } from 'react';
import { CornerUpLeft, Edit3, Heart, Trash2 } from 'lucide-react';
import { formatRelativeTime } from '../utils/time';

export interface ThreadedCommentItem<T> {
  comment: T;
  depth: 0 | 1;
}

/**
 * Groups replies indented directly beneath their root comment while preserving
 * chronological order within each thread. Replies to replies stay at depth 1 so
 * nested conversations remain readable on narrow mobile screens.
 */
export function buildThreadedComments<T extends { id: string }>(
  comments: T[],
  getParentId: (c: T) => string | null | undefined,
): Array<ThreadedCommentItem<T>> {
  const byId = new Map<string, T>();
  for (const c of comments) {
    byId.set(c.id, c);
  }

  function findRootId(c: T): string | null {
    let currId = getParentId(c);
    if (!currId || !byId.has(currId)) return null;
    const seen = new Set<string>([c.id]);
    while (currId && byId.has(currId) && !seen.has(currId)) {
      seen.add(currId);
      const parent = byId.get(currId)!;
      const next = getParentId(parent);
      if (!next || !byId.has(next)) {
        return currId;
      }
      currId = next;
    }
    return currId;
  }

  const roots: T[] = [];
  const repliesByRoot = new Map<string, T[]>();

  for (const c of comments) {
    const rootId = findRootId(c);
    if (!rootId) {
      roots.push(c);
    } else {
      const list = repliesByRoot.get(rootId) || [];
      list.push(c);
      repliesByRoot.set(rootId, list);
    }
  }

  const result: Array<ThreadedCommentItem<T>> = [];
  for (const root of roots) {
    result.push({ comment: root, depth: 0 });
    const replies = repliesByRoot.get(root.id) || [];
    for (const r of replies) {
      result.push({ comment: r, depth: 1 });
    }
  }
  return result;
}

interface CommentActionRowProps {
  createdAt: number;
  editedAt?: number | null;
  likesCount: number;
  likedByMe: boolean;
  isMine: boolean;
  likeBusy?: boolean;
  deleteBusy?: boolean;
  onToggleLike: () => void;
  onReply: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Single row rendered below every comment:
 * Purple Heart Like + count, Reply (always shown including on own comments),
 * and Edit / Delete strictly for the comment author only.
 */
export function CommentActionRow({
  createdAt,
  editedAt,
  likesCount,
  likedByMe,
  isMine,
  likeBusy = false,
  deleteBusy = false,
  onToggleLike,
  onReply,
  onEdit,
  onDelete,
}: CommentActionRowProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <div className="flex items-center flex-wrap gap-x-3.5 gap-y-1 pt-0.5">
      <button
        type="button"
        onClick={onToggleLike}
        disabled={likeBusy}
        aria-label={likedByMe ? 'Unlike comment' : 'Like comment'}
        aria-pressed={likedByMe}
        className={`inline-flex items-center gap-1 text-[11px] font-semibold transition-transform active:scale-90 cursor-pointer ${
          likedByMe
            ? 'text-[#A855F7]'
            : 'text-zinc-500 dark:text-zinc-400 hover:text-[#A855F7]'
        }`}
      >
        <Heart
          size={13}
          strokeWidth={likedByMe ? 0 : 2}
          className={
            likedByMe
              ? 'fill-[#A855F7] text-[#A855F7]'
              : 'text-zinc-500 dark:text-zinc-400'
          }
        />
        <span className="tabular-nums">{likesCount}</span>
      </button>

      <button
        type="button"
        onClick={onReply}
        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7C3AED] dark:text-[#C4B5FD] hover:underline cursor-pointer"
      >
        <CornerUpLeft size={11} />
        <span>Reply</span>
      </button>

      {isMine && !confirmDelete && (
        <>
          <button
            type="button"
            onClick={onEdit}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7C3AED] dark:text-[#C4B5FD] hover:underline cursor-pointer"
          >
            <Edit3 size={11} />
            <span>Edit</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={deleteBusy}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5B21B6] dark:text-[#C4B5FD] hover:text-[#7C3AED] hover:underline cursor-pointer disabled:opacity-50"
          >
            <Trash2 size={11} />
            <span>Delete</span>
          </button>
        </>
      )}

      {isMine && confirmDelete && (
        <span className="inline-flex items-center gap-1.5 text-[11px]">
          <span className="font-semibold text-zinc-600 dark:text-zinc-300">Delete?</span>
          <button
            type="button"
            onClick={() => {
              setConfirmDelete(false);
              onDelete();
            }}
            disabled={deleteBusy}
            className="px-2 py-0.5 rounded-md bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-bold cursor-pointer disabled:opacity-50"
          >
            {deleteBusy ? '...' : 'Yes'}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(false)}
            className="px-2 py-0.5 rounded-md border border-[#DDD6FE] dark:border-[#34294D] text-zinc-700 dark:text-zinc-200 font-semibold cursor-pointer"
          >
            No
          </button>
        </span>
      )}

      <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
        {formatRelativeTime(createdAt)}
        {editedAt ? ' · Edited' : ''}
      </span>
    </div>
  );
}

interface CommentInlineEditorProps {
  initialValue: string;
  maxLength?: number;
  saving?: boolean;
  onSave: (nextContent: string) => void;
  onCancel: () => void;
}

export function CommentInlineEditor({
  initialValue,
  maxLength = 500,
  saving = false,
  onSave,
  onCancel,
}: CommentInlineEditorProps) {
  const [draft, setDraft] = useState(initialValue);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || saving) return;
    onSave(trimmed);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-1.5 pt-0.5">
      <input
        type="text"
        autoFocus
        maxLength={maxLength}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="w-full min-h-[38px] rounded-lg border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#181326] px-2.5 py-1.5 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
      />
      <div className="flex items-center gap-1.5">
        <button
          type="submit"
          disabled={saving || !draft.trim()}
          className="px-3 py-1 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1 rounded-lg border border-[#DDD6FE] dark:border-[#34294D] text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
