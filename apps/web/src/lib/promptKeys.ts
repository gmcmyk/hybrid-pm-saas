import type { KeyboardEvent } from "react";

export const PROMPT_KEYS_HINT = "Enter sends. Alt+Enter or Shift+Enter starts a new line.";

type Keys = Pick<KeyboardEvent, "key" | "altKey" | "shiftKey"> & { nativeEvent: { isComposing: boolean } };

/** What Enter means in a prompt box. Null leaves the key to the browser, which starts a line on Shift+Enter. */
export function promptKey(event: Keys): "send" | "newLine" | null {
  if (event.key !== "Enter" || event.nativeEvent.isComposing || event.shiftKey) return null;
  return event.altKey ? "newLine" : "send";
}

export function onPromptKeyDown(event: KeyboardEvent<HTMLTextAreaElement>, send: () => void) {
  const action = promptKey(event);
  if (!action) return;
  event.preventDefault();
  if (action === "send") send();
  // Browsers ignore Alt+Enter. Inserting it as typing keeps undo working and tells React about the change.
  else document.execCommand("insertText", false, "\n");
}
