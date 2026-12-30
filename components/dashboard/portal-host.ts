/**
 * Where page-wide overlays (command palette, guided tour, presentation
 * chrome) mount: inside the client's brand shell when the page has one, so
 * the brand theme (data-brand tokens) reaches them too; on <body>, exactly as
 * before, everywhere else. Client-side only.
 */
export function brandPortalHost(): HTMLElement {
  return document.querySelector("main")?.closest<HTMLElement>("[data-brand]") ?? document.body;
}
