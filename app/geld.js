// Ausgaben, Einnahmen nach Zufluss und Jahresabrechnung. Ohne Browser-Abhängigkeiten, läuft auch in Node (Tests).
//
// Eine Ausgabe ist ein Datensatz der Art „ausgabe“:
//   { datum, betragCent, wofuer, kategorie, bezahlt, foto, mieteMonat }
// Beträge brutto: Kleinunternehmen und Heilmassage haben keinen Vorsteuerabzug.
// Einnahmen-Ausgaben-Rechnung: Es zählt der Tag, an dem das Geld fließt.

import { aktuell, gueltig, gewerbeVon } from './daten.js';
import { MONATE } from './kalender.js';
import { praxisDaten, geldBehandlungen, istTestbeleg, belegNummer, ersetztDurch, summeCent, umsatzGewerblich, grenzeStand, zahlungArt, offeneUeberweisungen } from './rechnung.js';

// ---------- Kategorien und Kennzahlen ----------
// Kennzahlen laut Formular E1a des Finanzministeriums (Fassung 2025).

export const KENNZAHLEN = [
  ['9040', 'Erlöse (Einnahmen)'],
  ['9100', 'Waren, Roh- und Hilfsstoffe'],
  ['9130', 'Abschreibung und geringwertige Wirtschaftsgüter'],
  ['9160', 'Reise- und Fahrtspesen, Kilometergeld'],
  ['9180', 'Miet- und Pachtaufwand, Leasing'],
  ['9200', 'Werbung'],
  ['9225', 'Eigene Pflichtversicherung (SVS)'],
  ['9230', 'Übrige Betriebsausgaben'],
];
export const kennzahlName = kz => (KENNZAHLEN.find(x => x[0] === kz) || [, ''])[1];

// Reihenfolge wie in der Auswahl. kurz: Text der Filterknöpfe.
export const KATEGORIEN = [
  { k: 'miete', name: 'Miete', kurz: 'Miete', kz: '9180' },
  { k: 'svs', name: 'SVS-Beiträge', kurz: 'SVS', kz: '9225' },
  { k: 'material', name: 'Material (Öle, Auflagen, Desinfektion)', kurz: 'Material', kz: '9100' },
  { k: 'fahrten', name: 'Fahrten und Kilometergeld', kurz: 'Fahrten', kz: '9160' },
  { k: 'werbung', name: 'Werbung', kurz: 'Werbung', kz: '9200' },
  { k: 'fortbildung', name: 'Fortbildung und Fachliteratur', kurz: 'Fortbildung', kz: '9230' },
  { k: 'telefon', name: 'Telefon, Internet, Software', kurz: 'Telefon', kz: '9230' },
  { k: 'versicherung', name: 'Versicherungen', kurz: 'Versicherung', kz: '9230' },
  { k: 'kammer', name: 'Kammer- und Innungsbeitrag', kurz: 'Kammer', kz: '9230' },
  { k: 'bank', name: 'Bank- und Kartengebühren', kurz: 'Bank', kz: '9230' },
  { k: 'kleidung', name: 'Arbeitskleidung', kurz: 'Kleidung', kz: '9230' },
  { k: 'geraete', name: 'Geräte bis 1.000 €', kurz: 'Geräte', kz: '9130' },
  { k: 'sonstiges', name: 'Sonstiges', kurz: 'Sonstiges', kz: '9230' },
];
export const kategorie = k => KATEGORIEN.find(x => x.k === k) || KATEGORIEN[KATEGORIEN.length - 1];

export const BEZAHLT = [['', '—'], ['bar', 'bar'], ['karte', 'Karte'], ['ueberweisung', 'Überweisung'], ['abbuchung', 'Abbuchung']];
export const bezahltText = b => (BEZAHLT.find(x => x[0] === b) || BEZAHLT[0])[1];

// Geräte bis zu diesem Betrag zählen sofort; teurere müssten über die Nutzungsdauer abgeschrieben werden.
export const GWG_GRENZE_CENT = 100000;
export const ueberGwgGrenze = a => a.kategorie === 'geraete' && (Number(a.betragCent) || 0) > GWG_GRENZE_CENT;

// Pauschalierung für Kleinunternehmen (§ 17 Abs. 3a EStG), Satz für Dienstleistungsbetriebe.
export const PAUSCHALE_PROZENT = 20;
export const PAUSCHALE_HOECHST_CENT = 1100000;
// Grundfreibetrag des Gewinnfreibetrags: 15 % des Gewinns bis 33.000 €.
export const GRUNDFREIBETRAG_PROZENT = 15;
export const GRUNDFREIBETRAG_BIS_CENT = 3300000;

