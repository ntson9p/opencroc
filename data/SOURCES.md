# Sources of the chemistry data

Every value in `data/chemistry` names its source, the place in it, and a few characters copied from it. `data/chemistry/sources.json` holds the addresses. This page says why we may use each source, and how. All terms were read on 25 December 2026.

## Two different sources

A value is "checked" (grade A) only if two independent sources agree. Many sites repeat the same handbook, so each value can also name its **origin**: the book that the source quotes. Values with the same origin count as one.

Commercial handbooks are never the first source of a value (spec [11](../docs/spec/11-accuracy.md#allowed-data-sources)). If the Hazardous Substances Data Bank quotes one, that may only confirm a value that comes from elsewhere. Words for a colour or smell are the exception: they are common knowledge, and only need two sources with different origins.

## What we use

| Source | Used for | Terms |
|---|---|---|
| `ciaaw` | Atomic masses | © CIAAW/IUPAC. [Free for education with a reference](https://ciaaw.org/impressum.htm). For commercial use of the *content* they ask to be contacted; we use 32 single numbers, which are facts |
| `codata-key` | Heats of formation, entropies | Published as recommended values for everybody. Single values with citation |
| `usgs-2131` | Molar volumes, heats of formation, free energies, entropies | [Public domain](https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits), work of the US government |
| `ict-1`, `ict-2`, `ict-3`, `ict-4`, `ict-5`, `ict-6`, `ict-7` | Densities, melting and boiling points, solubilities, heats | Printed 1926–1930, [public domain in the USA after 95 years](https://www.copyright.gov/circs/circ15a.pdf) |
| `seidell-1919` | Solubilities | Printed 1919, public domain in the USA |
| `phreeqc-dat`, `phreeqc-wateq4f`, `phreeqc-minteq4`, `phreeqc-llnl`, `phreeqc-pitzer` | Equilibrium constants | [USGS notice](https://water.usgs.gov/water-resources/software/PHREEQC/Phreeqc_UserRightsNotice.txt): free to use, copy and change. Changes must be stated |
| `icsc` | Physical data, colours, solubility at 20 °C | Single values with citation. PubChem lists the cards as CC BY 4.0, but the ILO [confirms that licence](https://www.ilo.org/rights-and-permissions) only for works since 3 May 2023. We therefore copy no texts |
| `hsdb` | Colours, physical data | [Public domain](https://www.ncbi.nlm.nih.gov/home/about/policies/), work of the US government. Always with the origin that it quotes |
| `chris`, `niosh` | Physical data, colours | Public domain, work of the US government. In CAMEO Chemicals, [entries of other organisations](https://cameochemicals.noaa.gov/help/reference/terms_and_conditions.htm) are not used |
| `clp` | Hazard symbols and statements | [© European Union, reuse allowed](https://eur-lex.europa.eu/content/legal-notice/legal-notice.html) if the source is named |
| `wikidata` | Finding names and numbers | [CC0](https://www.wikidata.org/wiki/Wikidata:Licensing). Never alone |

Old and new sources complement each other. The tables of the 1920s contain careful solubility measurements that nobody has replaced, with an error for most of them. Their melting points and heats are weaker, so modern sources come first there.

## Changes that we make

- Units are converted by our program, never by hand: `tools/chemistry/grade.ts`.
- Solubilities are converted to grams without crystal water in 100 g of water.
- From the PHREEQC files we take single constants and rewrite some reactions, for example in the opposite direction. The record then says so in a note.

## Not used

| Source | Why |
|---|---|
| NIST Standard Reference Data, including the WebBook | [Copyrighted](https://www.nist.gov/open/license). Only for a comparison by hand |
| ECHA website, NIOSH website | They refuse automated access. The law itself (`clp`) and PubChem have what we need |
| Haz-Map, DrugBank and other private entries in PubChem | All rights reserved, or terms that do not fit |
| Textbooks, commercial handbooks, other virtual labs | Spec 11 |
