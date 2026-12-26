import { LANGUAGES, Translator } from "@lab/bench/translator";
import brand from "../../../brand.json" with { type: "json" };
import {
  crates,
  ourLicence,
  packages,
  standardLibrary,
  type Terms,
  terms,
} from "../../../tools/licences.ts";
import { type Html, html, page } from "./html.ts";

export const LICENCES_FILE = "licences.html";

/** What we have made ourselves, see LICENSE.md. */
const OURS = [
  ["licences.app", "AGPL-3.0-only"],
  ["licences.engines", "Apache-2.0"],
  ["licences.activities", "CC-BY-SA-4.0"],
] as const;

const text = (title: string | Html, licence: string, content: string) => html`<details>
<summary>${title} <small>${licence}</small></summary>
<pre>${content}</pre>
</details>
`;

/** Licences exist in English only, so there is one page for all languages. */
export function licencesPage(): string {
  const others: Terms[] = terms([
    ...packages("apps/web"),
    ...crates("lab-wasm"),
    ...standardLibrary(),
  ]);
  const translators = LANGUAGES.map((language) => new Translator(language));
  type Key = Parameters<Translator["text"]>[0];
  /** In all languages, each one marked for those who listen to the page. */
  const inAll = (key: Key) =>
    html`${translators.map(
      (translator, index) =>
        html`${index > 0 ? " · " : ""}<span lang="${translator.language}">${translator.text(key)}</span>`,
    )}`;
  return page(
    "en",
    `${translators.map((one) => one.text("licences.title")).join(" · ")} – ${brand.name}`,
    html`<header><a href="./">${brand.name}</a></header>
<main>
<h1>${inAll("licences.title")}</h1>
${translators.map(
  (translator) =>
    html`<p lang="${translator.language}">${translator.text("licences.about", { name: brand.name })} <a href="${brand.repository}">${translator.text("about.source")}</a></p>\n`,
)}
${OURS.map(([key, licence]) => text(inAll(key), licence, ourLicence(licence)))}
<h2>${inAll("licences.others")}</h2>
${others.map(({ names, licence, text: content }) => text(names.join(", "), licence, content))}
</main>`,
  );
}
