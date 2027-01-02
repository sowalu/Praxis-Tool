// Datenkern ohne Browser-Abhängigkeiten. Läuft im Browser und in Node (Tests).
//
// Jeder Eintrag ist ein Datensatz { id, art, angelegt, fassungen: [{ id, zeit, daten }] }.
// Eine Änderung ersetzt die Fassung; aufgehoben wird nur die jüngste.
// Beim Zusammenführen gewinnt die jüngere Fassung (nach Zeit, bei Gleichstand nach Fassungs-ID).

export const FORMAT_DATEN = 'praxis-tool-daten';
export const VERSION_DATEN = 1;

export const ARTEN = ['person', 'verordnung', 'behandlung', 'anamnese', 'termin', 'rechnung', 'praxis', 'ausgabe'];

export const neueId = () =>
  (globalThis.crypto?.randomUUID?.() ??
    'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));

export const jetzt = () => new Date().toISOString();

const fassungVergleich = (a, b) => (a.zeit < b.zeit ? -1 : a.zeit > b.zeit ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function neuerDatensatz(art, daten, zeit = jetzt()) {
  if (!ARTEN.includes(art)) throw new Error('Unbekannte Art: ' + art);
  return { id: neueId(), art, angelegt: zeit, fassungen: [{ id: neueId(), zeit, daten: kopie(daten) }] };
}

export function neueFassung(satz, daten, zeit = jetzt()) {
  const s = kopie(satz);
  s.angelegt = angelegtAm(satz);
  s.fassungen = [{ id: neueId(), zeit, daten: kopie(daten) }];
  return s;
}

const juengste = satz => satz.fassungen.reduce((best, x) => (fassungVergleich(x, best) > 0 ? x : best), satz.fassungen[0]);

export const aktuell = satz => juengste(satz).daten;
export const angelegtAm = satz => satz.angelegt || satz.fassungen.reduce((m, f) => (f.zeit < m ? f.zeit : m), satz.fassungen[0].zeit);
export const geaendertAm = satz => juengste(satz).zeit;
export const wurdeGeaendert = satz => geaendertAm(satz) !== angelegtAm(satz);

export function kopie(x) {
  return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
}

// ---------- Prüfen ----------

export function pruefeDatensatz(s) {
  if (!s || typeof s !== 'object') return 'kein Objekt';
  if (typeof s.id !== 'string' || !s.id) return 'id fehlt';
  if (!ARTEN.includes(s.art)) return 'unbekannte Art';
  if (!Array.isArray(s.fassungen) || !s.fassungen.length) return 'keine Fassungen';
  for (const f of s.fassungen) {
    if (typeof f.id !== 'string' || typeof f.zeit !== 'string' || !f.daten || typeof f.daten !== 'object') return 'Fassung unvollständig';
  }
  return null;
}

export function pruefePaket(p) {
  if (!p || p.format !== FORMAT_DATEN) return 'Das ist keine Datei des Praxis-Tools.';
  if (p.version > VERSION_DATEN) return 'Die Datei stammt aus einer neueren Fassung des Tools.';
  if (!Array.isArray(p.datensaetze)) return 'Die Datei enthält keine Daten.';
  for (const s of p.datensaetze) {
    const f = pruefeDatensatz(s);
    if (f) return 'Ein Eintrag ist beschädigt (' + f + ').';
  }
  return null;
}

export const paket = (datensaetze, zeit = jetzt()) => ({ format: FORMAT_DATEN, version: VERSION_DATEN, erstellt: zeit, datensaetze: kopie(datensaetze) });

// ---------- Zusammenführen ----------
// Vereinigt zwei Bestände. Einträge, die es nur auf einer Seite gibt, kommen dazu.
// Gibt es einen Eintrag auf beiden Seiten, gilt die jüngere Fassung.
// Dieselbe Cal.com-Buchung wird danach zu einem Termin vereint.

export function zusammenfuehren(bestand, neu) {
  const map = new Map(bestand.map(s => [s.id, kopie(s)]));
  const bericht = { neu: 0, aktualisiert: 0, gleich: 0 };
  for (const s of neu) {
    const alt = map.get(s.id);
    if (!alt) {
      map.set(s.id, kopie(s));
      bericht.neu++;
      continue;
    }
    if (alt.art !== s.art) throw new Error('Gleiche ID mit verschiedener Art: ' + s.id);
    if (fassungVergleich(juengste(s), juengste(alt)) > 0) {
      map.set(s.id, { ...kopie(s), angelegt: angelegtAm(alt) < angelegtAm(s) ? angelegtAm(alt) : angelegtAm(s), fassungen: [kopie(juengste(s))] });
      bericht.aktualisiert++;
    } else bericht.gleich++;
  }
  for (const s of doppelteTermineVereinen([...map.values()])) map.set(s.id, s);
  return { datensaetze: [...map.values()], bericht };
}

// Holen zwei Geräte dieselbe Buchung aus Cal.com, legt jedes einen Termin mit eigener ID an.
// Gleich ist, was dieselbe Buchungsnummer (calUid) hat. Es bleibt der Termin mit der kleinsten ID, damit
// jedes Gerät denselben behält. Sein Inhalt ist die jüngste Fassung, ergänzt um das, was nur an einem
// anderen steht. Die anderen werden Löschvermerke mit ersetztDurch, ohne Buchungsnummer.
// Ist die jüngste Fassung ein Löschvermerk, gilt die Buchung überall als gelöscht.
// Neue Fassungen sind nur eine Millisekunde jünger als ihre Vorlage, damit spätere Änderungen auf
// einem anderen Gerät weiter gewinnen. Gibt nur die zu speichernden Datensätze zurück.
export function doppelteTermineVereinen(datensaetze) {
  const gruppen = new Map();
  for (const s of datensaetze) {
    const uid = s.art === 'termin' && aktuell(s).calUid;
    if (uid) gruppen.set(uid, [...(gruppen.get(uid) || []), s]);
  }
  const personen = new Set(gueltig(datensaetze, 'person').map(s => s.id));
  const danach = zeit => new Date(Date.parse(zeit) + 1).toISOString();
  const aenderungen = [];
  for (const gruppe of gruppen.values()) {
    const lebend = gruppe.filter(s => !istGeloescht(s));
    if (gruppe.length < 2 || !lebend.length) continue;
    const nachZeit = [...gruppe].sort((a, b) => fassungVergleich(juengste(b), juengste(a)));
    if (istGeloescht(nachZeit[0])) {
      for (const s of lebend) aenderungen.push(loeschvermerk(s, aktuell(nachZeit[0]).personId, danach(geaendertAm(nachZeit[0]))));
      continue;
    }
    if (lebend.length < 2) continue;
    const [erster, ...weitere] = nachZeit.filter(s => !istGeloescht(s));
    const daten = weitere.reduce((t, s) => terminErgaenzen(t, aktuell(s), personen), aktuell(erster));
    const bleibt = lebend.reduce((a, b) => (b.id < a.id ? b : a));
    const n = stabil(daten) === stabil(aktuell(bleibt)) ? kopie(bleibt) : neueFassung(bleibt, daten, danach(geaendertAm(erster)));
    n.angelegt = lebend.map(angelegtAm).sort()[0];
    aenderungen.push(n);
    for (const s of lebend) if (s !== bleibt) aenderungen.push(neueFassung(s, { geloescht: true, ersetztDurch: bleibt.id }, danach(geaendertAm(s))));
  }
  return aenderungen;
}

// Ergänzt einen Termin um das, was nur am älteren Doppel steht: Akte, Notiz, Verschiebungen,
// verschickte SMS, im Tool geänderte Felder und die Absage im Tool.
function terminErgaenzen(t, alt, personen) {
  const n = { ...t };
  if (!n.personId && !n.zuordnungHaendisch && personen.has(alt.personId)) {
    n.personId = alt.personId;
    n.zuordnungHaendisch = Boolean(alt.zuordnungHaendisch);
  }
  const notizen = [n.toolNotiz, alt.toolNotiz].filter(Boolean);
  if (notizen.length) n.toolNotiz = notizen[1] && !notizen[0].includes(notizen[1]) ? notizen.join('\n') : notizen[0];
  if (alt.verschiebungen?.length) {
    const da = new Set((n.verschiebungen || []).map(stabil));
    n.verschiebungen = [...(n.verschiebungen || []), ...alt.verschiebungen.filter(v => !da.has(stabil(v)))];
  }
  for (const k of ['bestaetigung', 'erinnerung']) {
    const x = alt.sms?.[k];
    if (x && !(n.sms?.[k]?.am >= x.am)) n.sms = { ...(n.sms || {}), [k]: x };
  }
  const eigen = (alt.toolEigen || []).filter(k => !(n.toolEigen || []).includes(k));
  if (eigen.length) {
    for (const k of eigen) n[k] = alt[k];
    n.toolEigen = [...(n.toolEigen || []), ...eigen];
  }
  if (alt.imToolAbgesagt && !n.imToolAbgesagt) { n.imToolAbgesagt = true; n.storniert = true; }
  return kopie(n);
}

// Gleiche Inhalte ergeben die gleiche Zeichenfolge, unabhängig von der Reihenfolge.
export function fingerabdruck(datensaetze) {
  const sortiert = [...datensaetze]
    .map(s => ({ ...s, fassungen: [...s.fassungen].sort(fassungVergleich) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return stabil(sortiert);
}

function stabil(x) {
  if (Array.isArray(x)) return '[' + x.map(stabil).join(',') + ']';
  if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + stabil(x[k])).join(',') + '}';
  return JSON.stringify(x);
}

// ---------- Löschen ----------
// Ein gelöschter Eintrag bleibt als Löschvermerk: eine jüngere Fassung ohne Inhalt, nur mit der Akte,
// zu der er gehörte (und bei Cal.com-Terminen der Buchungsnummer). So kommt er beim Zusammenführen
// mit einer älteren Sicherung nicht zurück. Zurückgeholt wird nur auf ausdrücklichen Wunsch.

export const istGeloescht = satz => aktuell(satz).geloescht === true;
export const ohneGeloeschte = datensaetze => datensaetze.filter(s => !istGeloescht(s));

export function loeschvermerk(satz, personId, zeit = jetzt()) {
  const a = aktuell(satz);
  return neueFassung(satz, { geloescht: true, personId, ...(a.calUid ? { calUid: a.calUid } : {}) }, zeit);
}

const plusJahre = (iso, n) => `${Number(iso.slice(0, 4)) + n}${iso.slice(4, 10)}`;

// Bis wann eine Akte aufzuheben ist: zehn Jahre ab der letzten Heilmassage (Behandlung auf Verordnung),
// sieben Jahre ab Ende des Jahres der letzten ausgestellten Rechnung. Das spätere Datum zählt.
// bis ist null, wenn nichts davon vorkommt.
export function aufbewahrenBis(datensaetze, personId) {
  const hm = gueltig(datensaetze, 'behandlung').map(aktuell)
    .filter(b => b.personId === personId && gewerbeVon(b) === 'heilmassage' && b.datum)
    .map(b => b.datum.slice(0, 10)).sort().pop() || null;
  const rj = datensaetze.filter(s => s.art === 'rechnung' && !istGeloescht(s)).map(aktuell)
    .filter(r => r.personId === personId && r.status === 'ausgestellt')
    .map(r => Number(String(r.ausgestelltAm || r.inhalt?.datum || '').slice(0, 4))).filter(Boolean)
    .reduce((m, j) => Math.max(m, j), 0) || null;
  const heilmassage = hm ? { datum: hm, bis: plusJahre(hm, 10) } : null;
  const rechnung = rj ? { jahr: rj, bis: `${rj + 7}-12-31` } : null;
  const bis = [heilmassage?.bis, rechnung?.bis].filter(Boolean).sort().pop() || null;
  return { bis, heilmassage, rechnung };
}

// Was beim Löschen einer Akte geschieht. Gelöscht werden Stammdaten, Erstanamnese, Verordnungen,
// Behandlungen (auch stornierte), Termine bis heute und Rechnungsentwürfe. Ausgestellte Rechnungen
// bleiben (Aufbewahrung), kommende Termine bleiben ohne Akte.
// Gibt die zu speichernden Datensätze und eine Übersicht zurück.
export function akteLoeschen(datensaetze, personId, heute, zeit = jetzt()) {
  const saetze = [];
  const anzahl = { verordnung: 0, behandlung: 0, anamnese: 0, termin: 0, rechnungsentwurf: 0, rechnungBleibt: 0, terminBleibt: 0 };
  for (const s of datensaetze) {
    if (istGeloescht(s)) continue;
    const a = aktuell(s);
    if (s.id === personId && s.art === 'person') { saetze.push(loeschvermerk(s, personId, zeit)); continue; }
    if (a.personId !== personId) continue;
    if (s.art === 'rechnung') {
      if (a.status === 'ausgestellt') { anzahl.rechnungBleibt++; continue; }
      anzahl.rechnungsentwurf++;
    } else if (s.art === 'termin' && String(a.datum || '') > heute) {
      if (!a.storniert) anzahl.terminBleibt++;
      saetze.push(neueFassung(s, { ...a, personId: null, zuordnungHaendisch: true }, zeit));
      continue;
    } else if (s.art in anzahl) anzahl[s.art]++;
    saetze.push(loeschvermerk(s, personId, zeit));
  }
  return { saetze, anzahl };
}

// Akten, die hier gelöscht sind und in einer Sicherung noch Inhalt haben. Je Akte der Name aus der
// Sicherung und die Einträge, die sich zurückholen lassen.
export function geloeschteInSicherung(bestand, sicherung) {
  const hier = new Map(bestand.map(s => [s.id, s]));
  const akten = new Map();
  for (const s of sicherung) {
    const h = hier.get(s.id);
    if (!h || !istGeloescht(h) || aktuell(h).ersetztDurch || istGeloescht(s)) continue;
    const pid = aktuell(h).personId || null;
    if (!akten.has(pid)) akten.set(pid, { personId: pid, name: '', ids: [] });
    akten.get(pid).ids.push(s.id);
    if (s.art === 'person') { const p = aktuell(s); akten.get(pid).name = `${p.vorname || ''} ${p.nachname || ''}`.trim(); }
  }
  return [...akten.values()];
}

// Holt Einträge aus einer Sicherung zurück: Ihr Inhalt wird zur jüngsten Fassung.
export function zurueckholen(sicherung, ids, zeit = jetzt()) {
  const n = new Set(ids);
  return sicherung.filter(s => n.has(s.id)).map(s => neueFassung(s, aktuell(s), zeit));
}

// ---------- Testpersonen ----------
// Akten mit dem Häkchen „Testperson“ zählen in keiner Geld-Auswertung, ihre Belege haben eigene Nummern.

export const testpersonen = datensaetze => new Set(datensaetze.filter(s => s.art === 'person' && !istGeloescht(s) && aktuell(s).test === true).map(s => s.id));

// ---------- Fachliche Auswertungen ----------

export const gueltig = (datensaetze, art) => datensaetze.filter(s => s.art === art && !aktuell(s).storniert && !aktuell(s).geloescht);

export function behandlungenZu(datensaetze, verordnungId) {
  return gueltig(datensaetze, 'behandlung').filter(s => aktuell(s).verordnungId === verordnungId);
}

// Gesamtzahl einer Serie: die größte Anzahl unter den verordneten Leistungen.
export function serienLaenge(verordnung) {
  const l = verordnung.leistungen || [];
  return l.reduce((m, x) => Math.max(m, Math.floor(Number(x.anzahl) || 0)), 0);
}

// Zähler einer Verordnung. naechsteIstLetzte: die kommende Behandlung schließt die Serie ab.
export function zaehler(datensaetze, verordnungSatz) {
  const gesamt = serienLaenge(aktuell(verordnungSatz));
  const gemacht = behandlungenZu(datensaetze, verordnungSatz.id).length;
  return {
    gemacht,
    gesamt,
    offen: Math.max(0, gesamt - gemacht),
    naechsteIstLetzte: gesamt > 0 && gemacht === gesamt - 1,
    fertig: gesamt > 0 && gemacht >= gesamt,
    zuViele: gemacht > gesamt,
  };
}

// Die Verordnung, auf die eine neue Behandlung gebucht wird: die älteste nicht fertige.
export function laufendeVerordnung(datensaetze, personId) {
  const vs = gueltig(datensaetze, 'verordnung')
    .filter(s => aktuell(s).personId === personId)
    .sort((a, b) => (aktuell(a).datum < aktuell(b).datum ? -1 : 1));
  return vs.find(v => !zaehler(datensaetze, v).fertig) || null;
}

// Gewerbe einer Behandlung: mit Verordnung Heilmassage, sonst gewerbliche Massage.
export const GEWERBE = { heilmassage: 'Heilmassage', gewerblich: 'gewerblich' };
export const gewerbeVon = b => (b.verordnungId ? 'heilmassage' : 'gewerblich');

// Welche Gewerbe in einer Akte vorkommen. Eine Verordnung allein zählt schon als Heilmassage.
export function gewerbeDerPerson(datensaetze, personId) {
  const bs = gueltig(datensaetze, 'behandlung').filter(s => aktuell(s).personId === personId).map(aktuell);
  return {
    heilmassage: bs.some(b => gewerbeVon(b) === 'heilmassage') || gueltig(datensaetze, 'verordnung').some(s => aktuell(s).personId === personId),
    gewerblich: bs.some(b => gewerbeVon(b) === 'gewerblich'),
  };
}

export function verordnungsText(v) {
  return (v.leistungen || []).filter(l => l.wortlaut).map(l => `${l.anzahl} × ${l.wortlaut}`).join(', ');
}

// Leistungen, die bei einer Behandlung laut Verordnung erbracht werden (genau im Wortlaut).
export const leistungenLautVerordnung = v => (v.leistungen || []).map(l => String(l.wortlaut || '').trim()).filter(Boolean);

// Minutenangabe in einem Wortlaut: Zahl, dann Einheit.
export const MINUTEN = /(\d+)(\s*(?:Minuten|Min\b\.?|min\b\.?|['′’]))/i;
export const mitMinuten = (wortlaut, min) => wortlaut.replace(MINUTEN, (_, __, einheit) => `${min}${einheit}`);

// Leistungen einer Behandlung: auf Verordnung immer aus der aktuellen Verordnung, sonst die gespeicherte Leistung
// mit der Dauer der Behandlung.
export function leistungenDerBehandlung(datensaetze, b) {
  const v = b.verordnungId ? datensaetze.find(s => s.id === b.verordnungId) : null;
  if (v) return leistungenLautVerordnung(aktuell(v));
  const dauer = Number(b.dauer);
  return (b.leistungen || []).map(w => (dauer > 0 ? mitMinuten(String(w), dauer) : w));
}

// Felder der Erstanamnese: Abschnitt, dann [Schlüssel, Beschriftung].
export const ANAMNESE_FELDER = [
  ['beschwerden', [['wo', 'Wo und wie (stechend, dumpf, ziehend …)'], ['seit', 'Seit wann, Auslöser'], ['verlauf', 'Was verschlimmert, was hilft'], ['ziel', 'Ziel der Behandlung']]],
  ['gesundheit', [['vorerkrankungen', 'Vorerkrankungen, Operationen, Unfälle'], ['medikamente', 'Medikamente'], ['allergien', 'Allergien (auch Öle, Cremes)'], ['alltag', 'Beruf, Sport, Alltag']]],
];

export const LEISTUNGEN_OHNE_VERORDNUNG = ['Massage, 50 Min.', 'Lymphdrainage, 50 Min.'];

// Vorgabepreise je Art der Behandlung, in den Praxis-Daten änderbar und pro Behandlung änderbar.
export const STANDARDPREISE = { heilmassage: 7000, lymphdrainage: 7000, entspannung: 7000, team: 6000 };
export const STANDARDPREIS_CENT = STANDARDPREISE.heilmassage;

// Termintypen, wie sie in Cal.com heißen. Sie geben Vorgaben für neue Akten und Behandlungen:
// Art der Akte, Leistung ohne Verordnung und Preis. Eine offene Verordnung geht immer vor.
export const TERMINTYPEN = [
  { name: 'Heilmassage, 50 Min.', mitVerordnung: true, leistungOhne: 'Massage, 50 Min.', preis: 'heilmassage', preisCent: STANDARDPREISE.heilmassage },
  { name: 'Lymphdrainage, 50 Min.', mitVerordnung: true, leistungOhne: 'Lymphdrainage, 50 Min.', preis: 'lymphdrainage', preisCent: STANDARDPREISE.lymphdrainage },
  { name: 'Entspannungsmassage, 50 Min.', mitVerordnung: false, leistungOhne: 'Massage, 50 Min.', preis: 'entspannung', preisCent: STANDARDPREISE.entspannung },
  { name: "Massage für's Team, 50 Min.", mitVerordnung: false, leistungOhne: 'Massage, 50 Min.', preis: 'team', preisCent: STANDARDPREISE.team },
];

const typSchluessel = t => String(t ?? '').toLowerCase().replace(/[^a-zäöüß]/g, '').replace(/min$/, '');

// Erkennt den Termintyp in einem Text wie „Heilmassage, 50 Min.“ oder „Heilmassage, 50 Min. zwischen …“.
export function terminTyp(text) {
  const k = typSchluessel(text);
  if (!k) return null;
  return TERMINTYPEN.find(t => k.startsWith(typSchluessel(t.name))) || null;
}

// Vorgaben für eine neue Behandlung aus dem Termin der Person an diesem Tag.
// preise: Vorgabepreise aus den Praxis-Daten.
export function behandlungsVorgabe(datensaetze, personId, datum, preise = STANDARDPREISE) {
  const t = gueltig(datensaetze, 'termin').map(aktuell).find(x => x.personId === personId && x.datum === datum);
  const typ = t ? terminTyp(t.leistung) : null;
  return {
    preisCent: typ ? preise[typ.preis] ?? typ.preisCent : preise.heilmassage ?? STANDARDPREIS_CENT,
    leistungOhne: typ ? typ.leistungOhne : LEISTUNGEN_OHNE_VERORDNUNG[0],
  };
}

// ---------- Termine einer Akte zuordnen ----------

export const emailNorm = e => String(e ?? '').trim().toLowerCase();

// Telefonnummern vergleichbar machen: nur Ziffern, +43 und 0043 werden zu 0.
export function telefonNorm(t) {
  let x = String(t ?? '').trim().replace(/^\+/, '00').replace(/\D/g, '');
  if (x.startsWith('0043')) x = '0' + x.slice(4);
  return x.length >= 6 ? x : '';
}

const nameNorm = n => String(n ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

function namensTreffer(p, name) {
  const n = nameNorm(name);
  if (!n) return false;
  return n === nameNorm(`${p.vorname} ${p.nachname}`) || n === nameNorm(`${p.nachname} ${p.vorname}`);
}

function kontaktTreffer(p, t) {
  const e = emailNorm(t.email);
  const tel = telefonNorm(t.telefon);
  return Boolean((e && emailNorm(p.email) === e) || (tel && telefonNorm(p.telefon) === tel));
}

// Sichere Zuordnung: Der Name passt zu genau einer Akte. Passt er zu mehreren, entscheiden
// E-Mail oder Telefon. Passt nur der Kontakt, wird nicht zugeordnet (z. B. bucht jemand
// für eine andere Person); die Akte erscheint dann als Vorschlag.
export function personZuTermin(datensaetze, t) {
  const ps = gueltig(datensaetze, 'person');
  const nachName = ps.filter(s => namensTreffer(aktuell(s), t.name));
  if (nachName.length === 1) return nachName[0].id;
  if (nachName.length > 1) {
    const beides = nachName.filter(s => kontaktTreffer(aktuell(s), t));
    if (beides.length === 1) return beides[0].id;
  }
  return null;
}

// Akten, die über E-Mail, Telefon oder Namen zum Termin passen könnten.
export function vorschlaegeZuTermin(datensaetze, t) {
  return gueltig(datensaetze, 'person').filter(s => kontaktTreffer(aktuell(s), t) || namensTreffer(aktuell(s), t.name)).map(s => s.id);
}

export const KASSEN = ['ÖGK', 'BVAEB', 'SVS', 'KFA', 'andere Kasse'];

// Vorschlagslisten werden aus den vorhandenen Verordnungen gebildet.
export function vorschlaege(datensaetze) {
  const aerztinnen = new Set();
  const wortlaute = new Set();
  for (const s of gueltig(datensaetze, 'verordnung')) {
    const v = aktuell(s);
    if (v.aerztin) aerztinnen.add(v.aerztin.trim());
    for (const l of v.leistungen || []) if (l.wortlaut) wortlaute.add(l.wortlaut.trim());
  }
  const sort = x => [...x].sort((a, b) => a.localeCompare(b, 'de'));
  return { aerztinnen: sort(aerztinnen), wortlaute: sort(wortlaute) };
}

// ---------- Geld ----------
// Beträge werden in Cent als ganze Zahlen gespeichert.

export function euroZuCent(text) {
  const t = String(text ?? '').trim().replace(/\s|€/g, '');
  if (!t) return null;
  if (!/^\d{1,6}([.,]\d{1,2})?$/.test(t)) return null;
  const [e, c = ''] = t.split(/[.,]/);
  return Number(e) * 100 + Number((c + '00').slice(0, 2));
}

export function centZuEuro(cent) {
  if (cent == null) return '';
  const neg = cent < 0;
  const a = Math.abs(cent);
  const e = Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '−' : '') + e + ',' + String(a % 100).padStart(2, '0') + ' €';
}

// ---------- Doku-Text ----------
// Erlaubt nur Fettdruck, Listen und Zeilenumbrüche. Alles andere wird zu Text.

export function bereinigeDoku(html) {
  const erlaubt = { b: 'b', strong: 'b', ul: 'ul', ol: 'ul', li: 'li', br: 'br', div: 'div', p: 'div' };
  let out = '';
  const re = /<\s*(\/?)\s*([a-zA-Z0-9]+)[^>]*>|([^<]+)|(<)/g;
  let m;
  while ((m = re.exec(String(html ?? '')))) {
    if (m[3] !== undefined) out += textSicher(dekodiere(m[3]));
    else if (m[4] !== undefined) out += '&lt;';
    else {
      const tag = erlaubt[m[2].toLowerCase()];
      if (!tag) continue;
      if (tag === 'br') out += '<br>';
      else out += m[1] ? `</${tag}>` : `<${tag}>`;
    }
  }
  return out;
}

const dekodiere = s => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export const textSicher = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const dokuAlsText = html => dekodiere(String(html ?? '').replace(/<br>|<\/div>|<\/li>/g, '\n').replace(/<[^>]+>/g, '')).trim();
