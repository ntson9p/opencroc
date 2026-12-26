import { readdirSync, readFileSync } from "node:fs";
import { LANGUAGES, type Language, type TextKey, Translator } from "@lab/bench/translator";
import { standardParts } from "@lab/model";
import brand from "../../../brand.json" with { type: "json" };
import languages from "../../../i18n/languages.json" with { type: "json" };
import { type Html, html, page } from "./html.ts";

const root = new URL("../../../", import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));

/** Largest error that the specification allows, as a part of the value or of its peak. */
const ALLOWED = { steady: 1e-3, changing: 5e-3, logic: 0 } as const;
type Kind = keyof typeof ALLOWED;
const KINDS = Object.keys(ALLOWED) as Kind[];

interface Found {
  readonly values: number;
  readonly error: number;
}

/** Written by `crates/circuit/src/tests/accuracy.rs`. */
export interface Accuracy {
  readonly circuits: Readonly<Record<string, Partial<Record<Kind, Found>>>>;
  readonly grades: { readonly checked: number; readonly trendOnly: readonly string[] };
  readonly mistakes: number;
  readonly random: {
    readonly circuits: number;
    readonly solved: number;
    readonly unsolved: number;
    readonly contradictory: number;
    readonly compared: number;
    readonly overHalfPercent: number;
    readonly readings: number;
    readonly worseThanStated: number;
  };
}

/** How much of what is allowed was needed. Above 1 is too much. */
const shareOf = (kind: Kind, { error }: Found): number => (error === 0 ? 0 : error / ALLOWED[kind]);

interface Circuit {
  readonly about: string;
  readonly origin: "exact" | "numeric" | "logic" | "ngspice";
  /** Whether ngspice confirms the values. */
  readonly second: boolean;
  readonly found: readonly (readonly [Kind, Found])[];
  /** The worst share of what is allowed. */
  readonly share: number;
}

/** The least accurate first. */
function circuits(accuracy: Accuracy, language: Language): Circuit[] {
  const translated =
    language === "en" ? {} : read(`tests/reference/translations/circuits.${language}.json`);
  return Object.entries(accuracy.circuits)
    .map(([name, results]) => {
      const { about, origin } = read(`tests/reference/circuits/${name}.json`);
      const found = KINDS.flatMap((kind) => {
        const result = results[kind];
        return result ? [[kind, result] as const] : [];
      });
      return {
        about: translated[name] ?? about,
        origin: origin.kind,
        second: origin.how.includes("ngspice"),
        found,
        share: Math.max(...found.map(([kind, result]) => shareOf(kind, result))),
      };
    })
    .sort((a, b) => b.share - a.share);
}

/** "Tiếng Việt (bản dịch máy)", as in the app. */
const nameOf = (language: Language): string => {
  const { name, reviewed } = languages[language];
  return reviewed ? name : new Translator(language).text("app.machineTranslated", { name });
};

export const accuracyFile = (language: Language): string => `accuracy.${language}.html`;

