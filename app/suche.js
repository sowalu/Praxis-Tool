// Suche in den Akten: was durchsucht wird, wie eine Eingabe zerlegt wird, was passt.
// Ohne Browser-Abhängigkeiten, damit Liste, Markierung und Akte dieselben Treffer bekommen.

import { aktuell, dokuAlsText, leistungenLautVerordnung, leistungenDerBehandlung, ANAMNESE_FELDER } from './daten.js';
import { belegNummer } from './rechnung.js';
import { plusTage, montagVon } from './kalender.js';

const klein = t => String(t ?? '').toLocaleLowerCase('de');

// Eine Eingabe wird in Wörter und Daten zerlegt.
// Daten: 12.12.2026 (Tag), 12.12. oder 12.12 (Tag in jedem Jahr), 12.2026 (Monat).
export function frageZerlegen(text) {
  const woerter = [];
  const daten = [];
  const zwei = n => String(n).padStart(2, '0');
  for (const w of String(text ?? '').trim().split(/\s+/).filter(Boolean)) {
    let m;
    if ((m = w.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/))) daten.push({ art: 'tag', wert: `${m[3]}-${zwei(m[2])}-${zwei(m[1])}`, text: w });
    else if ((m = w.match(/^(\d{1,2})\.(\d{1,2})\.?$/)) && Number(m[2]) <= 12) daten.push({ art: 'tagImJahr', wert: `-${zwei(m[2])}-${zwei(m[1])}`, text: w });
    else if ((m = w.match(/^(\d{1,2})\.(\d{4})$/))) daten.push({ art: 'monat', wert: `${m[2]}-${zwei(m[1])}`, text: w });
    else woerter.push(klein(w));
  }
  return { woerter, daten, leer: !woerter.length && !daten.length };
}

const datumPasst = (iso, d) => Boolean(iso) && (d.art === 'tag' ? iso === d.wert : d.art === 'tagImJahr' ? iso.slice(4) === d.wert : iso.slice(0, 7) === d.wert);

// Alle durchsuchbaren Stellen einer Akte, in der Reihenfolge, in der sie als Treffer gezeigt werden:
// Behandlungen (neueste zuerst), Termine, Verordnungen, Erstanamnese, Stammdaten.
// Jede Stelle: wo (z. B. „Verordnung“), feld (z. B. „Diagnose“), text, datum, ort (gleicher Ort = gleicher Eintrag),
// sichtbar (steht schon in der Liste der KundInnen).
export function fundstellen(datensaetze, pid) {
  const von = art => datensaetze.filter(s => s.art === art && !aktuell(s).geloescht && aktuell(s).personId === pid);
  const nachDatum = (a, b) => (aktuell(b).datum || '').localeCompare(aktuell(a).datum || '');
  const f = [];
  const dazu = (wo, feld, text, extra = {}) => {
    const t = String(text ?? '').trim();
    if (t || extra.nurDatum) f.push({ wo, feld, text: t, datum: '', ort: wo + feld, ...extra });
  };

  for (const s of von('behandlung').sort(nachDatum)) {
    const b = aktuell(s);
    const x = { datum: b.datum || '', behandlungId: s.id, storniert: Boolean(b.storniert), ort: s.id };
    dazu('Doku', '', dokuAlsText(b.doku), x);
    dazu('Behandlung', '', leistungenDerBehandlung(datensaetze, b).join(' + '), { ...x, nurDatum: true });
    dazu('Behandlung', 'Vermerk', b.vermerk, x);
    dazu('Behandlung', 'Beleg-Nr.', belegNummer(datensaetze, s), x);
  }
  for (const s of von('termin').sort(nachDatum)) {
    const t = aktuell(s);
    const x = { datum: t.datum || '', terminId: s.id, ort: s.id };
    dazu('Termin', 'Notiz', t.toolNotiz, x);
    dazu('Termin', 'Notiz aus Cal.com', t.notiz, x);
    if (!t.toolNotiz && !t.notiz) dazu('Termin', '', t.uhrzeit, { ...x, nurDatum: true });
  }
  for (const s of von('verordnung').sort(nachDatum)) {
    const v = aktuell(s);
    const x = { datum: v.datum || '', verordnungId: s.id, ort: s.id };
    dazu('Verordnung', 'Diagnose', v.diagnose, x);
    dazu('Verordnung', '', leistungenLautVerordnung(v).join(' + '), { ...x, nurDatum: true });
    dazu('Verordnung', 'Ärztin', v.aerztin, x);
    dazu('Verordnung', 'Kasse', v.kasse, x);
  }
  const an = von('anamnese')[0];
  if (an) {
    const a = aktuell(an);
    for (const [, felder] of ANAMNESE_FELDER) for (const [k, l] of felder) dazu('Erstanamnese', l.replace(/\s*\(.*\)$/, ''), a[k]);
    dazu('Erstanamnese', 'Gegenanzeigen', (a.gegenanzeigen || []).join(', '));
  }
  const ps = datensaetze.find(s => s.id === pid && s.art === 'person');
  if (ps) {
    const p = aktuell(ps);
    dazu('Name', '', [p.vorname, p.nachname].filter(Boolean).join(' '), { sichtbar: true });
    if (p.geburtsdatum) dazu('Geburtsdatum', '', '', { datum: p.geburtsdatum, sichtbar: true, nurDatum: true });
    dazu('Kasse', '', p.kasse, { sichtbar: true });
    dazu('Stammdaten', 'SV-Nummer', p.svnr);
    dazu('Stammdaten', 'Telefon', p.telefon);
    dazu('Stammdaten', 'E-Mail', p.email);
    dazu('Stammdaten', 'Adresse', p.adresse);
    dazu('Notiz zur Person', '', p.notiz);
  }
  return f;
}

