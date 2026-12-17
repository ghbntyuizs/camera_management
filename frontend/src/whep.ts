function candidateFragment(offer: string, candidates: RTCIceCandidate[]) {
  const sections = offer.split(/(?=^m=)/m);
  const credentials = offer.split(/\r?\n/).filter(line => /^a=ice-(ufrag|pwd):/.test(line)).slice(0, 2);
  const lines = [...credentials];
  for (const section of sections) {
    const [media, ...attributes] = section.split(/\r?\n/);
    if (!media.startsWith('m=')) continue;
    const mid = attributes.find(attribute => attribute.startsWith('a=mid:'));
    const matching = candidates.filter(candidate => candidate.sdpMid === mid?.slice(6));
    if (matching.length && mid) {
      lines.push(media, mid, ...matching.map(candidate => 'a=' + candidate.candidate));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

export function openWhep(url: string, onStream: (stream: MediaStream) => void, onError: () => void) {
  const peer = new RTCPeerConnection();
  const lifetime = new AbortController();
  const candidates: RTCIceCandidate[] = [];
  let stopped = false;
  let session: URL | undefined;
  let offerSdp = '';
  let answerApplied = false;
  let sending = false;

  async function sendCandidates() {
    if (!session || !answerApplied || sending || stopped) return;
    sending = true;
    try {
      while (candidates.length && !stopped) {
        const body = candidateFragment(offerSdp, candidates.splice(0));
        const response = await fetch(session, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/trickle-ice-sdpfrag', 'If-Match': '*' },
          body,
          signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]),
        });
        if (response.status !== 204) throw new Error('Không thể trao đổi địa chỉ kết nối WebRTC.');
      }
    } catch {
      if (!stopped) onError();
    } finally {
      sending = false;
    }
  }

  const closeSession = () => {
    if (!session) return;
    void fetch(session, { method: 'DELETE', keepalive: true }).catch(() => {});
    session = undefined;
  };

  peer.addTransceiver('video', { direction: 'recvonly' });
  peer.addTransceiver('audio', { direction: 'recvonly' });
  peer.onicecandidate = ({ candidate }) => {
    if (!stopped && candidate?.candidate) {
      candidates.push(candidate);
      void sendCandidates();
    }
  };
  const remoteStream = new MediaStream();
  peer.ontrack = ({ track }) => {
    if (stopped) return;
    remoteStream.addTrack(track);
    onStream(remoteStream);
  };
  peer.onconnectionstatechange = () => {
    if (!stopped && (peer.connectionState === 'failed' || peer.connectionState === 'closed')) onError();
  };

  const connect = async () => {
    const offer = await peer.createOffer();
    offerSdp = offer.sdp ?? '';
    await peer.setLocalDescription(offer);
    if (stopped) return;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp' },
      body: offerSdp,
      signal: AbortSignal.timeout(14000),
    });
    const location = response.headers.get('Location');
    if (!response.ok || !location) throw new Error('Không thể thiết lập kết nối WebRTC.');
    session = new URL(location, url);
    if (stopped) {
      closeSession();
      return;
    }
    await peer.setRemoteDescription({ type: 'answer', sdp: await response.text() });
    answerApplied = true;
    void sendCandidates();
  };
  void connect().catch(() => {
    if (!stopped) onError();
  });

  return () => {
    stopped = true;
    lifetime.abort();
    peer.close();
    closeSession();
  };
}
