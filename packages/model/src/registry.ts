import { z } from "zod";
import placeholder from "../../../data/parts/bench.placeholder.json" with { type: "json" };
import { circuitPartData } from "./circuit-parts.ts";
import {
  describeIssue,
  levelSchema,
  localTextSchema,
  pointSchema,
  subjectSchema,
  typeSchema,
  type Value,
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

const propSchema = z.discriminatedUnion("kind", [
  numberPropSchema,
  flagPropSchema,
  choicePropSchema,
]);

const definitionSchema = z.strictObject({
  type: typeSchema,
  /** Older names of this type. Files that use them stay readable forever. */
  aliases: z.array(typeSchema).readonly(),
  subject: subjectSchema,
  level: levelSchema,
  name: localTextSchema,
  /** Width and height on the bench, in millimetres. */
  size: pointSchema,
  /** Connection points, measured from the centre of the part. */
  ports: z.record(nameSchema, pointSchema),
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
  }
}

/** Parts that the app offers. */
export const standardParts = new Registry([placeholder]);

/** Ready for the engine and for tests. They join the app in M2, with their artwork. */
export const circuitParts = new Registry(circuitPartData);
