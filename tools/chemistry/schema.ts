import { z } from "zod";

const idSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const celsius = z.number().min(-273.15).max(6000);

/** Where a value can be found, so that anyone can look it up again. */
const placeFields = {
  source: idSchema,
  /** Page, table and line. */
  place: z.string().min(3).max(200),
  /** A few characters copied from the source that contain the value. */
  text: z.string().min(1).max(160),
  /** If the source took the value from another one: which. Such values are not independent. */
  origin: idSchema.optional(),
  note: z.string().max(300).optional(),
};

export const PROPERTIES = {
  density: "g/cm3",
  melting: "°C",
  boiling: "°C",
  /** Falls apart instead of melting or boiling. */
  decomposition: "°C",
  sublimation: "°C",
  formationEnthalpy: "kJ/mol",
  formationGibbs: "kJ/mol",
  entropy: "J/(mol·K)",
  heatCapacity: "J/(mol·K)",
  meltingEnthalpy: "kJ/mol",
  boilingEnthalpy: "kJ/mol",
  /** Logarithm to base 10 of an equilibrium constant. */
  logK: "",
  reactionEnthalpy: "kJ/mol",
} as const;
export type Property = keyof typeof PROPERTIES;

/** Units as printed in sources. The program converts them, never the collector. */
const unitSchema = z.enum([
  "",
  "g/cm3",
  "kg/m3",
  "g/L",
  "cm3/mol",
  "°C",
  "K",
  "°F",
  "kJ/mol",
  "J/mol",
  "kcal/mol",
  "cal/mol",
  "J/(mol·K)",
  "cal/(mol·K)",
]);

const valueSchema = z.strictObject({
  property: z.enum(Object.keys(PROPERTIES) as [Property, ...Property[]]),
  state: z.enum(["solid", "liquid", "gas", "aqueous"]).optional(),
  /** Temperature for which the value holds. */
  celsius: celsius.optional(),
  /** The best source first: its value is used. The others confirm it. */
  from: z.array(z.strictObject({ ...placeFields, value: z.number(), unit: unitSchema })).min(1),
});

/**
 * Mass of the substance without crystal water, in 100 g of water. The solid in
 * balance with the solution may still contain water, and often changes with temperature.
 */
const solubilitySchema = z.strictObject({
  /** The solid that is in balance with the solution, such as "Na2SO4·10H2O". */
  solid: z.string(),
  from: z
    .array(
      z.strictObject({
        ...placeFields,
        unit: z.enum([
          "g/100 g water",
          "g/kg water",
          "g/100 g solution",
          "g/100 cm3 water",
          "g/100 cm3 solution",
          "g/L solution",
          "mg/L solution",
          "mol/kg water",
          "mole fraction",
        ]),
        /** What the source counts: the substance without crystal water, or the crystals. */
        counts: z.enum(["dry", "crystals"]),
        /** Temperature in °C, then the value as printed. */
        points: z.array(z.tuple([celsius, z.number().min(0)])).min(1),
      }),
    )
    .min(1),
});

export const COLOURS = [
  "colourless",
  "white",
  "cream",
  "yellow",
  "pale yellow",
  "orange",
  "red",
  "pink",
  "pale pink",
  "purple",
  "violet",
  "blue",
  "pale blue",
  "green",
  "pale green",
  "blue-green",
  "brown",
  "red-brown",
  "grey",
  "silver",
  "gold",
  "black",
] as const;
const colourSchema = z.enum(COLOURS);

const lookSchema = z.strictObject({
  state: z.enum(["solid", "liquid", "gas", "aqueous", "flame"]),
  from: z.array(z.strictObject({ ...placeFields, colour: colourSchema })).min(1),
});

const smellSchema = z.strictObject({
  words: z.strictObject({ en: z.string(), vi: z.string() }),
  from: z.array(z.strictObject(placeFields)).min(1),
});

/** Symbols and statements that the law on labelling prescribes. */
const hazardSchema = z.strictObject({
  /** Such as "solid" or "solution of at least 25%". */
  applies: z.string(),
  pictograms: z.array(z.string().regex(/^GHS0[1-9]$/)),
  statements: z.array(z.string().regex(/^H\d{3}[A-Za-z]*$/)),
  from: z.array(z.strictObject(placeFields)).min(1),
});

const hazardFields = {
  /**
   * An empty list means only that the EU list (Annex VI of `clp`) does not name the chemical.
   * It never means "harmless": that list lacks many oxidants, irritants and caustic oxides.
   * Never show such a chemical as safe. `undefined` means that nobody has looked, or that the
   * law is not clear; then `missing` says why.
   */
  hazards: z.array(hazardSchema).optional(),
  /** Dangers in the words of other sources. Important if `hazards` is empty or missing. */
  warnings: z.array(z.strictObject(placeFields)).default([]),
};

