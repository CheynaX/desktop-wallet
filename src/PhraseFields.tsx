import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import english from "../vendor/iceroot-sdk/crates/iceroot-sdk-core/src/phrase/english.txt?raw";
import { usePhraseGuard } from "./phraseGuard";
import "./phrase-fields.css";

const list = english.trim().split(/\s+/);
const dictionary = new Set(list);
const lengths = [18, 21, 24];
const privateInput = { writingsuggestions: "false", "data-1p-ignore": "", "data-lpignore": "true", "data-bwignore": "" };

export function unknownWords(words: readonly string[]): number[] {
  return words.flatMap((word, index) => word && !dictionary.has(word) ? [index + 1] : []);
}

type Props = {
  words: string[];
  onChange: (next: string[], problem?: string) => void;
  message: string | null;
  hidden: boolean;
  onHide: (hidden: boolean) => void;
  // On Verify only the challenge positions need answers. Other positions accept
  // replacements but never receive the generated words as input values.
  slots?: readonly number[];
  mismatches?: number[];
  children?: ReactNode;
};

function keepVisible(field: HTMLInputElement) {
  const viewport = window.visualViewport;
  const offset = viewport?.offsetTop ?? 0;
  const header = field.closest(".profile-flow-screen")?.querySelector(".profile-flow-top.with-controls");
  const top = Math.max(offset, header?.getBoundingClientRect().bottom ?? 0) + 8;
  const bottom = offset + (viewport?.height ?? window.innerHeight) - 8;
  const rect = field.getBoundingClientRect();
  if (!rect.height) return;
  const menu = field.parentElement?.querySelector<HTMLElement>(".word-options");
  if (menu) {
    menu.style.maxHeight = Math.max(40, bottom - top - rect.height - 6) + "px";
    // Keep the length and privacy controls reachable in the first rows.
    const gridTop = field.closest("ol")!.getBoundingClientRect().top;
    menu.classList.toggle("below", rect.top - gridTop < menu.offsetHeight + 5);
  }
  const popup = menu?.getBoundingClientRect();
  const start = Math.min(rect.top, popup?.top ?? rect.top);
  const end = Math.max(rect.bottom, popup?.bottom ?? rect.bottom);
  if (start < top) window.scrollBy(0, start - top);
  else if (end > bottom) window.scrollBy(0, end - bottom);
}

