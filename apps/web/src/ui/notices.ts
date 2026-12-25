import type { EngineNotice } from "@lab/engine-client";
import type { Registry } from "@lab/model";
import type { TextKey, Translator } from "../i18n.ts";
import type { SceneWords } from "../words.ts";

/** Explains in plain words what is wrong with a part, and what to do about it. */
export function noticeText(
  translator: Translator,
  words: SceneWords,
  parts: Registry,
  { code, part: id, limit }: EngineNotice,
): string {
  const part = words.part(id);
  const name = part ? words.name(part) : id;
  const prop = part && limit !== undefined ? parts.find(part.type)?.props[limit] : undefined;
  if (part && prop && limit !== undefined) {
    const params = { name, limit: translator.local(prop.name), value: words.setting(part, limit) };
    if (code === "circuit.broken") {
      return parts.find(part.type)?.type === "circuit.fuse"
        ? translator.text("notice.fuse", params)
        : translator.text("notice.broken", params);
    }
    if (code === "circuit.overloaded") return translator.text("notice.overloaded", params);
  }
  const texts: Readonly<Record<string, TextKey>> = {
    "circuit.shortCircuit": "notice.shortCircuit",
    "circuit.broken": "notice.brokenPlain",
    "circuit.overloaded": "notice.overloadedPlain",
    "circuit.incomplete": "notice.incomplete",
    "circuit.noGround": "notice.noGround",
  };
  return translator.text(texts[code] ?? "error.unexpected", { name });
}
