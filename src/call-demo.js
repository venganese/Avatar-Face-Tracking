// A "call" between two peer connections in the same tab, so you can see
// exactly what the other side receives, and prove the camera isn't sent.

export async function startLoopbackCall(stream, remoteVideo, { cameraTracks = [], onStats } = {}) {
  const caller = new RTCPeerConnection();
  const callee = new RTCPeerConnection();
  caller.onicecandidate = (e) => e.candidate && callee.addIceCandidate(e.candidate);
  callee.onicecandidate = (e) => e.candidate && caller.addIceCandidate(e.candidate);
  callee.ontrack = (e) => {
    remoteVideo.srcObject = e.streams[0];
    remoteVideo.play().catch(() => {});
  };

  for (const track of stream.getTracks()) {
    // A cartoon has sharp edges: keep it crisp rather than dropping resolution.
    if (track.kind === 'video') track.contentHint = 'detail';
    caller.addTrack(track, stream);
  }
  for (const sender of caller.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    const params = sender.getParameters();
    params.degradationPreference = 'maintain-resolution';
    sender.setParameters(params).catch(() => {});
  }

  const offer = await caller.createOffer();
  await caller.setLocalDescription(offer);
  await callee.setRemoteDescription(offer);
  const answer = await callee.createAnswer();
  await callee.setLocalDescription(answer);
  await caller.setRemoteDescription(answer);

  let lastBytes = 0;
  let lastTime = 0;
  const interval = setInterval(async () => {
    const senders = caller.getSenders().filter((s) => s.track);
    const report = {
      tracksSent: senders.length,
      videoSent: senders.filter((s) => s.track.kind === 'video').length,
      audioSent: senders.filter((s) => s.track.kind === 'audio').length,
      cameraTracksSent: senders.filter((s) => cameraTracks.includes(s.track)).length,
      width: 0,
      height: 0,
      fps: 0,
      kbps: 0,
      state: caller.connectionState,
    };
    const stats = await caller.getStats();
    stats.forEach((r) => {
      if (r.type === 'outbound-rtp' && r.kind === 'video') {
        report.width = r.frameWidth ?? 0;
        report.height = r.frameHeight ?? 0;
        report.fps = Math.round(r.framesPerSecond ?? 0);
        if (lastTime) report.kbps = Math.round(((r.bytesSent - lastBytes) * 8) / (r.timestamp - lastTime));
        lastBytes = r.bytesSent;
        lastTime = r.timestamp;
      }
    });
    onStats?.(report);
  }, 1000);

  return {
    stop() {
      clearInterval(interval);
      caller.close();
      callee.close();
      remoteVideo.srcObject = null;
    },
  };
}
