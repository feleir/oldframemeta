/**
 * Hides the site's header, its format row and the footer on a focused page (the table view, the offline page):
 * render it inside the page. CSS only, so the server's HTML is already focused (no flash) and it goes when the
 * page does. The layout is shared by every page, hence a rule keyed on the page's own marker
 * (`data-focus-view`) rather than a change there.
 */
const CSS = `body:has([data-focus-view]) > header, body:has([data-focus-view]) > header + div, body:has([data-focus-view]) > footer { display: none; }
body:has([data-focus-view]) > main { padding-top: 12px; }`;

export default function FocusChrome() {
  return <style href="focus-chrome" precedence="default">{CSS}</style>;
}
