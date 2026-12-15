import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  SwitchCamera,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { User } from '../types';
import { callEngine, type CallParticipant, type CallSessionState } from '../utils/callEngine';
import { formatDuration } from '../utils/time';
import { Avatar } from './Avatar';

interface RemoteStreamViewProps {
  participant: CallParticipant;
  isVideoCall: boolean;
  speakerOn: boolean;
}

function RemoteStreamTile({ participant, isVideoCall, speakerOn }: RemoteStreamViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const hasVideo =
    isVideoCall &&
    !participant.cameraOff &&
    Boolean(participant.stream && participant.stream.getVideoTracks().length > 0);

  useEffect(() => {
    const stream = participant.stream;
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
    if (audioRef.current && stream) {
      audioRef.current.srcObject = stream;
      void audioRef.current.play().catch(() => {});
    }
  }, [participant.stream, hasVideo]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = speakerOn ? 1 : 0.4;
  }, [speakerOn]);

  return (
    <div className="relative rounded-2xl overflow-hidden bg-[#1D162D] border border-white/10 flex flex-col items-center justify-center min-h-[160px] h-full w-full">
      <audio ref={audioRef} autoPlay playsInline />
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 p-4 text-center">
          <Avatar
            src={participant.user.profilePhoto}
            alt={participant.user.fullName}
            size="lg"
          />
          <p className="text-sm font-bold text-white truncate max-w-[180px]">
            {participant.user.fullName}
          </p>
        </div>
      )}

      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-black/55 backdrop-blur-xs">
        <span className="text-xs font-semibold text-white truncate">
          {participant.user.fullName}
        </span>
        {participant.muted && (
          <MicOff size={13} className="text-red-400 shrink-0" aria-label="Muted" />
        )}
      </div>
    </div>
  );
}

interface CallModalProps {
  currentUser: User;
}

