import type { RealtimeChannel } from '@supabase/supabase-js';
import { generateUuid, supabase } from '../lib/supabase';
import type { CallMessageStatus, User, UserSummary } from '../types';
import {
  requestCameraAndMicrophonePermission,
  requestMicrophonePermission,
  type MediaPermissionRetryLabel,
} from './mediaPermissions';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from './network';

export type CallType = 'audio' | 'video';
export type CallMode = 'dm' | 'group';
export type CallStatus = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected';

export interface CallParticipant {
  userId: string;
  user: UserSummary;
  stream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  connectionState: string;
}

export interface OngoingGroupCallBanner {
  callId: string;
  groupKey: string;
  groupName: string;
  callType: CallType;
  startedBy: UserSummary;
  participantCount: number;
}

export interface CallPermissionRetryInfo {
  label: MediaPermissionRetryLabel;
  message: string;
  guidance: string;
  target: 'mic' | 'cam_mic';
}

export interface CallSessionState {
  status: CallStatus;
  callId: string | null;
  mode: CallMode;
  callType: CallType;
  groupKey: string | null;
  groupName: string | null;
  caller: UserSummary | null;
  targetUser: UserSummary | null;
  targetUserIds: string[];
  localStream: MediaStream | null;
  localMuted: boolean;
  localCameraOff: boolean;
  localSpeakerOn: boolean;
  participants: CallParticipant[];
  startedAt: number | null;
  notice: string;
  error: string;
  mediaPermissionRetry: CallPermissionRetryInfo | null;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

function toSummary(u: User): UserSummary {
  return {
    id: u.id,
    fullName: u.fullName,
    nickname: u.nickname,
    department: u.department,
    level: u.level,
    profilePhoto: u.profilePhoto,
    isOwner: u.isOwner,
    artistRole: u.artistRole,
    artistSkill: u.artistSkill,
    artistVerified: u.artistVerified,
  };
}

function dispatchCallLogEvent(detail: Record<string, unknown>) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('kenpoly:call-log-updated', { detail }));
  }
}

function tryShowCallBrowserNotification(title: string, body: string) {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
  try {
    new Notification(title, { body });
  } catch {
    // Ignore browser notification restrictions
  }
}

class CallController {
  private currentUser: User | null = null;
  private authToken: string | null = null;
  private inboxChannel: RealtimeChannel | null = null;
  private roomChannel: RealtimeChannel | null = null;
  private groupCallWatchChannel: RealtimeChannel | null = null;
  private peerConnections = new Map<string, RTCPeerConnection>();
  private remoteStreams = new Map<string, MediaStream>();
  private participantMeta = new Map<string, { user: UserSummary; muted: boolean; cameraOff: boolean }>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
  private ringPulseTimer: number | null = null;
  private ringTimeoutTimer: number | null = null;
  private groupHeartbeatTimer: number | null = null;
  private audioCtx: AudioContext | null = null;
  private ringToneTimer: number | null = null;
  private noticeClearTimer: number | null = null;
  private facingMode: 'user' | 'environment' = 'user';

  // WhatsApp-style call log tracking
  private callLogMessageId: string | null = null;
  private pendingCallLogPromise: Promise<string | null> | null = null;
  private callLogPartnerId: string | null = null;
  private callLogGroupKey: string | null = null;
  private callLogMode: CallMode | null = null;
  private callLogStartedByMe = false;
  private hasRemoteConnected = false;
  private connectedAtMs: number | null = null;

  private state: CallSessionState = {
    status: 'idle',
    callId: null,
    mode: 'dm',
    callType: 'audio',
    groupKey: null,
    groupName: null,
    caller: null,
    targetUser: null,
    targetUserIds: [],
    localStream: null,
    localMuted: false,
    localCameraOff: false,
    localSpeakerOn: true,
    participants: [],
    startedAt: null,
    notice: '',
    error: '',
    mediaPermissionRetry: null,
  };

  private ongoingGroupCall: OngoingGroupCallBanner | null = null;
  private groupBannerExpiryTimer: number | null = null;
  private stateListeners = new Set<(state: CallSessionState) => void>();
  private groupBannerListeners = new Set<(banner: OngoingGroupCallBanner | null) => void>();

