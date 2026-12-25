import { useCallback, useEffect, useState } from "react";
import { useShelf, useTools } from "../hooks.ts";
import { useTranslator } from "../i18n.ts";
import type { Entry } from "../shelf.ts";
import { Button, Dialog } from "./controls.tsx";

/** All labs that are stored in this browser. */
export function LabsDialog({
  onOpen,
  onClose,
}: {
  /** Asks first if the open lab could not be stored. */
  onOpen: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const translator = useTranslator();
  const { workbench, shelf } = useTools();
  const { available, id: opened } = useShelf();
  const [entries, setEntries] = useState<readonly Entry[]>();
  const [asked, setAsked] = useState<string>();
  /** Labs that did not fit into the last ZIP file. */
  const [missing, setMissing] = useState<readonly string[]>([]);
  const load = useCallback(async () => {
    await shelf.flush();
    setEntries(await shelf.list());
  }, [shelf]);
  const attempt = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      onClose();
      workbench.report(error);
    }
  };
  useEffect(() => {
    load().catch((error) => {
      onClose();
      workbench.report(error);
    });
  }, [load, onClose, workbench]);
  return (
    <Dialog title={translator.text("labs.title")} onClose={onClose} large>
      {available ? (
        <>
          <p>{translator.text(entries?.length === 0 ? "labs.empty" : "labs.warning")}</p>
          <ul className="labs">
            {entries?.map(({ id, title, changed }) => {
              const name = translator.local(title);
              return (
                <li key={id}>
                  {asked === id ? (
                    <>
                      <span className="lab-name">
                        {translator.text("labs.askDelete", { name })}
                      </span>
                      <button
                        type="button"
                        className="button main"
                        onClick={() =>
                          void attempt(async () => {
                            await shelf.remove(id);
                            setAsked(undefined);
                            await load();
                          })
                        }
                      >
                        {translator.text("properties.delete")}
                      </button>
                      <button type="button" className="button" onClick={() => setAsked(undefined)}>
                        {translator.text("dialog.cancel")}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="lab-name button"
                        aria-current={id === opened}
                        onClick={() =>
                          void attempt(async () => {
                            if (id !== opened) await onOpen(id);
                            onClose();
                          })
                        }
                      >
                        <span>{name}</span>
                        <small>
                          {id === opened
                            ? translator.text("labs.open")
                            : translator.date(new Date(changed))}
                        </small>
                      </button>
                      <Button
                        icon="delete"
                        label="properties.delete"
                        name={translator.text("labs.delete", { name })}
                        onClick={() => setAsked(id)}
                      />
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p>{translator.text("labs.unavailable")}</p>
      )}
      <p role="alert">
        {missing.length > 0 &&
          translator.text("labs.missing", { names: missing.map((name) => `“${name}”`).join(", ") })}
      </p>
      <form method="dialog" className="row end">
        {entries !== undefined && entries.length > 0 && (
          <Button
            icon="save"
            label="labs.downloadAll"
            wide
            onClick={() =>
              void attempt(async () => setMissing(await shelf.downloadAll(translator)))
            }
          />
        )}
        <button type="submit" className="button">
          {translator.text("dialog.close")}
        </button>
      </form>
    </Dialog>
  );
}
