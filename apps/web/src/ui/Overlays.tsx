import { EngineFailure } from "@lab/engine-client";
import { hasErrors, type Point } from "@lab/model";
import { toCanvas } from "@lab/render";
import { type RefObject, useEffect, useRef, useSyncExternalStore } from "react";
import { type Bench, partButtonId } from "../bench.ts";
import { useNumbers, useRun, useTools, useWords, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { placeCallouts } from "../logic/callouts.ts";
import { noticeText } from "./notices.ts";
import { PropInput } from "./PropInput.tsx";

/** Keeps an element at a place on the bench, without drawing the page anew. */
function useAnchor(
  bench: Bench,
  element: RefObject<HTMLElement | null>,
  find: () => Point | undefined,
): void {
  useEffect(() => {
    const follow = () => {
      const at = find();
      const { style } = element.current ?? {};
      if (!style) return;
      style.visibility = at ? "visible" : "hidden";
      if (at) style.transform = `translate(${Math.round(at[0])}px, ${Math.round(at[1])}px)`;
    };
    follow();
    return bench.moves.subscribe(follow);
  });
}

/** Messages, values and fields that belong to a place on the bench. */
export function Overlays({ bench }: { bench: Bench }) {
  const edited = useSyncExternalStore(bench.editing.subscribe, bench.getEdited);
  return (
    <>
      <Callouts bench={bench} />
      <Hovering bench={bench} />
      <DotCharge bench={bench} />
      {edited && <Editor key={`${edited.part} ${edited.prop}`} bench={bench} {...edited} />}
    </>
  );
}

/** So many messages can be read. More would only hide the circuit. */
const MOST = 3;

/** What is wrong, next to the parts. */
function Callouts({ bench }: { bench: Bench }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const words = useWords();
  const { notices } = useNumbers();
  const error = useRun((run) => run.error);
  const stopped = error instanceof EngineFailure ? error.part : undefined;
  const list = useRef<HTMLDivElement>(null);
  const shown = notices.slice(0, MOST);
  const more = notices.length - shown.length;
  useEffect(() => {
    const follow = () => {
      const elements = [...(list.current?.querySelectorAll<HTMLElement>("[data-part]") ?? [])];
      const callouts = elements.flatMap((element) => {
        const part = bench.screenBoxOf(element.dataset.part ?? "");
        element.style.visibility = part ? "visible" : "hidden";
        const { offsetWidth: width, offsetHeight: height } = element;
        return part ? [{ element, part, size: { width, height } }] : [];
      });
      const places = placeCallouts(callouts, bench.size);
      for (const [index, { element }] of callouts.entries()) {
        const [x, y] = places[index] ?? [0, 0];
        element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      }
    };
    follow();
    return bench.moves.subscribe(follow);
  });
  return (
    <div className="callouts" role="status" ref={list}>
      {stopped !== undefined && (
        // Above the bench, the same is announced to screen readers.
        <p className="callout" data-part={stopped} aria-hidden="true">
          {translator.error(error, words.nameOf)}
        </p>
      )}
      {shown.map((notice) => (
        <p key={notice.part} className="callout" data-part={notice.part}>
          {noticeText(translator, words, workbench.parts, notice)}
        </p>
      ))}
      {more > 0 && (
        <p className="callout more">{translator.text("notice.more", { number: String(more) })}</p>
      )}
    </div>
  );
}

/** What the moving dots stand for. */
function DotCharge({ bench }: { bench: Bench }) {
  const translator = useTranslator();
  useNumbers();
  const charge = bench.dotCharge;
  if (charge === 0) return null;
  return (
    <p className="dot-charge">
      {translator.text("bench.dot", { charge: translator.exact(charge, "C") })}
    </p>
  );
}

/** Voltage, current and power of whatever is under the mouse. */
function Hovering({ bench }: { bench: Bench }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const words = useWords();
  const hover = useSyncExternalStore(bench.hovers.subscribe, bench.getHover);
  useNumbers();
  const box = useRef<HTMLDivElement>(null);
  useAnchor(bench, box, () => {
    if (!hover) return undefined;
    const [x, y] = toCanvas(bench.view, hover.at);
    const { width, height } = bench.size;
    const [w, h] = [box.current?.offsetWidth ?? 0, box.current?.offsetHeight ?? 0];
    return [
      x + 18 + w > width ? Math.max(x - w - 12, 0) : x + 18,
      y + 18 + h > height ? Math.max(y - h - 12, 0) : y + 18,
    ];
  });
  if (!hover) return null;
  let title: string;
  let lines: string[];
  if (hover.kind === "part") {
    const part = scene.parts.find(({ id }) => id === hover.part);
    if (!part) return null;
    title = words.name(part);
    lines = words.readingsOf(part, workbench);
  } else {
    title = translator.text("bench.wireBetween", {
      from: words.end(hover.wire[0]),
      to: words.end(hover.wire[1]),
    });
    lines = bench.readWire(hover.wire);
  }
  return (
    <div ref={box} key={title} className="hover" aria-hidden="true">
      <strong>{title}</strong>
      {lines.slice(0, 6).map((line) => (
        <span key={line.split(":")[0]}>{line}</span>
      ))}
    </div>
  );
}

/** A field where the value is written on the bench. */
function Editor({ bench, part: id, prop: name }: { bench: Bench; part: string; prop: string }) {
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const box = useRef<HTMLDivElement>(null);
  const part = scene.parts.find((one) => one.id === id);
  const prop = part && workbench.parts.find(part.type)?.props[name];
  useAnchor(bench, box, () => {
    const label = bench.drawing.parts
      .find((one) => one.id === id)
      ?.labels.find((one) => one.prop === name);
    if (!label) return undefined;
    const [x, y] = toCanvas(bench.view, label.at);
    const { width, height } = bench.size;
    const [w, h] = [box.current?.offsetWidth ?? 0, box.current?.offsetHeight ?? 0];
    return [Math.min(Math.max(x - 10, 0), width - w), Math.min(Math.max(y - h / 2, 0), height - h)];
  });
  useEffect(() => {
    const field = box.current?.querySelector<HTMLElement>("input, select");
    field?.focus();
    if (field instanceof HTMLInputElement) field.select();
  }, []);
  if (!part || !prop) return null;
  const close = () => {
    bench.edit();
    document.getElementById(partButtonId(id))?.focus({ preventScroll: true });
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the field inside
    <div
      ref={box}
      className="editor"
      onChange={(event) => {
        if (event.target instanceof HTMLSelectElement) close();
      }}
      onBlur={() => bench.edit()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") close();
        // The field has checked the value already. A refused one stays, with an explanation.
        if (event.key === "Enter") {
          requestAnimationFrame(() => {
            if (!box.current?.querySelector("[aria-invalid=true]")) close();
          });
        }
      }}
    >
      <PropInput part={part} name={name} prop={prop} />
    </div>
  );
}

/** Whatever makes the numbers different from reality is always visible. */
export function Banners() {
  const translator = useTranslator();
  const { scene, lab } = useWorkbench();
  return (
    <div className="banners">
      {hasErrors(scene) && <p className="marked">{translator.text("bench.errorsOn")}</p>}
      {scene.settings.protectParts === true && (
        <p className="marked">{translator.text("bench.protected")}</p>
      )}
      {scene.locked && lab.scenes.length > 0 && <p>{translator.text("bench.sceneLocked")}</p>}
    </div>
  );
}