/** Only the app's local English list supplies completions, and only while words are visible. */
export function PhraseFields({ words, onChange, message, hidden, onHide, slots, mismatches = [], children }: Props) {
  usePhraseGuard();
  const id = useId();
  const group = useRef<HTMLOListElement>(null);
  const [active, setActive] = useState(-1);
  const [choice, setChoice] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  const prefix = words[active];
  const suggestions = !hidden && !dismissed && prefix
    ? list.filter(word => word.startsWith(prefix) && word !== prefix).slice(0, 4) : [];
  const invalid = unknownWords(words);
  const issue = message || (invalid.length ? (invalid.length === 1
    ? `Word ${invalid[0]} is not on the English word list.`
    : `Words ${invalid.join(", ")} are not on the English word list.`) : null);

  useLayoutEffect(() => {
    const fields = group.current!;
    // Restore controlled values when development mode replays the mount.
    fields.querySelectorAll("input").forEach((field, i) => { field.value = words[i]; });
    return () => {
      for (const field of fields.querySelectorAll("input")) {
        field.value = "";
        field.removeAttribute("value");
      }
    };
  }, []);

  useLayoutEffect(() => {
    const field = group.current?.querySelectorAll("input")[active];
    if (field) keepVisible(field);
  }, [active, suggestions.length]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const resize = () => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && group.current?.contains(field)) keepVisible(field);
    };
    viewport?.addEventListener("resize", resize);
    window.addEventListener("resize", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      window.removeEventListener("resize", resize);
    };
  }, []);

  function focus(index: number) {
    const input = group.current?.querySelectorAll("input")[index];
    input?.focus();
    input?.select();
  }

  function edit(index: number, text: string, advance = false) {
    const parts = text.normalize("NFKD").trim().toLowerCase().split(/\s+/);
    setChoice(-1);
    setDismissed(false);
    if (parts.length > 1) {
      if (slots ? parts.length !== words.length : !lengths.includes(parts.length)) {
        onChange(words, `Pasted ${parts.length} words. Paste all ${slots ? words.length : "18, 21 or 24"} words or edit one word at a time.`);
        return;
      }
      onChange(parts);
      const first = unknownWords(parts)[0];
      if (first) focus(first - 1);
      else setDismissed(true);
      return;
    }
    const next = [...words];
    next[index] = parts[0];
    onChange(next);
    if (advance || /\s$/.test(text)) {
      setDismissed(true);
      focus(index + 1);
    }
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    if (key === "Escape" && suggestions.length) {
      setDismissed(true);
      setChoice(-1);
    } else if ((key === "ArrowDown" || key === "ArrowUp") && suggestions.length) {
      setChoice(key === "ArrowDown" ? (choice + 1) % suggestions.length : choice <= 0 ? suggestions.length - 1 : choice - 1);
    } else if (key === "Enter" || key === " " || (key === "Tab" && !event.shiftKey && index < words.length - 1)) {
      if (suggestions[choice]) edit(index, suggestions[choice], true);
      else focus(index + 1);
    } else if (key === "Backspace" && !words[index] && index > 0) {
      focus(index - 1);
    } else return;
    event.preventDefault();
  }

  return <div className="phrase-fields">
    <div className="phrase-field-tools">
      {slots ? <span>Fill words {slots.map(slot => slot + 1).join(", ")}</span> :
        <select aria-label="Phrase length" value={words.length} onChange={event => {
          const count = Number(event.target.value);
          onChange(Array.from({ length: count }, (_, i) => words[i] ?? ""));
        }}>{lengths.map(count => <option key={count} value={count}>{count} words</option>)}</select>}
      <button type="button" className="button button-ghost" onClick={() => onHide(!hidden)}>
        {hidden ? <><Eye size={16} /> Show words</> : <><EyeOff size={16} /> Hide words</>}
      </button>
    </div>
    <ol ref={group} aria-label="Recovery words" className="word-fields">
      {words.map((word, index) => {
        const open = index === active && suggestions.length > 0;
        const covered = slots && !slots.includes(index) && !word;
        const wrong = invalid.includes(index + 1) || mismatches.includes(index + 1);
        const state = slots ? covered ? "verify-filled" : word ? "verify-placed" : "verify-open" : "";
        return <li key={index} className={state}>
          <span className="phrase-index" aria-hidden="true">{index + 1}</span>
          <input aria-label={`Word ${index + 1} of ${words.length}`} type={hidden ? "password" : "text"}
            placeholder={covered ? "••••" : undefined} value={word}
            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="next"
            {...privateInput}
            aria-invalid={wrong} aria-describedby={wrong ? id + "-status" : undefined}
            role={hidden ? undefined : "combobox"} aria-autocomplete={hidden ? undefined : "list"}
            aria-expanded={hidden ? undefined : open} aria-controls={open ? id : undefined}
            aria-activedescendant={open && choice >= 0 ? id + "-" + choice : undefined}
            onFocus={() => { setActive(index); setChoice(-1); setDismissed(false); }}
            onBlur={() => setActive(-1)}
            onKeyDown={event => keyDown(event, index)}
            onChange={event => edit(index, event.currentTarget.value)}
            onPaste={event => {
              event.preventDefault();
              const text = event.clipboardData.getData("text/plain");
              if (text.trim()) edit(index, text);
            }} />
          {open && <ul id={id} role="listbox" aria-label="Suggested words" className="word-options">
            {suggestions.map((suggestion, i) => <li key={suggestion} role="option" aria-selected={choice === i}
              id={id + "-" + i} onMouseDown={event => event.preventDefault()}
              onClick={() => edit(index, suggestion, true)}>{suggestion}</li>)}
          </ul>}
        </li>;
      })}
    </ol>
    <p className="word-feedback" id={id + "-status"} role="status">{issue}</p>
    {!hidden && children}
  </div>;
}
