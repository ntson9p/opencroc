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
  columns: 12,
  rows: 1000,
  steps: 50,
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
export const propNameSchema = z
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

/** Where images lie inside a `.lab` file. */
export const ASSET_NAME = /^assets\/[A-Za-z0-9_-]{1,64}\.(png|jpg|webp)$/;
const assetSchema = z.string().regex(ASSET_NAME);
const shortTextSchema = z.string().max(200);
const formulaSchema = z.string().max(500);

// Loose objects keep fields that a newer app may have added, so that opening
// and saving a file in an older app does not lose them.
export const partSchema = z.looseObject({
  id: idSchema,
  type: typeSchema,
  at: pointSchema,
  rotation: rotationSchema.optional(),
  flipped: z.boolean().optional(),
  locked: z.boolean().optional(),
  /** The contents of a text, the description of an image, or a name given by the user. */
  text: localTextSchema.optional(),
  props: valuesSchema,
});

const sourceSchema = z.union([z.literal("time"), endSchema]);

/** A column shows a quantity (`from`), a result (`formula`), or typed numbers. */
export const columnSchema = z.looseObject({
  id: z.string().regex(/^c[1-9][0-9]?$/),
  name: localTextSchema.optional(),
  unit: z.string().max(20).optional(),
  from: sourceSchema.optional(),
  formula: formulaSchema.optional(),
});

/** Graphs have `y`, and tables have `columns` and `rows`. */
export const displaySchema = z.looseObject({
  id: idSchema,
  type: z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/),
  title: localTextSchema.optional(),
  x: sourceSchema.optional(),
  y: z.array(endSchema).min(1).max(LIMITS.lines).readonly().optional(),
  /** Formulas in x, in SI units. */
  theory: z.array(formulaSchema).max(4).readonly().optional(),
  /** Best-fit line through the points of the first quantity: with or without a constant. */
  fit: z.enum(["line", "proportional"]).optional(),
  columns: z.array(columnSchema).min(1).max(LIMITS.columns).readonly().optional(),
  /** One value per column. `null` is an empty cell. */
  rows: z
    .array(z.array(z.number().nullable()).max(LIMITS.columns).readonly())
    .max(LIMITS.rows)
    .readonly()
    .optional(),
});

export const traySchema = z.array(typeSchema).max(500).readonly();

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
  locked: z.boolean().optional(),
  /** If it exists, the library offers only these types. */
  tray: traySchema.optional(),
});

/** Something that must be true. Which fields count depends on `type`. */
const checkSchema = z
  .looseObject({
    type: z.string().max(50),
    quantity: sourceSchema.optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    from: endSchema.optional(),
    to: endSchema.optional(),
    property: endSchema.optional(),
    value: valueSchema.optional(),
    part: typeSchema.optional(),
    /** Names of parts in the scene. */
    parts: z.array(idSchema).max(LIMITS.parts).readonly().optional(),
    /** The name of a table. */
    table: idSchema.optional(),
    count: z.int().min(1).max(LIMITS.parts).optional(),
  })
  .refine((check) => {
    switch (check.type) {
      case "value":
        return check.quantity && (check.min !== undefined || check.max !== undefined);
      case "connected":
        return check.from && check.to;
      case "property":
        return check.property && check.value !== undefined;
      case "parts":
        return check.part && check.count;
      case "loop":
        return check.parts && check.parts.length >= 2;
      case "rows":
        return check.table && check.count;
      default:
        // From a newer app. It is kept, and never true here.
        return true;
    }
  }, "this check is incomplete");

const stepSchema = z.looseObject({
  text: localTextSchema,
  image: assetSchema.optional(),
  /** Describes the image to people who cannot see it. */
  imageText: localTextSchema.optional(),
  hint: localTextSchema.optional(),
  /** Shown when the step begins. */
  scene: idSchema.optional(),
  checks: z.array(checkSchema).max(10).readonly().optional(),
});

export const activitySchema = z.looseObject({
  author: shortTextSchema.optional(),
  licence: shortTextSchema.optional(),
  /** Section numbers such as "Cambridge IGCSE 0625: 4.2.4". */
  syllabus: z.array(shortTextSchema).max(50).readonly().optional(),
  steps: z.array(stepSchema).min(1).max(LIMITS.steps).readonly(),
});

export const labSchema = z.looseObject({
  format: z.literal("lab"),
  version: z.literal(1),
  title: localTextSchema,
  level: levelSchema,
  seed: seedSchema,
  activity: activitySchema.optional(),
  scenes: z.array(sceneSchema).min(1).max(LIMITS.scenes).readonly(),
});

export type Value = z.infer<typeof valueSchema>;
export type LocalText = Readonly<z.infer<typeof localTextSchema>>;
export type Point = z.infer<typeof pointSchema>;
export type Level = z.infer<typeof levelSchema>;
export type Part = Readonly<z.infer<typeof partSchema>>;
export type Display = Readonly<z.infer<typeof displaySchema>>;
export type Column = Readonly<z.infer<typeof columnSchema>>;
export type Check = Readonly<z.infer<typeof checkSchema>>;
export type Step = Readonly<z.infer<typeof stepSchema>>;
export type Activity = Readonly<z.infer<typeof activitySchema>>;
export type Scene = Readonly<z.infer<typeof sceneSchema>>;
export type Lab = Readonly<z.infer<typeof labSchema>>;

/** The format description that we publish for other tools. */
export function jsonSchema(): object {
  return z.toJSONSchema(labSchema, { io: "input" });
}

/** Turns the first schema problem into words, such as "scenes[0].parts[2].at: …". */
export function describeIssue(error: z.ZodError): string {
  const { place, reason } = issueIn(error);
  return place ? `${place}: ${reason}` : reason;
}

/** The first mistake, and where it is, such as "scenes[0].parts[1].at". */
export function issueIn(error: z.ZodError): { place: string; reason: string } {
  const issue = error.issues[0];
  if (!issue) return { place: "", reason: "unknown problem" };
  const place = issue.path
    .map((key) => (typeof key === "number" ? `[${key}]` : `.${String(key)}`))
    .join("")
    .replace(/^\./, "");
  return { place, reason: issue.message };
}