// So steht ein gesuchtes Datum in der Anzeige (TT.MM.JJJJ), zum Markieren.
export const datumsMuster = d => (d.art === 'tag' ? `${d.wert.slice(8, 10)}.${d.wert.slice(5, 7)}.${d.wert.slice(0, 4)}` : d.art === 'tagImJahr' ? `${d.wert.slice(4, 6)}.${d.wert.slice(1, 3)}.` : `.${d.wert.slice(5, 7)}.${d.wert.slice(0, 4)}`);

// Passt eine Akte zur Frage? Jedes Wort und jedes Datum muss irgendwo in der Akte vorkommen.
// treffer: die Stellen, an denen ein Wort oder ein Datum vorkommt.
export function akteDurchsuchen(stellen, frage) {
  if (frage.leer) return { passt: true, treffer: [] };
  const mitText = stellen.map(s => ({ s, t: klein(s.text) }));
  const passt = frage.woerter.every(w => mitText.some(x => x.t.includes(w))) && frage.daten.every(d => stellen.some(s => datumPasst(s.datum, d)));
  if (!passt) return { passt: false, treffer: [] };
  const treffer = mitText.filter(({ s, t }) => frage.woerter.some(w => t.includes(w)) || frage.daten.some(d => datumPasst(s.datum, d))).map(x => x.s);
  return { passt: true, treffer };
}

// Stücke eines Textes, abwechselnd ohne und mit Treffer: [{ text, treffer }].
export function trefferTeile(text, woerter) {
  const t = String(text ?? '');
  const k = klein(t);
  const an = new Array(t.length).fill(false);
  for (const w of woerter) {
    if (!w) continue;
    for (let i = k.indexOf(w); i !== -1; i = k.indexOf(w, i + 1)) for (let j = i; j < i + w.length && j < t.length; j++) an[j] = true;
  }
  const teile = [];
  for (let i = 0; i < t.length; i++) {
    if (teile.length && teile[teile.length - 1].treffer === an[i]) teile[teile.length - 1].text += t[i];
    else teile.push({ text: t[i], treffer: an[i] });
  }
  return teile;
}

// Kurzer Ausschnitt um den ersten Treffer, höchstens etwa `laenge` Zeichen.
export function ausschnitt(text, woerter, laenge = 90) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= laenge) return t;
  const k = klein(t);
  const pos = Math.min(...woerter.map(w => k.indexOf(w)).filter(i => i >= 0), Infinity);
  if (pos === Infinity || pos < laenge / 3) return t.slice(0, laenge).replace(/\s+\S*$/, '') + ' …';
  let a = pos - Math.floor(laenge / 3);
  a = t.indexOf(' ', a) + 1 || a;
  const e = a + laenge;
  return '… ' + t.slice(a, e).replace(/\s+\S*$/, '') + (e < t.length ? ' …' : '');
}

// Zeiträume für die Auswahl „Behandelt“. heute als JJJJ-MM-TT.
export const ZEITRAEUME = [['', 'jederzeit'], ['woche', 'diese Woche'], ['monat', 'diesen Monat'], ['vormonat', 'letzten Monat'], ['jahr', 'dieses Jahr'], ['vorjahr', 'letztes Jahr'], ['eigen', 'Zeitraum wählen …']];

export function zeitraumGrenzen(art, heute, eigen = {}) {
  const j = Number(heute.slice(0, 4));
  const m = Number(heute.slice(5, 7));
  const monatsEnde = (jahr, monat) => `${jahr}-${String(monat).padStart(2, '0')}-${String(new Date(Date.UTC(jahr, monat, 0)).getUTCDate()).padStart(2, '0')}`;
  const monatsAnfang = (jahr, monat) => `${jahr}-${String(monat).padStart(2, '0')}-01`;
  if (art === 'woche') { const mo = montagVon(heute); return { von: mo, bis: plusTage(mo, 6) }; }
  if (art === 'monat') return { von: monatsAnfang(j, m), bis: monatsEnde(j, m) };
  if (art === 'vormonat') { const jj = m === 1 ? j - 1 : j; const mm = m === 1 ? 12 : m - 1; return { von: monatsAnfang(jj, mm), bis: monatsEnde(jj, mm) }; }
  if (art === 'jahr') return { von: `${j}-01-01`, bis: `${j}-12-31` };
  if (art === 'vorjahr') return { von: `${j - 1}-01-01`, bis: `${j - 1}-12-31` };
  if (art === 'eigen' && (eigen.von || eigen.bis)) return { von: eigen.von || '0000-01-01', bis: eigen.bis || '9999-12-31' };
  return null;
}

// Hatte die Person im Zeitraum eine Behandlung (ohne Stornos)?
export function behandeltIm(datensaetze, pid, grenzen) {
  if (!grenzen) return true;
  return datensaetze.some(s => s.art === 'behandlung' && !aktuell(s).geloescht && !aktuell(s).storniert && aktuell(s).personId === pid && aktuell(s).datum >= grenzen.von && aktuell(s).datum <= grenzen.bis);
}
