/** Text that may stand anywhere in a page. */
const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const escaped = (text: string): string =>
  text.replace(/[&<>"]/g, (sign) => ESCAPES[sign] ?? "");

/** A finished piece of a page. */
export class Html {
  readonly source: string;
  constructor(source: string) {
    this.source = source;
  }
}

type Piece = Html | string | number | readonly Piece[];

const toSource = (piece: Piece): string =>
  piece instanceof Html
    ? piece.source
    : typeof piece === "object"
      ? piece.map(toSource).join("")
      : escaped(String(piece));

/** Whatever is filled in is text, except for finished pieces. */
export const html = (fixed: TemplateStringsArray, ...pieces: readonly Piece[]): Html =>
  new Html(fixed.map((text, index) => text + toSource(pieces[index] ?? "")).join(""));

/** A page of its own beside the app. It needs no JavaScript. */
export const page = (language: string, title: string, body: Html): string =>
  html`<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="./icon.svg">
<link rel="stylesheet" href="./pages.css">
</head>
<body>
${body}
</body>
</html>
`.source;
