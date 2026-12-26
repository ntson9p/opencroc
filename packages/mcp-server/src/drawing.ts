import type { Lab, LabFile, Scene } from "@lab/model";

/** A current that is the sum of others: their places in the list, and factors. */
export type Sum = readonly (readonly [index: number, factor: number])[];

/** What a picture shows, in the order in which it was asked for: first all quantities, then sums. */
export interface Shown {
  /**
   * What moves or shines: at this moment, or the average if there is an alternating
   * supply. 0 for what changes its direction all the time.
   */
  readonly values: Float64Array;
  /** Numbers for people. They have the errors that the author of the lab wanted. */
  readonly readings: Float64Array;
  /** 1 for effective values. */
  readonly alternating: Uint8Array;
  /** 1 if only the trend is right, which is shown as "≈". */
  readonly trends: Uint8Array;
}

/** What an oscilloscope sees from this moment on. */
export interface Recorded {
  /** Seconds. */
  readonly times: readonly number[];
  readonly channels: readonly (readonly number[])[];
}

export interface DrawingJob {
  readonly lab: Lab;
  readonly scene: Scene;
  /** For people who cannot see the picture. */
  readonly title: string;
  /** Images by name. */
  readonly assets: LabFile["assets"];
  readonly format: "png" | "svg";
  readonly language: string;
  /** The longer side of a PNG picture, in pixels. */
  readonly pixels: number;
  /** Simulated seconds. */
  readonly time: number;
  /** All values are 0 if the scene cannot be calculated. */
  measure(quantities: readonly string[], sums: readonly Sum[]): Promise<Shown>;
  record(quantities: readonly string[]): Promise<Recorded>;
}

export interface Drawn {
  readonly width: number;
  readonly height: number;
  /** A PNG file, or SVG as text. */
  readonly data: Uint8Array | string;
}

/**
 * Draws scenes. The program brings it along, because it uses the drawing code of the
 * app, which has another licence than this package.
 */
export type Drawing = (job: DrawingJob) => Promise<Drawn>;
