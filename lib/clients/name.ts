// The client's display name (clients.name): the header fallback, the tab
// title ("Orvello · wyniki"), the installed app's name, the agency's client
// switcher and the e-mails. Renaming never touches the slug, so every URL
// and link stays as it was. Import-free: the "Wygląd panelu" Server Action,
// the settings field and the unit tests use it.

export const CLIENT_NAME_MAX = 60;

export type ClientNameResult = { ok: true; name: string } | { ok: false; error: string };

/**
 * A typed name as it will be stored: trimmed, inner runs of spaces (tabs,
 * line breaks) folded into one, 1-60 characters (counted as characters, not
 * UTF-16 units, so "Łódź" is 4), no control characters.
 */
export function validateClientName(raw: unknown): ClientNameResult {
  if (typeof raw !== "string") return { ok: false, error: "Wpisz nazwę klienta." };
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "Wpisz nazwę klienta." };
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return { ok: false, error: "Nazwa zawiera niedozwolone znaki." };
  if (Array.from(name).length > CLIENT_NAME_MAX) {
    return { ok: false, error: `Nazwa może mieć maksymalnie ${CLIENT_NAME_MAX} znaków.` };
  }
  return { ok: true, name };
}
