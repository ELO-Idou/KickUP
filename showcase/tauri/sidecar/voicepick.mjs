// Picking one of the cloned Lemonade voices from what the user said. The switch has to happen before the reply's
// voice opens, so this runs on the turn's text, not as a tool after the model has started speaking.
export const VOICE_NAMES = ['elias', 'noah', 'toni'];
const NAME = `(${VOICE_NAMES.join('|')})`;
// A voice verb close before the name: "use Toni", "switch to Noah", "speak as Elias", "nimm Toni", "sprich als Noah".
// A bare "with" is deliberately not here: "with Toni" usually means the person, not the voice.
const PICK = new RegExp(
  String.raw`\b(?:use|switch(?:\s+to)?|speak(?:\s+(?:as|in))?|voice(?:\s+of)?|sound\s+like|nimm|benutze|wechsle\s+zu|sprich\s+als|stimme\s+von)\s+(?:the\s+|der\s+|die\s+|das\s+)?${NAME}\b`,
  'i',
);
// "Toni's voice", "the Noah voice" and German "mit Toni sprechen".
const POSSESSIVE = new RegExp(String.raw`\b${NAME}(?:'s|s)?\s+voice\b|\bmit\s+${NAME}\s+(?:sprechen|reden)\b`, 'i');
// Just the name (or "Toni, please"): a one-word request to change it.
const ONLY = new RegExp(String.raw`^\s*(?:voice\s*:?\s*)?${NAME}\s*(?:,?\s*(?:bitte|please))?\s*[.!]?\s*$`, 'i');

/** The voice they asked for in this message, lower-case, or null. `current` is only for the caller's comparison. */
export function pickVoice(text, current = null) {
  const t = String(text ?? '').normalize('NFKC');
  const m = t.match(PICK) ?? t.match(POSSESSIVE) ?? t.match(ONLY);
  if (!m) return null;
  // The German "mit … sprechen" alternative is the second branch, so its name is capture 2.
  const name = String(m[1] ?? m[2] ?? '').toLowerCase();
  return VOICE_NAMES.includes(name) ? name : null;
}
