import type { TextKey } from "@lab/bench";
import { labToHash } from "@lab/model";
import { useId, useMemo, useRef, useState } from "react";
import { useTools, useWorkbench } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import { Button, Dialog } from "./controls.tsx";

/** A link that holds the whole lab, and the text that shows it inside another page. */
export function ShareDialog({
  onSaveFile,
  onClose,
}: {
  onSaveFile: () => void;
  onClose: () => void;
}) {
  const translator = useTranslator();
  const { workbench } = useTools();
  const { lab } = useWorkbench();
  const page = location.origin + location.pathname;
  const { file } = workbench;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lab` stands for `file`, which is always a new object
  const link = useMemo(() => {
    try {
      return { hash: labToHash(file), problem: undefined };
    } catch (problem) {
      return { hash: undefined, problem };
    }
  }, [lab]);
  const title = translator.local(lab.title).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const frame = (mode: "view" | "full") =>
    `<iframe src="${page}?embed=${mode}${link.hash}" title="${title}" width="800" height="500" allowfullscreen></iframe>`;
  return (
    <Dialog title={translator.text("share.title")} onClose={onClose}>
      {link.hash === undefined ? (
        <>
          <p role="alert">{translator.error(link.problem)}</p>
          <div>
            <Button icon="save" label="file.save" wide main onClick={onSaveFile} />
          </div>
        </>
      ) : (
        <>
          <p>{translator.text("share.message")}</p>
          <Copyable label="share.link" text={page + link.hash} main />
          <h3>{translator.text("share.embed")}</h3>
          <Copyable label="share.embedView" text={frame("view")} />
          <Copyable label="share.embedFull" text={frame("full")} />
        </>
      )}
      <form method="dialog" className="row end">
        <button type="submit" className="button">
          {translator.text("dialog.close")}
        </button>
      </form>
    </Dialog>
  );
}

function Copyable({ label, text, main = false }: { label: TextKey; text: string; main?: boolean }) {
  const translator = useTranslator();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Not allowed here. The user can still copy the selected text.
      field.current?.select();
    }
  };
  return (
    <div className="field">
      <label htmlFor={id}>{translator.text(label)}</label>
      <div className="with-unit">
        <input
          id={id}
          ref={field}
          readOnly
          value={text}
          onFocus={(event) => event.target.select()}
        />
        <Button
          icon="copy"
          label="share.copy"
          name={`${translator.text("share.copy")}: ${translator.text(label)}`}
          wide
          main={main}
          onClick={() => void copy()}
        />
      </div>
      <p role="status">{copied && translator.text("share.copied")}</p>
    </div>
  );
}