const prozentVon = (cent, prozent) => Math.round(cent * prozent / 100);
export const grundfreibetrag = gewinnCent => (gewinnCent > 0 ? prozentVon(Math.min(gewinnCent, GRUNDFREIBETRAG_BIS_CENT), GRUNDFREIBETRAG_PROZENT) : 0);

const jahrVon = iso => Number(String(iso || '').slice(0, 4));
const monatVon = iso => String(iso || '').slice(0, 7);

// ---------- Ausgaben ----------

export function ausgaben(datensaetze, jahr = null) {
  return gueltig(datensaetze, 'ausgabe')
    .filter(s => jahr == null || jahrVon(aktuell(s).datum) === jahr)
    .sort((a, b) => (aktuell(b).datum || '').localeCompare(aktuell(a).datum || ''));
}

// Der jüngste Eintrag einer Kategorie, für „Wie letztes Mal“.
export function letzteAusgabe(datensaetze, k) {
  return ausgaben(datensaetze).map(aktuell).find(a => a.kategorie === k) || null;
}

// ---------- Einnahmen ----------
// Behandlungen: bar und Bankomat am Behandlungstag, Überweisung am Tag des Eingangs (fehlt er, am
// Behandlungstag), offene Überweisungen noch gar nicht. Kleinbetragsrechnungen ohne Behandlung am
// Rechnungsdatum (ausgestellt, nicht berichtigt). Belege zu Behandlungen zählen über die Behandlung.
// Testpersonen und ihre Belege zählen nicht.

export function einnahmen(datensaetze) {
  const liste = [];
  for (const s of geldBehandlungen(datensaetze)) {
    const b = aktuell(s);
    const ueberweisung = zahlungArt(b.zahlung) === 'ueberweisung';
    if (ueberweisung && !b.uewEingegangen) continue;
    const hb = Number(b.hausbesuchCent) || 0;
    liste.push({
      id: s.id, quelle: 'behandlung', datum: ueberweisung ? b.uewEingangAm || b.datum : b.datum,
      gewerbe: gewerbeVon(b), zahlung: zahlungArt(b.zahlung), beleg: belegNummer(datensaetze, s),
      cent: (Number(b.preisCent) || 0) + hb, hausbesuchCent: hb,
    });
  }
  for (const s of gueltig(datensaetze, 'rechnung')) {
    const r = aktuell(s);
    if (r.typ !== 'klein' || r.status !== 'ausgestellt' || (r.behandlungIds || []).length || !r.inhalt || istTestbeleg(r) || ersetztDurch(datensaetze, s.id)) continue;
    const p = r.inhalt.positionen[0] || {};
    liste.push({
      id: s.id, quelle: 'klein', datum: r.inhalt.datum, gewerbe: 'gewerblich', zahlung: zahlungArt(p.zahlung), beleg: r.nummer || '',
      cent: summeCent(r.inhalt), hausbesuchCent: r.inhalt.positionen.reduce((a, x) => a + (Number(x.hausbesuchCent) || 0), 0),
    });
  }
  return liste.sort((a, b) => a.datum.localeCompare(b.datum));
}

// Jahre, in denen es Einnahmen oder Ausgaben gibt, dazu das laufende. Neueste zuerst.
export function jahre(datensaetze, heute) {
  const j = new Set([jahrVon(heute)]);
  for (const e of einnahmen(datensaetze)) j.add(jahrVon(e.datum));
  for (const s of gueltig(datensaetze, 'ausgabe')) j.add(jahrVon(aktuell(s).datum));
  return [...j].filter(Boolean).sort((a, b) => b - a);
}

// ---------- Miete ----------
// Fixbetrag pro Monat plus ein Anteil an den Behandlungen dieses Monats in der Praxis:
// Behandlungen ohne Hausbesuch (Preis, nach Behandlungsdatum, ohne Stornos) und Kleinbetragsrechnungen
// ohne Behandlung (ausgestellt, nicht berichtigt). Als Hausbesuch gilt eine Behandlung mit Hausbesuch-Betrag
// und jede Behandlung einer Person mit dem Häkchen „Hausbesuch“ in den Stammdaten.

