import type { Part } from "@lab/model";
import { hasSound, pitchOf } from "./logic/pitch.ts";
import type { Workbench } from "./workbench.ts";

/** Loud enough to notice, but never unpleasant. */
const VOLUME = 0.12;
/** A sound ends by itself if there is no news for so long, in seconds. */
const PATIENCE = 0.35;
/** Changes are never sudden, because that would click. */
const SOFT = 0.02;

interface Voice {
  readonly volume: GainNode;
  /** Only a loudspeaker changes its pitch. */
  readonly tone: OscillatorNode;
  readonly sources: readonly OscillatorNode[];
}

/** Plays what buzzers, bells and loudspeakers do. The same can be seen on the bench. */
export class Sound {
  readonly #workbench: Workbench;
  readonly #voices = new Map<string, Voice>();
  readonly #stop = new AbortController();
  readonly #unsubscribe: () => void;
  #context: AudioContext | undefined;

  constructor(workbench: Workbench) {
    this.#workbench = workbench;
    this.#unsubscribe = workbench.numbers.subscribe(() => this.#play());
    // Browsers only allow sound after the user has done something on the page.
    for (const name of ["click", "keydown"]) {
      document.addEventListener(name, () => void this.#context?.resume(), {
        capture: true,
        signal: this.#stop.signal,
      });
    }
  }

  dispose(): void {
    this.#stop.abort();
    this.#unsubscribe();
    void this.#context?.close();
  }

  #play(): void {
    const workbench = this.#workbench;
    const { running, speed } = workbench.getRun();
    const { parts } = workbench.getState().scene;
    const heard = new Set<string>();
    if (running) {
      const sounding = parts.filter(({ type }) => hasSound(workbench.parts.find(type)));
      for (const part of sounding) {
        const sound = this.#soundOf(part, speed);
        if (!sound) continue;
        heard.add(part.id);
        const share = VOLUME / Math.sqrt(sounding.length);
        this.#set(part, sound.loudness * share, sound.pitch);
      }
    }
    for (const [id, voice] of this.#voices) {
      if (heard.has(id)) continue;
      const known = parts.some((part) => part.id === id);
      this.#fade(voice, 0);
      if (known) continue;
      for (const source of voice.sources) source.stop(voice.volume.context.currentTime + 0.2);
      this.#voices.delete(id);
    }
  }

  /** From 0 to 1, and the pitch of a loudspeaker. */
  #soundOf({ id }: Part, speed: number): { loudness: number; pitch?: number } | undefined {
    const { readings, recording } = this.#workbench;
    const loudness = readings.exact(`${id}.loudness`);
    if (loudness !== undefined) {
      return loudness > 0 ? { loudness: Math.min(loudness, 1.2) } : undefined;
    }
    const power = readings.exact(`${id}.soundLevel`) ?? 0;
    // Faster than normal, the recording has too few moments to tell the pitch.
    if (!(power > 1e-6) || speed > 1) return undefined;
    const pitch = pitchOf(recording.times, recording.values(`${id}.current`));
    // As in the picture, a quarter of a watt is loud.
    return pitch === undefined ? undefined : { loudness: Math.min(Math.sqrt(4 * power), 1), pitch };
  }

  #set(part: Part, volume: number, pitch: number | undefined): void {
    this.#context ??= new AudioContext();
    let voice = this.#voices.get(part.id);
    if (!voice) {
      voice = voiceOf(this.#context, part.type);
      this.#voices.set(part.id, voice);
    }
    if (pitch !== undefined) {
      voice.tone.frequency.setTargetAtTime(pitch, this.#context.currentTime, SOFT);
    }
    this.#fade(voice, volume);
  }

  #fade({ volume: { gain, context } }: Voice, volume: number): void {
    const now = context.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(volume, now, SOFT);
    // Browsers stop drawing hidden pages, and then nobody would switch it off.
    if (volume > 0) gain.setTargetAtTime(0, now + PATIENCE, SOFT);
  }
}

/** The pitches of buzzers and bells are only an illustration. */
function voiceOf(context: AudioContext, type: string): Voice {
  const volume = new GainNode(context, { gain: 0 });
  volume.connect(context.destination);
  if (type === "circuit.bell") {
    const tone = new OscillatorNode(context, { frequency: 1480 });
    const over = new OscillatorNode(context, { frequency: 2310 });
    // Every stroke is loud at first and fades: 0.5 − 0.5 × a saw tooth.
    const strokes = new OscillatorNode(context, { type: "sawtooth", frequency: 14 });
    const depth = new GainNode(context, { gain: -0.5 });
    const stroke = new GainNode(context, { gain: 0.5 });
    strokes.connect(depth).connect(stroke.gain);
    tone.connect(stroke);
    over.connect(stroke);
    stroke.connect(volume);
    return started({ volume, tone, sources: [tone, over, strokes] });
  }
  if (type === "circuit.buzzer") {
    const tone = new OscillatorNode(context, { type: "square", frequency: 700 });
    const softer = new BiquadFilterNode(context, { type: "lowpass", frequency: 2800 });
    tone.connect(softer).connect(volume);
    return started({ volume, tone, sources: [tone] });
  }
  const tone = new OscillatorNode(context);
  tone.connect(volume);
  return started({ volume, tone, sources: [tone] });
}

function started(voice: Voice): Voice {
  for (const source of voice.sources) source.start();
  return voice;
}