const nameList = z.array(z.string().min(1)).default([]);
const namesSchema = z.strictObject({
  iupac: z.string(),
  en: z.string(),
  vi: z.string(),
  /** Other names that people search for. */
  alsoEn: nameList,
  alsoVi: nameList,
});

const common = {
  id: idSchema,
  names: namesSchema,
  values: z.array(valueSchema).default([]),
  looks: z.array(lookSchema).default([]),
  /** What a complete record would have but no usable source gives, and why. */
  missing: z.array(z.strictObject({ what: z.string(), why: z.string().min(10) })).default([]),
  /** Experts can sign later (spec 11). */
  reviewedBy: z.array(z.string()),
};

export const substanceSchema = z.strictObject({
  ...common,
  formula: z.string(),
  cas: z
    .string()
    .regex(/^\d{2,7}-\d\d-\d$/)
    .optional(),
  roomState: z.enum(["solid", "liquid", "gas", "aqueous"]),
  solubility: z.array(solubilitySchema).default([]),
  smell: smellSchema.optional(),
  ...hazardFields,
});

export const ionSchema = z.strictObject({ ...common, formula: z.string() });

/** Indicators and other things that a test needs. Many are mixtures without a formula. */
export const indicatorSchema = z.strictObject({
  ...common,
  formula: z.string().optional(),
  cas: z
    .string()
    .regex(/^\d{2,7}-\d\d-\d$/)
    .optional(),
  /** Colour steps in order of rising pH. Between `from` and `to` the colours mix. */
  changes: z
    .array(
      z.strictObject({
        below: colourSchema,
        above: colourSchema,
        from: z.array(z.strictObject({ ...placeFields, low: z.number(), high: z.number() })).min(1),
      }),
    )
    .default([]),
  ...hazardFields,
});

export const mixtureSchema = z.strictObject({
  id: idSchema,
  names: namesSchema,
  /** Shares of the volume, or for gases of the amount. */
  parts: z
    .array(
      z.strictObject({
        substance: idSchema,
        from: z.array(z.strictObject({ ...placeFields, share: z.number().gt(0).lt(1) })).min(1),
      }),
    )
    .min(2),
  reviewedBy: z.array(z.string()),
});

export const elementsSchema = z.strictObject({
  source: idSchema,
  /** Abridged standard atomic weight and its uncertainty. */
  elements: z.record(
    z.string().regex(/^[A-Z][a-z]?$/),
    z.strictObject({ number: z.int(), mass: z.number().gt(0), uncertainty: z.number().gt(0) }),
  ),
});

export const equilibriumSchema = z.strictObject({
  id: idSchema,
  equation: z.string(),
  values: z.array(valueSchema).min(1),
  reviewedBy: z.array(z.string()),
});

export const sourceSchema = z.strictObject({
  title: z.string(),
  authors: z.string(),
  year: z.int(),
  /** Page for people. */
  page: z.url(),
  /** File in which `text` can be found by a program. */
  file: z.url().optional(),
  format: z.enum(["pdf", "text", "html"]).optional(),
  /** Changes if the file changes. */
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  /** Why we may use it. */
  terms: z.string(),
  termsUrl: z.url().optional(),
});

/** Books and lists that a source quotes. Two sources that quote the same one count as one. */
export const originSchema = z.strictObject({
  title: z.string(),
  /** Commercial handbooks may only confirm a value that comes from elsewhere (spec 11). */
  confirmOnly: z.boolean(),
});

export const sourcesSchema = z.strictObject({
  sources: z.record(idSchema, sourceSchema),
  origins: z.record(idSchema, originSchema),
});

/** The chemicals that a user finds in the library, by class. */
export const shelfSchema = z.record(
  idSchema,
  z.strictObject({
    names: z.strictObject({ en: z.string(), vi: z.string() }),
    /** At least this many (spec 08). */
    atLeast: z.int(),
    items: z.array(
      z.strictObject({
        id: idSchema,
        /** Record of the substance, or of the dissolved substance. */
        record: idSchema,
        /** Other records for the same chemical, such as without crystal water. */
        also: z.array(idSchema).default([]),
        forms: z
          .array(
            z.enum([
              "solution",
              "powder",
              "granules",
              "lumps",
              "ribbon",
              "wire",
              "foil",
              "crystals",
              "liquid",
              "gas",
            ]),
          )
          .min(1),
      }),
    ),
  }),
);

export type ChemistryValue = z.infer<typeof valueSchema>;
export type Solubility = z.infer<typeof solubilitySchema>;
export type Substance = z.infer<typeof substanceSchema>;
export type Ion = z.infer<typeof ionSchema>;
export type Equilibrium = z.infer<typeof equilibriumSchema>;
export type Indicator = z.infer<typeof indicatorSchema>;
export type Mixture = z.infer<typeof mixtureSchema>;
export type Sources = z.infer<typeof sourcesSchema>;
export type Shelf = z.infer<typeof shelfSchema>;
