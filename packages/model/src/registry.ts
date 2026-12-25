import { z } from "zod";
import placeholder from "../../../data/parts/bench.placeholder.json" with { type: "json" };
import junction from "../../../data/parts/circuit.junction.json" with { type: "json" };
import { circuitPartData } from "./circuit-parts.ts";
import { commonPartData } from "./common-parts.ts";
import {
  ASSET_NAME,
  describeIssue,
  endSchema,
  levelSchema,
  localTextSchema,
  pointSchema,
  subjectSchema,
  typeSchema,
  type Value,
  valueSchema,
} from "./schema.ts";

const nameSchema = z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/);

const numberPropSchema = z
  .strictObject({
    kind: z.literal("number"),
    name: localTextSchema,
    unit: z.string(),
    min: z.number(),
    max: z.number(),
    default: z.number(),
  })
  .refine((prop) => prop.min <= prop.default && prop.default <= prop.max, "default out of range");

const flagPropSchema = z.strictObject({
  kind: z.literal("flag"),
  name: localTextSchema,
  default: z.boolean(),
});

const choicePropSchema = z
  .strictObject({
    kind: z.literal("choice"),
    name: localTextSchema,
    choices: z.record(nameSchema, localTextSchema),
    default: z.string(),
  })
  .refine((prop) => Object.hasOwn(prop.choices, prop.default), "default is not a choice");

/**
 * Names something else in the lab, or nothing (""): a quantity such as
 * "l1.current", a property such as "sw1.closed", or an image in the file.
 */
const referencePropSchema = z.strictObject({
  kind: z.enum(["quantity", "property", "image"]),
  name: localTextSchema,
  default: z.literal(""),
});

/** Any value: the one that a button gives to the property it controls. */
const valuePropSchema = z.strictObject({
  kind: z.literal("value"),
  name: localTextSchema,
  default: valueSchema,
});

export const propSchema = z.discriminatedUnion("kind", [
  numberPropSchema,
  flagPropSchema,
  choicePropSchema,
  referencePropSchema,
  valuePropSchema,
]);

export const GROUPS = [
  "supplies",
  "switches",
  "resistors",
  "storage",
  "outputs",
  "semiconductors",
  "chips",
  "logic",
  "blocks",
  "meters",
  "displays",
  "controls",
  "instruments",
  "notes",
] as const;
export type Group = (typeof GROUPS)[number];

/** Parts of this subject can be used in every scene. Engines never see them. */
export const COMMON = "common";

const definitionSchema = z.strictObject({
  type: typeSchema,
  /** Older names of this type. Files that use them stay readable forever. */
  aliases: z.array(typeSchema).readonly(),
  subject: subjectSchema,
  level: levelSchema,
  /** Place in the library. Parts without a group are not listed. */
  group: z.enum(GROUPS).optional(),
  name: localTextSchema,
  /** The usual letters in circuit diagrams, such as "R". */
  symbol: z.string().optional(),
  /** Other words that people search for, by language. */
  words: z.record(z.string(), z.array(z.string()).readonly()).optional(),
  /** Width and height on the bench, in millimetres. */
  size: pointSchema,
  /** Properties that hold the width and height, for parts whose size can be changed. */
  resize: z.tuple([z.string(), z.string().nullable()]).readonly().optional(),
  /** Connection points, measured from the centre of the part. */
  ports: z.record(nameSchema, pointSchema),
  /** Properties and quantities whose values are written next to the part. */
  labels: z.array(nameSchema).readonly().optional(),
  /** The property that is changed by using the part, such as pressing a switch. */
  operate: nameSchema.optional(),
  props: z.record(nameSchema, propSchema),
  quantities: z.record(nameSchema, z.strictObject({ name: localTextSchema, unit: z.string() })),
});

export type PropDefinition = Readonly<z.infer<typeof propSchema>>;
export type PartDefinition = Readonly<z.infer<typeof definitionSchema>>;

/** Knows every part type. Looks up types by their current or an older name. */
export class Registry {
  readonly all: readonly PartDefinition[];
  readonly #byType = new Map<string, PartDefinition>();

  constructor(definitions: readonly unknown[]) {
    this.all = definitions.map((data) => {
      const result = definitionSchema.safeParse(data);
      if (!result.success) throw new Error(`Bad part definition: ${describeIssue(result.error)}`);
      return result.data;
    });
    for (const definition of this.all) {
      for (const type of [definition.type, ...definition.aliases]) {
        if (this.#byType.has(type)) throw new Error(`Part type "${type}" is defined twice.`);
        this.#byType.set(type, definition);
      }
    }
  }

  find(type: string): PartDefinition | undefined {
    return this.#byType.get(type);
  }
}

/** Explains why a value is not allowed, or returns `undefined` if it is. */
export function problemWith(prop: PropDefinition, value: Value): string | undefined {
  switch (prop.kind) {
    case "number":
      return typeof value === "number" && value >= prop.min && value <= prop.max
        ? undefined
        : `a number from ${prop.min} to ${prop.max}${prop.unit && ` ${prop.unit}`}`;
    case "flag":
      return typeof value === "boolean" ? undefined : "true or false";
    case "choice":
      return typeof value === "string" && Object.hasOwn(prop.choices, value)
        ? undefined
        : `one of: ${Object.keys(prop.choices).join(", ")}`;
    case "value":
      return undefined;
    case "image":
      return typeof value === "string" && (value === "" || ASSET_NAME.test(value))
        ? undefined
        : 'the name of an image, such as "assets/photo.png"';
    default:
      return typeof value === "string" && (value === "" || endSchema.safeParse(value).success)
        ? undefined
        : `the name of a ${prop.kind}, such as "part1.name"`;
  }
}

/** The circuit parts of the library. */
export const circuitParts = new Registry(circuitPartData);

/** Everything that the app knows. */
export const standardParts = new Registry([
  placeholder,
  ...circuitPartData,
  junction,
  ...commonPartData,
]);
