// Schreibt eine Excel-Datei (.xlsx) ohne fremde Bibliothek. Läuft im Browser und in Node (Tests).
//
// blaetter: [{ name, spalten: [{ titel, art: 'text' | 'datum' | 'euro' | 'zahl', breite }], zeilen: [[…]] }]
// Werte: Text als String, Datum als „JJJJ-MM-TT“, Euro in Cent (ganze Zahl), leer als null.
// Eine Zeile mit fett: true im Feld „fett“ ({ fett: true, werte: […] }) wird fett gedruckt.

const XML_KOPF = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const xmlText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

// Stile: 0 normal, 1 fett, 2 Datum, 3 Euro, 4 Euro fett, 5 Datum fett
const STILE = `${XML_KOPF}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const spaltenName = i => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

// Tage seit dem 30.12.1899, so zählt Excel.
export function excelDatum(iso) {
  const [j, m, t] = iso.split('-').map(Number);
  return Math.round((Date.UTC(j, m - 1, t) - Date.UTC(1899, 11, 30)) / 86400000);
}

function zelle(wert, art, ref, fett) {
  if (wert == null || wert === '') return '';
  if (art === 'datum' && /^\d{4}-\d{2}-\d{2}$/.test(wert)) return `<c r="${ref}" s="${fett ? 5 : 2}"><v>${excelDatum(wert)}</v></c>`;
  if (art === 'euro' && typeof wert === 'number') return `<c r="${ref}" s="${fett ? 4 : 3}"><v>${(wert / 100).toFixed(2)}</v></c>`;
  if (art === 'zahl' && typeof wert === 'number') return `<c r="${ref}"${fett ? ' s="1"' : ''}><v>${wert}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${fett ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlText(wert)}</t></is></c>`;
}

function blattXml(b) {
  const kopf = `<row r="1">${b.spalten.map((s, i) => zelle(s.titel, 'text', spaltenName(i) + 1, true)).join('')}</row>`;
  const reihen = b.zeilen.map((z, n) => {
    const werte = Array.isArray(z) ? z : z.werte;
    const fett = !Array.isArray(z) && z.fett;
    return `<row r="${n + 2}">${werte.map((w, i) => zelle(w, (b.spalten[i] || {}).art || 'text', spaltenName(i) + (n + 2), fett)).join('')}</row>`;
  }).join('');
  const breiten = `<cols>${b.spalten.map((s, i) => `<col min="${i + 1}" max="${i + 1}" width="${s.breite || 14}" customWidth="1"/>`).join('')}</cols>`;
  return `${XML_KOPF}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${breiten}<sheetData>${kopf}${reihen}</sheetData></worksheet>`;
}

// Blattnamen: höchstens 31 Zeichen, ohne : \ / ? * [ ]
const blattName = n => String(n).replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || 'Blatt';

export function xlsxDateien(blaetter) {
  const ns = 'http://schemas.openxmlformats.org';
  const dateien = [
    ['[Content_Types].xml', `${XML_KOPF}<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${blaetter.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${XML_KOPF}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML_KOPF}<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${blaetter.map((b, i) => `<sheet name="${xmlText(blattName(b.name))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML_KOPF}<Relationships xmlns="${ns}/package/2006/relationships">${blaetter.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${blaetter.length + 1}" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STILE],
    ...blaetter.map((b, i) => [`xl/worksheets/sheet${i + 1}.xml`, blattXml(b)]),
  ];
  return dateien;
}

export const xlsx = blaetter => zip(xlsxDateien(blaetter));

// ---------- ZIP (ungepackt) ----------

const CRC_TABELLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABELLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// dateien: [[name, text]]. Zeitstempel fest auf 1.1.2020, damit gleiche Inhalte gleiche Dateien ergeben.
export function zip(dateien) {
  const enc = new TextEncoder();
  const teile = [];
  const verzeichnis = [];
  let pos = 0;
  const zeit = 0, datum = ((2020 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, text] of dateien) {
    const n = enc.encode(name), d = enc.encode(text), crc = crc32(d);
    const kopf = new DataView(new ArrayBuffer(30));
    kopf.setUint32(0, 0x04034b50, true); kopf.setUint16(4, 20, true); kopf.setUint16(6, 0x0800, true); kopf.setUint16(8, 0, true);
    kopf.setUint16(10, zeit, true); kopf.setUint16(12, datum, true); kopf.setUint32(14, crc, true);
    kopf.setUint32(18, d.length, true); kopf.setUint32(22, d.length, true); kopf.setUint16(26, n.length, true); kopf.setUint16(28, 0, true);
    const zentral = new DataView(new ArrayBuffer(46));
    zentral.setUint32(0, 0x02014b50, true); zentral.setUint16(4, 20, true); zentral.setUint16(6, 20, true); zentral.setUint16(8, 0x0800, true);
    zentral.setUint16(10, 0, true); zentral.setUint16(12, zeit, true); zentral.setUint16(14, datum, true); zentral.setUint32(16, crc, true);
    zentral.setUint32(20, d.length, true); zentral.setUint32(24, d.length, true); zentral.setUint16(28, n.length, true);
    zentral.setUint32(42, pos, true);
    teile.push(new Uint8Array(kopf.buffer), n, d);
    verzeichnis.push(new Uint8Array(zentral.buffer), n);
    pos += 30 + n.length + d.length;
  }
  const vLaenge = verzeichnis.reduce((a, x) => a + x.length, 0);
  const ende = new DataView(new ArrayBuffer(22));
  ende.setUint32(0, 0x06054b50, true); ende.setUint16(8, dateien.length, true); ende.setUint16(10, dateien.length, true);
  ende.setUint32(12, vLaenge, true); ende.setUint32(16, pos, true);
  const alle = [...teile, ...verzeichnis, new Uint8Array(ende.buffer)];
  const out = new Uint8Array(alle.reduce((a, x) => a + x.length, 0));
  let o = 0;
  for (const x of alle) { out.set(x, o); o += x.length; }
  return out;
}
