import type { SynthRecipe, Track } from '../types/music';

/**
 * Generates a genuine, seamless PCM WAV Blob URL for built-in catalog tracks so that
 * playback uses a real HTML5 <audio> element. This guarantees full Media Session API
 * lock-screen controls, native OS media notifications, and uninterrupted background
 * playback on Android & iOS when the user switches apps or locks the screen.
 */

const blobUrlCache = new Map<string, string>();

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function writeString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function renderWarmChordLoopWav(recipe: SynthRecipe): Blob {
  const sampleRate = 22050;
  const beatsPerChord = 4;
  const numChords = recipe.chordIntervals.length;
  const secondsPerBeat = 60 / recipe.bpm;
  const chordDuration = beatsPerChord * secondsPerBeat;
  const totalSeconds = chordDuration * numChords;
  const totalSamples = Math.floor(totalSeconds * sampleRate);

  const numChannels = 2;
  const bytesPerSample = 2;
  const dataSize = totalSamples * numChannels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF WAVE header
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  // Precompute chord frequencies
  const chordFreqs = recipe.chordIntervals.map((intervals) =>
    intervals.map((semi) => midiToFreq(recipe.rootMidi + semi))
  );

  let offset = 44;
  const twoPi = Math.PI * 2;
  const loopFadeSamples = Math.floor(0.08 * sampleRate);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const chordFloat = t / chordDuration;
    const chordIdx = Math.min(numChords - 1, Math.floor(chordFloat));
    const localChordTime = t - chordIdx * chordDuration;
    const beatPos = (t / secondsPerBeat) % 1;
    const halfBeatPos = (t / (secondsPerBeat * 0.5)) % 1;

    // Smooth chord envelope with gentle cross-breathing
    const attack = Math.min(1, localChordTime / 0.18);
    const release = Math.min(1, (chordDuration - localChordTime) / 0.25);
    const chordEnv = Math.pow(attack * release, 0.7);

    // Rhythmic sidechain-style pulse
    const pulse = 1 - recipe.pulseDepth * Math.exp(-beatPos * 5.2);

    // Subtle warm kick thump on beats for higher pulseDepth tracks
    let kick = 0;
    if (recipe.pulseDepth > 0.35 && beatPos < 0.14) {
      const kEnv = Math.exp(-beatPos * 28);
      const kFreq = 46 + 95 * Math.exp(-beatPos * 36);
      kick = Math.sin(twoPi * kFreq * beatPos) * kEnv * 0.34 * recipe.pulseDepth;
    }

    // Soft electric-piano pluck arpeggio on eighth notes
    const freqs = chordFreqs[chordIdx];
    const arpIdx = Math.floor(t / (secondsPerBeat * 0.5)) % freqs.length;
    const arpFreq = freqs[arpIdx] * 2;
    const arpEnv = Math.exp(-halfBeatPos * 6.5) * 0.14 * recipe.brightness;
    const arpL = Math.sin(twoPi * arpFreq * t) * arpEnv;
    const arpR = Math.sin(twoPi * arpFreq * t + 0.35) * arpEnv;

    // Lush detuned stereo pad & sub-bass
    let padL = 0;
    let padR = 0;
    const subFreq = freqs[0] * 0.5;
    const sub = Math.sin(twoPi * subFreq * t) * 0.22 * pulse;

    for (let n = 0; n < freqs.length; n++) {
      const f = freqs[n];
      const detune = (n % 2 === 0 ? 1 : -1) * 0.0022;
      const phaseL = twoPi * f * (1 + detune) * t;
      const phaseR = twoPi * f * (1 - detune) * t;

      let vL: number;
      let vR: number;
      if (recipe.wave === 'triangle') {
        vL = Math.sin(phaseL) * 0.75 + Math.sin(phaseL * 3) * 0.12 * recipe.brightness;
        vR = Math.sin(phaseR) * 0.75 + Math.sin(phaseR * 3) * 0.12 * recipe.brightness;
      } else if (recipe.wave === 'warm') {
        vL =
          Math.sin(phaseL) * 0.72 +
          Math.sin(phaseL * 2) * 0.2 * recipe.brightness +
          Math.sin(phaseL * 3) * 0.06 * recipe.brightness;
        vR =
          Math.sin(phaseR) * 0.72 +
          Math.sin(phaseR * 2) * 0.2 * recipe.brightness +
          Math.sin(phaseR * 3) * 0.06 * recipe.brightness;
      } else {
        vL = Math.sin(phaseL) * 0.85 + Math.sin(phaseL * 2) * 0.08 * recipe.brightness;
        vR = Math.sin(phaseR) * 0.85 + Math.sin(phaseR * 2) * 0.08 * recipe.brightness;
      }

      padL += vL;
      padR += vR;
    }

    const normPad = 0.24 / Math.max(1, freqs.length);
    let sampleL = (padL * normPad * chordEnv * pulse) + sub + kick + arpL;
    let sampleR = (padR * normPad * chordEnv * pulse) + sub + kick + arpR;

    // Seamless loop edge micro-fade to eliminate clicks
    let loopGain = 1;
    if (i < loopFadeSamples) {
      loopGain = i / loopFadeSamples;
    } else if (i > totalSamples - loopFadeSamples) {
      loopGain = (totalSamples - i) / loopFadeSamples;
    }

    // Soft tanh saturation limiter
    sampleL = Math.tanh(sampleL * 1.15) * loopGain;
    sampleR = Math.tanh(sampleR * 1.15) * loopGain;

    view.setInt16(offset, Math.max(-1, Math.min(1, sampleL)) * 32767, true);
    view.setInt16(offset + 2, Math.max(-1, Math.min(1, sampleR)) * 32767, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function getPlayableAudioSrc(track: Track): string {
  if (track.streamUrl) {
    return track.streamUrl;
  }
  const existing = blobUrlCache.get(track.id);
  if (existing) {
    return existing;
  }
  const recipe: SynthRecipe = track.synth ?? {
    bpm: 108,
    rootMidi: 50,
    chordIntervals: [
      [0, 3, 7, 10],
      [-4, 0, 3, 7],
      [-2, 2, 5, 10],
      [-5, 0, 3, 7],
    ],
    wave: 'warm',
    brightness: 0.65,
    pulseDepth: 0.4,
  };
  const blob = renderWarmChordLoopWav(recipe);
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(track.id, url);
  return url;
}