export function CallModal({ currentUser }: CallModalProps) {
  const [callState, setCallState] = useState<CallSessionState | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    return callEngine.subscribeState((next) => {
      setCallState(next);
    });
  }, []);

  useEffect(() => {
    if (!callState || callState.status !== 'connected' || !callState.startedAt) {
      setElapsedSeconds(0);
      return;
    }
    const tick = () => {
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - (callState.startedAt || Date.now())) / 1000)),
      );
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [callState?.status, callState?.startedAt]);

  useEffect(() => {
    if (localVideoRef.current && callState?.localStream && !callState.localCameraOff) {
      localVideoRef.current.srcObject = callState.localStream;
    }
  }, [callState?.localStream, callState?.localCameraOff, callState?.status]);

  if (!callState) return null;

  if (callState.status === 'idle') {
    if (!callState.notice) return null;
    return (
      <div
        role="status"
        className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-semibold shadow-lg"
      >
        {callState.notice}
      </div>
    );
  }

  const isVideo = callState.callType === 'video';
  const isGroup = callState.mode === 'group';
  const displayTitle = isGroup
    ? callState.groupName || 'Departmental Group Call'
    : callState.status === 'incoming'
      ? callState.caller?.fullName || 'Student'
      : callState.targetUser?.fullName || callState.caller?.fullName || 'Student';

  const displaySubtitle =
    callState.status === 'incoming'
      ? isGroup
        ? `${callState.caller?.fullName || 'Classmate'} started a ${isVideo ? 'video' : 'audio'} call`
        : isVideo
          ? 'Incoming video call...'
          : 'Incoming audio call...'
      : callState.status === 'outgoing'
        ? isGroup
          ? 'Ringing group members...'
          : 'Calling...'
        : callState.status === 'connecting'
          ? 'Connecting...'
          : callState.participants.length > 0
            ? `${formatDuration(elapsedSeconds)}${isGroup ? ` · ${callState.participants.length + 1} in call` : ''}`
            : isGroup
              ? `Waiting for members · ${formatDuration(elapsedSeconds)}`
              : 'Connecting...';

  // Full-Screen Incoming Call Ring Overlay (DM & Group)
  if (callState.status === 'incoming') {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Incoming call"
      >
        <div className="w-full max-w-sm rounded-3xl bg-[#161221] border border-[#2C2342] p-6 text-center space-y-6 shadow-2xl">
          <div className="flex flex-col items-center gap-3">
            {isGroup ? (
              <div className="w-20 h-20 rounded-full bg-[#6D28D9] text-white flex items-center justify-center shadow-lg ring-4 ring-[#6D28D9]/40 animate-pulse">
                <Users size={34} />
              </div>
            ) : (
              <Avatar
                src={callState.caller?.profilePhoto}
                alt={displayTitle}
                size="xl"
                className="ring-4 ring-[#6D28D9]/50 animate-pulse"
              />
            )}
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-[#C4B5FD]">
                {isGroup ? 'Departmental Group Call' : isVideo ? 'Video Call' : 'Audio Call'}
              </p>
              <h2 className="font-display text-xl font-bold text-white">{displayTitle}</h2>
              <p className="text-sm text-[#D0C7E2]">{displaySubtitle}</p>
            </div>
          </div>

          <div className="flex items-center justify-center gap-6 pt-2">
            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => callEngine.declineIncomingCall()}
                aria-label="Decline call"
                className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer"
              >
                <PhoneOff size={26} />
              </button>
              <span className="text-xs font-semibold text-zinc-300">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => void callEngine.acceptIncomingCall()}
                aria-label="Accept call"
                className="w-16 h-16 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer"
              >
                {isVideo ? <Video size={26} /> : <Phone size={26} />}
              </button>
              <span className="text-xs font-semibold text-emerald-300">Accept</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Active / Outgoing Call Overlay
  const showLocalVideo = Boolean(callState.localStream && !callState.localCameraOff);
  const remoteList = callState.participants;
  const retryInfo = callState.mediaPermissionRetry;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0D0B14] text-white flex flex-col justify-between overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
    >
      {/* Top Info Bar */}
      <div className="px-4 pt-5 pb-3 text-center space-y-1 shrink-0 z-10 bg-gradient-to-b from-black/75 to-transparent">
        <p className="text-[11px] font-bold uppercase tracking-wider text-[#C4B5FD]">
          {isGroup ? 'Group Call' : isVideo ? 'Video Call' : 'Audio Call'}
        </p>
        <h2 className="font-display text-lg sm:text-xl font-bold truncate">{displayTitle}</h2>
        <p className="text-xs sm:text-sm text-[#D0C7E2] tabular-nums">{displaySubtitle}</p>
        {!retryInfo && callState.notice && (
          <p className="text-xs font-medium text-amber-300 pt-1">{callState.notice}</p>
        )}
      </div>

      {/* Permission Retry Banner (Microphone / Camera & Microphone) */}
      {retryInfo && (
        <div className="mx-4 mt-1 rounded-2xl bg-[#1D162D] border border-[#6D28D9]/60 p-3.5 text-center space-y-2 z-10 shadow-lg">
          <p className="text-xs font-bold text-amber-200">{retryInfo.message}</p>
          <p className="text-[11px] text-[#D0C7E2] leading-snug">{retryInfo.guidance}</p>
          <button
            type="button"
            onClick={() => void callEngine.retryMediaPermission()}
            className="min-h-[38px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {retryInfo.target === 'cam_mic' ? <Camera size={14} /> : <Mic size={14} />}
            <span>{retryInfo.label}</span>
          </button>
        </div>
      )}

      {/* Main Stage */}
      <div className="relative flex-1 min-h-0 p-4 flex items-center justify-center">
        {remoteList.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 text-center max-w-xs">
            {isGroup ? (
              <div className="w-24 h-24 rounded-full bg-[#6D28D9] text-white flex items-center justify-center shadow-xl">
                <Users size={40} />
              </div>
            ) : (
              <Avatar
                src={callState.targetUser?.profilePhoto || callState.caller?.profilePhoto}
                alt={displayTitle}
                size="2xl"
              />
            )}
            <p className="text-sm text-[#D0C7E2]">
              {isGroup
                ? 'All group members are being notified. Anyone in the group can tap Join.'
                : 'Ringing...'}
            </p>
          </div>
        ) : (
          <div
            className={`w-full h-full grid gap-3 ${
              remoteList.length === 1
                ? 'grid-cols-1'
                : remoteList.length === 2
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-2'
            }`}
          >
            {remoteList.map((participant) => (
              <RemoteStreamTile
                key={participant.userId}
                participant={participant}
                isVideoCall={isVideo}
                speakerOn={callState.localSpeakerOn}
              />
            ))}
          </div>
        )}

        {/* Local Self Preview Picture-in-Picture */}
        {showLocalVideo ? (
          <div className="absolute bottom-4 right-4 w-28 sm:w-36 aspect-[3/4] rounded-2xl overflow-hidden border-2 border-white/25 bg-[#1D162D] shadow-xl">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/60 text-[10px] font-semibold text-white">
              You
            </span>
          </div>
        ) : (
          <div className="absolute bottom-4 right-4 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#1D162D]/90 border border-white/15">
            <Avatar src={currentUser.profilePhoto} alt={currentUser.fullName} size="xs" />
            <span className="text-xs font-semibold">You</span>
            {callState.localMuted && <MicOff size={12} className="text-red-400" />}
          </div>
        )}
      </div>

      {/* WhatsApp-Style Bottom Controls: Mute, Speaker, Video On/Off, Switch Camera, End Call */}
      <div className="px-4 py-5 bg-gradient-to-t from-black/85 to-transparent flex flex-wrap items-center justify-center gap-3.5 sm:gap-4 shrink-0">
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => callEngine.toggleMute()}
            aria-label={callState.localMuted ? 'Unmute microphone' : 'Mute microphone'}
            className={`w-12 h-12 sm:w-13 sm:h-13 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              callState.localMuted
                ? 'bg-white text-zinc-900'
                : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {callState.localMuted ? <MicOff size={20} /> : <Mic size={20} />}
          </button>
          <span className="text-[10px] font-medium text-zinc-300">
            {callState.localMuted ? 'Unmute' : 'Mute'}
          </span>
        </div>

        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => callEngine.toggleSpeaker()}
            aria-label={callState.localSpeakerOn ? 'Turn speaker off' : 'Turn speaker on'}
            className={`w-12 h-12 sm:w-13 sm:h-13 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              callState.localSpeakerOn
                ? 'bg-white text-zinc-900'
                : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {callState.localSpeakerOn ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>
          <span className="text-[10px] font-medium text-zinc-300">Speaker</span>
        </div>

        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => void callEngine.toggleCamera()}
            aria-label={callState.localCameraOff ? 'Turn camera on' : 'Turn camera off'}
            className={`w-12 h-12 sm:w-13 sm:h-13 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              callState.localCameraOff
                ? 'bg-white/15 hover:bg-white/25 text-white'
                : 'bg-[#6D28D9] text-white'
            }`}
          >
            {callState.localCameraOff ? <VideoOff size={20} /> : <Video size={20} />}
          </button>
          <span className="text-[10px] font-medium text-zinc-300">
            {callState.localCameraOff ? 'Video' : 'Cam On'}
          </span>
        </div>

        {!callState.localCameraOff && (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() => void callEngine.switchCamera()}
              aria-label="Switch camera"
              className="w-12 h-12 sm:w-13 sm:h-13 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <SwitchCamera size={20} />
            </button>
            <span className="text-[10px] font-medium text-zinc-300">Flip</span>
          </div>
        )}

        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => callEngine.endCall()}
            aria-label="End call"
            className="w-13 h-13 sm:w-14 sm:h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer"
          >
            <PhoneOff size={22} />
          </button>
          <span className="text-[10px] font-medium text-red-300">End</span>
        </div>
      </div>
    </div>
  );
}
