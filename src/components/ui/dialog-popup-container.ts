/** Keep Semi popups inside a native dialog's top layer so options remain clickable. */
export function dialogPopupContainer(anchor: HTMLElement | null): HTMLElement {
  return anchor?.closest<HTMLElement>('dialog[open]') ?? document.body
}
