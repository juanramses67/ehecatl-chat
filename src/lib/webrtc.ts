import type { ActivePeerMediaState, IceServerConfig, RtcPeerStats } from '../types';
import type { SignalingClient } from './wsClient';

interface PeerEntry {
  connId: string;
  peer: ActivePeerMediaState;
  pc: RTCPeerConnection;
  remoteStream: MediaStream;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  lastBytesReceived: number;
  lastStatsTs: number;
}

export interface RemotePeerView {
  connId: string;
  peer: ActivePeerMediaState;
  stream: MediaStream;
  connectionState: RTCPeerConnectionState;
}

export interface WebRTCCallbacks {
  onLocalStream: (stream: MediaStream | null) => void;
  onPeersChange: (peers: RemotePeerView[]) => void;
  onStatsUpdate: (stats: RtcPeerStats[]) => void;
  onNotice: (message: string) => void;
  onScreenShareStopped: () => void;
}

export class WebRTCManager {
  private signaling: SignalingClient;
  private iceServers: IceServerConfig[];
  private callbacks: WebRTCCallbacks;
  private selfConnId: string | null = null;
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private cameraTrackBackup: MediaStreamTrack | null = null;
  private peers = new Map<string, PeerEntry>();
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private activeRoomId: string | null = null;
  private micEnabled = true;
  private cameraEnabled = true;
  private screenSharing = false;
  private unsubscribers: Array<() => void> = [];

  constructor(
    signaling: SignalingClient,
    iceServers: IceServerConfig[],
    callbacks: WebRTCCallbacks
  ) {
    this.signaling = signaling;
    this.iceServers = iceServers;
    this.callbacks = callbacks;
    this.bindSignaling();
  }

  public updateIceServers(iceServers: IceServerConfig[]): void {
    this.iceServers = iceServers;
  }

  private bindSignaling(): void {
    this.unsubscribers.push(
      this.signaling.on('rtc:peers', (payload: { roomId: string; selfConnId: string; peers: ActivePeerMediaState[] }) => {
        if (payload.roomId !== this.activeRoomId) return;
        this.selfConnId = payload.selfConnId;
        for (const peer of payload.peers) {
          this.ensurePeer(peer, true);
        }
        this.emitPeers();
      }),
      this.signaling.on('rtc:peer-joined', (payload: { roomId: string; peer: ActivePeerMediaState }) => {
        if (payload.roomId !== this.activeRoomId) return;
        this.ensurePeer(payload.peer, false);
        this.emitPeers();
      }),
      this.signaling.on('rtc:peer-left', (payload: { connId: string }) => {
        this.removePeer(payload.connId);
      }),
      this.signaling.on('rtc:offer', async (payload: { fromConnId: string; fromPeer: ActivePeerMediaState; sdp: RTCSessionDescriptionInit; roomId: string }) => {
        if (payload.roomId !== this.activeRoomId) return;
        const entry = this.ensurePeer(payload.fromPeer, false);
        try {
          const offerCollision =
            entry.makingOffer || entry.pc.signalingState !== 'stable';
          entry.ignoreOffer = !entry.polite && offerCollision;
          if (entry.ignoreOffer) return;

          await entry.pc.setRemoteDescription(payload.sdp);
          await this.flushCandidates(entry);
          const answer = await entry.pc.createAnswer();
          await entry.pc.setLocalDescription(answer);
          this.signaling.send('rtc:answer', {
            targetConnId: payload.fromConnId,
            sdp: entry.pc.localDescription,
          });
        } catch (err) {
          console.error('Error handling rtc:offer:', err);
        }
      }),
      this.signaling.on('rtc:answer', async (payload: { fromConnId: string; sdp: RTCSessionDescriptionInit; roomId: string }) => {
        if (payload.roomId !== this.activeRoomId) return;
        const entry = this.peers.get(payload.fromConnId);
        if (!entry) return;
        try {
          if (entry.pc.signalingState === 'have-local-offer') {
            await entry.pc.setRemoteDescription(payload.sdp);
            await this.flushCandidates(entry);
          }
        } catch (err) {
          console.error('Error handling rtc:answer:', err);
        }
      }),
      this.signaling.on('rtc:ice-candidate', async (payload: { fromConnId: string; candidate: RTCIceCandidateInit; roomId: string }) => {
        if (payload.roomId !== this.activeRoomId) return;
        const entry = this.peers.get(payload.fromConnId);
        if (!entry || !payload.candidate) return;
        if (!entry.pc.remoteDescription) {
          entry.pendingCandidates.push(payload.candidate);
          return;
        }
        try {
          await entry.pc.addIceCandidate(payload.candidate);
        } catch (err) {
          if (!entry.ignoreOffer) {
            console.warn('Error adding ICE candidate:', err);
          }
        }
      }),
      this.signaling.on('rtc:media-state', (payload: { connId: string; micEnabled: boolean; cameraEnabled: boolean; screenSharing: boolean }) => {
        const entry = this.peers.get(payload.connId);
        if (!entry) return;
        entry.peer = {
          ...entry.peer,
          micEnabled: payload.micEnabled,
          cameraEnabled: payload.cameraEnabled,
          screenSharing: payload.screenSharing,
        };
        this.emitPeers();
      })
    );
  }