  subscribeState(listener: (state: CallSessionState) => void): () => void {
    this.stateListeners.add(listener);
    listener(this.state);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  subscribeGroupBanner(listener: (banner: OngoingGroupCallBanner | null) => void): () => void {
    this.groupBannerListeners.add(listener);
    listener(this.ongoingGroupCall);
    return () => {
      this.groupBannerListeners.delete(listener);
    };
  }

  private emitState() {
    const participants: CallParticipant[] = [];
    for (const [uid, meta] of this.participantMeta.entries()) {
      if (this.currentUser && uid === this.currentUser.id) continue;
      const pc = this.peerConnections.get(uid);
      participants.push({
        userId: uid,
        user: meta.user,
        stream: this.remoteStreams.get(uid) || null,
        muted: meta.muted,
        cameraOff: meta.cameraOff,
        connectionState: pc?.connectionState || 'connecting',
      });
    }
    this.state = {
      ...this.state,
      participants,
    };
    const snapshot = { ...this.state };
    for (const l of this.stateListeners) {
      l(snapshot);
    }
  }

  private emitGroupBanner() {
    const snapshot = this.ongoingGroupCall ? { ...this.ongoingGroupCall } : null;
    for (const l of this.groupBannerListeners) {
      l(snapshot);
    }
  }

  private setTemporaryNotice(msg: string) {
    if (this.noticeClearTimer !== null) window.clearTimeout(this.noticeClearTimer);
    this.state = { ...this.state, notice: msg };
    this.emitState();
    this.noticeClearTimer = window.setTimeout(() => {
      this.state = { ...this.state, notice: '' };
      this.emitState();
    }, 4000);
  }

  initForUser(user: User, token?: string): () => void {
    const prevUserId = this.currentUser?.id;
    const prevGroupKey =
      this.currentUser && !this.currentUser.departmentUnlocked
        ? `${this.currentUser.department}::${this.currentUser.level}`
        : null;
    this.currentUser = user;
    this.authToken = token || this.authToken;
    const nextGroupKey = !user.departmentUnlocked ? `${user.department}::${user.level}` : null;

    if (prevUserId !== user.id || !this.inboxChannel) {
      if (this.inboxChannel) {
        void supabase.removeChannel(this.inboxChannel);
        this.inboxChannel = null;
      }
      const ch = supabase.channel(`call-inbox-${user.id}`, {
        config: { broadcast: { self: false } },
      });
      ch.on('broadcast', { event: 'call:invite' }, ({ payload }) => {
        this.handleIncomingInvite(payload as Record<string, unknown>);
      }).on('broadcast', { event: 'call:cancel' }, ({ payload }) => {
        const data = payload as { callId?: string };
        if (this.state.status === 'incoming' && data?.callId && data.callId === this.state.callId) {
          this.stopRingtone();
          dispatchCallLogEvent({
            mode: this.state.mode,
            partnerId: this.state.caller?.id || null,
            groupKey: this.state.groupKey,
          });
          this.resetToIdle('Caller ended the call');
        }
      });
      ch.subscribe();
      this.inboxChannel = ch;
    }

    if (prevGroupKey !== nextGroupKey) {
      if (this.groupCallWatchChannel) {
        void supabase.removeChannel(this.groupCallWatchChannel);
        this.groupCallWatchChannel = null;
      }
      this.ongoingGroupCall = null;
      this.emitGroupBanner();

      if (nextGroupKey) {
        const gCh = supabase.channel(`group-call-${nextGroupKey}`, {
          config: { broadcast: { self: false } },
        });
        gCh
          .on('broadcast', { event: 'group-call:active' }, ({ payload }) => {
            const p = payload as OngoingGroupCallBanner;
            if (!p?.callId || !p.groupKey) return;
            this.ongoingGroupCall = p;
            this.emitGroupBanner();
            if (this.groupBannerExpiryTimer !== null) {
              window.clearTimeout(this.groupBannerExpiryTimer);
            }
            this.groupBannerExpiryTimer = window.setTimeout(() => {
              this.ongoingGroupCall = null;
              this.emitGroupBanner();
            }, 9000);
          })
          .on('broadcast', { event: 'group-call:ended' }, ({ payload }) => {
            const p = payload as { callId?: string };
            if (this.ongoingGroupCall && p?.callId === this.ongoingGroupCall.callId) {
              this.ongoingGroupCall = null;
              this.emitGroupBanner();
            }
          });
        gCh.subscribe();
        this.groupCallWatchChannel = gCh;
      }
    }

    return () => {
      if (this.inboxChannel) {
        void supabase.removeChannel(this.inboxChannel);
        this.inboxChannel = null;
      }
      if (this.groupCallWatchChannel) {
        void supabase.removeChannel(this.groupCallWatchChannel);
        this.groupCallWatchChannel = null;
      }
      this.cleanupCallResources();
      this.currentUser = null;
      this.authToken = null;
    };
  }

  private startRingtone(kind: 'outgoing' | 'incoming') {
    this.stopRingtone();
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) return;
      const ctx = new AudioContextCtor();
      this.audioCtx = ctx;

      const beep = () => {
        if (!this.audioCtx) return;
        try {
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = kind === 'incoming' ? 540 : 440;
          gain.gain.setValueAtTime(0.001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.075, ctx.currentTime + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.48);
        } catch {
          // Audio playback blocked before user interaction
        }
      };

      beep();
      this.ringToneTimer = window.setInterval(beep, kind === 'incoming' ? 1750 : 2400);
    } catch {
      // Ignore WebAudio restrictions
    }
  }

  private stopRingtone() {
    if (this.ringToneTimer !== null) {
      window.clearInterval(this.ringToneTimer);
      this.ringToneTimer = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }

  /**
   * Uses the shared mediaPermissions helper strictly inside user tap handlers:
   * - Audio Call -> { audio: true } only
   * - Video Call -> { video: true, audio: true } together
   */
  private async acquireLocalMedia(callType: CallType): Promise<{
    stream: MediaStream | null;
    cameraOff: boolean;
    warning: string;
    retry: CallPermissionRetryInfo | null;
  }> {
    if (callType === 'video') {
      const res = await requestCameraAndMicrophonePermission();
      if (!res.ok) {
        return {
          stream: null,
          cameraOff: true,
          warning: res.message,
          retry: {
            label: res.retryLabel,
            message: res.message,
            guidance: res.guidance,
            target: 'cam_mic',
          },
        };
      }
      return { stream: res.stream, cameraOff: false, warning: '', retry: null };
    }

    const res = await requestMicrophonePermission();
    if (!res.ok) {
      return {
        stream: null,
        cameraOff: true,
        warning: res.message,
        retry: {
          label: res.retryLabel,
          message: res.message,
          guidance: res.guidance,
          target: 'mic',
        },
      };
    }
    return { stream: res.stream, cameraOff: true, warning: '', retry: null };
  }

  private async createCallLogMessage(params: {
    mode: CallMode;
    callId: string;
    callType: CallType;
    partnerId?: string;
    groupKey?: string;
  }): Promise<string | null> {
    if (!this.authToken) return null;
    try {
      const endpoint =
        params.mode === 'dm' && params.partnerId
          ? `/api/messages/${encodeURIComponent(params.partnerId)}`
          : '/api/department-group/messages';
      const body =
        params.mode === 'dm'
          ? {
              type: 'call',
              callId: params.callId,
              callType: params.callType,
              callStatus: 'calling',
            }
          : {
              groupKey: params.groupKey,
              type: 'call',
              callId: params.callId,
              callType: params.callType,
              callStatus: 'calling',
            };
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.authToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      const msg = data?.message;
      if (res.ok && msg?.id) {
        if (this.state.callId === params.callId) {
          this.callLogMessageId = String(msg.id);
        }
        dispatchCallLogEvent({
          mode: params.mode,
          partnerId: params.partnerId || null,
          groupKey: params.groupKey || null,
          message: msg,
        });
        return String(msg.id);
      }
    } catch {
      // Call continues even if log API temporarily fails
    }
    return null;
  }

  private async updateCallLogMessage(
    status: CallMessageStatus,
    durationSeconds?: number | null,
    snapshot?: {
      mode: CallMode;
      messageId: string | null;
      pendingPromise?: Promise<string | null> | null;
      partnerId: string | null;
      groupKey: string | null;
      callId: string | null;
      callType: CallType;
    },
  ): Promise<void> {
    const mode = snapshot?.mode ?? this.callLogMode;
    let messageId = snapshot?.messageId ?? this.callLogMessageId;
    if (!messageId && snapshot?.pendingPromise) {
      messageId = await snapshot.pendingPromise.catch(() => null);
    } else if (!messageId && this.pendingCallLogPromise) {
      messageId = await this.pendingCallLogPromise.catch(() => null);
    }
    const partnerId = snapshot?.partnerId ?? this.callLogPartnerId;
    const groupKey = snapshot?.groupKey ?? this.callLogGroupKey;
    const callId = snapshot?.callId ?? this.state.callId;
    const callType = snapshot?.callType ?? this.state.callType;

    if (!this.authToken || !messageId || !mode) return;
    if (mode === 'dm' && !partnerId) return;

    try {
      const endpoint =
        mode === 'dm' && partnerId
          ? `/api/messages/${encodeURIComponent(partnerId)}/call/${encodeURIComponent(messageId)}`
          : `/api/department-group/messages/${encodeURIComponent(messageId)}/call`;
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${this.authToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            status,
            durationSeconds: durationSeconds ?? null,
            callId,
            callType,
          }),
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.message) {
        dispatchCallLogEvent({
          mode,
          partnerId,
          groupKey,
          message: data.message,
        });
      }
    } catch {
      // Non-blocking call log update
    }
  }

  private async sendOneShotBroadcast(
    channelName: string,
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const ch = supabase.channel(channelName, { config: { broadcast: { self: false } } });
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => resolve(), 2500);
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          window.clearTimeout(timer);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          window.clearTimeout(timer);
          resolve();
        }
      });
    });
    await ch.send({ type: 'broadcast', event, payload }).catch(() => {});
    window.setTimeout(() => {
      void supabase.removeChannel(ch);
    }, 600);
  }

  private handleIncomingInvite(payload: Record<string, unknown>) {
    if (!this.currentUser) return;
    const callId = typeof payload.callId === 'string' ? payload.callId : '';
    const mode = payload.mode === 'group' ? 'group' : 'dm';
    const callType: CallType = payload.callType === 'video' ? 'video' : 'audio';
    const caller = payload.fromUser as UserSummary | undefined;
    const incomingMsgId =
      typeof payload.callLogMessageId === 'string' && payload.callLogMessageId.trim()
        ? payload.callLogMessageId.trim()
        : null;
    if (!callId || !caller || caller.id === this.currentUser.id) return;

    // Update log message id if received in a later ring pulse
    if (this.state.callId === callId) {
      if (incomingMsgId && !this.callLogMessageId) {
        this.callLogMessageId = incomingMsgId;
      }
      return;
    }

    // If user is already in another active/outgoing call, signal busy for DM
    if (this.state.status !== 'idle') {
      if (mode === 'dm') {
        void this.sendOneShotBroadcast(`call-room-${callId}`, 'call:busy', {
          userId: this.currentUser.id,
        });
      }
      return;
    }

    const groupKey = typeof payload.groupKey === 'string' ? payload.groupKey : null;
    const groupName = typeof payload.groupName === 'string' ? payload.groupName : null;

    this.callLogMode = mode;
    this.callLogMessageId = incomingMsgId;
    this.callLogPartnerId = mode === 'dm' ? caller.id : null;
    this.callLogGroupKey = mode === 'group' ? groupKey : null;
    this.callLogStartedByMe = false;
    this.hasRemoteConnected = false;
    this.connectedAtMs = null;

    this.state = {
      status: 'incoming',
      callId,
      mode,
      callType,
      groupKey,
      groupName,
      caller,
      targetUser: caller,
      targetUserIds: [],
      localStream: null,
      localMuted: false,
      localCameraOff: callType !== 'video',
      localSpeakerOn: true,
      participants: [],
      startedAt: null,
      notice: '',
      error: '',
      mediaPermissionRetry: null,
    };
    this.startRingtone('incoming');
    tryShowCallBrowserNotification(
      mode === 'group'
        ? `${groupName || 'Group'} ${callType === 'video' ? 'Video' : 'Audio'} Call`
        : `Incoming ${callType === 'video' ? 'Video' : 'Audio'} Call`,
      `${caller.fullName} is calling you`,
    );
    this.emitState();
  }

  async startDmCall(partner: UserSummary, callType: CallType): Promise<void> {
    if (!this.currentUser || this.state.status !== 'idle') return;
    if (partner.id === this.currentUser.id) return;

    const callId = generateUuid();
    const meSummary = toSummary(this.currentUser);
    const media = await this.acquireLocalMedia(callType);

    this.callLogMode = 'dm';
    this.callLogMessageId = null;
    this.callLogPartnerId = partner.id;
    this.callLogGroupKey = null;
    this.callLogStartedByMe = true;
    this.hasRemoteConnected = false;
    this.connectedAtMs = null;

    this.state = {
      status: 'outgoing',
      callId,
      mode: 'dm',
      callType,
      groupKey: null,
      groupName: null,
      caller: meSummary,
      targetUser: partner,
      targetUserIds: [partner.id],
      localStream: media.stream,
      localMuted: false,
      localCameraOff: media.cameraOff,
      localSpeakerOn: true,
      participants: [],
      startedAt: null,
      notice: media.warning,
      error: '',
      mediaPermissionRetry: media.retry,
    };
    this.startRingtone('outgoing');
    this.emitState();

    const createdLogIdPromise = this.createCallLogMessage({
      mode: 'dm',
      callId,
      callType,
      partnerId: partner.id,
    });
    this.pendingCallLogPromise = createdLogIdPromise;

    await this.joinCallRoom(callId);
    const callLogMessageId = await createdLogIdPromise;

    const sendInvite = () => {
      void this.sendOneShotBroadcast(`call-inbox-${partner.id}`, 'call:invite', {
        callId,
        mode: 'dm',
        callType,
        fromUser: meSummary,
        targetUserId: partner.id,
        callLogMessageId: this.callLogMessageId || callLogMessageId,
      });
    };

    sendInvite();
    this.ringPulseTimer = window.setInterval(() => {
      if (this.state.status !== 'outgoing' || this.state.callId !== callId) {
        if (this.ringPulseTimer !== null) window.clearInterval(this.ringPulseTimer);
        return;
      }
      sendInvite();
    }, 2000);

    this.ringTimeoutTimer = window.setTimeout(() => {
      if (this.state.status === 'outgoing' && this.state.callId === callId) {
        this.endCall('No answer');
      }
    }, 35000);
  }

  async startGroupCall(params: {
    groupKey: string;
    groupName: string;
    memberIds: string[];
    callType: CallType;
  }): Promise<void> {
    if (!this.currentUser || this.state.status !== 'idle') return;

    const callId = generateUuid();
    const meSummary = toSummary(this.currentUser);
    const targets = params.memberIds.filter((id) => id && id !== this.currentUser?.id);
    const media = await this.acquireLocalMedia(params.callType);

    this.callLogMode = 'group';
    this.callLogMessageId = null;
    this.callLogPartnerId = null;
    this.callLogGroupKey = params.groupKey;
    this.callLogStartedByMe = true;
    this.hasRemoteConnected = false;
    this.connectedAtMs = null;

    this.state = {
      status: targets.length > 0 ? 'outgoing' : 'connected',
      callId,
      mode: 'group',
      callType: params.callType,
      groupKey: params.groupKey,
      groupName: params.groupName,
      caller: meSummary,
      targetUser: null,
      targetUserIds: targets,
      localStream: media.stream,
      localMuted: false,
      localCameraOff: media.cameraOff,
      localSpeakerOn: true,
      participants: [],
      startedAt: null,
      notice:
        media.warning ||
        (targets.length === 0
          ? `Waiting for classmates in ${params.groupName} to join...`
          : `Calling ${targets.length} ${targets.length === 1 ? 'member' : 'members'} in ${params.groupName}...`),
      error: '',
      mediaPermissionRetry: media.retry,
    };
    if (targets.length > 0) {
      this.startRingtone('outgoing');
    }
    this.emitState();

    const createdLogIdPromise = this.createCallLogMessage({
      mode: 'group',
      callId,
      callType: params.callType,
      groupKey: params.groupKey,
    });
    this.pendingCallLogPromise = createdLogIdPromise;

    await this.joinCallRoom(callId);
    const callLogMessageId = await createdLogIdPromise;

    const invitePayload = {
      callId,
      mode: 'group',
      callType: params.callType,
      groupKey: params.groupKey,
      groupName: params.groupName,
      fromUser: meSummary,
      callLogMessageId: this.callLogMessageId || callLogMessageId,
    };

    // Ring EVERY member in that departmental group simultaneously
    void Promise.allSettled(
      targets.map((memberId) =>
        this.sendOneShotBroadcast(`call-inbox-${memberId}`, 'call:invite', invitePayload),
      ),
    );

    const emitGroupActive = () => {
      void this.sendOneShotBroadcast(`group-call-${params.groupKey}`, 'group-call:active', {
        callId,
        groupKey: params.groupKey,
        groupName: params.groupName,
        callType: params.callType,
        startedBy: meSummary,
        participantCount: 1 + this.participantMeta.size,
      });
    };
    emitGroupActive();
    this.groupHeartbeatTimer = window.setInterval(emitGroupActive, 4000);

    if (targets.length > 0) {
      this.ringTimeoutTimer = window.setTimeout(() => {
        if (this.state.status === 'outgoing' && this.state.callId === callId) {
          this.stopRingtone();
          this.state = {
            ...this.state,
            status: 'connected',
            notice: 'Waiting for classmates to join...',
          };
          this.emitState();
        }
      }, 25000);
    }
  }

  async joinOngoingGroupCall(banner: OngoingGroupCallBanner): Promise<void> {
    if (!this.currentUser || this.state.status !== 'idle') return;
    const media = await this.acquireLocalMedia(banner.callType);

    this.callLogMode = 'group';
    this.callLogMessageId = null;
    this.callLogPartnerId = null;
    this.callLogGroupKey = banner.groupKey;
    this.callLogStartedByMe = false;
    this.hasRemoteConnected = false;
    this.connectedAtMs = null;

    this.state = {
      status: 'connecting',
      callId: banner.callId,
      mode: 'group',
      callType: banner.callType,
      groupKey: banner.groupKey,
      groupName: banner.groupName,
      caller: banner.startedBy,
      targetUser: null,
      targetUserIds: [],
      localStream: media.stream,
      localMuted: false,
      localCameraOff: media.cameraOff,
      localSpeakerOn: true,
      participants: [],
      startedAt: null,
      notice: media.warning,
      error: '',
      mediaPermissionRetry: media.retry,
    };
    this.emitState();
    await this.joinCallRoom(banner.callId);
  }

  async acceptIncomingCall(): Promise<void> {
    if (!this.currentUser || this.state.status !== 'incoming' || !this.state.callId) return;
    this.stopRingtone();
    const { callId, callType, mode, groupKey, groupName, caller } = this.state;
    const media = await this.acquireLocalMedia(callType);

    this.state = {
      ...this.state,
      status: 'connecting',
      localStream: media.stream,
      localCameraOff: media.cameraOff,
      startedAt: null,
      notice: media.warning,
      error: '',
      mediaPermissionRetry: media.retry,
    };
    this.emitState();

    await this.joinCallRoom(callId);
    if (mode === 'group' && groupKey && groupName && caller) {
      this.groupHeartbeatTimer = window.setInterval(() => {
        if (!this.currentUser || !this.state.callId) return;
        void this.sendOneShotBroadcast(`group-call-${groupKey}`, 'group-call:active', {
          callId,
          groupKey,
          groupName,
          callType,
          startedBy: caller,
          participantCount: 1 + this.participantMeta.size,
        });
      }, 4500);
    }
  }

  async retryMediaPermission(): Promise<void> {
    if (this.state.status === 'idle') return;
    const needVideo =
      this.state.callType === 'video' || this.state.mediaPermissionRetry?.target === 'cam_mic';

    const perm = needVideo
      ? await requestCameraAndMicrophonePermission()
      : await requestMicrophonePermission();

    if (!perm.ok) {
      this.state = {
        ...this.state,
        notice: perm.message,
        mediaPermissionRetry: {
          label: perm.retryLabel,
          message: perm.message,
          guidance: perm.guidance,
          target: needVideo ? 'cam_mic' : 'mic',
        },
      };
      this.emitState();
      return;
    }

    if (this.state.localStream) {
      for (const t of this.state.localStream.getTracks()) {
        t.stop();
      }
    }

    const nextStream = perm.stream;
    for (const audioTrack of nextStream.getAudioTracks()) {
      audioTrack.enabled = !this.state.localMuted;
    }
    const hasVideo = nextStream.getVideoTracks().length > 0;
    const nextCameraOff = hasVideo ? false : true;

    this.state = {
      ...this.state,
      localStream: nextStream,
      localCameraOff: nextCameraOff,
      callType: hasVideo ? 'video' : this.state.callType,
      notice: '',
      mediaPermissionRetry: null,
    };
    this.attachLocalStreamToPeers(nextStream);
    this.emitState();
    this.broadcastMediaFlags();
  }

  declineIncomingCall(): void {
    if (this.state.status !== 'incoming' || !this.state.callId || !this.currentUser) return;
    this.stopRingtone();
    const { callId, mode, caller, callType, groupKey } = this.state;
    const myId = this.currentUser.id;
    const snap = {
      mode,
      messageId: this.callLogMessageId,
      partnerId: caller?.id || null,
      groupKey,
      callId,
      callType,
    };

    if (mode === 'dm') {
      void this.sendOneShotBroadcast(`call-room-${callId}`, 'call:declined', { userId: myId });
      if (snap.messageId && snap.partnerId) {
        void this.updateCallLogMessage('declined', null, snap);
      }
    }
    this.resetToIdle();
  }

  endCall(reasonNotice = ''): void {
    const prev = this.state;
    if (prev.status === 'idle') return;
    this.stopRingtone();

    const snap = {
      mode: this.callLogMode || prev.mode,
      messageId: this.callLogMessageId,
      pendingPromise: this.pendingCallLogPromise,
      partnerId: this.callLogPartnerId || prev.targetUser?.id || null,
      groupKey: this.callLogGroupKey || prev.groupKey,
      callId: prev.callId,
      callType: prev.callType,
    };
    const wasConnected = this.hasRemoteConnected;
    const startedByMe = this.callLogStartedByMe;
    const connectedAt = this.connectedAtMs;

    if (prev.status === 'outgoing' && prev.callId) {
      for (const uid of prev.targetUserIds) {
        void this.sendOneShotBroadcast(`call-inbox-${uid}`, 'call:cancel', {
          callId: prev.callId,
        });
      }
    }

    if (this.roomChannel && this.currentUser) {
      void this.roomChannel
        .send({
          type: 'broadcast',
          event: 'call:hangup',
          payload: { userId: this.currentUser.id },
        })
        .catch(() => {});
    }

    if (prev.mode === 'group' && prev.groupKey && prev.callId && this.participantMeta.size === 0) {
      void this.sendOneShotBroadcast(`group-call-${prev.groupKey}`, 'group-call:ended', {
        callId: prev.callId,
      });
    }

    if (snap.messageId || snap.pendingPromise) {
      if (wasConnected && connectedAt) {
        const elapsed = Math.max(1, Math.round((Date.now() - connectedAt) / 1000));
        if (prev.mode === 'dm' || this.participantMeta.size === 0 || startedByMe) {
          void this.updateCallLogMessage('ended', elapsed, snap);
        }
      } else if (startedByMe) {
        void this.updateCallLogMessage('missed', null, snap);
      }
    }

    this.resetToIdle(reasonNotice);
  }

  toggleMute(): void {
    const nextMuted = !this.state.localMuted;
    if (this.state.localStream) {
      for (const track of this.state.localStream.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }
    this.state = { ...this.state, localMuted: nextMuted };
    this.emitState();
    this.broadcastMediaFlags();
  }

  toggleSpeaker(): void {
    this.state = { ...this.state, localSpeakerOn: !this.state.localSpeakerOn };
    this.emitState();
  }

  async toggleCamera(): Promise<void> {
    if (!this.state.localStream) {
      const media = await this.acquireLocalMedia('video');
      if (!media.stream) {
        this.state = {
          ...this.state,
          notice: media.warning,
          mediaPermissionRetry: media.retry,
        };
        this.emitState();
        return;
      }
      this.state = {
        ...this.state,
        localStream: media.stream,
        localCameraOff: media.cameraOff,
        callType: 'video',
        notice: '',
        mediaPermissionRetry: null,
      };
      this.attachLocalStreamToPeers(media.stream);
      this.emitState();
      this.broadcastMediaFlags();
      return;
    }

    const videoTracks = this.state.localStream.getVideoTracks();
    const nextOff = !this.state.localCameraOff;
    if (videoTracks.length === 0 && !nextOff) {
      const camPerm = await requestCameraAndMicrophonePermission();
      if (!camPerm.ok) {
        this.state = {
          ...this.state,
          notice: camPerm.message,
          mediaPermissionRetry: {
            label: camPerm.retryLabel,
            message: camPerm.message,
            guidance: camPerm.guidance,
            target: 'cam_mic',
          },
        };
        this.emitState();
        return;
      }
      const newVideoTrack = camPerm.stream.getVideoTracks()[0];
      // Stop duplicate audio tracks from camPerm; keep existing active audio tracks
      for (const a of camPerm.stream.getAudioTracks()) {
        a.stop();
      }
      if (newVideoTrack) {
        this.state.localStream.addTrack(newVideoTrack);
        this.attachLocalStreamToPeers(this.state.localStream);
        this.state = {
          ...this.state,
          localCameraOff: false,
          callType: 'video',
          notice: '',
          mediaPermissionRetry: null,
        };
        this.emitState();
        this.broadcastMediaFlags();
        return;
      }
    }

    for (const track of videoTracks) {
      track.enabled = !nextOff;
    }
    this.state = { ...this.state, localCameraOff: nextOff };
    this.emitState();
    this.broadcastMediaFlags();
  }

  async switchCamera(): Promise<void> {
    if (!this.state.localStream || this.state.localCameraOff) return;
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facingMode },
        audio: false,
      });
      const newTrack = nextStream.getVideoTracks()[0];
      if (!newTrack) return;
      const oldTracks = this.state.localStream.getVideoTracks();
      for (const oldTrack of oldTracks) {
        this.state.localStream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      this.state.localStream.addTrack(newTrack);
      for (const pc of this.peerConnections.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          void sender.replaceTrack(newTrack);
        } else {
          pc.addTrack(newTrack, this.state.localStream);
        }
      }
      this.emitState();
    } catch {
      this.setTemporaryNotice('Could not switch camera.');
    }
  }

  private broadcastMediaFlags() {
    if (!this.roomChannel || !this.currentUser) return;
    void this.roomChannel
      .send({
        type: 'broadcast',
        event: 'call:media-state',
        payload: {
          userId: this.currentUser.id,
          muted: this.state.localMuted,
          cameraOff: this.state.localCameraOff,
        },
      })
      .catch(() => {});
  }

  private attachLocalStreamToPeers(stream: MediaStream) {
    for (const pc of this.peerConnections.values()) {
      for (const track of stream.getTracks()) {
        const existingSender = pc.getSenders().find((s) => s.track?.kind === track.kind);
        if (existingSender) {
          void existingSender.replaceTrack(track);
        } else {
          pc.addTrack(track, stream);
        }
      }
    }
  }

  private markCallConnectedIfFirst() {
    if (this.hasRemoteConnected) return;
    this.hasRemoteConnected = true;
    this.connectedAtMs = Date.now();
    this.stopRingtone();
    if (this.ringPulseTimer !== null) {
      window.clearInterval(this.ringPulseTimer);
      this.ringPulseTimer = null;
    }
    if (this.ringTimeoutTimer !== null) {
      window.clearTimeout(this.ringTimeoutTimer);
      this.ringTimeoutTimer = null;
    }
    this.state = {
      ...this.state,
      status: 'connected',
      startedAt: this.connectedAtMs,
    };
    this.emitState();
    if (this.callLogStartedByMe && (this.callLogMessageId || this.pendingCallLogPromise)) {
      const snap = {
        mode: this.callLogMode || this.state.mode,
        messageId: this.callLogMessageId,
        pendingPromise: this.pendingCallLogPromise,
        partnerId: this.callLogPartnerId || this.state.targetUser?.id || null,
        groupKey: this.callLogGroupKey || this.state.groupKey,
        callId: this.state.callId,
        callType: this.state.callType,
      };
      void this.updateCallLogMessage('connected', null, snap);
    }
  }

  private async joinCallRoom(callId: string) {
    if (!this.currentUser) return;
    if (this.roomChannel) {
      void this.roomChannel.untrack().catch(() => {});
      void supabase.removeChannel(this.roomChannel);
      this.roomChannel = null;
    }

    const myId = this.currentUser.id;
    const meSummary = toSummary(this.currentUser);
    const channel = supabase.channel(`call-room-${callId}`, {
      config: {
        broadcast: { self: false },
        presence: { key: myId },
      },
    });
    this.roomChannel = channel;

    channel
      .on('presence', { event: 'sync' }, () => {
        if (this.state.callId !== callId) return;
        const pState = channel.presenceState<{ user?: UserSummary; muted?: boolean; cameraOff?: boolean }>();
        for (const [peerId, entries] of Object.entries(pState)) {
          if (!peerId || peerId === myId) continue;
          const entry = Array.isArray(entries) ? entries[0] : undefined;
          const peerUser: UserSummary = entry?.user || {
            id: peerId,
            fullName: 'Student',
            nickname: 'student',
            department: '',
            level: '',
            profilePhoto: null,
            isOwner: false,
          };
          if (!this.participantMeta.has(peerId)) {
            this.participantMeta.set(peerId, {
              user: peerUser,
              muted: Boolean(entry?.muted),
              cameraOff: Boolean(entry?.cameraOff),
            });
            this.markCallConnectedIfFirst();
            void this.connectToPeer(peerId);
          }
        }
      })
      .on('broadcast', { event: 'call:offer' }, ({ payload }) => {
        const p = payload as { from?: string; to?: string; sdp?: RTCSessionDescriptionInit; user?: UserSummary };
        if (p?.to === myId && p.from && p.sdp) {
          if (p.user && !this.participantMeta.has(p.from)) {
            this.participantMeta.set(p.from, { user: p.user, muted: false, cameraOff: false });
          }
          void this.handleOffer(p.from, p.sdp);
        }
      })
      .on('broadcast', { event: 'call:answer' }, ({ payload }) => {
        const p = payload as { from?: string; to?: string; sdp?: RTCSessionDescriptionInit };
        if (p?.to === myId && p.from && p.sdp) {
          void this.handleAnswer(p.from, p.sdp);
        }
      })
      .on('broadcast', { event: 'call:ice' }, ({ payload }) => {
        const p = payload as { from?: string; to?: string; candidate?: RTCIceCandidateInit };
        if (p?.to === myId && p.from && p.candidate) {
          void this.handleIceCandidate(p.from, p.candidate);
        }
      })
      .on('broadcast', { event: 'call:media-state' }, ({ payload }) => {
        const p = payload as { userId?: string; muted?: boolean; cameraOff?: boolean };
        if (!p?.userId || p.userId === myId) return;
        const meta = this.participantMeta.get(p.userId);
        if (meta) {
          meta.muted = Boolean(p.muted);
          meta.cameraOff = Boolean(p.cameraOff);
          this.emitState();
        }
      })
      .on('broadcast', { event: 'call:declined' }, ({ payload }) => {
        const p = payload as { userId?: string };
        if (this.state.mode === 'dm' && p?.userId && p.userId !== myId) {
          this.stopRingtone();
          const snap = {
            mode: 'dm' as const,
            messageId: this.callLogMessageId,
            partnerId: this.callLogPartnerId || this.state.targetUser?.id || null,
            groupKey: null,
            callId: this.state.callId,
            callType: this.state.callType,
          };
          if (snap.messageId && snap.partnerId) {
            void this.updateCallLogMessage('declined', null, snap);
          }
          this.resetToIdle('Call declined');
        }
      })
      .on('broadcast', { event: 'call:busy' }, ({ payload }) => {
        const p = payload as { userId?: string };
        if (this.state.mode === 'dm' && p?.userId && p.userId !== myId) {
          this.stopRingtone();
          const snap = {
            mode: 'dm' as const,
            messageId: this.callLogMessageId,
            partnerId: this.callLogPartnerId || this.state.targetUser?.id || null,
            groupKey: null,
            callId: this.state.callId,
            callType: this.state.callType,
          };
          if (snap.messageId && snap.partnerId && this.callLogStartedByMe) {
            void this.updateCallLogMessage('missed', null, snap);
          }
          this.resetToIdle('User is busy on another call');
        }
      })
      .on('broadcast', { event: 'call:hangup' }, ({ payload }) => {
        const p = payload as { userId?: string };
        if (!p?.userId || p.userId === myId) return;
        this.removePeer(p.userId);
        if (this.state.mode === 'dm') {
          this.stopRingtone();
          const snap = {
            mode: 'dm' as const,
            messageId: this.callLogMessageId,
            pendingPromise: this.pendingCallLogPromise,
            partnerId: this.callLogPartnerId || this.state.targetUser?.id || null,
            groupKey: null,
            callId: this.state.callId,
            callType: this.state.callType,
          };
          const elapsed =
            this.hasRemoteConnected && this.connectedAtMs
              ? Math.max(1, Math.round((Date.now() - this.connectedAtMs) / 1000))
              : null;
          if ((snap.messageId || snap.pendingPromise) && snap.partnerId && this.callLogStartedByMe) {
            void this.updateCallLogMessage(
              this.hasRemoteConnected ? 'ended' : 'missed',
              elapsed,
              snap,
            );
          } else {
            dispatchCallLogEvent({
              mode: 'dm',
              partnerId: snap.partnerId,
              groupKey: null,
            });
          }
          this.resetToIdle('Call ended');
        } else {
          this.emitState();
        }
      });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel
          .track({
            userId: myId,
            user: meSummary,
            muted: this.state.localMuted,
            cameraOff: this.state.localCameraOff,
          })
          .catch(() => {});
      }
    });
  }

  private getOrCreatePeerConnection(peerId: string): RTCPeerConnection {
    const existing = this.peerConnections.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    this.peerConnections.set(peerId, pc);

    if (this.state.localStream) {
      for (const track of this.state.localStream.getTracks()) {
        pc.addTrack(track, this.state.localStream);
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate && this.roomChannel && this.currentUser) {
        void this.roomChannel
          .send({
            type: 'broadcast',
            event: 'call:ice',
            payload: {
              from: this.currentUser.id,
              to: peerId,
              candidate: event.candidate.toJSON(),
            },
          })
          .catch(() => {});
      }
    };

    pc.ontrack = (event) => {
      let remoteStream = this.remoteStreams.get(peerId);
      if (!remoteStream) {
        remoteStream = new MediaStream();
        this.remoteStreams.set(peerId, remoteStream);
      }
      if (event.streams[0]) {
        for (const track of event.streams[0].getTracks()) {
          if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
            remoteStream.addTrack(track);
          }
        }
      } else if (event.track) {
        if (!remoteStream.getTracks().some((t) => t.id === event.track.id)) {
          remoteStream.addTrack(event.track);
        }
      }
      this.markCallConnectedIfFirst();
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.removePeer(peerId);
      }
      this.emitState();
    };

    return pc;
  }

  private async connectToPeer(peerId: string) {
    if (!this.currentUser || !this.roomChannel) return;
    if (this.currentUser.id > peerId) return;

    const pc = this.getOrCreatePeerConnection(peerId);
    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await pc.setLocalDescription(offer);
      await this.roomChannel.send({
        type: 'broadcast',
        event: 'call:offer',
        payload: {
          from: this.currentUser.id,
          to: peerId,
          sdp: pc.localDescription,
          user: toSummary(this.currentUser),
        },
      });
    } catch {
      // Ignore transient WebRTC negotiation errors
    }
  }

  private async handleOffer(peerId: string, sdp: RTCSessionDescriptionInit) {
    if (!this.currentUser || !this.roomChannel) return;
    const pc = this.getOrCreatePeerConnection(peerId);
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const queued = this.pendingIce.get(peerId) || [];
      for (const ice of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
      }
      this.pendingIce.delete(peerId);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.roomChannel.send({
        type: 'broadcast',
        event: 'call:answer',
        payload: {
          from: this.currentUser.id,
          to: peerId,
          sdp: pc.localDescription,
        },
      });
    } catch {
      // Ignore transient negotiation errors
    }
  }

  private async handleAnswer(peerId: string, sdp: RTCSessionDescriptionInit) {
    const pc = this.peerConnections.get(peerId);
    if (!pc) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const queued = this.pendingIce.get(peerId) || [];
      for (const ice of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(ice)).catch(() => {});
      }
      this.pendingIce.delete(peerId);
    } catch {
      // Ignore duplicate answer
    }
  }

  private async handleIceCandidate(peerId: string, candidate: RTCIceCandidateInit) {
    const pc = this.peerConnections.get(peerId);
    if (!pc || !pc.remoteDescription) {
      const prev = this.pendingIce.get(peerId) || [];
      prev.push(candidate);
      this.pendingIce.set(peerId, prev);
      return;
    }
    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
  }

  private removePeer(peerId: string) {
    const pc = this.peerConnections.get(peerId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // ignore
      }
      this.peerConnections.delete(peerId);
    }
    this.remoteStreams.delete(peerId);
    this.participantMeta.delete(peerId);
    this.pendingIce.delete(peerId);
  }

  private cleanupCallResources() {
    this.stopRingtone();
    if (this.ringPulseTimer !== null) {
      window.clearInterval(this.ringPulseTimer);
      this.ringPulseTimer = null;
    }
    if (this.ringTimeoutTimer !== null) {
      window.clearTimeout(this.ringTimeoutTimer);
      this.ringTimeoutTimer = null;
    }
    if (this.groupHeartbeatTimer !== null) {
      window.clearInterval(this.groupHeartbeatTimer);
      this.groupHeartbeatTimer = null;
    }
    if (this.state.localStream) {
      for (const track of this.state.localStream.getTracks()) {
        track.stop();
      }
    }
    for (const peerId of Array.from(this.peerConnections.keys())) {
      this.removePeer(peerId);
    }
    if (this.roomChannel) {
      void this.roomChannel.untrack().catch(() => {});
      void supabase.removeChannel(this.roomChannel);
      this.roomChannel = null;
    }
    this.callLogMessageId = null;
    this.pendingCallLogPromise = null;
    this.callLogPartnerId = null;
    this.callLogGroupKey = null;
    this.callLogMode = null;
    this.callLogStartedByMe = false;
    this.hasRemoteConnected = false;
    this.connectedAtMs = null;
  }

  private resetToIdle(notice = '') {
    this.cleanupCallResources();
    this.state = {
      status: 'idle',
      callId: null,
      mode: 'dm',
      callType: 'audio',
      groupKey: null,
      groupName: null,
      caller: null,
      targetUser: null,
      targetUserIds: [],
      localStream: null,
      localMuted: false,
      localCameraOff: false,
      localSpeakerOn: true,
      participants: [],
      startedAt: null,
      notice,
      error: '',
      mediaPermissionRetry: null,
    };
    this.emitState();
    if (notice) {
      if (this.noticeClearTimer !== null) window.clearTimeout(this.noticeClearTimer);
      this.noticeClearTimer = window.setTimeout(() => {
        this.state = { ...this.state, notice: '' };
        this.emitState();
      }, 3000);
    }
  }
}

export const callEngine = new CallController();
