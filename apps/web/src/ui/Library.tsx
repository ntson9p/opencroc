import type { PartDefinition } from "@lab/model";
import { boundsOf, fit, Painter, prepare, standardArt } from "@lab/render";
import { type PointerEvent, useEffect, useRef } from "react";
import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { onThemeChange, readTheme } from "../theme.ts";

/** The list of parts. Click, press Enter, or drag one onto the bench. */
export function Library({ onAdded }: { onAdded: () => void }) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { scene } = useWorkbench();
  const parts = workbench.parts.all.filter((part) => part.subject === scene.subject);
  return (
    <section className="library" aria-labelledby="library-title">
      <h2 id="library-title">{translator.text("library.title")}</h2>
      <ul>
        {parts.map((part) => (
          <li key={part.type}>
            <LibraryPart part={part} onAdded={onAdded} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function LibraryPart({ part, onAdded }: { part: PartDefinition; onAdded: () => void }) {
  const translator = useTranslator();
  const { bench } = useTools();
  const drag = useRef<{ x: number; y: number; active: boolean }>(undefined);
  const dragged = useRef(false);
  const picture = usePicture(part.type);
  const name = translator.local(part.name);

  const finish = (event: PointerEvent, drop: boolean) => {
    const active = drag.current?.active;
    drag.current = undefined;
    if (!active) return;
    dragged.current = true;
    if (drop) {
      bench.current?.dropNew(part.type, event.nativeEvent);
      onAdded();
    } else {
      bench.current?.cancelNew();
    }
  };
  return (
    <button
      type="button"
      className="library-part"
      aria-label={translator.text("library.add", { name })}
      onClick={() => {
        // Browsers also send a click at the end of a drag.
        if (!dragged.current) {
          bench.current?.addNew(part.type);
          onAdded();
        }
        dragged.current = false;
      }}
      onPointerDown={(event) => {
        dragged.current = false;
        if (event.button !== 0) return;
        drag.current = { x: event.clientX, y: event.clientY, active: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start) return;
        start.active ||= Math.hypot(event.clientX - start.x, event.clientY - start.y) > 6;
        if (start.active) bench.current?.previewNew(part.type, event.nativeEvent);
      }}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
    >
      <canvas ref={picture} width={96} height={96} />
      <span>{name}</span>
    </button>
  );
}

/** Draws the part with the same artwork and colours as the bench. */
function usePicture(type: string) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { workbench } = useTools();
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const part = { id: "picture", type, at: [0, 0] as const, props: {} };
    const scene = { id: "s", subject: "", settings: {}, connections: [], displays: [] };
    const drawing = prepare({ ...scene, parts: [part] }, workbench.parts, standardArt);
    const size = { width: canvas.width, height: canvas.height };
    const painter = new Painter(context);
    const paint = () =>
      painter.paint(drawing, new Float64Array(), {
        view: fit(boundsOf(drawing), size, 2),
        size,
        pixelRatio: 1,
        theme: readTheme(canvas),
        selection: undefined,
      });
    paint();
    const stop = new AbortController();
    onThemeChange(paint, stop.signal);
    return () => stop.abort();
  }, [type, workbench]);
  return ref;
}
