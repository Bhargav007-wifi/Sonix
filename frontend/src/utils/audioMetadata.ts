export interface ParsedAudioMeta {
  title: string;
  artist: string;
  duration: number;
}

function decodeId3Text(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const encoding = bytes[0];
  const payload = bytes.slice(1);
  try {
    if (encoding === 0) {
      // ISO-8859-1
      return new TextDecoder('iso-8859-1').decode(payload).replace(/\0+$/, '').trim();
    }
    if (encoding === 1) {
      // UTF-16 with BOM
      if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(payload.slice(2)).replace(/\0+$/, '').trim();
      }
      if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(payload.slice(2)).replace(/\0+$/, '').trim();
      }
      return new TextDecoder('utf-16le').decode(payload).replace(/\0+$/, '').trim();
    }
    if (encoding === 2) {
      return new TextDecoder('utf-16be').decode(payload).replace(/\0+$/, '').trim();
    }
    if (encoding === 3) {
      return new TextDecoder('utf-8').decode(payload).replace(/\0+$/, '').trim();
    }
  } catch {
    // Fallback below
  }
  return '';
}

async function readId3v2Tags(file: File): Promise<{ title?: string; artist?: string }> {
  try {
    const buf = await file.slice(0, 65536).arrayBuffer();
    const view = new Uint8Array(buf);
    if (view.length < 10 || view[0] !== 0x49 || view[1] !== 0x44 || view[2] !== 0x33) {
      return {};
    }
    const major = view[3];
    if (major !== 3 && major !== 4) return {};

    const tagSize =
      ((view[6] & 0x7f) << 21) |
      ((view[7] & 0x7f) << 14) |
      ((view[8] & 0x7f) << 7) |
      (view[9] & 0x7f);
    const limit = Math.min(view.length, 10 + tagSize);

    let offset = 10;
    const out: { title?: string; artist?: string } = {};

    while (offset + 10 <= limit) {
      const frameId = String.fromCharCode(
        view[offset],
        view[offset + 1],
        view[offset + 2],
        view[offset + 3]
      );
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

      const frameSize =
        major === 4
          ? ((view[offset + 4] & 0x7f) << 21) |
            ((view[offset + 5] & 0x7f) << 14) |
            ((view[offset + 6] & 0x7f) << 7) |
            (view[offset + 7] & 0x7f)
          : (view[offset + 4] << 24) |
            (view[offset + 5] << 16) |
            (view[offset + 6] << 8) |
            view[offset + 7];

      offset += 10;
      if (frameSize <= 0 || offset + frameSize > limit) break;

      if (frameId === 'TIT2' && !out.title) {
        const val = decodeId3Text(view.slice(offset, offset + frameSize));
        if (val) out.title = val;
      } else if (frameId === 'TPE1' && !out.artist) {
        const val = decodeId3Text(view.slice(offset, offset + frameSize));
        if (val) out.artist = val;
      }

      if (out.title && out.artist) break;
      offset += frameSize;
    }

    return out;
  } catch {
    return {};
  }
}

export function parseFilenameMetadata(filename: string): { title: string; artist: string } {
  const withoutExt = filename.replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim();
  const sepMatch = withoutExt.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (sepMatch) {
    const artist = sepMatch[1].trim();
    const title = sepMatch[2].trim();
    if (artist && title) {
      return { title, artist };
    }
  }
  return { title: withoutExt || 'Untitled Track', artist: 'Local Audio' };
}

export function probeAudioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    audio.preload = 'metadata';

    let settled = false;
    const done = (dur: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.src = '';
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0 ? Math.round(dur) : 0);
    };

    const timer = window.setTimeout(() => done(0), 3000);
    audio.addEventListener('loadedmetadata', () => done(audio.duration), { once: true });
    audio.addEventListener('error', () => done(0), { once: true });
    audio.src = url;
  });
}

export async function extractAudioFileMetadata(file: File): Promise<ParsedAudioMeta> {
  const fallback = parseFilenameMetadata(file.name);
  const [id3, duration] = await Promise.all([readId3v2Tags(file), probeAudioDuration(file)]);
  return {
    title: id3.title || fallback.title,
    artist: id3.artist || fallback.artist,
    duration,
  };
}
