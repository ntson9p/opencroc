import { useId, useRef, useState } from "react";
import { useTranslator } from "../i18n.ts";
import { Button, Dialog } from "./controls.tsx";

export function ShareDialog({ link, onClose }: { link: string; onClose: () => void }) {
  const translator = useTranslator();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Not allowed here. The user can still copy the selected text.
      field.current?.select();
    }
  };
  return (
    <Dialog title={translator.text("share.title")} onClose={onClose}>
      <p>{translator.text("share.message")}</p>
      <label htmlFor={id}>{translator.text("share.link")}</label>
      <input id={id} ref={field} readOnly value={link} onFocus={(event) => event.target.select()} />
      <p role="status">{copied && translator.text("share.copied")}</p>
      <form method="dialog" className="row end">
        <button type="submit" className="button">
          {translator.text("dialog.close")}
        </button>
        <Button icon="share" label="share.copy" wide main onClick={() => void copy()} />
      </form>
    </Dialog>
  );
}