  public async joinCall(roomId: string, mode: 'audio' | 'video', selfConnId: string | null): Promise<void> {
    this.activeRoomId = roomId;
    this.selfConnId = selfConnId;
    this.cameraEnabled = mode === 'video';
    this.micEnabled = true;
    this.screenSharing = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: mode === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
      });
      this.localStream = stream;
      this.cameraTrackBackup = stream.getVideoTracks()[0] || null;
      this.callbacks.onLocalStream(stream);
    } catch {
      // Try audio-only fallback when camera is unavailable
      if (mode === 'video') {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
            video: false,
          });
          this.localStream = audioStream;
          this.cameraEnabled = false;
          this.callbacks.onLocalStream(audioStream);
          this.callbacks.onNotice('No se detectó cámara disponible. Entraste con audio únicamente.');
        } catch {
          this.localStream = null;
          this.micEnabled = false;
          this.cameraEnabled = false;
          this.callbacks.onLocalStream(null);
          this.callbacks.onNotice('No se pudo acceder al micrófono ni a la cámara. Estás en modo escucha.');
        }
      } else {
        this.localStream = null;
        this.micEnabled = false;
        this.callbacks.onLocalStream(null);
        this.callbacks.onNotice('Permiso de micrófono no disponible. Estás en modo escucha.');
      }
    }

    this.signaling.send('rtc:join', {
      roomId,
      micEnabled: this.micEnabled,
      cameraEnabled: this.cameraEnabled,
    });
    this.startStatsLoop();
  }

  private ensurePeer(peer: ActivePeerMediaState, shouldInitiateOffer: boolean): PeerEntry {
    const existing = this.peers.get(peer.connId);
    if (existing) {
      existing.peer = peer;
      return existing;
    }

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 4,
    });

    const remoteStream = new MediaStream();
    const polite = this.selfConnId ? this.selfConnId > peer.connId : false;

    const entry: PeerEntry = {
      connId: peer.connId,
      peer,
      pc,
      remoteStream,
      polite,
      makingOffer: false,
      ignoreOffer: false,
      pendingCandidates: [],
      lastBytesReceived: 0,
      lastStatsTs: 0,
    };

    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        pc.addTrack(track, this.localStream);
      }
    }

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) {
        for (const track of event.streams[0].getTracks()) {
          if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
            remoteStream.addTrack(track);
          }
        }
      } else if (!remoteStream.getTracks().some((t) => t.id === event.track.id)) {
        remoteStream.addTrack(event.track);
      }
      this.emitPeers();
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.signaling.send('rtc:ice-candidate', {
          targetConnId: peer.connId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      this.emitPeers();
    };

    pc.onnegotiationneeded = async () => {
      if (!shouldInitiateOffer && pc.signalingState !== 'stable' && !this.screenSharing) {
        return;
      }
      try {
        entry.makingOffer = true;
        await pc.setLocalDescription();
        this.signaling.send('rtc:offer', {
          targetConnId: peer.connId,
          sdp: pc.localDescription,
        });
      } catch (err) {
        console.error('Error during negotiationneeded:', err);
      } finally {
        entry.makingOffer = false;
      }
    };

    this.peers.set(peer.connId, entry);

    if (shouldInitiateOffer) {
      void this.createAndSendOffer(entry);
    }

    return entry;
  }

  private async createAndSendOffer(entry: PeerEntry): Promise<void> {
    try {
      entry.makingOffer = true;
      const offer = await entry.pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await entry.pc.setLocalDescription(offer);
      this.signaling.send('rtc:offer', {
        targetConnId: entry.connId,
        sdp: entry.pc.localDescription,
      });
    } catch (err) {
      console.error('Error creating offer:', err);
    } finally {
      entry.makingOffer = false;
    }
  }

  private async flushCandidates(entry: PeerEntry): Promise<void> {
    while (entry.pendingCandidates.length > 0) {
      const candidate = entry.pendingCandidates.shift()!;
      try {
        await entry.pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale ICE candidate
      }
    }
  }

  private removePeer(connId: string): void {
    const entry = this.peers.get(connId);
    if (!entry) return;
    entry.pc.close();
    this.peers.delete(connId);
    this.emitPeers();
  }

  private emitPeers(): void {
    const list: RemotePeerView[] = Array.from(this.peers.values()).map((entry) => ({
      connId: entry.connId,
      peer: entry.peer,
      stream: entry.remoteStream,
      connectionState: entry.pc.connectionState,
    }));
    this.callbacks.onPeersChange(list);
  }

  public toggleMic(): boolean {
    if (!this.localStream) {
      this.micEnabled = false;
      return false;
    }
    this.micEnabled = !this.micEnabled;
    for (const track of this.localStream.getAudioTracks()) {
      track.enabled = this.micEnabled;
    }
    this.emitMediaState();
    return this.micEnabled;
  }

  public async toggleCamera(): Promise<boolean> {
    if (this.screenSharing) {
      await this.stopScreenShare();
    }

    if (!this.localStream) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        this.localStream = stream;
        this.cameraTrackBackup = stream.getVideoTracks()[0] || null;
        this.cameraEnabled = Boolean(this.cameraTrackBackup);
        if (this.cameraTrackBackup) {
          for (const entry of this.peers.values()) {
            entry.pc.addTrack(this.cameraTrackBackup, stream);
          }
        }
        this.callbacks.onLocalStream(new MediaStream(stream.getTracks()));
        this.emitMediaState();
        return this.cameraEnabled;
      } catch {
        this.callbacks.onNotice('No se pudo activar la cámara en este dispositivo.');
        return false;
      }
    }

    const existingVideo = this.localStream.getVideoTracks()[0];
    if (existingVideo) {
      this.cameraEnabled = !this.cameraEnabled;
      existingVideo.enabled = this.cameraEnabled;
      this.emitMediaState();
      return this.cameraEnabled;
    }

    try {
      const videoOnly = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      const newTrack = videoOnly.getVideoTracks()[0];
      if (newTrack) {
        this.localStream.addTrack(newTrack);
        this.cameraTrackBackup = newTrack;
        for (const entry of this.peers.values()) {
          const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) {
            await sender.replaceTrack(newTrack);
          } else {
            entry.pc.addTrack(newTrack, this.localStream);
          }
        }
        this.cameraEnabled = true;
        this.callbacks.onLocalStream(new MediaStream(this.localStream.getTracks()));
        this.emitMediaState();
      }
      return this.cameraEnabled;
    } catch {
      this.callbacks.onNotice('No se pudo acceder a la cámara.');
      return false;
    }
  }

  public async toggleScreenShare(): Promise<boolean> {
    if (this.screenSharing) {
      await this.stopScreenShare();
      return false;
    }
    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return false;

      this.screenStream = displayStream;
      this.screenSharing = true;

      for (const entry of this.peers.values()) {
        const videoSender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender) {
          await videoSender.replaceTrack(screenTrack);
        } else {
          entry.pc.addTrack(screenTrack, displayStream);
        }
      }

      const previewTracks = [
        ...(this.localStream ? this.localStream.getAudioTracks() : []),
        screenTrack,
      ];
      this.callbacks.onLocalStream(new MediaStream(previewTracks));

      screenTrack.onended = () => {
        void this.stopScreenShare();
      };

      this.emitMediaState();
      return true;
    } catch {
      return false;
    }
  }

  public async stopScreenShare(): Promise<void> {
    if (!this.screenSharing) return;
    this.screenSharing = false;
    if (this.screenStream) {
      for (const t of this.screenStream.getTracks()) {
        t.stop();
      }
      this.screenStream = null;
    }

    const restoreTrack = this.cameraTrackBackup;
    for (const entry of this.peers.values()) {
      const videoSender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        await videoSender.replaceTrack(restoreTrack || null);
      }
    }

    this.callbacks.onLocalStream(this.localStream ? new MediaStream(this.localStream.getTracks()) : null);
    this.callbacks.onScreenShareStopped();
    this.emitMediaState();
  }

  private emitMediaState(): void {
    this.signaling.send('rtc:media-state', {
      micEnabled: this.micEnabled,
      cameraEnabled: this.cameraEnabled,
      screenSharing: this.screenSharing,
    });
  }

  private startStatsLoop(): void {
    this.stopStatsLoop();
    this.statsTimer = setInterval(() => {
      void this.collectStats();
    }, 2000);
  }

  private stopStatsLoop(): void {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private async collectStats(): Promise<void> {
    if (this.peers.size === 0) {
      this.callbacks.onStatsUpdate([]);
      return;
    }
    const results: RtcPeerStats[] = [];
    for (const entry of this.peers.values()) {
      try {
        const stats = await entry.pc.getStats();
        let rttMs: number | null = null;
        let candidateType = 'negociando';
        let bytesReceived = 0;

        const candidatesById = new Map<string, string>();
        stats.forEach((report) => {
          if (report.type === 'local-candidate' && report.id && report.candidateType) {
            candidatesById.set(report.id, String(report.candidateType));
          }
        });

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            if (typeof report.currentRoundTripTime === 'number') {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
            if (report.localCandidateId && candidatesById.has(report.localCandidateId)) {
              candidateType = candidatesById.get(report.localCandidateId)!;
            }
          }
          if (report.type === 'inbound-rtp' && typeof report.bytesReceived === 'number') {
            bytesReceived += report.bytesReceived;
          }
        });

        const now = Date.now();
        let bitrateKbps: number | null = null;
        if (entry.lastStatsTs > 0 && now > entry.lastStatsTs && bytesReceived >= entry.lastBytesReceived) {
          const deltaBytes = bytesReceived - entry.lastBytesReceived;
          const deltaSec = (now - entry.lastStatsTs) / 1000;
          bitrateKbps = Math.round((deltaBytes * 8) / deltaSec / 1000);
        }
        entry.lastBytesReceived = bytesReceived;
        entry.lastStatsTs = now;

        results.push({
          connId: entry.connId,
          displayName: entry.peer.displayName,
          connectionState: entry.pc.connectionState,
          iceConnectionState: entry.pc.iceConnectionState,
          candidateType,
          rttMs,
          bitrateKbps,
        });
      } catch {
        // Ignore stat error during peer close
      }
    }
    this.callbacks.onStatsUpdate(results);
  }

  public leaveCall(): void {
    this.stopStatsLoop();
    if (this.activeRoomId) {
      this.signaling.send('rtc:leave', { roomId: this.activeRoomId });
    }
    this.activeRoomId = null;

    if (this.screenStream) {
      for (const t of this.screenStream.getTracks()) t.stop();
      this.screenStream = null;
    }
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) t.stop();
      this.localStream = null;
    }
    this.cameraTrackBackup = null;

    for (const entry of this.peers.values()) {
      entry.pc.close();
    }
    this.peers.clear();
    this.callbacks.onLocalStream(null);
    this.callbacks.onPeersChange([]);
    this.callbacks.onStatsUpdate([]);
  }

  public destroy(): void {
    this.leaveCall();
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
  }
}
