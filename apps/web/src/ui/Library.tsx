import { onThemeChange, readTheme, type TextKey } from "@lab/bench";
import { COMMON, findParts, GROUPS, type PartDefinition, settingOf } from "@lab/model";
import type { Style } from "@lab/render";
import { type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { usePreferences } from "../preferences.ts";

import { drawThumbnail } from "../thumbnail.ts";
import { Check } from "./controls.tsx";

const LEVELS = ["starter", "standard", "advanced"] as const;
/** So many recently used parts are shown. */
const RECENT = 4;
/** Travel in CSS pixels that turns a click into a drag. */
const DRAG_START = 6;

/** The list of parts: search, recently used ones, and groups. */
export function Library({ onUsed }: { onUsed: () => void }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene, lab } = useWorkbench();
  const { preferences } = usePreferences();
  const [wanted, setWanted] = useState("");
  const [all, setAll] = useState(false);
  const id = useId();

  const usable = workbench.parts.all.filter(
    ({ subject, group }) =>
      group !== undefined && (subject === scene.subject || subject === COMMON),
  );
  const tray = scene.tray?.flatMap((type) => workbench.parts.find(type) ?? []);
  const offered = tray ?? usable;
  const most = LEVELS.indexOf(lab.level);
  // A search finds everything. Without it, beginners see only what they need.
  const suitable = offered.filter(({ level }) => tray || all || LEVELS.indexOf(level) <= most);
  const found = wanted.trim() === "" ? undefined : findParts(offered, wanted, translator.language);
  const recent = tray
    ? []
    : preferences.recent
        .flatMap((type) => usable.find((part) => part.type === type) ?? [])
        .slice(0, RECENT);

  const list = (parts: readonly PartDefinition[]) => (
    <ul className="parts">
      {parts.map((part) => (
        <li key={part.type}>
          <LibraryPart part={part} onUsed={onUsed} />
        </li>
      ))}
    </ul>
  );
  return (
    <section className="library" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{translator.text(tray ? "library.tray" : "library.title")}</h2>
      {(!tray || tray.length > 12) && (
        <input
          type="search"
          className="search"
          aria-label={translator.text("library.search")}
          placeholder={translator.text("library.search")}
          autoComplete="off"
          value={wanted}
          onChange={(event) => setWanted(event.target.value)}
        />
      )}
      <p className="visually-hidden" role="status">
        {found && translator.text("library.found", { number: String(found.length) })}
      </p>
      {found?.length === 0 && <p>{translator.text("library.nothing")}</p>}
      {found
        ? list(found)
        : tray
          ? list(tray)
          : [
              recent.length > 0 && (
                <div key="recent">
                  <h3>{translator.text("library.recent")}</h3>
                  {list(recent)}
                </div>
              ),
              ...GROUPS.map((group) => {
                const parts = suitable.filter((part) => part.group === group);
                return (
                  parts.length > 0 && (
                    <div key={group}>
                      <h3>{translator.text(`group.${group}` satisfies TextKey)}</h3>
                      {list(parts)}
                    </div>
                  )
                );
              }),
            ]}
      {!found && !tray && most < LEVELS.length - 1 && (
        <Check label={translator.text("library.all")} checked={all} onChange={setAll} />
      )}
    </section>
  );
}

/**
 * A click takes the part into the hand, and a click on the bench puts it down.
 * It can also be dragged, or placed at once with Enter or a second click.
 */
function LibraryPart({ part, onUsed }: { part: PartDefinition; onUsed: () => void }) {
  const translator = useTranslator();
  const { workbench, bench } = useTools();
  const { tool, scene, lab } = useWorkbench();
  const { preferences, change } = usePreferences();
  const drag = useRef<{ x: number; y: number; active: boolean }>(undefined);
  const dragged = useRef(false);
  const symbols = settingOf(scene, "view", lab.level) !== "picture";
  const picture = usePicture(part.type, symbols ? preferences.symbols : "picture");
  const name = translator.local(part.name);
  const inHand = tool.kind === "place" && tool.type === part.type;

  const use = () => {
    const recent = [part.type, ...preferences.recent.filter((type) => type !== part.type)];
    change({ recent: recent.slice(0, 8) });
    onUsed();
  };
  const finish = (event: PointerEvent, drop: boolean) => {
    const active = drag.current?.active;
    drag.current = undefined;
    if (!active) return;
    dragged.current = true;
    if (drop && bench.current?.dropNew(part.type, event.nativeEvent)) use();
    else bench.current?.cancel();
  };
  return (
    <button
      type="button"
      className="library-part"
      aria-label={translator.text("library.add", { name })}
      aria-pressed={inHand}
      title={name}
      disabled={!workbench.editable}
      onClick={(event) => {
        // Browsers also send a click at the end of a drag.
        const wasDragged = dragged.current;
        dragged.current = false;
        if (wasDragged) return;
        // Keys send clicks without a count.
        if (event.detail === 0 || inHand) {
          workbench.setTool({ kind: "select" });
          bench.current?.addNew(part.type);
        } else workbench.setTool({ kind: "place", type: part.type });
        use();
      }}
      onPointerDown={(event) => {
        dragged.current = false;
        // With a finger, dragging scrolls the list. A tap and a second one on the bench do the same.
        if (event.button !== 0 || event.pointerType === "touch") return;
        drag.current = { x: event.clientX, y: event.clientY, active: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start) return;
        start.active ||= Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_START;
        if (start.active) bench.current?.previewNew(part.type, event.nativeEvent);
      }}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
    >
      <canvas ref={picture} width={112} height={112} />
      <span>{name}</span>
    </button>
  );
}

function usePicture(type: string, style: Style) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { workbench } = useTools();
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const draw = () => drawThumbnail(canvas, type, style, workbench.parts, readTheme(canvas));
    const stop = new AbortController();
    // Most of the list is out of sight at first.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        draw();
        onThemeChange(draw, stop.signal);
      },
      { rootMargin: "200px" },
    );
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      stop.abort();
    };
  }, [type, style, workbench]);
  return ref;
}