export function accuracyPage(
  language: Language,
  accuracy: Accuracy = read("tests/recorded/accuracy.json"),
): string {
  const translator = new Translator(language);
  const text = (key: TextKey, params: Record<string, string | number> = {}) =>
    translator.text(
      key,
      Object.fromEntries(
        Object.entries(params).map(([name, value]) => [
          name,
          typeof value === "number" ? count(value) : value,
        ]),
      ),
    );
  const counts = new Intl.NumberFormat(language);
  const count = (value: number) => counts.format(value);
  const percents = new Intl.NumberFormat(language, {
    style: "percent",
    maximumSignificantDigits: 2,
  });
  /** Smaller errors are not worth so many zeros. */
  const LEAST = 1e-6;
  const percent = (part: number) =>
    part > 0 && part < LEAST
      ? text("tests.less", { error: percents.format(LEAST) })
      : percents.format(part);
  /** An error, or how large it may be. */
  const size = (kind: Kind, error: number) =>
    kind === "changing" ? text("tests.changing", { error: percent(error) }) : percent(error);

  const all = circuits(accuracy, language);
  const found = all.flatMap((circuit) => circuit.found);
  const { grades, mistakes, random } = accuracy;

  const source = ({ origin, second, found }: Circuit) => {
    if (origin === "ngspice") return "ngspice";
    const isMixed = origin === "logic" && found.some(([kind]) => kind !== "logic");
    const first = text(isMixed ? "tests.source.mixed" : `tests.source.${origin}`);
    return second ? text("tests.source.second", { source: first }) : first;
  };
  const row = (circuit: Circuit): Html => {
    const cells = circuit.found.map(
      ([kind, { values, error }]) => html`<td>${count(values)}</td>
<td>${kind === "logic" ? text("tests.exact") : size(kind, ALLOWED[kind])}</td>
<td>${error === 0 ? text("tests.none") : size(kind, error)}</td>`,
    );
    const rows = cells.length;
    return html`<tr>
<th scope="${rows > 1 ? "rowgroup" : "row"}" rowspan="${rows}">${circuit.about}</th>
<td rowspan="${rows}">${source(circuit)}</td>
${cells.map((cell, index) =>
  index === 0
    ? cell
    : html`</tr>
<tr>${cell}`,
)}
</tr>`;
  };

  /** "Loudness: Bell, Buzzer" */
  const trends = new Map<string, string[]>();
  for (const reading of grades.trendOnly) {
    const end = reading.lastIndexOf(".");
    const part = standardParts.find(reading.slice(0, end));
    const quantity = part?.quantities[reading.slice(end + 1)];
    if (!part || !quantity) throw new Error(`Nothing is known about ${reading}.`);
    const name = translator.local(quantity.name);
    trends.set(name, [...(trends.get(name) ?? []), translator.local(part.name)]);
  }

  const figure = (value: string, name: string) =>
    html`<div><dt>${name}</dt><dd>${value}</dd></div>`;
  const other = (key: "same" | "mistakes" | "energy" | "activities" | "speed", params = {}) =>
    html`<dt>${text(`tests.${key}`)}</dt><dd>${text(`tests.${key}.about`, params)}</dd>`;
  const link = (path: string, key: TextKey) =>
    html`<a href="${brand.repository}/blob/HEAD/${path}">${text(key)}</a>`;
  const lessons = readdirSync(new URL("lessons/", root)).filter((name) =>
    name.endsWith(".lab.json"),
  );
  const within = found.filter(([kind, result]) => shareOf(kind, result) <= 1);
  const title = text("tests.title", { name: brand.name });

  return page(
    language,
    title,
    html`<header>
<a href="./">${text("tests.app")}</a>
<nav>${LANGUAGES.filter((other) => other !== language).map(
      (other) =>
        html`<a href="./${accuracyFile(other)}" lang="${other}" hreflang="${other}">${nameOf(other)}</a>`,
    )}</nav>
</header>
<main>
<h1>${title}</h1>
${languages[language].reviewed ? "" : html`<p>${text("tests.translated")}</p>\n`}<p>${text("tests.intro", { name: brand.name })}</p>
<dl class="figures">
${figure(count(all.length), text("tests.figure.circuits"))}
${figure(count(found.reduce((sum, [, { values }]) => sum + values, 0)), text("tests.figure.values"))}
${figure(percent(within.length / found.length), text("tests.figure.within"))}
${figure(count(random.circuits), text("tests.figure.random"))}
</dl>
<h2>${text("tests.limits")}</h2>
<ul>
<li>${text("tests.limits.people")}</li>
<li>${text("tests.limits.models")} ${link("docs/spec/04a-circuit-models.md", "accuracy.source")}</li>
</ul>
<h2>${text("tests.grades")}</h2>
<ul class="marks">
<li><span aria-hidden="true">✓</span> ${text("tests.grades.checked")}</li>
<li><span aria-hidden="true">≈</span> ${text("accuracy.trendOnly")}</li>
</ul>
<p>${text("tests.grades.share", {
      checked: grades.checked,
      all: grades.checked + grades.trendOnly.length,
    })}</p>
<ul>
${[...trends].map(([name, parts]) => html`<li><b>${name}</b>: ${parts.join(", ")}</li>\n`)}
</ul>
<p>${text("tests.grades.broken")}</p>
<h2 id="circuits">${text("tests.circuits")}</h2>
<p>${text("tests.circuits.about", {
      second: all.filter(({ second }) => second).length,
      close: all.filter(({ share }) => share < 0.1).length,
      count: all.length,
    })} ${link("tests/reference/circuits", "tests.references")}</p>
<div class="wide" role="region" aria-labelledby="circuits" tabindex="0">
<table>
<thead><tr>
<th scope="col">${text("tests.circuit")}</th>
<th scope="col">${text("tests.source")}</th>
<th scope="col">${text("tests.values")}</th>
<th scope="col">${text("tests.allowed")}</th>
<th scope="col">${text("tests.error")}</th>
</tr></thead>
${all.map((circuit) => html`<tbody>${row(circuit)}</tbody>\n`)}
</table>
</div>
<h2>${text("tests.random")}</h2>
<p>${text("tests.random.about", { ...random })}</p>
<p>${text("tests.random.finer", { compared: random.compared, over: random.overHalfPercent })}</p>
<p>${text("tests.random.stated", {
      compared: random.compared,
      worse: random.worseThanStated,
      readings: random.readings,
      share: percent(random.worseThanStated / random.readings),
    })}</p>
<h2>${text("tests.others")}</h2>
<dl>
${other("mistakes", { count: mistakes })}
${other("same")}
${other("energy")}
${other("activities", { count: lessons.length })}
${other("speed")}
</dl>
</main>`,
  );
}
