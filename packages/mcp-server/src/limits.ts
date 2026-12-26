/** See "Limits" in docs/spec/10a-mcp-details.md. */
export const LIMITS = {
  /** Milliseconds of calculation per call. */
  calculation: 60_000,
  /** Labs that are kept. */
  labs: 50,
  commands: 500,
  /** Simulated seconds per call. */
  seconds: 1_000_000,
  samples: 200,
  /** Gives round distances, such as 0.1 s in 5 s. */
  usualSamples: 51,
  runQuantities: 20,
  measuredQuantities: 50,
  /** What the live view asks for: up to ten for each part. */
  playedQuantities: 5000,
  /** Two channels for each of some oscilloscopes. */
  recordedQuantities: 16,
  sweepValues: 100,
  sweepQuantities: 10,
  describedTypes: 20,
  /** Letters of a lab or a drawing inside a reply. */
  lab: 60_000,
  drawing: 100_000,
  /** Letters that other people wrote, inside a reply. */
  texts: 5000,
  /** Pixels of a picture. */
  picture: 1600,
} as const;

export type Limits = { readonly [Name in keyof typeof LIMITS]: number };
