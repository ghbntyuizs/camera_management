const supported = new Set(['H264', 'VP8', 'VP9', 'AV1']);
const knownUnsupported = new Set(['H265', 'MP4V-ES', 'JPEG', 'H263', 'MPV', 'AV1X']);

export const supportsWebRtcVideo = (codec: string) => supported.has(codec.toUpperCase());

export function analyzeSdp(sdp: string) {
  const lines = sdp.split(/\r?\n/);
  const video: { codec: string; width?: number; height?: number }[] = [];
  let hasAudio = false;
  for (let index = 0; index < lines.length; index++) {
    const media = /^m=(video|audio)\s+(\d+)(?:\/\d+)?\s+\S+\s+(.+)$/i.exec(lines[index]);
    if (!media) continue;
    if (media[1].toLowerCase() === 'audio') {
      hasAudio = true;
      continue;
    }
    const payloads = media[3].trim().split(/\s+/);
    const tracks = new Map(payloads.map(payload => [payload, {
      codec: payload === '26' ? 'JPEG' : payload === '32' ? 'MPV' : payload === '34' ? 'H263' : 'OTHER',
    } as (typeof video)[number]]));
    for (let next = index + 1; next < lines.length && !lines[next].startsWith('m='); next++) {
      const mapping = /^a=rtpmap:(\d+)\s+([\w.-]+)\//i.exec(lines[next]);
      if (mapping) {
        const track = tracks.get(mapping[1]);
        let codec = mapping[2].toUpperCase();
        if (codec === 'HEVC') codec = 'H265';
        if (track && (supported.has(codec) || knownUnsupported.has(codec))) track.codec = codec;
      }
      const size = /^a=framesize:(\d+)\s+(\d{1,5})[-x](\d{1,5})\s*$/i.exec(lines[next]);
      if (size) {
        const track = tracks.get(size[1]);
        if (track && Number(size[2]) > 0 && Number(size[3]) > 0) {
          track.width = Number(size[2]);
          track.height = Number(size[3]);
        }
      }
    }
    video.push(...tracks.values());
  }
  const playable = video.find(track => supported.has(track.codec));
  if (playable) return { code: 'OK' as const, has_audio: hasAudio, ...playable };
  if (video.length) return { code: 'UNSUPPORTED_CODEC' as const, has_audio: hasAudio, ...video[0] };
  return { code: 'NO_VIDEO_TRACK' as const, has_audio: hasAudio };
}
