import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCheck, Clock, RefreshCw, Users } from 'lucide-react';
import {
  ensureUserInDepartmentGroupInFirestore,
  getDepartmentGroupMessagesFromFirestore,
  sendDepartmentGroupMessageInFirestore,
  subscribeDepartmentGroupMessagesInFirestore,
} from '../lib/departmentGroups';
import type {
  DepartmentGroupMessage,
  DepartmentGroupSummary,
  User,
} from '../types';
import {
  fetchWithTimeout,
  isJsonResponse,
  loadCachedGroup,
  saveCachedGroup,
} from '../utils/network';
import { formatClockTime } from '../utils/time';
import { uploadFormDataWithProgress } from '../utils/videoUpload';
import { Avatar } from './Avatar';
import { ChatComposer, VoiceNotePlayer } from './ChatMedia';
import { FullscreenMediaModal, PostVideoPlayer, SwipeablePhotoGallery } from './MediaViewer';

interface DepartmentGroupChatPageProps {
  currentUser: User;
  token: string;
  onBack: () => void;
  onOpenGroupInfo: () => void;
  onOpenProfile: (userId: string) => void;
}

export function DepartmentGroupChatPage({
  currentUser,
  token,
  onBack,
  onOpenGroupInfo,
  onOpenProfile,
}: DepartmentGroupChatPageProps) {
  const [group, setGroup] = useState<DepartmentGroupSummary | null>(null);
  const [messages, setMessages] = useState<DepartmentGroupMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [viewerImages, setViewerImages] = useState<string[] | null>(null);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [firestoreMode, setFirestoreMode] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef<number>(0);
  const firestoreModeRef = useRef(false);

  useEffect(() => {
    void loadCachedGroup(currentUser.id).then((cached) => {
      if (
        cached &&
        cached.department === currentUser.department &&
        cached.level === currentUser.level &&
        cached.isMember === !currentUser.departmentUnlocked
      ) {
        setGroup(cached);
      }
    });
  }, [currentUser.department, currentUser.departmentUnlocked, currentUser.id, currentUser.level]);

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        if (!firestoreModeRef.current) {
          const res = await fetchWithTimeout(
            '/api/department-group/messages',
            {
              headers: { Authorization: `Bearer ${token}` },
            },
            5000,
          ).catch(() => null);

          if (isJsonResponse(res)) {
            const data = await res!.json().catch(() => ({}));
            if (!res!.ok) {
              if (!silent) {
                setError(typeof data.error === 'string' ? data.error : 'No group yet');
              }
              return;
            }
            setError('');
            if (data.group) {
              const nextGroup = data.group as DepartmentGroupSummary;
              setGroup(nextGroup);
              void saveCachedGroup(currentUser.id, nextGroup);
              void ensureUserInDepartmentGroupInFirestore(currentUser).catch(() => {});
            }
            const serverMessages = Array.isArray(data.messages)
              ? (data.messages as DepartmentGroupMessage[])
              : [];
            setMessages((prev) => {
              const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending');
              return [...serverMessages, ...pendingLocal];
            });
            return;
          }
        }

        // Static Netlify site: load & sync directly via Firestore
        firestoreModeRef.current = true;
        setFirestoreMode(true);
        const fsData = await getDepartmentGroupMessagesFromFirestore(currentUser);
        setError('');
        setGroup(fsData.group);
        void saveCachedGroup(currentUser.id, fsData.group);
        setMessages((prev) => {
          const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending');
          return [...fsData.messages, ...pendingLocal];
        });
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error ? err.message : 'Network error. Could not load group chat.',
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [currentUser, token],
  );

  useEffect(() => {
    void loadMessages(false);
  }, [loadMessages]);

  useEffect(() => {
    if (firestoreMode) {
      return subscribeDepartmentGroupMessagesInFirestore(
        currentUser,
        (fsMessages) => {
          setMessages((prev) => {
            const pendingLocal = prev.filter((m) => m.deliveryStatus === 'sending');
            return [...fsMessages, ...pendingLocal];
          });
        },
        (err) => {
          setError((prev) => prev || err.message);
        },
      );
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void loadMessages(true);
    }, 3500);
    return () => window.clearInterval(interval);
  }, [currentUser, firestoreMode, loadMessages]);

  useEffect(() => {
    if (messages.length !== prevCountRef.current) {
      prevCountRef.current = messages.length;
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

  async function handleSendText(text: string) {
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const optimistic: DepartmentGroupMessage = {
      id: tempId,
      groupKey: group?.groupKey || `${currentUser.department}::${currentUser.level}`,
      senderId: currentUser.id,
      type: 'text',
      content: text,
      mediaUrl: null,
      mediaUrls: [],
      durationSeconds: null,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
      sender: {
        id: currentUser.id,
        fullName: currentUser.fullName,
        nickname: currentUser.nickname,
        department: currentUser.department,
        level: currentUser.level,
        profilePhoto: currentUser.profilePhoto,
        isOwner: currentUser.isOwner,
      },
    };
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      if (!firestoreModeRef.current) {
        const res = await fetchWithTimeout(
          '/api/department-group/messages',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ type: 'text', content: text }),
          },
          5000,
        ).catch(() => null);

        if (isJsonResponse(res)) {
          const data = await res!.json().catch(() => ({}));
          if (!res!.ok || !data.message) {
            setMessages((prev) => prev.filter((m) => m.id !== tempId));
            setError(typeof data.error === 'string' ? data.error : 'Could not send message.');
            return;
          }
          const saved: DepartmentGroupMessage = {
            ...(data.message as DepartmentGroupMessage),
            deliveryStatus: 'delivered',
          };
          setMessages((prev) => prev.map((m) => (m.id === tempId ? saved : m)));
          return;
        }
        firestoreModeRef.current = true;
        setFirestoreMode(true);
      }

      const savedFs = await sendDepartmentGroupMessageInFirestore({
        user: currentUser,
        type: 'text',
        content: text,
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...savedFs, deliveryStatus: 'delivered' } : m)),
      );
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError(err instanceof Error ? err.message : 'Network error. Could not send message.');
    }
  }

  async function handleSendMedia(params: {
    type: 'voice' | 'photo' | 'video';
    files: Array<File | Blob>;
    filenames: string[];
    caption?: string;
    durationSeconds?: number;
    onProgress?: (percent: number) => void;
  }) {
    const tempId = `temp-${Date.now()}-${Math.random()}`;
    const localPreviewUrls = params.files.map((f) => URL.createObjectURL(f));
    const optimistic: DepartmentGroupMessage = {
      id: tempId,
      groupKey: group?.groupKey || `${currentUser.department}::${currentUser.level}`,
      senderId: currentUser.id,
      type: params.type,
      content: params.caption || '',
      mediaUrl: localPreviewUrls[0] ?? null,
      mediaUrls: localPreviewUrls,
      durationSeconds: params.durationSeconds ?? null,
      deliveryStatus: 'sending',
      createdAt: Date.now(),
      sender: {
        id: currentUser.id,
        fullName: currentUser.fullName,
        nickname: currentUser.nickname,
        department: currentUser.department,
        level: currentUser.level,
        profilePhoto: currentUser.profilePhoto,
        isOwner: currentUser.isOwner,
      },
    };
    setMessages((prev) => [...prev, optimistic]);
    setError('');

    try {
      if (!firestoreModeRef.current) {
        const formData = new FormData();
        formData.append('type', params.type);
        if (params.caption) formData.append('content', params.caption);
        if (typeof params.durationSeconds === 'number') {
          if (params.type === 'video') {
            formData.append('videoDurationSeconds', String(params.durationSeconds));
          } else {
            formData.append('durationSeconds', String(params.durationSeconds));
          }
        }
        params.files.forEach((file, idx) => {
          formData.append('media', file, params.filenames[idx] || `media-${idx}`);
        });

        const { ok, data } = await uploadFormDataWithProgress<{
          message?: DepartmentGroupMessage;
          error?: string;
        }>({
          url: '/api/department-group/messages',
          token,
          formData,
          onProgress: params.onProgress,
        });

        if (ok && data.message) {
          localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
          const saved: DepartmentGroupMessage = {
            ...data.message,
            deliveryStatus: 'delivered',
          };
          setMessages((prev) => prev.map((m) => (m.id === tempId ? saved : m)));
          return;
        }
        if (typeof data?.error === 'string' && data.error) {
          localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
          setMessages((prev) => prev.filter((m) => m.id !== tempId));
          setError(data.error);
          return;
        }
        firestoreModeRef.current = true;
        setFirestoreMode(true);
      }

      params.onProgress?.(40);
      const savedFs = await sendDepartmentGroupMessageInFirestore({
        user: currentUser,
        type: params.type,
        content: params.caption,
        files: params.files,
        filenames: params.filenames,
        durationSeconds: params.durationSeconds,
      });
      params.onProgress?.(100);
      localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...savedFs, deliveryStatus: 'delivered' } : m)),
      );
    } catch (err) {
      localPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setError(err instanceof Error ? err.message : 'Network error. Could not send media.');
    }
  }

  const groupTitle = group?.name || `${currentUser.department} - ${currentUser.level}`;
  const memberCountLabel = group
    ? `${group.memberCount} ${group.memberCount === 1 ? 'member' : 'members'}`
    : '1 member';

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] flex flex-col h-[calc(100vh-132px)] lg:h-[calc(100vh-110px)] min-h-[440px] overflow-hidden">
      {/* Group Header — strictly opens Group Info (never opens user profile, no "Tap to view") */}
      <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Explore"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#111111] dark:text-white hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer shrink-0"
        >
          <ArrowLeft size={20} />
        </button>

        <button
          type="button"
          onClick={onOpenGroupInfo}
          aria-label={`Open ${groupTitle} Group Info`}
          className="flex-1 min-w-0 flex items-center gap-3 text-left rounded-xl py-1 px-1 hover:bg-[#FAF8FF] dark:hover:bg-[#1E1730] transition-colors cursor-pointer"
        >
          {group?.groupPhoto ? (
            <img
              src={group.groupPhoto}
              alt={groupTitle}
              className="w-11 h-11 rounded-full object-cover border border-[#DDD6FE] dark:border-[#34294D] shrink-0"
            />
          ) : (
            <div className="w-11 h-11 rounded-full bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
              <Users size={20} />
            </div>
          )}

          <div className="flex-1 min-w-0">
            <h1 className="font-display text-sm sm:text-base font-bold text-[#111111] dark:text-white truncate">
              {groupTitle}
            </h1>
            <p className="text-xs font-medium text-[#6D28D9] dark:text-[#C4B5FD] tabular-nums truncate">
              {memberCountLabel}
            </p>
          </div>
        </button>
      </div>

      {/* Messages Canvas (Newest at Bottom) */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 bg-[#FAF8FF] dark:bg-[#0D0B14]">
        {loading ? (
          <p className="py-10 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            Loading group chat...
          </p>
        ) : error && messages.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-3">
            <p role="alert" className="text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              {error}
            </p>
            <button
              type="button"
              onClick={() => loadMessages(false)}
              className="min-h-[44px] px-5 rounded-xl bg-[#4C1D95] hover:bg-[#3B0764] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <Users size={30} className="mx-auto text-[#6D28D9] dark:text-[#C4B5FD]" />
            <p className="text-sm font-semibold text-[#111111] dark:text-white">
              Welcome to {groupTitle}
            </p>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
              No messages yet. Send a text, voice note, photos, or video to your classmates.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const mine = m.senderId === currentUser.id;
            const photoList =
              m.type === 'photo'
                ? m.mediaUrls && m.mediaUrls.length > 0
                  ? m.mediaUrls
                  : m.mediaUrl
                    ? [m.mediaUrl]
                    : []
                : [];

            return (
              <div
                key={m.id}
                className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}
              >
                {!mine && (
                  <div className="shrink-0 mb-1">
                    <Avatar
                      src={m.sender.profilePhoto}
                      alt={m.sender.fullName}
                      size="sm"
                      onClick={() => onOpenProfile(m.sender.id)}
                    />
                  </div>
                )}

                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm break-words shadow-xs ${
                    mine
                      ? 'bg-[#6D28D9] text-white rounded-br-xs'
                      : 'bg-white dark:bg-[#27272A] text-[#111111] dark:text-white border border-[#EDE9FE] dark:border-[#3F3F46] rounded-bl-xs'
                  }`}
                >
                  {/* Sender Name inside bubble */}
                  <button
                    type="button"
                    onClick={() => onOpenProfile(m.sender.id)}
                    className={`inline-flex items-center gap-1 text-left text-xs font-bold mb-1 hover:underline cursor-pointer ${
                      mine ? 'text-[#EDE9FE]' : 'text-[#6D28D9] dark:text-[#C4B5FD]'
                    }`}
                  >
                    <span>{mine ? currentUser.fullName : m.sender.fullName}</span>
                  </button>

                  {/* Media Content */}
                  {photoList.length > 0 && (
                    <div className="mb-1.5">
                      <SwipeablePhotoGallery
                        images={photoList}
                        altPrefix={m.content || 'Group chat photo'}
                        compact
                        roundedClass="rounded-xl"
                        onOpenFullscreen={(idx) => {
                          setViewerImages(photoList);
                          setViewerIndex(idx);
                        }}
                      />
                    </div>
                  )}

                  {m.type === 'video' && m.mediaUrl && (
                    <div className="mb-1.5">
                      <PostVideoPlayer
                        src={m.mediaUrl}
                        compact
                        roundedClass="rounded-xl"
                        isUploading={m.deliveryStatus === 'sending'}
                      />
                    </div>
                  )}

                  {m.type === 'voice' && m.mediaUrl && (
                    <VoiceNotePlayer
                      src={m.mediaUrl}
                      durationSeconds={m.durationSeconds}
                      isMine={mine}
                    />
                  )}

                  {m.content && <p className="whitespace-pre-wrap leading-snug">{m.content}</p>}

                  {/* Time + Delivery state */}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] tabular-nums ${
                      mine ? 'text-[#EDE9FE]' : 'text-[#5B4B75] dark:text-zinc-300'
                    }`}
                  >
                    <span>{formatClockTime(m.createdAt)}</span>
                    {mine && (
                      <span className="inline-flex items-center gap-0.5">
                        {m.deliveryStatus === 'sending' ? (
                          <>
                            <Clock size={11} />
                            <span>Sending...</span>
                          </>
                        ) : (
                          <>
                            <CheckCheck size={12} />
                            <span>Delivered</span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                </div>

                {mine && (
                  <div className="shrink-0 mb-1">
                    <Avatar
                      src={currentUser.profilePhoto}
                      alt={currentUser.fullName}
                      size="sm"
                      onClick={() => onOpenProfile(currentUser.id)}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {error && messages.length > 0 && (
        <p role="alert" className="px-4 py-1.5 text-xs font-medium text-red-600 bg-[#FAF8FF] dark:bg-[#161221]">
          {error}
        </p>
      )}

      {/* WhatsApp-style Composer */}
      <ChatComposer
        placeholder={`Message ${groupTitle}...`}
        disabled={Boolean(error && messages.length === 0)}
        onSendText={handleSendText}
        onSendMedia={handleSendMedia}
      />

      <FullscreenMediaModal
        images={viewerImages}
        initialIndex={viewerIndex}
        onClose={() => setViewerImages(null)}
      />
    </section>
  );
}
