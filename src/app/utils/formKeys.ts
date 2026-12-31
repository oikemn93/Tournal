import type React from "react";
import { isPhoneOrTablet } from "./device";

// Keyboard navigation shared by the sale and payment forms.
//   Enter  : validates the window from any field
//   ↑ ↓    : previous / next field
//   ← →    : change the option of a choice (unit, payment method)
//   Tab    : browser order, kept inside the open window
//   Escape : closes the window (see Modal)
// An incomplete form is not submitted: Enter shows the field still missing.

const FIELD = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [role="radiogroup"]';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

const visible = (element: HTMLElement) => element.getClientRects().length > 0;
const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(visible);
const mainButton = (root: ParentNode) => all(root, "button[data-main]:not([disabled])")[0];

function focusField(field: HTMLElement | undefined) {
  if (!field) return;
  if (field.getAttribute("role") === "radiogroup") {
    const options = all(field, '[role="radio"]');
    (options.find(option => option.getAttribute("aria-checked") === "true") ?? options[0])?.focus();
    return;
  }
  field.focus();
  if (field instanceof HTMLInputElement) field.select();
}

/** Held keys must not run through several fields, or confirm a sale by themselves. */
export function ignoreHeldEnter(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key === "Enter" && event.repeat) { event.preventDefault(); event.stopPropagation(); }
}

export function handleFormKeys(event: React.KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
  const root = event.currentTarget;
  const target = event.target as HTMLElement;

  if (event.key === "Tab") {
    const items = all(root, FOCUSABLE).filter(item => item.tabIndex >= 0);
    const edge = event.shiftKey ? items[0] : items[items.length - 1];
    if (target !== edge) return;
    event.preventDefault();
    (event.shiftKey ? items[items.length - 1] : items[0])?.focus();
    return;
  }

  const group = target.closest<HTMLElement>('[role="radiogroup"]');
  if (group && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    const options = all(group, '[role="radio"]');
    const next = options[(options.indexOf(target) + (event.key === "ArrowRight" ? 1 : -1) + options.length) % options.length];
    next?.focus();
    next?.click();
    return;
  }

  const down = event.key === "ArrowDown", up = event.key === "ArrowUp", enter = event.key === "Enter" && !event.shiftKey;
  if (!down && !up && !enter) return;
  if (target instanceof HTMLTextAreaElement || (target instanceof HTMLSelectElement && !enter)) return;
  // The arrows set the day, month and year of a date.
  if (target instanceof HTMLInputElement && target.type === "date" && !enter) return;
  // Enter keeps its natural meaning on ordinary buttons.
  if (enter && target.closest("button") && !group) return;

  // Also stops the browser from adding or removing 1 on a quantity or a price.
  event.preventDefault();
  const fields = all(root, FIELD);
  if (enter) {
    const main = mainButton(root);
    if (main) main.click();
    else focusField(fields.find(field => field instanceof HTMLInputElement && field.type === "number" && !(Number(field.value) > 0)));
    return;
  }
  const current = fields.findIndex(field => field === target || field.contains(target));
  if (up) {
    const before = current >= 0 ? fields[current - 1] : fields.filter(field => field.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
    focusField(before);
    return;
  }
  const after = current >= 0 ? fields[current + 1] : fields.find(field => target.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING);
  if (after) focusField(after);
  else mainButton(root)?.focus();
}

/** Arrow keys inside a grid or a list of products. Enter opens the focused one. */
export function handleGridKeys(event: React.KeyboardEvent<HTMLElement>, onLeaveTop?: () => void) {
  const items = all(event.currentTarget, "button[data-product]");
  const index = items.indexOf(event.target as HTMLElement);
  if (index < 0 || !["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  const top = items[0].getBoundingClientRect().top;
  const columns = Math.max(1, items.filter(item => Math.abs(item.getBoundingClientRect().top - top) < 4).length);
  const step = { ArrowDown: columns, ArrowUp: -columns, ArrowRight: 1, ArrowLeft: -1 }[event.key]!;
  if (index + step < 0) { if (event.key === "ArrowUp") onLeaveTop?.(); return; }
  items[Math.min(index + step, items.length - 1)].focus();
}

/** Opening the on-screen keyboard unasked would hide half of a phone. */
export const hasKeyboard = () => !isPhoneOrTablet();

export const radioProps = (checked: boolean) => ({ type: "button" as const, role: "radio", "aria-checked": checked, tabIndex: checked ? 0 : -1 });
