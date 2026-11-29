/* Tesoreria · l'Excel di Diego nel browser.
   Legge e scrive file .xlsx senza librerie esterne e senza rete: il file scelto da Diego resta nel browser.
   Dentro: lettura dei fogli FINECO e INTESA (mesi, sezioni, decadi), confronto riga per riga con i movimenti
   dell'app, blocchi e file per tornare all'Excel con la rilettura di controllo.
   Funzioni pure: le usa la pagina (window.TesoreriaExcel) e le provano i test in node (test/excel.test.mjs). */
(function (radice) {
"use strict";
const td = new TextDecoder("utf-8"), te = new TextEncoder();

/* ══════════════ ZIP (un .xlsx è uno zip di file XML) ══════════════ */
async function inflate(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
function apriZip(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("Il file non è un Excel (.xlsx) valido.");
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const voci = {};
  for (let k = 0; k < n; k++) {
    if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error("Il file Excel è rovinato: non riesco a leggerlo.");
    const ln = dv.getUint16(p + 28, true), lx = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true);
    voci[td.decode(b.subarray(p + 46, p + 46 + ln))] = { metodo: dv.getUint16(p + 10, true), comp: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) };
    p += 46 + ln + lx + lc;
  }
  return {
    async testo(nome) {
      const v = voci[nome]; if (!v) return null;
      const s = v.off + 30 + dv.getUint16(v.off + 26, true) + dv.getUint16(v.off + 28, true), dati = b.subarray(s, s + v.comp);
      if (v.metodo === 0) return td.decode(dati);
      if (v.metodo === 8) return td.decode(await inflate(dati));
      throw new Error("Il file Excel usa una compressione che non conosco.");
    },
  };
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
// zip senza compressione, con data fissa: lo stesso contenuto dà lo stesso file
function zip(file) {
  const parti = [], centrale = []; let off = 0;
  for (const [nome, testo] of file) {
    const n = te.encode(nome), d = te.encode(testo), crc = crc32(d);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, 0, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true);
    h.setUint16(26, n.length, true); h.setUint16(28, 0, true);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, 0, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true);
    c.setUint16(28, n.length, true); c.setUint32(42, off, true);
    parti.push(new Uint8Array(h.buffer), n, d); centrale.push(new Uint8Array(c.buffer), n);
    off += 30 + n.length + d.length;
  }
  const lc = centrale.reduce((s, x) => s + x.length, 0), fine = new DataView(new ArrayBuffer(22));
  fine.setUint32(0, 0x06054b50, true); fine.setUint16(8, file.length, true); fine.setUint16(10, file.length, true); fine.setUint32(12, lc, true); fine.setUint32(16, off, true);
  const tutto = [...parti, ...centrale, new Uint8Array(fine.buffer)], out = new Uint8Array(off + lc + 22);
  let p = 0; for (const x of tutto) { out.set(x, p); p += x.length; }
  return out;
}

/* ══════════════ XML ══════════════ */
const ent = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => e[0] === "#"
  ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
  : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[e.toLowerCase()]);
const xesc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
function attr(tag, nome) { const m = new RegExp("\\s" + nome.replace(":", "\\:") + "=\"([^\"]*)\"").exec(tag); return m ? ent(m[1]) : null; }
const senzaPrefissi = (x) => x && x.replace(/<(\/?)[A-Za-z_][\w.-]*:/g, "<$1");
function testoT(xml) {
  let out = ""; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g; let m;
  while ((m = re.exec(xml))) out += ent(m[1]);
  return out.replace(/_x([0-9A-Fa-f]{4})_/g, (q, h) => String.fromCharCode(parseInt(h, 16)));
}

/* ══════════════ CELLE ══════════════ */
function lettera(c) { let s = ""; for (; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + (c - 1) % 26) + s; return s; }
function posizione(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref); if (!m) return null;
  let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  return { r: +m[2], c };
}