export function mieteVorschlag(datensaetze, monat) {
  const pr = praxisDaten(datensaetze);
  const daheim = new Set(gueltig(datensaetze, 'person').filter(s => aktuell(s).hausbesuch === true).map(s => s.id));
  let basisCent = 0;
  for (const s of geldBehandlungen(datensaetze)) {
    const b = aktuell(s);
    if (monatVon(b.datum) === monat && !(Number(b.hausbesuchCent) > 0) && !daheim.has(b.personId)) basisCent += Number(b.preisCent) || 0;
  }
  for (const e of einnahmen(datensaetze)) if (e.quelle === 'klein' && monatVon(e.datum) === monat) basisCent += e.cent - e.hausbesuchCent;
  const fixCent = Number(pr.mieteFixCent) || 0;
  const prozent = Number(pr.mieteProzent) || 0;
  return { monat, fixCent, prozent, basisCent, cent: fixCent + prozentVon(basisCent, prozent) };
}

export const monatText = monat => `${MONATE[Number(monat.slice(5, 7)) - 1]} ${monat.slice(0, 4)}`;
export function plusMonat(monat, n) {
  const m = Number(monat.slice(0, 4)) * 12 + Number(monat.slice(5, 7)) - 1 + n;
  return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
}

// Monate ohne eingetragene Miete: vom Monat nach der letzten eingetragenen bis zum Vormonat (höchstens 12).
// Ist noch keine Miete eingetragen, schlägt das Tool nichts von selbst vor.
export function mieteOffen(datensaetze, heute) {
  const eingetragen = new Set(gueltig(datensaetze, 'ausgabe').map(aktuell).filter(a => a.kategorie === 'miete' && a.mieteMonat).map(a => a.mieteMonat));
  if (!eingetragen.size) return [];
  const vormonat = plusMonat(monatVon(heute), -1);
  const letzte = [...eingetragen].sort().pop();
  const offen = [];
  for (let m = plusMonat(letzte, 1); m <= vormonat && offen.length < 12; m = plusMonat(m, 1)) offen.push(m);
  return offen;
}

// ---------- Jahresabrechnung ----------

export function jahresabrechnung(datensaetze, jahr) {
  const ein = einnahmen(datensaetze).filter(e => jahrVon(e.datum) === jahr);
  const einnahmenCent = ein.reduce((a, e) => a + e.cent, 0);
  const proMonat = Array.from({ length: 12 }, () => ({ heilmassage: 0, gewerblich: 0 }));
  for (const e of ein) proMonat[Number(e.datum.slice(5, 7)) - 1][e.gewerbe] += e.cent;
  const nachArt = {
    heilmassage: ein.filter(e => e.quelle === 'behandlung' && e.gewerbe === 'heilmassage').reduce((a, e) => a + e.cent - e.hausbesuchCent, 0),
    gewerblich: ein.filter(e => e.quelle === 'behandlung' && e.gewerbe === 'gewerblich').reduce((a, e) => a + e.cent - e.hausbesuchCent, 0),
    hausbesuch: ein.reduce((a, e) => a + e.hausbesuchCent, 0),
    klein: ein.filter(e => e.quelle === 'klein').reduce((a, e) => a + e.cent - e.hausbesuchCent, 0),
  };

  const aus = ausgaben(datensaetze, jahr).map(aktuell);
  const proKz = {};
  for (const a of aus) { const kz = kategorie(a.kategorie).kz; proKz[kz] = (proKz[kz] || 0) + (Number(a.betragCent) || 0); }
  const ausgabenCent = aus.reduce((a, x) => a + (Number(x.betragCent) || 0), 0);

  const gewinn = einnahmenCent - ausgabenCent;
  const e1a = {
    zeilen: [['9040', einnahmenCent], ...KENNZAHLEN.slice(1).filter(([kz]) => proKz[kz]).map(([kz]) => [kz, proKz[kz]])],
    gewinnCent: gewinn, freibetragCent: grundfreibetrag(gewinn),
  };
  e1a.ergebnisCent = gewinn - e1a.freibetragCent;

  const svsCent = proKz['9225'] || 0;
  const pauschaleCent = Math.min(prozentVon(einnahmenCent, PAUSCHALE_PROZENT), PAUSCHALE_HOECHST_CENT);
  const gewinnP = einnahmenCent - pauschaleCent - svsCent;
  const grenze = grenzeStand(umsatzGewerblich(datensaetze, jahr));
  const pauschale = {
    moeglich: grenze.stufe !== 'ueberToleranz', einnahmenCent, pauschaleCent, svsCent,
    gewinnCent: gewinnP, freibetragCent: grundfreibetrag(gewinnP),
  };
  pauschale.ergebnisCent = gewinnP - pauschale.freibetragCent;

  const unterschied = pauschale.ergebnisCent - e1a.ergebnisCent;
  return {
    jahr, einnahmen: ein, einnahmenCent, proMonat, nachArt, ausgaben: aus, ausgabenCent, proKz, gewinnCent: gewinn,
    e1a, pauschale, grenze,
    // günstiger: der Weg mit dem kleineren Gewinn nach Freibetrag
    guenstiger: !pauschale.moeglich || unterschied >= 0 ? 'e1a' : 'pauschale',
    unterschiedCent: Math.abs(unterschied),
    geraeteUeberGrenze: aus.filter(ueberGwgGrenze),
    offeneUeberweisungen: offeneUeberweisungen(datensaetze),
  };
}

