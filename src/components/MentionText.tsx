import { useEffect, useState } from 'react';
import type { UserSummary } from '../types';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';

const MENTION_REGEX = /@([a-zA-Z0-9_.-]{2,30})/g;
const ACTIVE_MENTION_REGEX = /(?:^|\s)@([a-zA-Z0-9_.-]{0,30})$/;

const nicknameCache = new Map<string, string | null>();

export interface ActiveMentionMatch {
  query: string;
  startIndex: number;
  endIndex: number;
}

export function findActiveMention(text: string, cursorPos: number | null): ActiveMentionMatch | null {
  const safePos =
    typeof cursorPos === 'number' && cursorPos >= 0 && cursorPos <= text.length
      ? cursorPos
      : text.length;
  const beforeCursor = text.slice(0, safePos);
  const match = ACTIVE_MENTION_REGEX.exec(beforeCursor);
  if (!match) return null;
  const query = match[1] ?? '';
  const atOffset = match[0].lastIndexOf('@');
  if (atOffset < 0) return null;
  return {
    query,
    startIndex: match.index + atOffset,
    endIndex: safePos,
  };
}

export function applyMentionSelection(
  text: string,
  mention: ActiveMentionMatch,
  nickname: string,
): string {
  const before = text.slice(0, mention.startIndex);
  const after = text.slice(mention.endIndex);
  const trailing = after.startsWith(' ') ? after : ` ${after}`;
  return `${before}@${nickname}${trailing}`;
}

export async function resolveNicknameToUserId(
  nickname: string,
  token: string,
  knownUsers?: Map<string, string>,
): Promise<string | null> {
  const key = nickname.trim().replace(/^@/, '').toLowerCase();
  if (!key) return null;
  const fromKnown = knownUsers?.get(key);
  if (fromKnown) return fromKnown;
  if (nicknameCache.has(key)) return nicknameCache.get(key) ?? null;

  try {
    const res = await fetchWithTimeout(
      `/api/users/by-nickname/${encodeURIComponent(key)}`,
      { headers: { Authorization: `Bearer ${token}` } },
      DEFAULT_FETCH_TIMEOUT_MS,
    );
    if (!res.ok) {
      nicknameCache.set(key, null);
      return null;
    }
    const data = (await res.json().catch(() => ({}))) as { user?: { id?: string } };
    const id = typeof data.user?.id === 'string' && data.user.id ? data.user.id : null;
    nicknameCache.set(key, id);
    return id;
  } catch {
    return null;
  }
}

interface MentionTextProps {
  text: string;
  token: string;
  knownUsers?: Map<string, string>;
  onOpenProfile: (userId: string) => void;
  onNotFound?: (username: string) => void;
}

export function MentionText({
  text,
  token,
  knownUsers,
  onOpenProfile,
  onNotFound,
}: MentionTextProps) {
  if (!text) return null;

  const nodes: Array<string | { username: string; raw: string; key: string }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const re = new RegExp(MENTION_REGEX.source, 'g');

  while ((match = re.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];
    const username = match[1];
    // Ensure @ isn't inside an email address like foo@bar.com
    const charBefore = start > 0 ? text[start - 1] : '';
    if (charBefore && /[a-zA-Z0-9._%+-]/.test(charBefore)) {
      continue;
    }
    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }
    nodes.push({ username, raw, key: `${start}-${username}` });
    lastIndex = start + raw.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  if (nodes.length === 1 && typeof nodes[0] === 'string') {
    return <>{text}</>;
  }

  return (
    <>
      {nodes.map((node) => {
        if (typeof node === 'string') {
          return node;
        }
        return (
          <button
            key={node.key}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void (async () => {
                const userId = await resolveNicknameToUserId(node.username, token, knownUsers);
                if (userId) {
                  onOpenProfile(userId);
                } else {
                  onNotFound?.(node.username);
                }
              })();
            }}
            className="inline p-0 m-0 font-semibold text-[#7C3AED] dark:text-[#A855F7] hover:underline cursor-pointer break-all"
          >
            {node.raw}
          </button>
        );
      })}
    </>
  );
}

interface MentionSuggestionsProps {
  query: string | null;
  token: string;
  onSelect: (user: UserSummary) => void;
}

export function MentionSuggestions({ query, token, onSelect }: MentionSuggestionsProps) {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (query === null) {
      setUsers([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/users/mentions?q=${encodeURIComponent(query)}`,
          { headers: { Authorization: `Bearer ${token}` } },
          DEFAULT_FETCH_TIMEOUT_MS,
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => ({}))) as { users?: UserSummary[] };
        if (cancelled) return;
        setUsers(Array.isArray(data.users) ? data.users : []);
      } catch {
        if (!cancelled) setUsers([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, token]);

  if (query === null) return null;
  if (!loading && users.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label="Mention suggestions"
      className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#191426] shadow-lg max-h-48 overflow-y-auto divide-y divide-zinc-100 dark:divide-[#262135]"
    >
      {loading && users.length === 0 ? (
        <p className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400">Searching people...</p>
      ) : (
        users.map((u) => (
          <button
            key={u.id}
            type="button"
            role="option"
            aria-selected="false"
            onMouseDown={(e) => {
              // Keep focus from closing the dropdown before selection completes
              e.preventDefault();
              onSelect(u);
            }}
            onClick={(e) => {
              e.preventDefault();
              onSelect(u);
            }}
            className="w-full px-3 py-2 flex items-center gap-2.5 text-left hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] transition-colors cursor-pointer"
          >
            <Avatar src={u.profilePhoto} alt={u.fullName} size="xs" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-[#7C3AED] dark:text-[#A855F7] truncate">
                @{u.nickname}
              </p>
              <p className="text-[11px] text-zinc-600 dark:text-zinc-300 truncate">
                {u.fullName}
              </p>
            </div>
          </button>
        ))
      )}
    </div>
  );
}
