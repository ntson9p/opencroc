import { z } from "zod";

// Zod normally builds its checks with `new Function`, which our content
// security policy forbids.
z.config({ jitless: true });

export const LIMITS = {
  scenes: 20,
  parts: 500,
  connections: 2000,
  displays: 50,
  lines: 8,
  text: 20_000,
  position: 1_000_000,
} as const;

/** These names have a special meaning in JavaScript and never occur in a real lab. */
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** Names of things inside a lab. Letters, digits, "-" and "_"; no dots. */
export const idSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
export const typeSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/)
  .max(100);
export const subjectSchema = z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/);
const propNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,63}$/)
  .refine((name) => !FORBIDDEN_KEYS.has(name), "this name is not allowed");

/** "part.port" in connections, "part.quantity" in displays. */
export const endSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}\.[a-z][A-Za-z0-9]{0,63}$/);

export const valueSchema = z.union([z.number(), z.boolean(), z.string().max(LIMITS.text)]);
export const valuesSchema = z.record(propNameSchema, valueSchema);

/** Text in one or more languages, such as `{ "en": "One lamp", "vi": "Một bóng đèn" }`. */
export const localTextSchema = z
  .record(z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/), z.string().max(LIMITS.text))
  .refine((text) => Object.keys(text).length > 0, "at least one language is needed");

const coordinate = z.number().min(-LIMITS.position).max(LIMITS.position);
export const pointSchema = z.tuple([coordinate, coordinate]).readonly();
export const rotationSchema = z.number().min(0).lt(360);
export const levelSchema = z.enum(["starter", "standard", "advanced"]);
export const seedSchema = z.int().min(0);

// Loose objects keep fields that a newer app may have added, so that opening
// and saving a file in an older app does not lose them.
export const partSchema = z.looseObject({
  id: idSchema,
  type: typeSchema,
  at: pointSchema,
  rotation: rotationSchema.optional(),
  flipped: z.boolean().optional(),
  props: valuesSchema,
});

export const displaySchema = z.looseObject({
  id: idSchema,
  type: z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/),
  x: z.union([z.literal("time"), endSchema]).optional(),
  y: z.array(endSchema).min(1).max(LIMITS.lines).readonly(),
});

export const sceneSchema = z.looseObject({
  id: idSchema,
  title: localTextSchema.optional(),
  subject: subjectSchema,
  settings: valuesSchema,
  parts: z.array(partSchema).max(LIMITS.parts).readonly(),
  connections: z
    .array(z.tuple([endSchema, endSchema]).readonly())
    .max(LIMITS.connections)
    .readonly(),
  displays: z.array(displaySchema).max(LIMITS.displays).readonly(),
});

export const labSchema = z.looseObject({
  format: z.literal("lab"),
  version: z.literal(1),
  title: localTextSchema,
  level: levelSchema,
  seed: seedSchema,
  scenes: z.array(sceneSchema).min(1).max(LIMITS.scenes).readonly(),
});

export type Value = z.infer<typeof valueSchema>;
export type LocalText = Readonly<z.infer<typeof localTextSchema>>;
export type Point = z.infer<typeof pointSchema>;
export type Level = z.infer<typeof levelSchema>;
export type Part = Readonly<z.infer<typeof partSchema>>;
export type Display = Readonly<z.infer<typeof displaySchema>>;
export type Scene = Readonly<z.infer<typeof sceneSchema>>;
export type Lab = Readonly<z.infer<typeof labSchema>>;

/** The format description that we publish for other tools. */
export function jsonSchema(): object {
  return z.toJSONSchema(labSchema, { io: "input" });
}

/** Turns the first schema problem into words, such as "scenes[0].parts[2].at: …". */
export function describeIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "unknown problem";
  const path = issue.path
    .map((key) => (typeof key === "number" ? `[${key}]` : `.${String(key)}`))
    .join("")
    .replace(/^\./, "");
  return path ? `${path}: ${issue.message}` : issue.message;
}
