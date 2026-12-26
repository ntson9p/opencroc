import type { TextKey } from "@lab/bench";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslator } from "../i18n.ts";
import { Icon, type IconName } from "./icons.tsx";

/** A button with an icon. The text is also its name, because narrow screens hide it. */
export function Button({
  icon,
  label,
  name,
  wide = false,
  main = false,
  ...rest
}: {
  icon: IconName;
  label: TextKey;
  /** Instead of the label, if that would not be clear enough on its own. */
  name?: string;
  wide?: boolean;
  main?: boolean;
  disabled?: boolean;
  "aria-pressed"?: boolean;
  "aria-expanded"?: boolean;
  id?: string;
  onClick: () => void;
}) {
  const text = useTranslator().text(label);
  return (
    <button
      type="button"
      className={main ? "button main" : "button"}
      aria-label={name ?? text}
      title={wide ? undefined : (name ?? text)}
      {...rest}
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
  large = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  large?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const startsAtTop = useRef(large);
  useLayoutEffect(() => {
    const window = dialog.current;
    window?.showModal();
    // Long lists arrive a moment later. Otherwise the focus would start below them.
    if (startsAtTop.current) window?.querySelector<HTMLElement>("h2")?.focus();
    return () => {
      // Closing gives the focus back. If somebody has closed it already, the focus may have
      // moved on since then, and must stay there.
      if (!window?.open) return;
      window.addEventListener("close", (event) => event.stopImmediatePropagation(), {
        capture: true,
        once: true,
      });
      window.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={large ? "large" : undefined}
      aria-labelledby={heading}
      onClose={onClose}
    >
      <h2 id={heading} tabIndex={large ? -1 : undefined}>
        {title}
      </h2>
      {children}
    </dialog>
  );
}

/** A button that opens a short list of further buttons. */
export function Menu({
  icon,
  label,
  wide = false,
  children,
}: {
  icon: IconName;
  label: TextKey;
  wide?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const outside = ({ target, type }: Event) => {
      if (target instanceof Node && box.current) {
        if (box.current.contains(target)) return;
        // Safari gives the focus to the window around a button that is pressed.
        if (type === "focusin" && target.contains(box.current)) return;
      }
      close();
    };
    document.addEventListener("pointerdown", outside, { capture: true });
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, { capture: true });
      document.removeEventListener("focusin", outside);
    };
  }, [open, close]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the buttons inside
    <div
      ref={box}
      className="menu"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        // The window around it stays open.
        event.preventDefault();
        event.stopPropagation();
        close();
        box.current?.querySelector("button")?.focus();
      }}
    >
      <Button
        icon={icon}
        label={label}
        wide={wide}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        // biome-ignore lint/a11y/noStaticElementInteractions: a click on a button inside also closes the list
        // biome-ignore lint/a11y/useKeyWithClickEvents: keys send clicks to buttons
        <div
          className="menu-list"
          // Before the button does its work, because a window gives the focus back to where it was.
          onClickCapture={() => box.current?.querySelector("button")?.focus()}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest("button")) close();
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** A field and its name. The problem below it is read out when it appears. */
export function Field({
  label,
  problem,
  children,
}: {
  label: string;
  problem?: string | false | undefined;
  children: (id: string, describedBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id, `${id}-problem`)}
      <p id={`${id}-problem`} className="field-problem" role="alert">
        {problem || null}
      </p>
    </div>
  );
}

/** A choice from a short list. */
export function Choice<Value extends string>({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  value: Value;
  options: readonly { readonly value: Value; readonly text: string }[];
  disabled?: boolean;
  onChange: (value: Value) => void;
}) {
  const translator = useTranslator();
  // Otherwise browsers show the first choice, as if it had been chosen.
  const isKnown = options.some((option) => option.value === value);
  return (
    <Field label={label} problem={!isKnown && translator.text("properties.gone")}>
      {(id, describedBy) => (
        <select
          id={id}
          value={value}
          disabled={disabled}
          aria-invalid={!isKnown}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value as Value)}
        >
          {!isKnown && <option value={value}>{value}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/**
 * Something is chosen from a list first, and done with the button next to it. A list
 * that acts at once would do so with everything that the arrow keys pass.
 */
export function ChooseAndDo({
  id,
  icon,
  action,
  onDo,
  children,
}: {
  id: string;
  icon: IconName;
  action: TextKey;
  onDo: (value: string) => void;
  /** Options. The first one has no value. */
  children: ReactNode;
}) {
  const list = useRef<HTMLSelectElement>(null);
  const [chosen, setChosen] = useState("");
  return (
    <div className="with-unit">
      <select ref={list} id={id} value={chosen} onChange={(event) => setChosen(event.target.value)}>
        {children}
      </select>
      <Button
        icon={icon}
        label={action}
        wide
        disabled={chosen === ""}
        onClick={() => {
          // What was chosen may have disappeared from the list since.
          const value = list.current?.value ?? "";
          list.current?.focus();
          setChosen("");
          if (value !== "") onDo(value);
        }}
      />
    </div>
  );
}

export function Check({
  label,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

/** A text field that reports its value when the user finishes, not on every key. */
export function useDraft(value: string, commit: (text: string) => boolean, lines = false) {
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
        if (event.key === "Enter" && !lines) finish();
        if (event.key === "Escape" && (draft !== undefined || refused)) {
          // The first time, only the field is as before, and the window around it stays open.
          event.preventDefault();
          // Nobody wants to lose a long text. "Undo" can still take it back.
          if (lines) return finish();
          setDraft(undefined);
          setRefused(false);
        }
      },
    },
  };
}

/** A text of one or several lines. */
export function TextField({
  label,
  value,
  onCommit,
  lines = false,
  disabled = false,
}: {
  label: string;
  value: string;
  onCommit: (text: string) => boolean;
  lines?: boolean;
  disabled?: boolean;
}) {
  const { input } = useDraft(value, onCommit, lines);
  return (
    <Field label={label}>
      {(id) =>
        lines ? (
          <textarea id={id} rows={3} disabled={disabled} {...input} />
        ) : (
          <input id={id} autoComplete="off" disabled={disabled} {...input} />
        )
      }
    </Field>
  );
}
