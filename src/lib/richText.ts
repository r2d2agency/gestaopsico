const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inline = (text: string) => escape(text)
  .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
  .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");

/** Texto com títulos, listas e negrito em HTML. Tudo é escapado antes: nenhuma tag do texto é executada. */
export function toHtml(text: string) {
  const out: string[] = [];
  let list = "";
  const close = () => { if (list) out.push(`</${list}>`); list = ""; };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = line.match(/^#{1,6}\s+(.+)/);
    const bullet = line.match(/^[-*•]\s+(.+)/);
    const number = line.match(/^(\d+)[.)]\s+(.+)/);
    if (bullet || number) {
      const kind = bullet ? "ul" : "ol";
      if (list !== kind) { close(); out.push(number ? `<ol start="${number[1]}">` : "<ul>"); list = kind; }
      out.push(`<li>${inline(bullet ? bullet[1] : number![2])}</li>`);
      continue;
    }
    if (!line) continue;
    close();
    if (/^-{3,}$/.test(line)) out.push("<hr>");
    else out.push(heading ? `<h3>${inline(heading[1])}</h3>` : `<p>${inline(line)}</p>`);
  }
  close();
  return out.join("");
}

/** O texto sem as marcas de formatação, para prévias. */
export const plainText = (text: string) => text.replace(/^#{1,6}\s+/gm, "").replace(/\*\*?/g, "").replace(/\s+/g, " ").trim();

/** Abre a impressão do navegador, onde também se salva em PDF. */
export function printDocument(title: string, text: string) {
  const frame = document.createElement("iframe");
  Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0" });
  frame.srcdoc = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escape(title)}</title><style>
    body{font:12pt/1.6 Georgia,serif;color:#111;margin:2cm}h1{font-size:20pt;line-height:1.2}h3{font-size:14pt;margin:1.4em 0 .4em}li{margin:.3em 0}
  </style></head><body><h1>${escape(title)}</h1>${toHtml(text)}</body></html>`;
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}