// ---------- Excel ----------
// Die Blätter der Excel-Datei, aus derselben Rechnung wie die Seite. Ohne Namen von Personen.

export function jahresBlaetter(datensaetze, jahr) {
  const j = jahresabrechnung(datensaetze, jahr);
  const kz = [
    ...j.e1a.zeilen.map(([k, c]) => [k, kennzahlName(k), c]),
    { fett: true, werte: ['', 'Gewinn', j.e1a.gewinnCent] },
    ['', `Grundfreibetrag ${GRUNDFREIBETRAG_PROZENT} %`, -j.e1a.freibetragCent],
    { fett: true, werte: ['', 'Gewinn nach Freibetrag', j.e1a.ergebnisCent] },
    [],
    { fett: true, werte: ['', 'Vergleich: Pauschalierung für Kleinunternehmen (E1a-K)', null] },
    ['', 'Einnahmen', j.pauschale.einnahmenCent],
    ['', `Pauschale ${PAUSCHALE_PROZENT} %`, -j.pauschale.pauschaleCent],
    ['', 'SVS-Beiträge', -j.pauschale.svsCent],
    { fett: true, werte: ['', 'Gewinn', j.pauschale.gewinnCent] },
    ['', `Grundfreibetrag ${GRUNDFREIBETRAG_PROZENT} %`, -j.pauschale.freibetragCent],
    { fett: true, werte: ['', 'Gewinn nach Freibetrag', j.pauschale.ergebnisCent] },
    [],
    ['', j.pauschale.moeglich ? `Günstiger: ${j.guenstiger === 'e1a' ? 'alle Ausgaben (E1a)' : 'Pauschalierung (E1a-K)'}, um ${(j.unterschiedCent / 100).toFixed(2).replace('.', ',')} €` : 'Pauschalierung nicht möglich: Umsatz über der Kleinunternehmergrenze', null],
  ];
  const GEWERBE_TEXT = { heilmassage: 'Heilmassage', gewerblich: 'gewerblich' };
  const ZAHLUNG_TEXT = { bar: 'bar', bankomat: 'Bankomat', ueberweisung: 'Überweisung' };
  return [
    { name: `Kennzahlen ${jahr}`, spalten: [{ titel: 'Kennzahl', breite: 10 }, { titel: 'Bezeichnung', breite: 52 }, { titel: 'Betrag', art: 'euro', breite: 16 }], zeilen: kz },
    {
      name: 'Einnahmen',
      spalten: [{ titel: 'Datum', art: 'datum', breite: 12 }, { titel: 'Gewerbe', breite: 14 }, { titel: 'Art', breite: 22 }, { titel: 'Zahlung', breite: 13 }, { titel: 'Beleg-Nr.', breite: 12 }, { titel: 'Betrag', art: 'euro', breite: 14 }, { titel: 'davon Hausbesuch', art: 'euro', breite: 17 }],
      zeilen: [...j.einnahmen.map(e => [e.datum, GEWERBE_TEXT[e.gewerbe], e.quelle === 'klein' ? 'Kleinbetragsrechnung' : 'Behandlung', ZAHLUNG_TEXT[e.zahlung] || '', e.beleg, e.cent, e.hausbesuchCent || null]),
        { fett: true, werte: ['', '', 'Summe', '', '', j.einnahmenCent, j.nachArt.hausbesuch || null] }],
    },
    {
      name: 'Ausgaben',
      spalten: [{ titel: 'Datum', art: 'datum', breite: 12 }, { titel: 'Wofür', breite: 36 }, { titel: 'Kategorie', breite: 34 }, { titel: 'Kennzahl', breite: 10 }, { titel: 'Bezahlt', breite: 13 }, { titel: 'Beleg', breite: 10 }, { titel: 'Betrag', art: 'euro', breite: 14 }],
      zeilen: [...[...j.ausgaben].reverse().map(a => [a.datum, a.wofuer, kategorie(a.kategorie).name, kategorie(a.kategorie).kz, a.bezahlt ? bezahltText(a.bezahlt) : '', a.foto ? 'Foto' : 'fehlt', Number(a.betragCent) || 0]),
        { fett: true, werte: ['', 'Summe', '', '', '', '', j.ausgabenCent] }],
    },
  ];
}