/* ══════════════ LETTURA .xlsx ══════════════ */
async function leggiXlsx(buf) {
  const z = apriZip(buf);
  const wb = senzaPrefissi(await z.testo("xl/workbook.xml"));
  if (!wb) throw new Error("Il file non è un Excel (.xlsx) valido.");
  const rels = senzaPrefissi(await z.testo("xl/_rels/workbook.xml.rels")) || "", dest = {};
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) dest[attr(m[0], "Id")] = attr(m[0], "Target");
  const ss = senzaPrefissi(await z.testo("xl/sharedStrings.xml")) || "";
  const condivise = [...ss.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => m[1] ? testoT(m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")) : "");
  const fogli = {};
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const nome = attr(m[0], "name"); let t = dest[attr(m[0], "r:id")];
    if (!nome || !t) continue;
    t = t.startsWith("/") ? t.slice(1) : "xl/" + t.replace(/^\.\//, "");
    const xml = senzaPrefissi(await z.testo(t));
    if (xml) fogli[nome] = leggiFoglio(xml, condivise);
  }
  return { fogli, data1904: /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(wb) };
}
function leggiFoglio(xml, condivise) {
  const celle = new Map(); let maxR = 0, maxC = 0;
  const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let m;
  while ((m = re.exec(xml))) {
    const a = " " + m[1], corpo = m[2] || "", ref = attr(a, "r"), p = ref && posizione(ref);
    if (!p) continue;
    const t = attr(a, "t") || "n", vm = /<v>([\s\S]*?)<\/v>/.exec(corpo), fm = /<f\b[^>]*?(?:\/>|>([\s\S]*?)<\/f>)/.exec(corpo);
    let v = null;
    if (t === "s") v = vm ? (condivise[+vm[1]] ?? "") : null;
    else if (t === "inlineStr") v = testoT(corpo);
    else if (t === "str") v = vm ? ent(vm[1]) : null;
    else if (t === "b") v = vm ? vm[1] === "1" : null;
    else if (t === "e") v = null;
    else v = vm && vm[1] !== "" ? Number(vm[1]) : null;
    if (v === null && !fm) continue;
    celle.set(p.r * 20000 + p.c, { v, f: fm ? ent(fm[1] || "") : null });
    if (p.r > maxR) maxR = p.r; if (p.c > maxC) maxC = p.c;
  }
  return { maxR, maxC, cella: (r, c) => celle.get(r * 20000 + c) || null, val: (r, c) => { const x = celle.get(r * 20000 + c); return x ? x.v : null; } };
}

/* ══════════════ SCRITTURA .xlsx ══════════════ */
// fogli = [{nome, righe: [[cella]], larghezze: [n]}]; cella = null | testo | numero | {v, grassetto, euro}
const STILI = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
function scriviXlsx(fogli) {
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', NSR = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const file = [];
  file.push(["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${fogli.map((f, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`]);
  file.push(["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`]);
  file.push(["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook ${NS} ${NSR}><sheets>${fogli.map((f, i) => `<sheet name="${xesc(String(f.nome).replace(/[\\/?*[\]:]/g, " ").slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`]);
  file.push(["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fogli.map((f, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`]);
  file.push(["xl/styles.xml", STILI]);
  fogli.forEach((f, i) => {
    const cols = (f.larghezze || []).map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join("");
    const righe = f.righe.map((r, ri) => {
      const celle = (r || []).map((x, ci) => {
        if (x == null || x === "") return "";
        const o = typeof x === "object" ? x : { v: x }, ref = lettera(ci + 1) + (ri + 1), s = (o.grassetto ? 1 : 0) + (o.euro ? 2 : 0);
        if (typeof o.v === "number") return `<c r="${ref}"${s ? ` s="${s}"` : ""}>${o.f ? `<f>${xesc(o.f)}</f>` : ""}<v>${o.v}</v></c>`;
        return `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ""}><is><t xml:space="preserve">${xesc(o.v)}</t></is></c>`;
      }).join("");
      return celle ? `<row r="${ri + 1}">${celle}</row>` : "";
    }).join("");
    file.push([`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet ${NS} ${NSR}>${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${righe}</sheetData></worksheet>`]);
  });
  return zip(file);
}

/* ══════════════ DATE E TESTI ══════════════ */
const MESI3 = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];
const MESI = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const norm = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const compatto = (s) => norm(s).toUpperCase().replace(/[^A-Z0-9]/g, "");
const testo = (v) => typeof v === "string" ? v.trim() : "";
const due = (n) => String(n).padStart(2, "0");
function seriale(n, d1904) { const d = new Date((d1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) + Math.round(n) * 864e5); return d.toISOString().slice(0, 10); }
const giorniMese = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
const ymDi = (i) => `${Math.floor(i / 12)}-${due(i % 12 + 1)}`;
function ggTra(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); }
const euro = (c) => (c < 0 ? "−" : "") + (Math.abs(c) / 100).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" });
const ggmm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/* ══════════════ I FOGLI FINECO E INTESA ══════════════ */
// Ogni foglio ha un blocco di 4 colonne per mese (voce, DATA, IMPORTO, NOTE) che parte da «A INGRESSI».
// Nel blocco: A INGRESSI, SALDO CC, TOT CC; SPESE FISSE e SPESE VARIABILI divise in decadi («DAL 1 AL 10», «DOPO IL 20»);
// CARTA CREDITO (acquisti con la carta: non sono movimenti del conto); poi righe di anticipo; poi CASH FLOW e RENDICONTO (fine).
const DECADI = { FINECO: [[1, 10], [10, 20], [21, 31]], INTESA: [[1, 10], [10, 25], [26, 31]] };
function decadeDa(t) {
  const s = norm(t), a = /dal\s*(\d{1,2})\s*al\s*(\d{1,2})/.exec(s), b = /dopo\s*il\s*(\d{1,2})/.exec(s);
  if (a) return [+a[1], +a[2]];
  if (b) return [+b[1] + 1, 31];
  return null;
}
const nomeDecade = ([a, b]) => b >= 28 ? `DOPO IL ${a - 1}` : `DAL ${a} AL ${b}`;

function leggiTesoreria(wb) {
  const out = { fogli: {}, avvisi: [] };
  for (const [nome, f] of Object.entries(wb.fogli)) {
    const k = nome.trim().toUpperCase();
    if ((k === "FINECO" || k === "INTESA") && !out.fogli[k]) out.fogli[k] = leggiFoglioConto(k, f, wb.data1904, out.avvisi);
  }
  if (!out.fogli.FINECO && !out.fogli.INTESA) throw new Error("Nel file non trovo i fogli FINECO e INTESA.");
  return out;
}
function leggiFoglioConto(nome, f, d1904, avvisi) {
  let hdr = 0; const blocchi = [];
  for (let r = 1; r <= Math.min(f.maxR, 20) && !hdr; r++) {
    for (let c = 1; c <= f.maxC; c++) if (compatto(testo(f.val(r, c))) === "AINGRESSI") blocchi.push(c);
    if (blocchi.length) hdr = r;
  }
  if (!hdr) throw new Error(`Nel foglio ${nome} non trovo le colonne «A INGRESSI» dei mesi.`);
  // il mese di ogni blocco: una data, oppure il nome del mese (l'anno si ricava dai vicini)
  const lett = [];
  for (const c of blocchi) {
    let v = null;
    for (let r = 1; r < hdr && v == null; r++) for (let k = c; k < c + 4 && v == null; k++) { const x = f.val(r, k); if (x != null && String(x).trim() !== "") v = x; }
    if (typeof v === "number" && v > 20000) { const d = seriale(v, d1904); lett.push({ c, anno: +d.slice(0, 4), mese: +d.slice(5, 7), testo: d }); continue; }
    const t = norm(v).trim();
    if (/ipotetic/.test(t)) continue;
    const i = MESI3.indexOf(t.slice(0, 3)), a = /(20\d\d)/.exec(t);
    lett.push({ c, mese: i >= 0 ? i + 1 : null, anno: a ? +a[1] : null, testo: String(v ?? "") });
  }
  const ancora = lett.findIndex((x) => x.anno && x.mese);
  if (ancora < 0) throw new Error(`Nel foglio ${nome} non capisco di che anno sono i mesi: serve almeno un mese scritto come data.`);
  const base = lett[ancora].anno * 12 + lett[ancora].mese - 1;
  const mesi = [];
  lett.forEach((x, j) => {
    const i = base + j - ancora, ym = ymDi(i);
    if ((x.mese && x.mese !== i % 12 + 1) || (x.anno && x.anno !== Math.floor(i / 12))) {
      throw new Error(`Nel foglio ${nome} i mesi non sono in fila: la colonna ${lettera(x.c)} dice «${x.testo}», mi aspettavo ${MESI[i % 12]} ${Math.floor(i / 12)}.`);
    }
    if (!x.mese) avvisi.push(`${nome}, colonna ${lettera(x.c)}: non riconosco il mese «${x.testo}», lo leggo come ${MESI[i % 12]} ${Math.floor(i / 12)}.`);
    const b = leggiBlocco(nome, f, x.c, hdr, ym, d1904);
    mesi.push({ mese: ym, colonna: lettera(x.c), righe: b.righe, decadi: b.decadi, senzaValore: b.senzaValore });
  });
  const ultimo = [...mesi].reverse().find((m) => m.decadi.length === 3);
  return { nome, intestazione: hdr, mesi, decadi: ultimo ? ultimo.decadi : DECADI[nome] };
}
function leggiBlocco(nome, f, c, hdr, ym, d1904) {
  const righe = [], decadi = [], gm = giorniMese(ym);
  let sez = "ingressi", dec = null; const senzaValore = [];
  for (let r = hdr + 1; r <= f.maxR; r++) {
    const lab = testo(f.val(r, c)), cl = compatto(lab), dv = f.val(r, c + 1), ic = f.cella(r, c + 2), iv = ic ? ic.v : null, nv = f.val(r, c + 3);
    if (/^(CASHFLOW|RENDICONTO)/.test(cl)) break;
    if (/^TOT/.test(cl)) { sez = sez === "carta" ? "altro" : null; dec = null; continue; }
    if (/^SALDOCC/.test(cl)) continue;
    if (typeof iv !== "number") {
      if (cl === "SPESEFISSE") { sez = "fisse"; dec = null; }
      else if (cl.startsWith("SPESEVARIABILI")) { sez = "variabili"; dec = null; }
      else if (/^(CARTA|CATRA).*CRED/.test(cl)) { sez = "carta"; dec = null; }
      else if (compatto(testo(dv)) === "DATA" && compatto(testo(iv)) === "IMPORTO") {
        const g = decadeDa(lab);
        if (g && (sez === "fisse" || sez === "variabili")) { dec = g; if (sez === "fisse") decadi.push(g); }
      } else if (ic && ic.f != null && iv == null && sez && sez !== "carta") senzaValore.push(lettera(c + 2) + r);
      continue;
    }
    if (!sez || sez === "carta") continue;
    const cent = Math.round(iv * 100);
    if (!cent) continue;
    let giorno = null, data = null;
    if (typeof dv === "number" && dv >= 1 && dv <= 31 && Number.isInteger(dv)) giorno = dv;
    else if (typeof dv === "number" && dv > 20000) { const d = seriale(dv, d1904); if (d.slice(0, 7) === ym) giorno = +d.slice(8, 10); else data = d; }
    else if (typeof dv === "string") { const m = /^\s*(\d{1,2})(?:\s*[/.-]\s*(\d{1,2}))?/.exec(dv); if (m && +m[1] >= 1 && +m[1] <= 31 && (!m[2] || +m[2] === +ym.slice(5, 7))) giorno = +m[1]; }
    if (giorno > gm) giorno = gm;
    if (giorno) data = `${ym}-${due(giorno)}`;
    const rg = data ? [data, data] : (sez === "fisse" || sez === "variabili") && dec ? [`${ym}-${due(Math.min(dec[0], gm))}`, `${ym}-${due(Math.min(dec[1], gm))}`] : [`${ym}-01`, `${ym}-${due(gm)}`];
    righe.push({ foglio: nome, mese: ym, sezione: sez, decade: dec && (sez === "fisse" || sez === "variabili") ? nomeDecade(dec) : null, voce: lab || "(senza voce)",
      giorno, data, dal: rg[0], al: rg[1], cent: sez === "ingressi" || sez === "altro" ? cent : -cent, nota: nv == null ? "" : String(nv).trim(),
      riga: r, cella: lettera(c + 2) + r });
  }
  return { righe, decadi, senzaValore };
}
const NOMI_SEZ = { ingressi: "A INGRESSI", fisse: "SPESE FISSE", variabili: "SPESE VARIABILI", altro: "anticipi della carta" };
const dove = (x) => NOMI_SEZ[x.sezione] + (x.decade ? ", " + x.decade.toLowerCase() : "");

/* ══════════════ CONFRONTO ══════════════ */
// parole che non dicono chi o che cosa: non bastano per dire che due righe sono la stessa
const VUOTE = new Set(["pagamento", "pagam", "pos", "bonifico", "addebito", "sdd", "spa", "srl", "presso", "tramite", "del", "della", "per", "con", "sepa",
  "disposizione", "favore", "vostro", "ordine", "rata", "mese", "euro", "eur", "italia", "milano", "roma", "the", "and", "com", "www",
  "ingressi", "ingresso", "altri", "altre", "altro", "entrate", "entrata", "uscite", "uscita", "spese", "spesa", "varie", "vario", "extra", "iva", "prec", "precedente"]);
const parole = (...t) => new Set(norm(t.join(" ")).split(/[^a-z]+/).filter((p) => p.length >= 3 && !VUOTE.has(p)));
function somiglia(a, b) {
  let n = 0;
  for (const p of a) for (const q of b) if (p === q || (p.length >= 5 && q.length >= 5 && (p.startsWith(q) || q.startsWith(p)))) { n++; break; }
  return n;
}
const compatibile = (x, m) => m.data >= x.dal && m.data <= x.al;
const distanza = (x, m) => m.data < x.dal ? ggTra(m.data, x.dal) : m.data > x.al ? ggTra(x.al, m.data) : 0;

// righe: dell'Excel di un foglio (tutti i mesi); movimenti: dell'app di un conto che contano nel saldo {id, data, cent, nome, beneficiario, descr}
function confronta({ righe, movimenti, dal, al, foglio }) {
  const X = righe.filter((x) => x.dal <= al && x.al >= dal && x.mese >= dal.slice(0, 7) && x.mese <= al.slice(0, 7))
    .map((x) => Object.assign({}, x, { p: parole(x.voce, x.nota) }));
  const A = movimenti.filter((m) => m.data >= dal && m.data <= al).slice().sort((a, b) => a.data < b.data ? -1 : a.data > b.data ? 1 : a.id - b.id)
    .map((m) => Object.assign({}, m, { p: parole(m.nome, m.beneficiario, m.descr) }));
  // chiave della riga dell'Excel: foglio, mese, sezione, voce, importo, giorno, e quante volte la stessa riga c'è già
  const visti = {};
  for (const x of X) { const s = [foglio, x.mese, x.sezione, compatto(x.voce).toLowerCase(), x.cent, x.giorno ?? ""].join("|"); visti[s] = (visti[s] || 0) + 1; x.firma = s + "#" + visti[s]; }
  const usate = new Set(), presi = new Set(), coppie = [], differenze = [];
  const migliore = (m, filtro, punti) => { let best = null, bp = -Infinity; for (const x of X) { if (usate.has(x) || !filtro(x)) continue; const p = punti(x); if (p > bp) { bp = p; best = x; } } return best; };
  // Stesso importo non basta (review di Codex g1: «Affitto» −100 e «Dentista» −100 dello stesso giorno sono due righe diverse).
  // Due righe sono la stessa solo se hanno una parola significativa in comune (review g2: nemmeno «una sola candidata»
  // basta: «Pagamento POS» −100 e «Dentista» −100 sono due righe diverse). Senza parole in comune restano due differenze.
  const stessa = (m, x) => somiglia(x.p, m.p) > 0;
  const prendi = (m, x) => { usate.add(x); presi.add(m.id); };
  const resto = [];
  for (const m of A) {   // 1. stesso importo, data compatibile, stessa riga
    const x = migliore(m, (x) => x.cent === m.cent && compatibile(x, m) && stessa(m, x, compatibile), (x) => (x.giorno ? 2 : 0) + somiglia(x.p, m.p));
    if (x) { prendi(m, x); coppie.push({ movimento: m.id, cella: x.cella }); } else resto.push(m);
  }
  const resto2 = [];
  const vicino15 = (x, m) => distanza(x, m) <= 15;
  for (const m of resto) {   // 2. stesso importo, stessa riga, data diversa (fino a 15 giorni)
    const x = migliore(m, (x) => x.cent === m.cent && vicino15(x, m) && stessa(m, x, vicino15), (x) => -distanza(x, m) * 10 + somiglia(x.p, m.p));
    if (x) { prendi(m, x); differenze.push(diff("data", m, x)); } else resto2.push(m);
  }
  const resto3 = [];
  for (const m of resto2) {   // 3. stessa voce, stesso segno, data vicina, importo diverso
    const x = migliore(m, (x) => Math.sign(x.cent) === Math.sign(m.cent) && distanza(x, m) <= 3 && somiglia(x.p, m.p) > 0, (x) => somiglia(x.p, m.p) * 1e9 - Math.abs(x.cent - m.cent));
    if (x) { prendi(m, x); differenze.push(diff("importo", m, x)); } else resto3.push(m);
  }
  for (const m of resto3) differenze.push(diff("solo_app", m, null));
  const nonScadute = [];
  for (const x of X) if (!usate.has(x)) { if (x.al > al) nonScadute.push(pulita(x)); else differenze.push(diff("solo_excel", null, x)); }
  return { righeExcel: X.length, movimenti: A.length, uguali: coppie.length, abbinati: coppie.map((c) => c.movimento), coppie, differenze, nonScadute };
}
// quello che della riga dell'Excel va nel database con la differenza: voce, data, importo e dove sta (niente note)
function pulita(x) { return { voce: x.voce, mese: x.mese, sezione: x.sezione, decade: x.decade, giorno: x.giorno, data: x.data, dal: x.dal, al: x.al, cent: x.cent, cella: x.cella }; }
// Celle che il confronto del periodo non può leggere: formule senza risultato salvato o con un errore. Con anche una sola, il confronto non si salva.
function daSistemare(T, fogli, dal, al) {
  const out = [];
  for (const f of fogli) { const F = T.fogli[f]; if (!F) continue; for (const m of F.mesi) if (m.mese >= dal.slice(0, 7) && m.mese <= al.slice(0, 7)) for (const c of m.senzaValore) out.push(f + "!" + c); }
  return out;
}
function diff(tipo, m, x) {
  const app = m ? { nome: m.nome || m.descr || "", data: m.data, cent: m.cent } : null, xl = x ? pulita(x) : null;
  const quandoX = x ? (x.data ? "il " + ggmm(x.data) : dove(x).replace(/^[^,]+, /, "") || "nel mese") : "";
  const chiave = tipo === "solo_app" ? `app|m${m.id}` : tipo === "solo_excel" ? `xls|${x.firma}` : `${tipo === "data" ? "data" : "imp"}|m${m.id}|${x.firma}`;
  const t = {
    solo_app: () => `Nell'app c'è «${app.nome}» del ${ggmm(m.data)} di ${euro(m.cent)}; nell'Excel non trovo una riga uguale.`,
    solo_excel: () => `Nell'Excel c'è «${x.voce}» (${dove(x)}${x.giorno ? ", giorno " + x.giorno : ""}) di ${euro(x.cent)}; nell'app non c'è un movimento uguale.`,
    importo: () => `«${app.nome}» del ${ggmm(m.data)}: nell'app ${euro(m.cent)}, nell'Excel «${x.voce}» ${euro(x.cent)} (cella ${x.cella}).`,
    data: () => `«${app.nome}» di ${euro(m.cent)}: nell'app il ${ggmm(m.data)}, nell'Excel «${x.voce}» ${quandoX} (cella ${x.cella}).`,
  }[tipo]();
  return { chiave, tipo, movimento_id: m ? m.id : null, testo: t, excel: xl, app };
}

/* ══════════════ FILE PER TORNARE ALL'EXCEL ══════════════ */
// righe: dal database (ritorno_excel), già controllate. Diventano blocchi come nei fogli: per mese, sezione e decade.
function sezioneDi(m) {
  if (m.natura === "Entrata" || (m.giroconto && m.cent > 0)) return "ingressi";
  if (m.natura === "Variabile") return "variabili";
  return "fisse";   // Fissa, Finanziaria, Tasse, addebito della carta, giroconto in uscita
}
function blocchiRitorno({ righe, foglio, decadi }) {
  const dec = decadi && decadi.length ? decadi : DECADI[foglio] || DECADI.FINECO, mesi = {};
  for (const m of righe) {
    const ym = m.data.slice(0, 7), g = +m.data.slice(8, 10), sez = sezioneDi(m);
    const di = sez === "ingressi" ? -1 : Math.max(0, dec.findIndex(([a, b]) => g >= a && g <= b));
    const k = sez + "|" + di, M = mesi[ym] = mesi[ym] || {};
    const nota = [m.giroconto ? "giroconto" : m.categoria, m.natura === "Entrata" && m.tipo_entrata ? m.tipo_entrata : "",
      m.natura === "Carta" ? "addebito della carta: in Excel è la riga del saldo carta" : ""].filter(Boolean).join(" · ");
    (M[k] = M[k] || []).push({ id: m.id, voce: m.nome || m.descr || m.beneficiario || "Movimento", giorno: g, importo: sez === "ingressi" ? m.cent : -m.cent, cent: m.cent, nota });
  }
  const ordine = [["ingressi", -1], ...[0, 1, 2].map((i) => ["fisse", i]), ...[0, 1, 2].map((i) => ["variabili", i])];
  return Object.keys(mesi).sort().map((ym) => ({
    mese: ym, titolo: `${MESI[+ym.slice(5, 7) - 1].toUpperCase()} ${ym.slice(0, 4)}`,
    blocchi: ordine.filter(([s, i]) => mesi[ym][s + "|" + i]).map(([s, i]) => {
      const r = mesi[ym][s + "|" + i];
      return { sezione: s, titolo: s === "ingressi" ? "A INGRESSI" : `${NOMI_SEZ[s]} · ${nomeDecade(dec[i] || [1, 31])}`, righe: r, totale: r.reduce((t, x) => t + x.importo, 0) };
    }),
  }));
}
const cifra = (c) => (c < 0 ? "-" : "") + (Math.abs(c) / 100).toFixed(2).replace(".", ",");
// un blocco come testo da incollare in Excel: voce, giorno, importo, note separati da tabulazioni
function tsvBlocco(b) { return b.righe.map((x) => [x.voce, x.giorno, cifra(x.importo), x.nota].map((v) => String(v).replace(/[\t\r\n]+/g, " ")).join("\t")).join("\r\n"); }
function fileRitorno({ mesi, foglio, conto, dal, al, controllo }) {
  const R = [], e = (c) => ({ v: c / 100, euro: true }), g = (v) => ({ v, grassetto: true });
  R.push([g(`${foglio} · movimenti di ${conto} dal ${ggmm(dal)}/${dal.slice(0, 4)} al ${ggmm(al)}/${al.slice(0, 4)}, dall'app Tesoreria`)]);
  R.push([`Righe: ${controllo.n_righe}, le stesse del libro · saldo iniziale ${euro(controllo.saldo_iniziale)} · somma ${euro(controllo.somma)} · saldo finale ${euro(controllo.saldo_finale)} = saldo della banca ${euro(controllo.saldo_banca)}`]);
  if (controllo.verifica) R.push([controllo.verifica]);
  R.push([]);
  for (const m of mesi) {
    R.push([g(m.titolo)]);
    for (const b of m.blocchi) {
      R.push([g(b.titolo), g("DATA"), g("IMPORTO"), g("NOTE"), g(`totale ${cifra(b.totale)} · ${b.righe.length} ${b.righe.length === 1 ? "riga" : "righe"}`)]);
      for (const x of b.righe) R.push([x.voce, x.giorno, e(x.importo), x.nota]);
      R.push([]);
    }
  }
  const C = [[g("Controllo del file")], ["Conto", conto], ["Foglio", foglio], ["Dal", dal], ["Al", al],
    ["Righe nel file", controllo.n_righe], ["Righe nel libro", controllo.n_righe], ["Saldo iniziale", e(controllo.saldo_iniziale)],
    ["Somma dei movimenti", e(controllo.somma)], ["Saldo finale", e(controllo.saldo_finale)], ["Saldo della banca", e(controllo.saldo_banca)],
    ["Esito", controllo.saldo_finale === controllo.saldo_banca ? "torna" : "non torna"], ["Verificato su", controllo.verifica || ""]];
  return scriviXlsx([{ nome: foglio, righe: R, larghezze: [44, 8, 14, 44, 24] }, { nome: "CONTROLLO", righe: C, larghezze: [24, 30] }]);
}
// Rilettura del file appena fatto: per ogni riga mese (dal titolo del mese), sezione e decade (dal titolo del blocco), giorno e importo con il segno dell'app.
async function rileggiRitorno(bytes, foglio) {
  const wb = await leggiXlsx(bytes), f = wb.fogli[foglio];
  if (!f) throw new Error("Nel file preparato manca il foglio " + foglio);
  const righe = []; let mese = null, blocco = null;
  for (let r = 1; r <= f.maxR; r++) {
    const a = testo(f.val(r, 1)), b = testo(f.val(r, 2)), imp = f.val(r, 3);
    const tm = /^([A-Z]+) (20\d\d)$/.exec(a);
    if (tm && !b && imp == null && MESI.indexOf(tm[1].toLowerCase()) >= 0) { mese = `${tm[2]}-${due(MESI.indexOf(tm[1].toLowerCase()) + 1)}`; blocco = null; continue; }
    if (b === "DATA") {
      const [s, d] = a.split(" · "), sez = Object.keys(NOMI_SEZ).find((k) => NOMI_SEZ[k] === s) || null;
      blocco = sez ? { sezione: sez, decade: d || null, giorni: d ? decadeDa(d) : null } : null;
      continue;
    }
    if (!a && imp == null) { blocco = null; continue; }
    if (blocco && typeof imp === "number") {
      const giorno = f.val(r, 2), segno = blocco.sezione === "ingressi" ? 1 : -1;
      righe.push({ mese, sezione: blocco.sezione, decade: blocco.decade, dentro: !blocco.giorni || (giorno >= blocco.giorni[0] && giorno <= blocco.giorni[1]), giorno, cent: segno * Math.round(imp * 100) });
    }
  }
  return righe;
}
// Il controllo prima di dare il file: ogni riga del libro una volta sola, nel mese, nella sezione e nella decade giuste,
// con giorno e importo uguali; stessa somma; saldo iniziale più movimenti = saldo della banca.
async function controllaRitorno(bytes, foglio, srv, decadi) {
  const lette = await rileggiRitorno(bytes, foglio), mancano = [];
  const dec = decadi && decadi.length ? decadi : DECADI[foglio] || DECADI.FINECO;
  const chiave = (x) => [x.mese, x.sezione, x.decade || "", x.giorno, x.cent].join("|"), conta = {};
  for (const m of srv.righe) {
    const g = +m.data.slice(8, 10), sez = sezioneDi(m), di = sez === "ingressi" ? -1 : Math.max(0, dec.findIndex(([a, b]) => g >= a && g <= b));
    const k = chiave({ mese: m.data.slice(0, 7), sezione: sez, decade: di < 0 ? null : nomeDecade(dec[di]), giorno: g, cent: m.cent });
    conta[k] = (conta[k] || 0) + 1;
  }
  for (const x of lette) { const k = chiave(x); conta[k] = (conta[k] || 0) - 1; }
  const diverse = Object.values(conta).filter((n) => n !== 0).reduce((s, n) => s + Math.abs(n), 0);
  const fuori = lette.filter((x) => !x.mese || !x.dentro).length;
  const somma = lette.reduce((s, x) => s + x.cent, 0);
  if (lette.length !== srv.righe.length) mancano.push(`Il file ha ${lette.length} righe, il libro ${srv.righe.length}.`);
  if (diverse) mancano.push(`${diverse} righe del file non sono al posto giusto rispetto al libro (mese, sezione, decade, giorno o importo).`);
  if (fuori) mancano.push(`${fuori} righe del file hanno un giorno fuori dalla decade del loro blocco.`);
  if (somma !== srv.somma) mancano.push(`La somma del file (${euro(somma)}) non è quella del libro (${euro(srv.somma)}).`);
  if (srv.saldo_iniziale + somma !== srv.saldo_banca) mancano.push(`Saldo iniziale più movimenti fa ${euro(srv.saldo_iniziale + somma)}, la banca dice ${euro(srv.saldo_banca)}.`);
  return { ok: mancano.length === 0, mancano, righe: lette.length, somma };
}

const API = { leggiXlsx, scriviXlsx, leggiTesoreria, confronta, daSistemare, blocchiRitorno, tsvBlocco, fileRitorno, rileggiRitorno, controllaRitorno, lettera, DECADI, nomeDecade };
radice.TesoreriaExcel = API;
if (typeof module === "object" && module.exports) module.exports = API;
})(typeof globalThis !== "undefined" ? globalThis : window);
