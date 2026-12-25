import { useEffect, useRef, useState } from "react";
import { Bench } from "../bench.ts";
import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { usePreferences } from "../preferences.ts";
import { BenchBar } from "./BenchBar.tsx";
import { Button } from "./controls.tsx";
import { Banners, Overlays } from "./Overlays.tsx";
import { PartList } from "./PartList.tsx";

/** The bench: a canvas for the eyes, and a list with the same contents for everybody else. */
export function BenchView({
  onEdit,
}: {
  /** Left out where there are no properties. */
  onEdit?: (section: "properties" | "connections") => void;
}) {
  const translator = useTranslator();
  const { workbench, pictures, bench } = useTools();
  const { scene, several } = useWorkbench();
  const { symbols } = usePreferences().preferences;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState<Bench>();
  const showing = useRef({ translator, symbols });
  showing.current = { translator, symbols };
  useEffect(() => {
    if (!canvas.current) return;
    const next = new Bench(canvas.current, workbench, pictures, showing.current);
    bench.current = next;
    setReady(next);
    return () => {
      next.dispose();
      bench.current = undefined;
    };
  }, [bench, workbench, pictures]);
  useEffect(() => ready?.show({ translator, symbols }), [ready, translator, symbols]);

  return (
    <section className="bench" aria-label={translator.text("app.bench")}>
      {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas without tabindex takes no focus */}
      <canvas ref={canvas} aria-hidden="true" />
      <PartList {...(onEdit && { onEdit })} />
      {scene.parts.length === 0 && workbench.editable && (
        <p className="hint">{translator.text("bench.empty")}</p>
      )}
      <Banners />
      {ready && <Overlays bench={ready} />}
      <BenchBar {...(onEdit && { onEdit: () => onEdit("properties") })} />
      <div className="zoom">
        {workbench.editable && (
          <Button
            icon="several"
            label="bench.several"
            aria-pressed={several}
            onClick={() => workbench.setSeveral(!several)}
          />
        )}
        {workbench.editable && workbench.canPaste && (
          <Button icon="paste" label="edit.paste" onClick={() => workbench.paste()} />
        )}
        <Button icon="add" label="bench.zoomIn" onClick={() => bench.current?.zoomBy(1.25)} />
        <Button icon="minus" label="bench.zoomOut" onClick={() => bench.current?.zoomBy(0.8)} />
        <Button icon="fit" label="bench.fit" onClick={() => bench.current?.fitAll()} />
      </div>
    </section>
  );
}
