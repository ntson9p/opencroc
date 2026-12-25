import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { type TextKey, useTranslator } from "../i18n.ts";
import { Icon, type IconName } from "./icons.tsx";

/** A button with an icon. The text is also its name, because narrow screens hide it. */
export function Button({
  icon,
  label,
  wide = false,
  ...rest
}: {
  icon: IconName;
  label: TextKey;
  wide?: boolean;
  main?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const text = useTranslator().text(label);
  const { main, ...button } = rest;
  return (
    <button
      type="button"
      className={main ? "button main" : "button"}
      aria-label={text}
      title={wide ? undefined : text}
      {...button}
    >
      <Icon name={icon} />
      {wide && <span>{text}</span>}
    </button>
  );
}

/** A window that must be answered first. Escape closes it. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby={heading} onClose={onClose}>
      <h2 id={heading}>{title}</h2>
      {children}
    </dialog>
  );
}

/** A text field that reports its value when the user finishes, not on every key. */
export function useDraft(value: string, commit: (text: string) => boolean) {
  const [draft, setDraft] = useState<string>();
  const [refused, setRefused] = useState(false);
  const finish = () => {
    if (draft === undefined) return;
    const accepted = draft === value || commit(draft);
    setRefused(!accepted);
    if (accepted) setDraft(undefined);
  };
  return {
    refused,
    input: {
      value: draft ?? value,
      onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
      onBlur: finish,
      onKeyDown: (event: KeyboardEvent) => {
        // While typing, undo belongs to the field. Otherwise it belongs to the lab.
        if (draft !== undefined && (event.ctrlKey || event.metaKey)) event.stopPropagation();
        if (event.key === "Enter") finish();
        if (event.key === "Escape") {
          setDraft(undefined);
          setRefused(false);
        }
      },
    },
  };
}
