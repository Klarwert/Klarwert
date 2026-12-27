export const MIN_PASSWORD_LENGTH = 8;

const SEQUENCES = ["01234567890", "abcdefghijklmnopqrstuvwxyz", "qwertzuiopü", "qwertyuiop", "asdfghjklöä", "yxcvbnm", "zxcvbnm"];
const FAVOURITES = /passwor[dt]|kennwort|geheim|thesarium|willkommen|hallo|iloveyou|letmein|admin/g;

/** Fasst Folgen wie „1234“ oder „qwertz“ zu einem Zeichen zusammen, vorwärts und rückwärts. */
function withoutSequences(password: string): string {
  const follows = (a: string, b: string) => SEQUENCES.some((s) => s.includes(a + b) || s.includes(b + a));
  return [...password].filter((char, i, all) => i === 0 || (all[i - 1] !== char && !follows(all[i - 1], char))).join("");
}

/**
 * Wäre dieses Passwort unter den ersten, die ein Angreifer probiert? Bewusst nur grobe Fälle: Vorschriften wie
 * „ein Sonderzeichen“ führen zu „Passwort1!“, Länge hilft mehr.
 */
export function isEasyToGuess(password: string): boolean {
  const core = withoutSequences(password.toLowerCase().replace(FAVOURITES, "*"));
  return new Set(core).size < 5;
}

export type PasswordProblem = "short" | "easy" | "differs";

/** Was am neuen Passwort noch nicht stimmt. Die Wiederholung zählt erst, wenn dort etwas steht. */
export function passwordProblem(password: string, repeated: string): PasswordProblem | null {
  if (password.length < MIN_PASSWORD_LENGTH) return "short";
  if (isEasyToGuess(password)) return "easy";
  return repeated !== "" && password !== repeated ? "differs" : null;
}
