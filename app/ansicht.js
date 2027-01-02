// Oberfläche des Praxis-Tools.

import {
  neuerDatensatz, neueFassung, neueId, aktuell, kopie, jetzt, geaendertAm, angelegtAm, wurdeGeaendert,
  gueltig, zaehler, laufendeVerordnung, verordnungsText, leistungenLautVerordnung, leistungenDerBehandlung,
  LEISTUNGEN_OHNE_VERORDNUNG, KASSEN, vorschlaege,
  euroZuCent, centZuEuro, bereinigeDoku, textSicher as esc, dokuAlsText,
  paket, zusammenfuehren, fingerabdruck, TERMINTYPEN, terminTyp, behandlungsVorgabe, vorschlaegeZuTermin,
  GEWERBE, gewerbeVon, gewerbeDerPerson,
  ohneGeloeschte, aufbewahrenBis, akteLoeschen, geloeschteInSicherung, zurueckholen, doppelteTermineVereinen, ANAMNESE_FELDER,
} from './daten.js';
import { frageZerlegen, fundstellen, akteDurchsuchen, trefferTeile, ausschnitt, datumsMuster, ZEITRAEUME, zeitraumGrenzen, behandeltIm } from './suche.js';
import { alleLaden, schreiben, allesLoeschen, metaLesen, metaSchreiben, dauerhaftAnfordern, entwuerfeLaden, entwurfSchreiben, entwurfLoeschen } from './speicher.js';
import { verschluesseln, entschluesseln, dateiFehler, dateiname, ENDUNG, SicherungsFehler } from './sicherung.js';
import {
  TYPEN, PRAXIS_ID, praxisSatz, praxisDaten, nummerTeile, naechsteNummer, doppelteNummern, ersetztDurch, rechnungenZu, belegNummer,
  faelligeSammelrechnungen, rechnungsInhalt, summeCent, ausstellen, pruefpunkte, ZAHLUNGSARTEN, zahlungArt, offeneUeberweisungen, belegTitel, bezahlt, berichtigungEntwurf, papierHtml, pdfName, zahlungKurz, behandlungsDauer, dauerVorgabe,
  kleinAusgestellt, zuordenbareBehandlungen, zuordnen, hausbesuchVorgabe, hausbesuchKasseCent, HAUSBESUCH_TEXT,
  KASSEN_SPALTEN, KASSEN_TARIFE, tarife, steuerhinweis, praxisAuszug, umsatzGewerblich, grenzeStand, TOLERANZ_PROZENT,
} from './rechnung.js';
import {
  verbindungPruefen, buchungenAbholen, termintypenAbholen, arbeitszeitenAbholen, abgleichen, abholZeitraum, CalFehler,
  buchen as calBuchen, verschieben as calVerschieben, absagen as calAbsagen, termintypId, buchungZuTermin, telefonInternational,
} from './calcom.js';
import {
  WOCHENTAGE, WOCHENTAGE_KURZ, MONATE, plusTage, plusMonate, wochentag, montagVon, minuten, uhrzeit, kalenderwoche, monatsRaster,
  arbeitszeiten, luecken, freiePlaetze, innerhalb, terminDauer, terminSpanne, ueberschneidungen, terminNummern,
  istAbgesagt, verschiebung, terminVerlauf,
} from './kalender.js';
import {
  KATEGORIEN, kategorie, kennzahlName, BEZAHLT, bezahltText, GWG_GRENZE_CENT, ueberGwgGrenze, PAUSCHALE_PROZENT, PAUSCHALE_HOECHST_CENT, GRUNDFREIBETRAG_PROZENT,
  ausgaben, letzteAusgabe, jahre as geldJahre, mieteVorschlag, mieteOffen, monatText, plusMonat, jahresabrechnung, jahresBlaetter,
} from './geld.js';
import { xlsx } from './xlsx.js';
import { namenTeilen } from './vornamen.js';
import { smsListe, smsOffen, ohneBestaetigung, smsText, smsLink, smsTelefon, smsMerken, smsVergessen, vorlageFuer, erinnerungBis, SMS_VORLAGEN, SMS_PLATZHALTER } from './sms.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

// ---------- Zustand ----------

// ALLE: alle Einträge samt Löschvermerken, so wie sie gespeichert und gesichert werden.
// D: was das Tool zeigt und rechnet, ohne Löschvermerke.
let ALLE = [];
let D = [];
const nachId = new Map();
let meta = { letzteSicherung: null, letzteAenderung: null, dauerhaft: null, passwort: null, calSchluessel: null, calArbeitszeiten: null };
let cal = { zeit: null, fehler: null, laeuft: false, typen: new Map() };

function indizieren() {
  D = ohneGeloeschte(ALLE);
  nachId.clear();
  for (const s of D) nachId.set(s.id, s);
}

async function speichern(saetze) {
  await schreiben(saetze);
  for (const s of saetze) {
    const i = ALLE.findIndex(x => x.id === s.id);
    if (i >= 0) ALLE[i] = kopie(s); else ALLE.push(kopie(s));
  }
  indizieren();
  meta.letzteAenderung = jetzt();
  await metaSchreiben('letzteAenderung', meta.letzteAenderung);
  fussZeigen();
}

// ---------- Entwürfe ----------
// Angefangene Eingaben (Behandlung, Stammdaten, Erstanamnese und alle Eingabefenster) werden laufend im Browser abgelegt,
// damit ein Seitenwechsel nichts verliert. Erst „Speichern“ macht daraus einen Eintrag.
// Ein Entwurf entsteht nur, wenn sich die Eingaben vom gespeicherten Stand unterscheiden.

const entwuerfe = new Map();
const ENTWURF_TITEL = { behandlung: 'Behandlung', stamm: 'Stammdaten', anamnese: 'Erstanamnese', neueAkte: 'Neue Akte' };
const entwurfSchluessel = (art, pid, bid) => [art, pid, bid].filter(Boolean).join('/');
let entwurfKette = Promise.resolve();
let entwurfUhr;
// Festhalte-Funktionen der offenen Fenster und Seitenformulare mit Entwurf (siehe entwurfEinrichten).
const aktiveEntwuerfe = new Set();

// Gibt zurück, wann alles Ablegen und Löschen im Speicher angekommen ist. Wer danach die Seite wechselt,
// wartet darauf, damit ein sofortiges Neuladen keinen schon gespeicherten Entwurf zurückbringt.
function entwurfAblegen(schluessel, entwurf) {
  const alt = entwuerfe.get(schluessel);
  if (!entwurf && !alt) return entwurfKette;
  if (entwurf && alt && JSON.stringify(alt.werte) === JSON.stringify(entwurf.werte)) return entwurfKette;
  if (entwurf) entwuerfe.set(schluessel, entwurf); else entwuerfe.delete(schluessel);
  entwurfKette = entwurfKette.then(() => (entwurf ? entwurfSchreiben(entwurf) : entwurfLoeschen(schluessel))).catch(zeigeFehler);
  offenZeigen();
  return entwurfKette;
}

// Liest die offenen Formulare der Seite und legt sie als Entwurf ab (oder entfernt den Entwurf,
// wenn nichts mehr vom gespeicherten Stand abweicht). „ausser“ wird übersprungen.
function entwuerfeFesthalten(ausser = null) {
  clearTimeout(entwurfUhr);
  for (const fest of [...aktiveEntwuerfe]) fest(ausser);
  const ablegen = (k, art, pid, bid, werte, grund) => {
    if (k === ausser) return;
    entwurfAblegen(k, JSON.stringify(werte.vergleich) === JSON.stringify(grund) ? null : { schluessel: k, art, pid, bid: bid || null, werte: werte.roh, zeit: jetzt() });
  };
  if ($('#behForm') && form && !form.fertig) {
    const w = behandlungStand();
    ablegen(entwurfSchluessel('behandlung', form.pid, form.bid), 'behandlung', form.pid, form.bid, { roh: w, vergleich: w }, form.grund);
  }
  const sf = $('#stammForm');
  if (sf && nachId.get(sf.dataset.pid)) {
    const pid = sf.dataset.pid;
    ablegen(entwurfSchluessel('stamm', pid), 'stamm', pid, null, { roh: stammAusForm(sf, true), vergleich: stammAusForm(sf) }, stammGrund(aktuell(nachId.get(pid))));
  }
  const af = $('#anamneseForm');
  if (af && nachId.get(af.dataset.pid)) {
    const pid = af.dataset.pid;
    const alt = anamneseVon(pid);
    ablegen(entwurfSchluessel('anamnese', pid), 'anamnese', pid, null, { roh: anamneseWerte(af, true), vergleich: anamneseWerte(af) }, anamneseGrund(alt ? aktuell(alt) : {}));
  }
}

const entwurfBald = () => { clearTimeout(entwurfUhr); entwurfUhr = setTimeout(() => entwuerfeFesthalten(), 400); };
for (const ev of ['input', 'change', 'click', 'pointerup']) {
  document.addEventListener(ev, e => { if (e.target.closest?.('#behForm, #stammForm, #anamneseForm, form[data-entwurf]')) entwurfBald(); });
}
addEventListener('pagehide', () => entwuerfeFesthalten());
document.addEventListener('visibilitychange', () => { if (document.hidden) entwuerfeFesthalten(); });

// Formularfelder als Liste [Name, Wert] in der Reihenfolge der Seite. Dateien und Passwörter nie.
const entwurfFeld = x => x.name && x.type !== 'file' && x.type !== 'password' && x.type !== 'submit' && x.type !== 'button';
const formWerte = f => [...f.elements].filter(entwurfFeld).map(x => [x.name, x.type === 'checkbox' || x.type === 'radio' ? x.checked : x.value]);

function formSetzen(f, werte) {
  const nachName = new Map();
  for (const [n, w] of werte) { if (!nachName.has(n)) nachName.set(n, []); nachName.get(n).push(w); }
  for (const [n, liste] of nachName) {
    [...f.elements].filter(x => entwurfFeld(x) && x.name === n).forEach((x, i) => {
      if (i >= liste.length) return;
      if (x.type === 'checkbox' || x.type === 'radio') x.checked = !!liste[i]; else x.value = liste[i];
      x.dispatchEvent(new Event('input', { bubbles: true }));
      x.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
}

// Gibt einem Formular (Fenster oder Seite) einen Entwurf. Zuerst wird der Ausgangsstand gemerkt,
// dann ein vorhandener Entwurf eingesetzt. Abgelegt wird nur, was vom Ausgangsstand abweicht.
// daten: was zum Wiederöffnen nötig ist; anzeige(f): Zeilen für die Liste links;
// zustand: { holen, setzen } für Auswahlen, die in keinem Feld stehen;
// vorbereiten(werte): z. B. Zeilen anlegen, bevor die Werte eingesetzt werden.
function entwurfEinrichten(f, { schluessel, art, daten = {}, anzeige, zustand = null, vorbereiten = null, imFenster = true }) {
  const e = entwuerfe.get(schluessel);
  const stand = () => ({ felder: formWerte(f), zustand: zustand ? zustand.holen() : null, foto: f._foto || null });
  const grund = JSON.stringify(stand());
  if (e) {
    const w = e.werte.felder ? e.werte : { felder: Object.entries(e.werte), zustand: null, foto: null };
    vorbereiten?.(w);
    if (zustand && w.zustand) zustand.setzen(w.zustand);
    formSetzen(f, w.felder);
    if (w.foto) { f._foto = w.foto; fotoAnzeigen(f); }
    let kopf = imFenster ? f.querySelector('h2') : f.querySelector('.spread');
    if (kopf && kopf.nextElementSibling?.matches('p.sample')) kopf = kopf.nextElementSibling;
    if (kopf) kopf.insertAdjacentHTML('afterend', entwurfHinweis(e)); else f.insertAdjacentHTML('afterbegin', entwurfHinweis(e));
  }
  let erledigt = false;
  const geaendert = () => JSON.stringify(stand()) !== grund;
  const festhalten = (ausser = null) => {
    if (!f.isConnected) { aktiveEntwuerfe.delete(festhalten); return; }
    if (erledigt || schluessel === ausser) return;
    entwurfAblegen(schluessel, geaendert() ? { schluessel, art, pid: daten.pid || null, bid: null, daten, anzeige: anzeige(f), werte: stand(), zeit: jetzt() } : null);
  };
  const fertig = () => { erledigt = true; aktiveEntwuerfe.delete(festhalten); entwurfAblegen(schluessel, null); };
  f.dataset.entwurf = schluessel;
  f._entwurf = { geaendert, fertig, festhalten };
  aktiveEntwuerfe.add(festhalten);
  if (imFenster) $('#dlg').addEventListener('close', () => { festhalten(); aktiveEntwuerfe.delete(festhalten); }, { once: true });
  return f._entwurf;
}

// Öffnet ein Fenster aus seinem Entwurf wieder.
const FENSTER_OEFFNEN = {
  neueAkte: e => personDialog(e.daten?.vorgabe || e.vorgabe || {}, e.daten?.terminId || e.terminId || null, e.schluessel),
  verordnung: e => (pd(e.daten.pid) ? verordnungDialog(e.daten.pid, e.daten.vid, e.schluessel) : false),
  termin: e => terminDialog(e.daten.datum, e.daten.minute, e.schluessel),
  terminAendern: e => { const s = nachId.get(e.daten.tid); if (!s || !gueltig(D, 'termin').includes(s)) return false; terminAendernDialog(s, e.schluessel); },
  rechnung: e => {
    const alt = e.daten.altId ? nachId.get(e.daten.altId) : null;
    const satz = alt ? rechnungSatz(berichtigungEntwurf(alt.id, aktuell(alt))) : nachId.get(e.daten.rid);
    if (!satz || (!alt && aktuell(satz).status !== 'entwurf')) return false;
    rechnungBearbeitenDialog(satz, !!alt, e.schluessel);
  },
  kleinFrei: e => kleinFreiDialog(e.schluessel),
  tarife: e => tarifeDialog(e.schluessel),
  ausgabe: e => ausgabeDialog(e.daten.id, e.daten.vorgabe || {}, e.schluessel),
};

// Zeigt ein gemerktes Foto im Fotofeld, bis ein anderes gewählt wird.
function fotoAnzeigen(f) {
  const n = f.querySelector('.fotoname');
  if (n && f._foto) n.innerHTML = `<img class="fotomini" src="${f._foto}" alt=""> Foto aus dem angefangenen Eintrag`;
}
// Das gewählte Foto, verkleinert; sonst das aus dem Entwurf.
const gewaehltesBild = async f => (await fotoVerkleinern(gewaehltesFoto(f))) || f._foto || null;

// Doku in eine Form bringen, die sich mit dem Inhalt des Eingabefelds vergleichen lässt.
function dokuNormal(html) {
  const t = document.createElement('div');
  t.innerHTML = bereinigeDoku(html);
  return t.textContent.trim() ? bereinigeDoku(t.innerHTML) : '';
}

function zeitKurz(iso) {
  const d = new Date(iso);
  const uhr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? `heute ${uhr}` : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}., ${uhr}`;
}

// Foto wählen: „Foto aufnehmen“ öffnet direkt die Kamera, „Datei wählen“ die Auswahl.
// Beide Felder liegen in einem .fotowahl, gewählt ist das zuletzt benutzte.
const fotoWahl = () => `<span class="fotowahl"><label class="btn datei kamera"><input name="fotoKamera" type="file" accept="image/*" capture="environment" data-foto>Foto aufnehmen</label><label class="btn datei"><input name="foto" type="file" accept="image/*" data-foto>Datei wählen</label><span class="sample fotoname">Noch keins gewählt</span></span>`;
const gewaehltesFoto = f => (f.fotoKamera && f.fotoKamera.files[0]) || (f.foto && f.foto.files[0]) || null;

const entwurfHinweis = (e, zusatz = '') => `<div class="hint entwurf"><div><b>Noch nicht gespeichert</b><span>Angefangen, zuletzt geändert ${esc(zeitKurz(e.zeit))}. Gilt erst nach dem Speichern.${zusatz}</span></div><button type="button" class="btn sm" data-aktion="entwurfVerwerfen" data-k="${esc(e.schluessel)}">Verwerfen</button></div>`;

function offenZeigen() {
  const anzeige = e => e.anzeige || (e.art === 'neueAkte' ? { titel: name(e.werte), unter: ENTWURF_TITEL.neueAkte } : null);
  const liste = [...entwuerfe.values()].filter(e => anzeige(e) || pd(e.pid)).sort((a, b) => b.zeit.localeCompare(a.zeit));
  const hier = location.hash;
  const links = liste.map(e => {
    const a = anzeige(e);
    if (a) {
      const ziel = e.art === 'praxis' ? 'href="#praxis"' : `href="#" data-fenster="${esc(e.schluessel)}"`;
      return `<a ${ziel} data-offen class="${e.art === 'praxis' && hier === '#praxis' ? 'on' : ''}"><span>${esc(a.titel)}</span><small>${esc(a.unter)}, ${esc(zeitKurz(e.zeit))}</small></a>`;
    }
    const ziel = e.art === 'behandlung' ? `#behandlung/${e.pid}${e.bid ? '/' + e.bid : ''}` : `#akte/${e.pid}/${e.art}`;
    const b = e.bid ? nachId.get(e.bid) : null;
    const was = b ? `Behandlung vom ${datumText(aktuell(b).datum)}` : ENTWURF_TITEL[e.art];
    return `<a href="${ziel}" data-offen class="${hier === ziel ? 'on' : ''}"><span>${esc(name(pd(e.pid)))}</span><small>${esc(was)}, ${esc(zeitKurz(e.zeit))}</small></a>`;
  }).join('');
  const nav = $('#offen'), mobil = $('#offenMobil');
  if (nav) { nav.hidden = !liste.length; nav.innerHTML = liste.length ? `<p>Noch nicht gespeichert</p>${links}` : ''; }
  if (mobil) { mobil.hidden = !liste.length; mobil.innerHTML = links; }
}

// ---------- Hilfen ----------

const pad = n => String(n).padStart(2, '0');
const heuteISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const datumText = iso => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : iso || '');
const zeitText = iso => { const d = new Date(iso); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const seitText = t => (t <= 0 ? 'heute' : t === 1 ? '1 Tag' : `${t} Tagen`);
const tageSeit = iso => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

const personen = () => gueltig(D, 'person');
const pd = id => (nachId.get(id) ? aktuell(nachId.get(id)) : null);
const name = p => [p.vorname, p.nachname].filter(Boolean).join(' ') || 'ohne Namen';
// Kasse für eine neue Akte: leer bei Termintypen ohne Verordnung.
const kasseVorgabe = (leistung, ohneTyp = 'ÖGK') => { const x = terminTyp(leistung); return x ? (x.mitVerordnung ? 'ÖGK' : '') : ohneTyp; };
const verordnungenVon = pid => gueltig(D, 'verordnung').filter(s => aktuell(s).personId === pid).sort((a, b) => (aktuell(b).datum || '').localeCompare(aktuell(a).datum || ''));
const behandlungenVon = (pid, mitStorno = false) => D.filter(s => s.art === 'behandlung' && aktuell(s).personId === pid && (mitStorno || !aktuell(s).storniert))
  .sort((a, b) => (aktuell(b).datum + angelegtAm(b)).localeCompare(aktuell(a).datum + angelegtAm(a)));
const anamneseVon = pid => D.find(s => s.art === 'anamnese' && aktuell(s).personId === pid) || null;

// Farbe, Name, Kurzname für schmale Ansichten
const FARBEN = [['rot', 'Schmerz', 'Schmerz'], ['blau', 'Schwellung', 'Schwell.'], ['lila', 'Verspannung', 'Versp.'], ['grau', 'Taubheit', 'Taub'], ['gruen', 'Narbe', 'Narbe']];
const farbWert = c => getComputedStyle(document.documentElement).getPropertyValue('--' + c).trim();
const FIG_H = 233.5;

const GEGENANZEIGEN = ['Thrombose', 'Fieber, akute Infekte', 'Akute Entzündung', 'Schwangerschaft', 'Tumorerkrankung', 'Blutgerinnungshemmer', 'Bluthochdruck', 'Hauterkrankung', 'Offene Wunden', 'Herzerkrankung', 'Osteoporose'];

let toastUhr;
// Die Meldung liegt als Popover in der obersten Ebene, damit sie auch über offenen Fenstern steht.
// Ist ein Fenster offen, steht sie oben, damit sie keine Knöpfe verdeckt.
function toast(text, fehler = false) {
  const t = $('#toast');
  t.textContent = text;
  t.style.background = fehler ? 'var(--bad)' : '';
  t.classList.toggle('oben', $$('dialog').some(d => d.open));
  if (t.showPopover) { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); }
  t.classList.add('on');
  clearTimeout(toastUhr);
  toastUhr = setTimeout(() => t.classList.remove('on'), fehler ? 6000 : 2800);
}

function zaehlerHtml(z) {
  if (!z || !z.gesamt) return '';
  const k = [];
  for (let i = 0; i < Math.max(z.gesamt, z.gemacht); i++) k.push(`<i class="${i < z.gemacht ? 'd' : i === z.gemacht ? 'nx' : ''}"></i>`);
  return `<span class="counter" title="${z.gemacht} von ${z.gesamt} Behandlungen" aria-label="${z.gemacht} von ${z.gesamt} Behandlungen">${k.join('')}</span>`;
}

function figurSvg(striche = [], fig = 'v', label = '') {
  return `<span class="figwrap" role="img" aria-label="${label || (fig === 'v' ? 'vorne' : 'hinten')}"><span class="figimg fig-${fig}"></span><svg viewBox="0 0 120 ${FIG_H}">${strichePolylines(striche.filter(s => s.fig === fig), 0.75)}</svg></span>`;
}
function strichePolylines(striche, deckkraft) {
  return striche.filter(s => !s.radierer).map(s => `<polyline points="${s.pts.map(p => (p[0] * 120).toFixed(1) + ',' + (p[1] * FIG_H).toFixed(1)).join(' ')}" fill="none" stroke="var(--${s.c})" stroke-width="${s.w * 0.4}" stroke-linecap="round" stroke-linejoin="round" opacity="${deckkraft}"/>`).join('');
}
const vorschau = striche => `<div class="thumb">${figurSvg(striche, 'v')}${figurSvg(striche, 'h')}</div>`;

// ---------- Dialog ----------

// „Abbrechen“ ist kein Absende-Knopf, damit Enter in einem Feld immer den Hauptknopf auslöst.
// beiAbbrechen darf mit false das Schließen verhindern.
function dialog(html, beiAbsenden, { beiAbbrechen } = {}) {
  const d = $('#dlg');
  d.className = '';
  d.innerHTML = `<form method="dialog" class="dl">${html}</form>`;
  const f = d.querySelector('form');
  danebenSchliessen(d);
  f.querySelectorAll('button[value=abbrechen]').forEach(b => {
    b.type = 'button';
    b.addEventListener('click', async () => {
      try {
        if (beiAbbrechen && (await beiAbbrechen(f)) === false) return;
        if (f._entwurf) {
          if (f._entwurf.geaendert() && !await frage({ titel: 'Eingaben verwerfen?', text: 'Was du hier eingetragen hast, geht verloren.', ja: 'Verwerfen', gefahr: true })) return;
          f._entwurf.fertig();
        }
        d.close('abbrechen');
      } catch (err) { zeigeFehler(err); }
    });
  });
  f.onsubmit = async e => {
    if (e.submitter && e.submitter.value === 'abbrechen') return;
    e.preventDefault();
    try {
      const ok = await beiAbsenden(f, e.submitter);
      if (ok !== false) { f._entwurf?.fertig(); d.close(); }
    } catch (err) {
      zeigeFehler(err);
    }
  };
  d.showModal();
  return f;
}
const dialogKnoepfe = (ok = 'Speichern') => `<div class="save"><button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">${ok}</button></div>`;

// Ein Klick neben das Fenster schließt es. Gezählt wird nur, wenn Drücken und Loslassen daneben waren,
// damit Markieren von Text im Fenster es nicht schließt.
function danebenSchliessen(d) {
  if (d._daneben) return;
  d._daneben = true;
  const aussen = e => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  let unten = false;
  d.addEventListener('pointerdown', e => { unten = aussen(e); });
  d.addEventListener('click', e => { if (unten && aussen(e)) d.close(); unten = false; });
}

// Nachfrage im Stil des Tools. Liefert true, wenn der Hauptknopf gedrückt wurde.
// gefahr: roter Knopf, „Zurück“ ist vorgewählt. Escape heißt immer „Zurück“.
function frage({ titel, text = '', html = '', ja, nein = 'Zurück', gefahr = false }) {
  let d = $('#frage');
  if (!d) { d = document.createElement('dialog'); d.id = 'frage'; d.className = 'frage'; document.body.append(d); danebenSchliessen(d); }
  d.innerHTML = `<form method="dialog" class="dl"><h2>${esc(titel)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${html}
  <div class="save"><button class="btn" value="nein">${esc(nein)}</button><button class="btn ${gefahr ? 'bad' : 'pri'}" value="ja">${esc(ja)}</button></div></form>`;
  return new Promise(fertig => {
    d.returnValue = '';
    d.addEventListener('close', () => fertig(d.returnValue === 'ja'), { once: true });
    d.showModal();
    d.querySelector(gefahr ? 'button[value=nein]' : 'button[value=ja]').focus();
  });
}

function zeigeFehler(err) {
  console.error(err);
  toast(err && err.message ? err.message : 'Etwas ist schiefgegangen.', true);
}

// ---------- Fuß und Sicherungs-Erinnerung ----------

function sicherungNoetig() {
  if (!D.length) return false;
  if (!meta.letzteSicherung) return true;
  return meta.letzteAenderung && meta.letzteAenderung > meta.letzteSicherung && tageSeit(meta.letzteSicherung) >= 1;
}

function sicherungsStand() {
  return {
    text: meta.letzteSicherung ? `Letzte Sicherung: ${zeitText(meta.letzteSicherung)}` : 'Noch keine Sicherung',
    offen: Boolean(meta.letzteAenderung && (!meta.letzteSicherung || meta.letzteAenderung > meta.letzteSicherung)),
  };
}

function fussZeigen() {
  const { text: t, offen } = sicherungsStand();
  $('#fuss').innerHTML = `<div>${t}</div>${offen ? '<div class="warn">Seither geändert</div>' : ''}<div class="sicher"><button type="button" data-aktion="sichern">Sicherung speichern</button></div>`;
  $('#sicherBadge').hidden = !sicherungNoetig();
  const rOffen = rechnungenOffen();
  $('#rechBadge').hidden = !rOffen;
  $('#rechBadge').textContent = rOffen;
}

// Entwürfe und fällige Sammelrechnungen.
const rechnungenOffen = () => gueltig(D, 'rechnung').filter(s => aktuell(s).status === 'entwurf').length + faelligeSammelrechnungen(D).length;

// ---------- Seiten ----------

const SEITEN = {};

SEITEN.heute = () => {
  const h = heuteISO();
  const termine = gueltig(D, 'termin').filter(s => aktuell(s).datum === h).sort((a, b) => (aktuell(a).uhrzeit || '').localeCompare(aktuell(b).uhrzeit || ''));
  const liste = termine.map(s => {
    const t = aktuell(s);
    const p = t.personId ? pd(t.personId) : null;
    const v = p ? laufendeVerordnung(D, t.personId) : null;
    const z = v ? zaehler(D, v) : null;
    const ziel = p ? `#behandlung/${t.personId}` : '#';
    const vonCal = t.quelle === 'cal.com';
    const unter = [v ? verordnungsText(aktuell(v)) : t.leistung || '', vonCal && t.dauerMin && !String(t.leistung || '').includes(`${t.dauerMin} Min`) ? `${t.dauerMin} Min.` : '', vonCal ? 'Cal.com' : ''].filter(Boolean).join(' · ');
    const anders = p && t.name && name(p).toLowerCase() !== t.name.toLowerCase() ? `<span class="m">gebucht als ${esc(t.name)}</span><br>` : '';
    return `<div class="term"><span class="t">${esc(t.uhrzeit || '')}</span><a href="${ziel}" ${p ? '' : `data-aktion="terminPerson" data-id="${s.id}"`} style="color:inherit;text-decoration:none"><span class="n">${esc(p ? name(p) : t.name || 'ohne Namen')}</span><br>${anders}<span class="m">${esc(unter)}${p ? '' : ' · <b>noch keine Akte</b>'}</span>${t.notiz ? `<br><span class="m notiz">„${esc(t.notiz)}“</span>` : ''}${t.toolNotiz ? `<br><span class="m notiz"><b>Notiz:</b> ${esc(t.toolNotiz)}</span>` : ''}${p && p.notiz ? `<br><span class="m notiz"><b>Zur Person:</b> ${esc(p.notiz)}</span>` : ''}</a><span class="row">${z ? zaehlerHtml(z) : ''}<button class="btn sm" type="button" data-aktion="terminPerson" data-id="${s.id}" title="Akte anlegen oder zuordnen">${p ? 'Zuordnung' : 'Akte …'}</button><button class="btn sm" type="button" data-aktion="terminAbsagen" data-id="${s.id}" title="Termin absagen">Absagen</button></span></div>`;
  }).join('');
  const todo = [];
  if (sicherungNoetig()) todo.push(`<div class="hint bad"><div><b>Sicherung speichern</b><span>${meta.letzteSicherung ? 'Seit der letzten Sicherung hat sich etwas geändert.' : 'Es gibt noch keine Sicherung.'} <a href="#sicherung">Zur Sicherung</a></span></div></div>`);
  for (const s of termine) {
    const t = aktuell(s);
    if (!t.personId) continue;
    const v = laufendeVerordnung(D, t.personId);
    if (v && zaehler(D, v).naechsteIstLetzte) todo.push(`<div class="hint"><div><b>${esc(name(pd(t.personId)))}: letzte Behandlung der Serie</b><span>Danach ist die Sammelrechnung fällig.</span></div></div>`);
    const vd = v && aktuell(v);
    if (vd && vd.kasse === 'SVS' && !vd.bewilligtAm) todo.push(`<div class="hint bad"><div><b>${esc(name(pd(t.personId)))}: SVS-Bewilligung fehlt</b><span>Ohne Bewilligung erstattet die SVS nichts.</span></div></div>`);
  }
  const sms = smsListe(D);
  const smsHinweis = smsZuErledigen(sms);
  if (smsHinweis) todo.unshift(smsHinweis);
  const faellig = faelligeSammelrechnungen(D).length;
  if (faellig) todo.push(`<div class="hint"><div><b>${faellig === 1 ? 'Eine Sammelrechnung ist fällig' : `${faellig} Sammelrechnungen sind fällig`}</b><span><a href="#rechnungen">Zu den Rechnungen</a></span></div></div>`);
  const d = new Date();
  return `<div class="spread"><div><h1>Heute</h1><p class="sub">${d.toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p></div><span class="row"><button class="btn" type="button" data-aktion="termin">+ Termin</button><button class="btn" type="button" data-aktion="neuePerson">+ Neue Akte</button></span></div>
  <div class="grid2"><section><h2 style="margin-top:0">Termine</h2>${calZeile()}<div class="list">${liste || '<p class="leer">Heute sind keine Termine eingetragen.</p>'}</div>${smsAbschnitt(sms)}</section>
  <section><h2 style="margin-top:0">Zu erledigen</h2><div class="list">${todo.join('') || '<p class="leer">Nichts offen.</p>'}</div></section></div>`;
};

// ---------- SMS ----------
// Liste, Text und Merken rechnet sms.js. Am Handy öffnet „SMS“ die SMS-App, am PC kopiert „Kopieren“ den Text.

const tagKurz = iso => `${WOCHENTAGE_KURZ[wochentag(iso)]} ${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;
function terminKurz(t) {
  const h = heuteISO();
  if (t.datum === h) return `heute ${t.uhrzeit || ''}`;
  if (t.datum < plusTage(h, 7)) return `${WOCHENTAGE_KURZ[wochentag(t.datum)]} ${t.uhrzeit || ''}`;
  return `${tagKurz(t.datum)}, ${t.uhrzeit || ''}`;
}
const smsTextVon = e => { const pr = praxisDaten(D); return smsText(pr[vorlageFuer(e.art, e.erledigtWie, e.person)], e.t, e.person, pr); };
const SMS_STATUS = { bestaetigung: 'Bestätigung', neueZeit: 'verschoben', erinnerung: 'Erinnerung' };

// Erledigte Einträge bekommen einen leisen Knopf „Nochmal“ an derselben Stelle.
function smsKnoepfe(e) {
  const nochmal = e.art === 'erledigt';
  const art = nochmal ? (e.erledigtWie === 'erinnert' ? 'erinnerung' : 'bestaetigung') : e.art;
  const daten = `data-id="${e.satz.id}" data-art="${art}"`;
  const kl = `btn sm smsknopf ${nochmal ? '' : 'pri'}`;
  return `<a class="${kl} nurtouch" href="${esc(smsLink(e.telefon, smsTextVon(e)))}" data-aktion="smsSenden" ${daten}>${nochmal ? 'Nochmal' : 'SMS'}</a><button type="button" class="${kl} nurmaus" data-aktion="smsKopieren" ${daten}${nochmal ? ' title="Nochmal kopieren"' : ''}>${nochmal ? 'Nochmal' : 'Kopieren'}</button>`;
}
const smsGleichAbhaken = () => praxisDaten(D).smsGleichAbhaken === true;

function smsAbschnitt(l) {
  const offen = smsOffen(l).length;
  const bis = erinnerungBis(heuteISO());
  const kopf = `<h2 class="smskopf">SMS ${offen ? `<span class="pill warn">${offen} offen</span>` : ''}</h2><p class="sample" style="margin-top:0">Bestätigungen für neue Buchungen, Erinnerungen bis ${WOCHENTAGE[wochentag(bis)]}, ${tagKurz(bis).slice(3)} Die Texte stellst du unter <a href="#praxis">Praxis-Daten</a> ein.</p>`;
  if (!l.length) return kopf + '<p class="leer">Gerade ist keine SMS fällig.</p>';
  const zeilen = l.map(e => {
    const t = e.t;
    const nm = e.person ? name(e.person) : t.name || 'ohne Namen';
    const titel = e.person ? `<a href="#akte/${t.personId}">${esc(nm)}</a>` : esc(nm);
    const typ = typKurz(t);
    const fertig = e.art === 'erledigt';
    let status;
    if (fertig) status = `<span class="leise">✓ ${e.erledigtWie} ${esc(tagKurz(e.erledigtAm).slice(3))}</span>`;
    else if (!e.telefon) status = e.person ? `<a href="#akte/${t.personId}/stamm">kein Telefon</a>` : 'kein Telefon';
    else status = `<span class="${e.art === 'erinnerung' ? '' : 'wa'}">${SMS_STATUS[e.art]}</span>`;
    const knopf = !e.telefon && !fertig ? '' : `<span>${e.telefon ? smsKnoepfe(e) : ''}</span><label class="smshaken"><input type="checkbox" data-aktion="smsHaken" data-id="${e.satz.id}" data-art="${fertig ? 'erinnerung' : e.art}"${fertig ? ' checked' : ''}>verschickt</label>`;
    return `<tr class="${fertig ? 'erledigt' : ''}"><td class="titel">${titel}<span class="nurpc smstyp">${esc(typ)}</span></td><td class="unter nurhandy">${esc(typ)}</td><td data-l="Offen">${status}</td><td class="knopf">${knopf}</td><td class="betrag">${esc(terminKurz(t))}</td></tr>`;
  }).join('');
  return `${kopf}<div class="scroll"><table class="liste smsliste"><thead><tr><th>Name</th><th class="nurhandy"></th><th>Offen</th><th></th><th class="betrag">Termin</th></tr></thead><tbody>${zeilen}</tbody></table></div>`;
}

function smsZuErledigen(l) {
  const o = smsOffen(l);
  if (!o.length) return '';
  const b = o.filter(e => e.art === 'bestaetigung').length, v = o.filter(e => e.art === 'neueZeit').length, er = o.filter(e => e.art === 'erinnerung').length;
  const teile = [b && `${b} ${b === 1 ? 'Bestätigung' : 'Bestätigungen'}`, v && `${v} verschoben`, er && `${er} ${er === 1 ? 'Erinnerung' : 'Erinnerungen'}`].filter(Boolean);
  return `<div class="hint"><div><b>${o.length === 1 ? 'Eine SMS offen' : `${o.length} SMS offen`}</b><span>${teile.join(', ')}</span></div></div>`;
}

// „In der SMS ansprechen mit“ zeigt leer den Vornamen, der gerade im Formular steht.
document.addEventListener('input', e => {
  if (e.target.name !== 'vorname' || !e.target.form) return;
  const a = e.target.form.elements.ansprache;
  if (a) a.placeholder = e.target.value.trim() || 'Vorname';
});

// Eintrag für einen Termin, auch wenn er gerade nicht auf der Liste steht.
function smsEintrag(id, art) {
  const e = smsListe(D).find(x => x.satz.id === id);
  if (e) return { ...e, art };
  const s = nachId.get(id); const t = aktuell(s);
  const person = t.personId ? pd(t.personId) : null;
  return { satz: s, t, person, art, telefon: smsTelefon(t, person) };
}

async function smsMerk(id, art, an = true) {
  const s = nachId.get(id);
  if (!s) return;
  const t = aktuell(s);
  await speichern([neueFassung(s, an ? smsMerken(t, art, heuteISO()) : smsVergessen(t))]);
  zeigen();
}

async function smsKopieren(id, art) {
  const text = smsTextVon(smsEintrag(id, art));
  try { await navigator.clipboard.writeText(text); } catch { throw new Error('Der Text ließ sich nicht kopieren.'); }
  if (!smsGleichAbhaken()) { toast('Text kopiert. Hak die SMS ab, wenn sie verschickt ist.'); return; }
  toast('Text kopiert. Als verschickt abgehakt.');
  await smsMerk(id, art);
}

// Nach dem Eintragen eines Termins: gleich die Bestätigung anbieten.
function smsNachBuchung(id) {
  const e = smsEintrag(id, 'bestaetigung');
  if (!e.telefon) return;
  let d = $('#frage');
  if (!d) { d = document.createElement('dialog'); d.id = 'frage'; d.className = 'frage'; document.body.append(d); danebenSchliessen(d); }
  d.innerHTML = `<form method="dialog" class="dl"><h2>Bestätigung per SMS?</h2><p class="smsvorschau">${esc(smsTextVon(e))}</p>
  <div class="save"><button class="btn" value="nein">Später</button><span class="row">${smsKnoepfe(e)}</span></div></form>`;
  d.querySelectorAll('[data-aktion]').forEach(x => x.addEventListener('click', () => setTimeout(() => d.close(), 0)));
  d.showModal();
}

function calZeile() {
  if (!meta.calSchluessel) return '<p class="sample" style="margin-top:0">Cal.com ist nicht verbunden. Den Schlüssel trägst du auf der Seite <a href="#sicherung">Sicherung</a> ein.</p>';
  const stand = cal.laeuft ? 'Hole Termine aus Cal.com …' : cal.zeit ? `Cal.com abgeholt um ${zeitText(cal.zeit).slice(-5)} Uhr` : 'Cal.com noch nicht abgeholt';
  return `<div class="row" style="margin-bottom:8px"><span class="sample">${stand}</span><button class="btn sm" type="button" data-aktion="calAbholen"${cal.laeuft ? ' disabled' : ''}>Aktualisieren</button></div>${cal.fehler ? `<p class="fehler" style="margin-top:0">${esc(cal.fehler)}</p>` : ''}`;
}

// Holt die Termine aus Cal.com (vier Wochen zurück und alles Kommende, mit alles=true ohne Grenze)
// und die Arbeitszeiten. Neue oder geänderte Termine werden gespeichert.
async function calAbholen(meldung = false, alles = false) {
  if (!meta.calSchluessel || cal.laeuft) return;
  cal.laeuft = true;
  if (['heute', 'kalender'].includes(route().seite) && !$('#dlg').open) zeigen();
  try {
    const { von, bis } = alles ? { von: null, bis: null } : abholZeitraum();
    const [buchungen, typen, zeiten] = await Promise.all([
      buchungenAbholen(meta.calSchluessel, von, bis), termintypenAbholen(meta.calSchluessel),
      arbeitszeitenAbholen(meta.calSchluessel).catch(err => { console.error(err); return undefined; }),
    ]);
    if (zeiten !== undefined) { meta.calArbeitszeiten = zeiten; await metaSchreiben('calArbeitszeiten', zeiten); }
    if (typen.size) cal.typen = typen;
    const { aenderungen, bericht } = abgleichen(ALLE, buchungen, typen);
    if (aenderungen.length) await speichern(aenderungen);
    cal.zeit = jetzt(); cal.fehler = null;
    if (meldung || aenderungen.length) toast(aenderungen.length ? `Cal.com: ${bericht.neu} neu, ${bericht.geaendert} geändert, ${bericht.abgesagt} abgesagt.` : `Cal.com: nichts Neues${alles ? ` (${buchungen.length} Buchungen geprüft)` : ''}.`);
  } catch (err) {
    cal.fehler = err instanceof CalFehler ? err.message : 'Die Termine aus Cal.com ließen sich nicht übernehmen.';
    if (!(err instanceof CalFehler)) console.error(err);
    if (meldung) toast(cal.fehler, true);
  } finally {
    cal.laeuft = false;
    if (['heute', 'kalender', 'sicherung'].includes(route().seite) && !$('#dlg').open) zeigen();
  }
}

// ----- Buchen in Cal.com -----

const zeitzone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Vienna';
const startAus = (iso, m) => { const [y, mo, d] = iso.split('-').map(Number); return new Date(y, mo - 1, d, Math.floor(m / 60), m % 60); };

async function typIdFuer(typName) {
  if (!cal.typen.size) cal.typen = await termintypenAbholen(meta.calSchluessel);
  const id = termintypId(cal.typen, typName, titel => terminTyp(titel)?.name);
  if (id == null) throw new CalFehler(`In Cal.com gibt es keinen Termintyp „${typName}“.`);
  return id;
}

// Termin aus einer Buchung, die das Tool selbst in Cal.com angelegt oder verschoben hat.
const terminAusBuchung = (b, extra) => ({ ...buchungZuTermin(b, cal.typen), quelle: 'cal.com', zuordnungHaendisch: true, imToolAbgesagt: false, storniert: false, calAbgesagt: false, ...extra });

// Bucht einen Termin in Cal.com und gibt den neuen Termin-Datensatz zurück (noch nicht gespeichert).
async function inCalBuchen({ datum, m, typName, personId = null, name: nm, telefon = '', email = '', toolNotiz = '' }) {
  if (!meta.calSchluessel) throw new CalFehler('Cal.com ist nicht verbunden.');
  const eventTypeId = await typIdFuer(typName);
  const b = await calBuchen(meta.calSchluessel, { eventTypeId, start: startAus(datum, m), name: nm, email, telefon, zeitzone: zeitzone() });
  return neuerDatensatz('termin', terminAusBuchung(b, { personId, leistung: typName, toolNotiz, ...(personId ? {} : { name: nm, telefon, email }) }));
}

// ----- Kalender -----

const kal = { sicht: 'woche', datum: null, sel: null, verschieben: null, plan: null };
const schmal = () => matchMedia('(max-width: 760px)').matches;
const TYP_KLASSE = { heilmassage: 'hm', lymphdrainage: 'ld', entspannung: 'em', team: 'team' };
const typKlasse = t => { const x = terminTyp(t.leistung); return x ? TYP_KLASSE[x.preis] : 'hand'; };
const UMSCHLAG = '<svg viewBox="0 0 17 13" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="1" y="1" width="15" height="11" rx="2"/><path d="M1.5 2l7 5.5 7-5.5"/></svg>';
const SMS_ZEICHEN_TEXT = 'Bestätigung oder neue Zeit noch nicht per SMS geschickt';
const typKurz = t => { const x = terminTyp(t.leistung); return x ? x.name.replace(/, \d+ Min\.$/, '') : t.leistung || (t.quelle === 'cal.com' ? 'Cal.com' : 'nur im Tool'); };
const terminName = t => (t.personId && pd(t.personId) ? name(pd(t.personId)) : t.name || 'ohne Namen');
const istCal = t => t.quelle === 'cal.com';
const kalTermine = iso => D.filter(s => s.art === 'termin' && aktuell(s).datum === iso && !aktuell(s).calVerschobenAuf)
  .sort((a, b) => (aktuell(a).uhrzeit || '').localeCompare(aktuell(b).uhrzeit || ''));
const kalZeiten = iso => arbeitszeiten(meta.calArbeitszeiten, iso);
const abgesagteTermine = () => D.filter(s => s.art === 'termin' && istAbgesagt(aktuell(s)));
const datumKurz = iso => `${WOCHENTAGE_KURZ[wochentag(iso)]} ${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.`;

function kalTitel() {
  const d = kal.datum;
  if (kal.sicht === 'tag') return `${WOCHENTAGE[wochentag(d)]}, ${Number(d.slice(8, 10))}. ${MONATE[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  if (kal.sicht === 'monat') return `${MONATE[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const m = montagVon(d), so = plusTage(m, 6);
  return `KW ${kalenderwoche(m)} · ${Number(m.slice(8, 10))}. ${MONATE[Number(m.slice(5, 7)) - 1]} bis ${Number(so.slice(8, 10))}. ${MONATE[Number(so.slice(5, 7)) - 1]} ${so.slice(0, 4)}`;
}

SEITEN.kalender = () => {
  if (!kal.datum) kal.datum = heuteISO();
  const n = abgesagteTermine().filter(s => aktuell(s).datum >= plusTage(heuteISO(), -28)).length;
  const verschiebenTipp = kal.verschieben && nachId.get(kal.verschieben) ? (t => `<div class="tipp">Klick auf die neue Zeit für ${esc(terminName(t))} (bisher ${esc(datumKurz(t.datum))} ${esc(t.uhrzeit)}). <button class="btn sm" type="button" data-aktion="kalVerschiebenAb">Abbrechen</button></div>`)(aktuell(nachId.get(kal.verschieben))) : '';
  const ohneZeiten = meta.calSchluessel && !meta.calArbeitszeiten ? '<p class="sample" style="margin:0 0 8px">Deine Arbeitszeiten aus Cal.com sind noch nicht abgeholt.</p>' : '';
  let flaeche;
  if (kal.sicht === 'monat') flaeche = kalMonat();
  else if (kal.sicht === 'tag') flaeche = kalRaster([kal.datum]);
  else flaeche = kalRaster([0, 1, 2, 3, 4, 5, 6].map(i => plusTage(montagVon(kal.datum), i)));
  const seite = (kal.sicht === 'monat' && !kal.plan) || schmal() ? '' : `<aside class="kdet" id="kdet">${kalSeite()}</aside>`;
  const planLeiste = kal.plan && schmal() ? `<div class="hplan"><span>${kal.plan.art === 'folge' ? 'Folgetermin' : 'Serie'}${kal.plan.personId ? ' ' + esc(name(pd(kal.plan.personId))) : ''}: ${kal.plan.items.length} geplant</span><span class="row" style="gap:6px"><button class="btn sm" type="button" data-aktion="planZeigen">${kal.plan.personId ? 'Liste' : 'Person wählen'}</button><button class="btn sm" type="button" data-aktion="planAb">Abbrechen</button></span></div>` : '';
  return `<div class="spread kkopf"><div><h1>Kalender</h1><p class="sub" style="margin:0">${esc(kalTitel())}</p></div>
  <div class="row"><span class="seg">${[['tag', 'Tag'], ['woche', 'Woche'], ['monat', 'Monat']].map(([k, l]) => `<button type="button" data-ksicht="${k}" class="${kal.sicht === k ? 'on' : ''}">${l}</button>`).join('')}</span>
  <span class="row" style="gap:6px"><button class="btn" type="button" data-kschritt="-1" aria-label="zurück">‹</button><button class="btn" type="button" data-kschritt="0">Heute</button><button class="btn" type="button" data-kschritt="1" aria-label="weiter">›</button></span>
  <button class="btn" type="button" data-aktion="kalAbgesagt">Abgesagt (${n})</button>${kal.plan ? '' : '<button class="btn" type="button" data-aktion="planStart" data-art="serie">+ Serie planen</button>'}<button class="btn pri" type="button" data-aktion="termin" data-d="${kal.datum < heuteISO() ? heuteISO() : kal.datum}">+ Termin</button></div></div>
  ${calZeile()}${ohneZeiten}${verschiebenTipp}
  <div class="kal ${seite ? '' : 'voll'}"><div>${flaeche}
  <div class="kleg"><span style="--c:var(--arbeit)">Arbeitszeit laut Cal.com</span><span style="--c:var(--zu)">keine Arbeitszeit</span><span class="hm">Heilmassage</span><span class="ld">Lymphdrainage</span><span class="em">Entspannungsmassage</span><span class="team">Massage für's Team</span><span class="hand">andere, nur im Tool</span><span class="smsleg">${UMSCHLAG}SMS noch nicht geschickt</span>${kal.plan ? '<span class="planf">geplant, noch nicht gebucht</span>' : ''}</div>
  <p class="sample">Klick auf eine freie Stelle legt dort einen Termin an. Zahl im Termin: die wievielte Behandlung der Verordnung es wird. „letzte“: danach ist die Sammelrechnung fällig. Rot: mehr Termine, als die Verordnung hergibt. Ein schmaler gestreifter Rand ist ein abgesagter Termin, die Zeit ist wieder frei. Termine lassen sich mit gedrückter Maustaste verschieben, mit Rückfrage.</p></div>${seite}</div>${planLeiste}`;
};

function kalSeite() {
  if (kal.plan) return planPanel();
  const s = kal.sel && nachId.get(kal.sel);
  return s && s.art === 'termin' && aktuell(s).datum ? kalDetail(s) : kalTagInfo(kal.datum);
}

function kalFahne(t, nr) {
  if (nr && nr.zuViele) return `<span class="fl bad">${nr.nr}/${nr.gesamt}</span>`;
  if (nr && nr.letzte) return '<span class="fl">letzte</span>';
  if (!t.personId) return '<span class="fl">Akte?</span>';
  const v = laufendeVerordnung(D, t.personId);
  if (v && aktuell(v).kasse === 'SVS' && !aktuell(v).bewilligtAm) return '<span class="fl bad">SVS</span>';
  return '';
}

// Stunden, die das Raster zeigt: eine Stunde vor der frühesten Arbeitszeit oder dem frühesten Termin
// bis eine Stunde nach dem spätesten. Sind keine Arbeitszeiten bekannt, mindestens 8 bis 18 Uhr.
function rasterSpanne(tage) {
  let von = Infinity, bis = -Infinity;
  if (tage.every(iso => kalZeiten(iso) === null)) { von = 9 * 60; bis = 17 * 60; }
  for (const iso of tage) {
    for (const [a, b] of kalZeiten(iso) || []) { von = Math.min(von, a); bis = Math.max(bis, b); }
    for (const s of kalTermine(iso)) { const sp = terminSpanne(aktuell(s)); if (sp) { von = Math.min(von, sp[0]); bis = Math.max(bis, sp[1]); } }
    for (const it of planAm(iso)) { von = Math.min(von, it.m); bis = Math.max(bis, it.m + planDauer()); }
  }
  if (von === Infinity) return [8 * 60, 18 * 60];
  return [Math.max(0, Math.floor((von - 60) / 60) * 60), Math.min(24 * 60, Math.ceil((bis + 60) / 60) * 60)];
}

function kalRaster(tage) {
  const klein = schmal() && tage.length > 1;
  const H = schmal() ? (tage.length === 1 ? 52 : 40) : tage.length === 1 ? 60 : 46;
  const nrn = terminNummern(D, heuteISO());
  const ohneSms = ohneBestaetigung(smsListe(D));
  const [von, bis] = rasterSpanne(tage);
  const y = m => (m - von) / 60 * H;
  const h = heuteISO();
  const jetztMin = new Date().getHours() * 60 + new Date().getMinutes();
  let k = `<div class="raster ${klein ? 'klein' : ''}" style="--n:${tage.length};--h:${H}px" data-von="${von}"><div class="rkopf"><div></div>${tage.map(s => `<div class="${s === h ? 'heute' : ''}">${tage.length === 1 ? WOCHENTAGE[wochentag(s)] : WOCHENTAGE_KURZ[wochentag(s)]}<small>${Number(s.slice(8, 10))}.${klein ? '' : Number(s.slice(5, 7)) + '.'}${s === h && !klein ? ' · heute' : ''}</small></div>`).join('')}</div>`;
  k += `<div class="rgrid" style="height:${y(bis)}px"><div class="zeit">`;
  for (let m = von; m < bis; m += 60) k += `<div>${m / 60}${klein ? '' : ':00'}</div>`;
  k += '</div>';
  for (const s of tage) {
    const zeiten = kalZeiten(s);
    const grund = zeiten === null ? '' : zeiten.map(([a, b]) => `<div class="az" style="top:${y(a)}px;height:${y(b) - y(a)}px"></div>`).join('');
    k += `<div class="ktag ${zeiten === null ? 'unbekannt' : ''}" data-ktag="${s}">${grund}<div class="lin"></div>${zeiten && !zeiten.length ? `<div class="zu-text">${klein ? 'frei' : 'keine Arbeitszeit'}</div>` : ''}${s === h && jetztMin >= von && jetztMin < bis ? `<div class="jetzt" style="top:${y(jetztMin)}px"></div>` : ''}`;
    for (const sz of kalTermine(s)) {
      const t = aktuell(sz);
      const sp = terminSpanne(t);
      if (!sp) continue;
      const stil = `top:${y(sp[0])}px;height:${Math.max(18, (sp[1] - sp[0]) / 60 * H - 2)}px`;
      if (t.storniert) { k += `<button type="button" class="ev weg ${typKlasse(t)}" data-tid="${sz.id}" style="${stil}" title="Abgesagt: ${esc(terminName(t))}, ${esc(t.uhrzeit)}" aria-label="Abgesagt: ${esc(terminName(t))}, ${esc(t.uhrzeit)}"></button>`; continue; }
      const nr = nrn.get(sz.id);
      const nm = terminName(t);
      const sms = ohneSms.has(sz.id) ? `<span class="smsz" title="${SMS_ZEICHEN_TEXT}" aria-label="${SMS_ZEICHEN_TEXT}">${klein ? '' : UMSCHLAG}</span>` : '';
      k += `<button type="button" class="ev ${typKlasse(t)} ${t.personId ? '' : 'ohne'} zieh-bar ${kal.sel === sz.id ? 'on' : ''} ${sms ? 'mitsms' : ''}" data-tid="${sz.id}" style="${stil}">${sms}${klein ? '' : kalFahne(t, nr)}<b>${esc(klein ? nm.split(/\s/)[0] : nm)}</b><span class="m"><b>${esc(t.uhrzeit)}</b> ${nr ? `${nr.nr}/${nr.gesamt} · ` : ''}${esc(t.personId ? typKurz(t) : 'keine Akte')}</span></button>`;
    }
    const pn = planAm(s).length ? planNummern() : null;
    for (const it of planAm(s)) {
      const k2 = planKonflikt(it);
      const nr = pn && pn.nr.get(it.id);
      const nm = name(pd(kal.plan.personId));
      const fl = k2 ? '<span class="fl bad">belegt</span>' : kalZeiten(s) && !innerhalb(kalZeiten(s), it.m, it.m + planDauer()) ? '<span class="fl">außerhalb</span>' : '';
      k += `<button type="button" class="ev plan ${k2 ? 'konflikt' : ''}" data-planid="${it.id}" style="top:${y(it.m)}px;height:${planDauer() / 60 * H - 2}px" title="Geplant, noch nicht gebucht">${klein ? '' : fl}<b>${esc(klein ? nm.split(/\s/)[0] : nm)}</b><span class="m"><b>${uhrzeit(it.m)}</b> ${nr ? `${nr}/${pn.gesamt} · ` : ''}geplant</span></button>`;
    }
    k += '</div>';
  }
  return k + '</div></div>';
}

function kalMonat() {
  const tage = monatsRaster(kal.datum);
  const mon = kal.datum.slice(0, 7);
  const h = heuteISO();
  const knapp = schmal();
  const zellen = tage.map(s => {
    const zeiten = kalZeiten(s);
    const ts = kalTermine(s).filter(x => !aktuell(x).storniert);
    const kl = `mt ${zeiten === null || zeiten.length ? 'arbeit' : ''} ${s.slice(0, 7) !== mon ? 'anders' : ''} ${s === h ? 'heute' : ''}`;
    const pa = planAm(s);
    if (knapp) return `<button type="button" class="${kl}" data-mtag="${s}"><b>${Number(s.slice(8, 10))}</b><i>${'•'.repeat(Math.min(ts.length, 5))}${pa.length ? `<span class="plan">${'•'.repeat(pa.length)}</span>` : ''}</i></button>`;
    const zt = zeiten ? zeiten.map(([a, b]) => `${a % 60 ? uhrzeit(a) : a / 60}–${b % 60 ? uhrzeit(b) : b / 60}`).join(', ') : '';
    const belegt = ts.map(x => terminSpanne(aktuell(x))).filter(Boolean);
    const frei = zeiten && s >= h ? freiePlaetze(luecken(zeiten, belegt, praxisDaten(D).terminMin), praxisDaten(D).terminMin) : 0;
    return `<button type="button" class="${kl}" data-mtag="${s}"><span class="nr"><span>${Number(s.slice(8, 10))}</span><small>${esc(zt)}</small></span>${ts.slice(0, 3).map(x => { const t = aktuell(x); return `<span class="me ${typKlasse(t)}">${esc(t.uhrzeit.replace(/^0/, ''))} ${esc(terminName(t))}</span>`; }).join('')}${ts.length > 3 ? `<span class="mehr">+${ts.length - 3} weitere</span>` : ''}${pa.map(it => `<span class="me plan">${uhrzeit(it.m).replace(/^0/, '')} geplant</span>`).join('')}${frei ? `<span class="frei">${frei} frei</span>` : ''}</button>`;
  }).join('');
  return `<div class="monat ${knapp ? 'knapp' : ''}">${WOCHENTAGE_KURZ.map(w => `<div class="wt">${w}</div>`).join('')}${zellen}</div>`;
}

function kalTagInfo(iso) {
  const zeiten = kalZeiten(iso);
  const belegt = kalTermine(iso).filter(x => !aktuell(x).storniert).map(x => terminSpanne(aktuell(x))).filter(Boolean);
  const l = zeiten ? luecken(zeiten, belegt, praxisDaten(D).terminMin) : [];
  return `<h2>${esc(datumKurz(iso))}</h2><p class="zeile">${zeiten === null ? 'Arbeitszeiten aus Cal.com noch nicht abgeholt' : zeiten.length ? 'Arbeitszeit laut Cal.com: ' + zeiten.map(([a, b]) => `${uhrzeit(a)}–${uhrzeit(b)}`).join(', ') : 'Keine Arbeitszeit laut Cal.com'}</p>
  ${zeiten && zeiten.length ? `<h3>Freie Zeiten</h3>${l.length ? l.map(([a, b]) => `<div class="pl"><span>${uhrzeit(a)} bis ${uhrzeit(b)}</span><button class="btn sm" type="button" data-aktion="termin" data-d="${iso}" data-m="${a}">+ Termin</button></div>`).join('') : '<p class="sample">Keine freie Zeit mehr.</p>'}` : ''}
  <p class="sample" style="margin-top:10px">Klick auf einen Termin zeigt seine Vorgeschichte.</p>`;
}

function kalDetail(s) {
  const t = aktuell(s);
  const p = t.personId ? pd(t.personId) : null;
  const sp = terminSpanne(t);
  const h = heuteISO();
  let x = `<h2>${p ? `<a href="#akte/${t.personId}" style="color:inherit">${esc(name(p))}</a>` : esc(t.name || 'ohne Namen')}</h2><p class="zeile">${esc(datumKurz(t.datum))} · ${esc(t.uhrzeit || '')}${sp ? ' bis ' + uhrzeit(sp[1]) : ''} · ${esc(t.leistung || 'ohne Termintyp')} · ${istCal(t) ? 'Cal.com' : 'nur im Tool'}${t.storniert ? ' · <b>abgesagt</b>' : ''}</p>`;
  if (p && t.name && name(p).toLowerCase() !== t.name.toLowerCase()) x += `<p class="sample" style="margin:-6px 0 8px">gebucht als ${esc(t.name)}</p>`;
  if (!p) {
    x += `<div class="hint"><div><b>Noch keine Akte</b><span>${esc([t.telefon, t.email].filter(Boolean).join(' · ') || 'Kein Kontakt angegeben')}</span></div></div>`;
    if (t.notiz) x += `<h3>Notiz aus Cal.com</h3><p class="sample" style="margin:0">„${esc(t.notiz)}“</p>`;
    x += `<div class="knoepfe"><button class="btn sm pri" type="button" data-aktion="terminPerson" data-id="${s.id}">Akte anlegen oder zuordnen</button></div>${t.storniert ? '' : `<div class="knoepfe"><button class="btn sm" type="button" data-aktion="terminAendern" data-id="${s.id}">Ändern</button><button class="btn sm" type="button" data-aktion="kalVerschieben" data-id="${s.id}">Verschieben</button><button class="btn sm" type="button" data-aktion="terminAbsagen" data-id="${s.id}">Absagen</button></div>`}`;
    return x + kalNotizFeld(s);
  }
  x += `<div class="knoepfe" style="margin:0 0 10px"><a class="btn sm pri" href="#akte/${t.personId}">Akte öffnen</a>${t.datum <= h && !t.storniert ? `<a class="btn sm" href="#behandlung/${t.personId}">Behandlung</a>` : `<button class="btn sm" type="button" disabled title="Ab dem Termintag">Behandlung</button>`}<button class="btn sm" type="button" data-aktion="terminPerson" data-id="${s.id}">Zuordnung</button></div>`;
  const nr = terminNummern(D, h).get(s.id);
  const vSatz = nr ? nachId.get(nr.verordnungId) : laufendeVerordnung(D, t.personId);
  if (nr) {
    x += `<div class="row">${zaehlerHtml({ gemacht: nr.nr - 1, gesamt: nr.gesamt })}<span class="sample">Behandlung ${nr.nr} von ${nr.gesamt}</span></div>`;
    if (nr.zuViele) x += `<div class="hint bad" style="margin-top:8px"><div><b>Behandlung ${nr.nr}, die Verordnung hat ${nr.gesamt}</b><span>Absagen, oder eine neue Verordnung eintragen.</span></div></div>`;
    else if (nr.letzte) x += '<div class="hint" style="margin-top:8px"><div><b>Letzte Behandlung der Serie</b><span>Danach ist die Sammelrechnung fällig.</span></div></div>';
  }
  if (vSatz) {
    const v = aktuell(vSatz);
    if (v.kasse === 'SVS' && !v.bewilligtAm) x += '<div class="hint bad" style="margin-top:8px"><div><b>SVS-Bewilligung fehlt</b><span>Ohne Bewilligung erstattet die SVS nichts.</span></div></div>';
    x += `<h3>Verordnung</h3><p class="sample" style="margin:0">${esc([v.kasse, v.aerztin, datumText(v.datum)].filter(Boolean).join(' · '))}<br>${esc(verordnungsText(v))}${v.diagnose ? ' · ' + esc(v.diagnose) : ''}</p>`;
  }
  const an = anamneseVon(t.personId);
  const ga = an ? aktuell(an).gegenanzeigen || [] : [];
  if (ga.length) x += `<h3>Aus der Erstanamnese</h3><p style="margin:0"><span class="pill warn">${esc(ga.join(', '))}</span></p>`;
  x += `<h3>Notiz zur Person</h3>${p.notiz ? `<div class="notizp">${esc(p.notiz)}</div>` : '<p class="sample" style="margin:0">Keine. Lässt sich in den Stammdaten eintragen.</p>'}`;
  const bs = behandlungenVon(t.personId).slice(0, 2);
  if (bs.length) x += `<h3>Letzte Behandlungen</h3>${bs.map(b => `<div class="alt"><div class="zeit">${esc(datumText(aktuell(b).datum))}${aktuell(b).schmerz != null ? ` · Schmerz ${aktuell(b).schmerz}/10` : ''}</div><div class="doc">${bereinigeDoku(aktuell(b).doku) || '<span class="sample">Keine Doku.</span>'}</div></div>`).join('')}`;
  if (t.notiz) x += `<h3>Notiz aus Cal.com</h3><p class="sample" style="margin:0">„${esc(t.notiz)}“</p>`;
  x += kalNotizFeld(s);
  if (t.storniert) x += `<p class="sample" style="margin-top:10px"><b>Abgesagt.</b> Die Zeit ist wieder frei. Der Termin steht in der Übersicht „Abgesagt“.</p>`;
  else x += `<div class="knoepfe"><button class="btn sm" type="button" data-aktion="terminAendern" data-id="${s.id}">Ändern</button><button class="btn sm" type="button" data-aktion="kalVerschieben" data-id="${s.id}">Verschieben</button><button class="btn sm" type="button" data-aktion="terminAbsagen" data-id="${s.id}">Absagen</button></div>
  <div class="knoepfe"><button class="btn sm" type="button" data-aktion="planStart" data-art="folge" data-p="${t.personId}">+ Folgetermin</button><button class="btn sm" type="button" data-aktion="planStart" data-art="serie" data-p="${t.personId}">+ Serie planen</button></div>`;
  return x;
}

const kalNotizFeld = s => `<h3>Notiz für diesen Termin</h3><textarea class="tnotiz" data-tnotiz="${s.id}" rows="3" placeholder="z. B. was du diesmal vorhast">${esc(aktuell(s).toolNotiz || '')}</textarea><p class="sample" style="margin:4px 0 0">Bleibt im Tool. Steht am Termintag auf „Heute“ und oben in der Behandlung, danach bei dieser Behandlung in der Akte.</p>`;

// Termin-Notiz der Person an einem Tag (für Heute, Behandlung und Verlauf).
const terminNotizAm = (pid, iso) => gueltig(D, 'termin').map(aktuell).filter(t => t.personId === pid && t.datum === iso && t.toolNotiz).map(t => t.toolNotiz).join(' · ');

function kalZeigen() {
  if (route().seite !== 'kalender') return;
  const el = $('#inhalt');
  const scroll = scrollY;
  el.innerHTML = SEITEN.kalender();
  scrollTo(0, scroll);
  kalKopfMessen();
}

// Höhe der festen Leisten oben, damit die Wochentagszeile darunter stehen bleibt.
// Am schmalen Bildschirm bleibt nur die Wochentagszeile stehen, die Knopfleiste scrollt mit.
function kalKopfMessen() {
  const k = $('.kkopf');
  if (!k) return;
  const oben = schmal() ? $('nav').getBoundingClientRect().height : 0;
  document.documentElement.style.setProperty('--oben', oben + 'px');
  document.documentElement.style.setProperty('--kkopf', (schmal() ? 0 : k.offsetHeight) + 'px');
}
addEventListener('resize', kalKopfMessen);

function kalDetailZeigen(id) {
  kal.sel = id;
  if (schmal()) {
    const s = nachId.get(id);
    dialog(`${kalDetail(s)}<div class="save"><button class="btn pri" value="abbrechen" formnovalidate>Schließen</button></div>`, () => true);
    return;
  }
  kalZeigen();
}

function kalOrt(tag, clientY) {
  const r = tag.closest('.raster');
  const H = parseFloat(getComputedStyle(r).getPropertyValue('--h'));
  const von = Number(r.dataset.von);
  const m = von + Math.round((clientY - tag.getBoundingClientRect().top) / H * 4) * 15;
  return Math.max(0, Math.min(24 * 60 - 15, m));
}

function kalVerschiebenFragen(s, datum, m) {
  const t = aktuell(s);
  const neu = uhrzeit(m);
  if (t.datum === datum && t.uhrzeit === neu) { kalZeigen(); return; }
  const sp = [m, m + terminDauer(t)];
  const ueber = ueberschneidungen(D, datum, sp[0], sp[1], s.id);
  const zeiten = kalZeiten(datum);
  dialog(`<h2 style="margin-top:0">Termin verschieben?</h2><p>${esc(terminName(t))}<br>von ${esc(datumKurz(t.datum))} ${esc(t.uhrzeit)}<br>auf <b>${esc(datumKurz(datum))} ${neu}</b></p>
  ${ueber.length ? `<div class="hint bad"><div><b>Überschneidet sich</b><span>mit ${ueber.map(x => esc(terminName(aktuell(x))) + ' um ' + esc(aktuell(x).uhrzeit)).join(', ')}</span></div></div>` : ''}
  ${zeiten && !innerhalb(zeiten, sp[0], sp[1]) ? '<div class="hint"><div><b>Außerhalb deiner Arbeitszeit in Cal.com</b><span>Geht trotzdem.</span></div></div>' : ''}
  ${istCal(t) ? '<p class="sample">Der Termin wird auch in Cal.com verschoben. Hat die Person eine E-Mail-Adresse, schickt Cal.com ihr die neue Zeit.</p>' : ''}
  ${dialogKnoepfe('Verschieben')}`, async () => {
    let neuT = { ...t, datum, uhrzeit: neu };
    if (istCal(t)) {
      if (!meta.calSchluessel) { toast('Ohne Cal.com-Schlüssel lässt sich ein Cal.com-Termin nicht verschieben.', true); return false; }
      try {
        const b = await calVerschieben(meta.calSchluessel, t.calUid, startAus(datum, m));
        const c = buchungZuTermin(b, cal.typen);
        neuT = { ...t, calUid: c.calUid, datum: c.datum, uhrzeit: c.uhrzeit, dauerMin: c.dauerMin };
      } catch (err) {
        if (!(err instanceof CalFehler)) throw err;
        toast(err.message, true); return false;
      }
    }
    neuT.verschiebungen = [...(t.verschiebungen || []), verschiebung(t, neuT.datum, neuT.uhrzeit, istCal(t) ? 'cal.com' : 'tool', new Date().toISOString())];
    await speichern([neueFassung(s, neuT)]);
    kal.sel = s.id; kal.datum = neuT.datum;
    toast(istCal(t) ? 'In Cal.com verschoben.' : 'Termin verschoben.');
    kalZeigen();
  });
  $('#dlg').addEventListener('close', () => kalZeigen(), { once: true });
}

// Termin eintragen: in Cal.com buchen oder nur im Tool. Person über die Suche wählen oder neu anlegen.
function terminDialog(datum = heuteISO(), minute = null, schluessel = null) {
  const zustand = { personId: null, neu: false, wo: meta.calSchluessel ? 'cal' : 'tool' };
  const startTyp = TERMINTYPEN[0].name;
  const f = dialog(`<h2 style="margin-top:0">Termin eintragen</h2><div class="form">
  ${meta.calSchluessel ? '<div class="w"><span class="lbl">Wo eintragen</span><span class="seg" id="tWo"><button type="button" data-wo="cal">In Cal.com buchen</button><button type="button" data-wo="tool">nur im Tool</button></span></div>' : ''}
  <label>Datum<input name="datum" type="date" required value="${esc(datum)}"></label><label>Uhrzeit<input name="uhrzeit" type="time" step="300" required value="${minute != null ? uhrzeit(minute) : ''}"></label>
  <label>Termintyp<select name="leistung">${TERMINTYPEN.map(x => `<option ${x.name === startTyp ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="">anderer, ohne Termintyp</option></select></label>
  <label id="tDauer">Dauer<span class="row" style="gap:6px;flex-wrap:nowrap"><input name="dauer" type="number" min="5" max="600" required value="${praxisDaten(D).terminMin}" style="flex:1"> <span id="tDauerText" style="white-space:nowrap">Min.</span></span></label>
  <div class="w" id="tPerson"></div>
  <label class="w">Notiz für diesen Termin<textarea name="toolNotiz" rows="2" placeholder="bleibt im Tool"></textarea></label></div>
  <div id="tWarn"></div>
  <p class="sample" id="tWoText" style="min-height:4.5em"></p>${dialogKnoepfe('Eintragen')}`, async f2 => {
    const fd = new FormData(f2);
    const t = { datum: String(fd.get('datum')), uhrzeit: String(fd.get('uhrzeit')), dauerMin: Number(fd.get('dauer')), leistung: String(fd.get('leistung') || ''), toolNotiz: String(fd.get('toolNotiz') || '').trim(), quelle: 'händisch', personId: null, name: '' };
    const inCal = zustand.wo === 'cal';
    if (inCal && !terminTyp(t.leistung)) { fehlerZeigen('Für Cal.com bitte einen Termintyp wählen.', f2.leistung); return false; }
    if (inCal && !zustand.personId && !zustand.neu) { fehlerZeigen('Bitte eine Person wählen oder „+ Neue Person“.'); return false; }
    if (inCal) {
      const tel = zustand.personId ? pd(zustand.personId).telefon : fd.get('telefon');
      if (!telefonInternational(tel)) {
        const was = String(tel || '').trim() ? 'Diese Telefonnummer versteht Cal.com nicht.' : 'Für Cal.com braucht es eine Telefonnummer.';
        if (zustand.neu) fehlerZeigen(was, f2.telefon);
        else fehlerZeigen(`${was} In den Stammdaten von ${esc(name(pd(zustand.personId)))} fehlt sie. <a href="#akte/${zustand.personId}/stamm">Zu den Stammdaten</a>`);
        return false;
      }
    }
    if (!inCal && (!Number.isInteger(t.dauerMin) || t.dauerMin < 5 || t.dauerMin > 600)) { toast('Die Dauer muss eine ganze Zahl in Minuten sein.', true); return false; }
    const neue = [];
    if (zustand.personId) t.personId = zustand.personId;
    else if (zustand.neu) {
      const p = { vorname: String(fd.get('vorname') || '').trim(), nachname: String(fd.get('nachname') || '').trim(), telefon: String(fd.get('telefon') || '').trim(), email: String(fd.get('email') || '').trim() };
      if (!p.vorname && !p.nachname) { toast('Bitte einen Namen eintragen.', true); return false; }
      if (fd.get('akte') === 'on') {
        const doppelt = personen().find(s => { const x = aktuell(s); return name(x).toLowerCase() === name(p).toLowerCase(); });
        if (doppelt && !await frage({ titel: 'Zweite Akte anlegen?', text: `${name(p)} gibt es schon.`, ja: 'Zweite Akte anlegen' })) return false;
        const stamm = { vorname: p.vorname, nachname: p.nachname, geburtsdatum: '', svnr: '', kasse: kasseVorgabe(t.leistung, ''), telefon: p.telefon, email: p.email, adresse: '', notiz: '' };
        const ps = neuerDatensatz('person', stamm);
        neue.push(ps);
        t.personId = ps.id;
      } else { t.name = name(p); t.telefon = p.telefon; t.email = p.email; }
    } else { toast('Bitte eine Person wählen oder „+ Neue Person“.', true); return false; }
    let ts;
    if (inCal) {
      const k = t.personId ? (pd(t.personId) || aktuell(neue[0])) : t;
      try {
        ts = await inCalBuchen({ datum: t.datum, m: minuten(t.uhrzeit), typName: terminTyp(t.leistung).name, personId: t.personId, name: t.personId ? name(k) : t.name, telefon: k.telefon || '', email: k.email || '', toolNotiz: t.toolNotiz });
      } catch (err) {
        if (!(err instanceof CalFehler)) throw err;
        fehlerZeigen(esc(err.message), /phone|telefon/i.test(err.message) && f2.telefon ? f2.telefon : null);
        return false;
      }
    } else ts = neuerDatensatz('termin', t);
    await speichern([...neue, ts]);
    toast(inCal ? (neue.length ? 'Akte angelegt und in Cal.com gebucht.' : 'In Cal.com gebucht.') : neue.length ? 'Akte angelegt und Termin eingetragen.' : 'Termin eingetragen.');
    kal.sel = ts.id; kal.datum = t.datum;
    zeigen();
    setTimeout(() => smsNachBuchung(ts.id), 0);
  });
  const box = f.querySelector('#tPerson');
  const personZeigen = () => {
    if (zustand.personId) { box.innerHTML = `<span class="lbl">Person</span><div class="gewaehlt"><span>${esc(name(pd(zustand.personId)))}</span><button type="button" class="btn sm" data-tp="andere">ändern</button></div>`; return; }
    if (zustand.neu) {
      box.innerHTML = `<span class="lbl">Neue Person</span><div class="form"><label>Vorname<input name="vorname" value="${esc(zustand.vorname || '')}"></label><label>Nachname<input name="nachname" value="${esc(zustand.nachname || '')}"></label><label>Telefon (Pflicht für Cal.com)<input name="telefon" type="tel"></label><label>E-Mail (freiwillig)<input name="email" type="email"></label>
      <label class="check" style="align-self:end"><input type="checkbox" name="akte" checked> gleich eine Akte anlegen</label></div><button type="button" class="btn sm" data-tp="andere" style="margin-top:6px">doch bestehende Person suchen</button>`;
      return;
    }
    box.innerHTML = `<span class="lbl">Person</span><input class="sucher" id="tSuche" placeholder="Name eintippen …" autocomplete="off"><div class="treffer" id="tTreffer"></div>`;
    trefferZeigen('');
  };
  const trefferZeigen = q => {
    const qq = q.trim().toLowerCase();
    const neu = `<button type="button" class="neu" data-tp="neu">+ Neue Person${q.trim() ? ` „${esc(q.trim())}“` : ''}</button>`;
    const l = qq ? personen().filter(s => name(aktuell(s)).toLowerCase().includes(qq)).sort((a, b) => name(aktuell(a)).localeCompare(name(aktuell(b)), 'de')).slice(0, 6) : [];
    const knoepfe = l.map(s => { const v = laufendeVerordnung(D, s.id); const z = v ? zaehler(D, v) : null; return `<button type="button" data-tp="wahl" data-p="${s.id}">${esc(name(aktuell(s)))}${z ? ` <small>· Verordnung, ${z.offen} offen</small>` : ''}</button>`; }).join('');
    f.querySelector('#tTreffer').innerHTML = qq ? knoepfe + neu : neu;
  };
  const warnZeigen = () => {
    const d = f.datum.value, m = minuten(f.uhrzeit.value), dauer = Number(f.dauer.value) || praxisDaten(D).terminMin;
    if (!d || m == null) { f.querySelector('#tWarn').innerHTML = ''; return; }
    const ueber = ueberschneidungen(D, d, m, m + dauer);
    const zeiten = kalZeiten(d);
    f.querySelector('#tWarn').innerHTML = (ueber.length ? `<div class="hint bad" style="margin-top:12px"><div><b>Überschneidet sich</b><span>mit ${ueber.map(x => esc(terminName(aktuell(x))) + ' um ' + esc(aktuell(x).uhrzeit)).join(', ')}</span></div></div>` : '')
      + (zeiten && !innerhalb(zeiten, m, m + dauer) ? '<div class="hint" style="margin-top:12px"><div><b>Außerhalb deiner Arbeitszeit in Cal.com</b><span>Eintragen geht trotzdem.</span></div></div>' : '');
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-tp]');
    if (!b) return;
    if (b.dataset.tp === 'wahl') { zustand.personId = b.dataset.p; zustand.neu = false; }
    else if (b.dataset.tp === 'neu') { const q = namenTeilen(f.querySelector('#tSuche')?.value); zustand.neu = true; zustand.vorname = q.vorname; zustand.nachname = q.nachname; }
    else { zustand.personId = null; zustand.neu = false; }
    personZeigen();
    (box.querySelector('#tSuche') || box.querySelector('[name=vorname]'))?.focus();
  });
  box.addEventListener('input', e => { if (e.target.id === 'tSuche') trefferZeigen(e.target.value); });
  for (const n of ['datum', 'uhrzeit', 'dauer']) f[n].addEventListener('input', warnZeigen);
  const woZeigen = () => {
    const inCal = zustand.wo === 'cal';
    f.querySelectorAll('[data-wo]').forEach(b => b.classList.toggle('on', b.dataset.wo === zustand.wo));
    f.dauer.disabled = inCal;
    f.querySelector('#tDauerText').textContent = inCal ? 'kommt vom Termintyp' : 'Min.';
    if (fehlerDa) { fehlerDa = false; f.querySelector('#tWoText').classList.remove('fehlertext'); }
    f.querySelector('#tWoText').textContent = inCal ? 'Gebucht wird in Cal.com, die Dauer kommt vom Termintyp. An Cal.com gehen nur Name, Telefon, E-Mail (falls eingetragen), Termintyp und Zeit. Cal.com schickt der Person eine Bestätigung, wenn sie eine E-Mail-Adresse hat.' : 'Der Termin steht nur im Tool. Cal.com erfährt nichts davon, die Zeit bleibt dort frei buchbar.';
    f.querySelector('button[value=ok]').textContent = inCal ? 'In Cal.com buchen' : 'Eintragen';
  };
  f.querySelector('#tWo')?.addEventListener('click', e => { const b = e.target.closest('[data-wo]'); if (b) { zustand.wo = b.dataset.wo; woZeigen(); } });
  // Fehler stehen an der Stelle des Hinweises unter dem Formular, das betroffene Feld wird rot eingerahmt.
  let fehlerDa = false;
  function fehlerZeigen(html, feld = null) {
    const el = f.querySelector('#tWoText');
    el.innerHTML = html;
    el.classList.add('fehlertext');
    fehlerDa = true;
    f.querySelectorAll('.fehlt').forEach(x => x.classList.remove('fehlt'));
    if (feld) { feld.classList.add('fehlt'); feld.focus(); }
  }
  f.addEventListener('input', e => {
    e.target.classList?.remove('fehlt');
    if (fehlerDa) { fehlerDa = false; f.querySelector('#tWoText').classList.remove('fehlertext'); woZeigen(); }
  });
  f.querySelector('#tWoText').addEventListener('click', e => { if (e.target.closest('a')) $('#dlg').close(); });
  woZeigen();
  personZeigen();
  warnZeigen();
  entwurfEinrichten(f, {
    schluessel: schluessel || `termin/${neueId()}`, art: 'termin', daten: { datum, minute },
    anzeige: f => ({ titel: zustand.personId && pd(zustand.personId) ? name(pd(zustand.personId)) : zustand.neu ? name({ vorname: f.vorname?.value.trim(), nachname: f.nachname?.value.trim() }) : 'Termin', unter: `Termin ${datumText(f.datum.value)}${f.uhrzeit.value ? ', ' + f.uhrzeit.value : ''}` }),
    zustand: {
      holen: () => ({ personId: zustand.personId, neu: zustand.neu, wo: zustand.wo, vorname: zustand.vorname || '', nachname: zustand.nachname || '' }),
      setzen: z => { Object.assign(zustand, z); if (zustand.personId && !pd(zustand.personId)) zustand.personId = null; if (!meta.calSchluessel) zustand.wo = 'tool'; woZeigen(); personZeigen(); },
    },
  });
  warnZeigen();
  setTimeout(() => f.querySelector('#tSuche')?.focus(), 0);
}

// Termin ändern: dasselbe Fenster wie „Termin eintragen“, ausgefüllt. Bei Cal.com-Terminen gehen Datum und Uhrzeit
// als Verschiebung an Cal.com; Termintyp, Dauer und Name ändern sich nur im Tool und bleiben beim Abholen (toolEigen).
function terminAendernDialog(s, schluessel = null) {
  const t = aktuell(s);
  const vonCal = istCal(t);
  const zustand = { personId: t.personId && pd(t.personId) ? t.personId : null, suchen: false };
  const typBekannt = TERMINTYPEN.some(x => x.name === t.leistung);
  const typOptionen = TERMINTYPEN.map(x => `<option ${x.name === t.leistung ? 'selected' : ''}>${esc(x.name)}</option>`).join('')
    + (t.leistung && !typBekannt ? `<option selected>${esc(t.leistung)}</option>` : '')
    + `<option value="" ${t.leistung ? '' : 'selected'}>anderer, ohne Termintyp</option>`;
  const f = dialog(`<h2 style="margin-top:0">Termin ändern</h2><div class="form">
  <label>Datum<input name="datum" type="date" required value="${esc(t.datum || '')}"></label><label>Uhrzeit<input name="uhrzeit" type="time" step="300" required value="${esc(t.uhrzeit || '')}"></label>
  <label>Termintyp<select name="leistung">${typOptionen}</select></label>
  <label>Dauer<span class="row" style="gap:6px;flex-wrap:nowrap"><input name="dauer" type="number" min="5" max="600" required value="${terminDauer(t)}" style="flex:1"> <span style="white-space:nowrap">Min.</span></span></label>
  <div class="w" id="tPerson"></div>
  <label class="w">Notiz für diesen Termin<textarea name="toolNotiz" rows="2" placeholder="bleibt im Tool">${esc(t.toolNotiz || '')}</textarea></label></div>
  <div id="tWarn"></div>
  <p class="sample" id="tWoText" style="min-height:4.5em">${vonCal ? 'Datum und Uhrzeit gehen als Verschiebung an Cal.com; hat die Person eine E-Mail-Adresse, schickt Cal.com ihr die neue Zeit. Termintyp, Dauer, Name und Notiz ändern sich nur im Tool und bleiben beim nächsten Abholen.' : 'Der Termin steht nur im Tool.'}</p>${dialogKnoepfe('Speichern')}`, async f2 => {
    const fd = new FormData(f2);
    const neu = { datum: String(fd.get('datum')), uhrzeit: String(fd.get('uhrzeit')), dauerMin: Number(fd.get('dauer')), leistung: String(fd.get('leistung') || ''), toolNotiz: String(fd.get('toolNotiz') || '').trim() };
    if (!Number.isInteger(neu.dauerMin) || neu.dauerMin < 5 || neu.dauerMin > 600) { fehlerZeigen('Die Dauer muss eine ganze Zahl in Minuten sein.', f2.dauer); return false; }
    const personId = zustand.personId;
    const nm = personId ? t.name : String(fd.get('tname') ?? t.name ?? '').trim();
    if (!personId && !nm) { fehlerZeigen('Bitte einen Namen eintragen oder eine Akte wählen.', f2.tname); return false; }
    let x = { ...t, leistung: neu.leistung, dauerMin: neu.dauerMin, toolNotiz: neu.toolNotiz, name: nm };
    if (personId !== (t.personId || null)) { x.personId = personId; x.zuordnungHaendisch = true; }
    const zeitNeu = neu.datum !== t.datum || neu.uhrzeit !== t.uhrzeit;
    if (zeitNeu && vonCal) {
      if (!meta.calSchluessel) { fehlerZeigen('Ohne Cal.com-Schlüssel auf diesem Gerät lässt sich die Zeit eines Cal.com-Termins nicht ändern.', f2.uhrzeit); return false; }
      try {
        const b = await calVerschieben(meta.calSchluessel, t.calUid, startAus(neu.datum, minuten(neu.uhrzeit)));
        const c = buchungZuTermin(b, cal.typen);
        x = { ...x, calUid: c.calUid, datum: c.datum, uhrzeit: c.uhrzeit };
      } catch (err) {
        if (!(err instanceof CalFehler)) throw err;
        fehlerZeigen(esc(err.message)); return false;
      }
    } else if (zeitNeu) x = { ...x, datum: neu.datum, uhrzeit: neu.uhrzeit };
    if (zeitNeu) x.verschiebungen = [...(t.verschiebungen || []), verschiebung(t, x.datum, x.uhrzeit, vonCal ? 'cal.com' : 'tool', new Date().toISOString())];
    if (vonCal) {
      const eigen = new Set(t.toolEigen || []);
      for (const k of ['leistung', 'dauerMin', 'name']) if (x[k] !== t[k]) eigen.add(k);
      if (eigen.size) x.toolEigen = [...eigen].sort();
    }
    if (JSON.stringify(x) === JSON.stringify(t)) { kalZeigen(); return; }
    await speichern([neueFassung(s, x)]);
    kal.sel = s.id; kal.datum = x.datum;
    toast(zeitNeu && vonCal ? 'Gespeichert und in Cal.com verschoben.' : 'Termin gespeichert.');
    zeigen();
  });
  const box = f.querySelector('#tPerson');
  const personZeigen = () => {
    if (zustand.personId) { box.innerHTML = `<span class="lbl">Person</span><div class="gewaehlt"><span>${esc(name(pd(zustand.personId)))}</span><button type="button" class="btn sm" data-tp="andere">ändern</button></div>`; return; }
    if (zustand.suchen) { box.innerHTML = `<span class="lbl">Akte suchen</span><input class="sucher" id="tSuche" placeholder="Name eintippen …" autocomplete="off"><div class="treffer" id="tTreffer"></div>`; trefferZeigen(''); return; }
    box.innerHTML = `<label>Name (ohne Akte)<input name="tname" value="${esc(zustand.name ?? t.name ?? '')}"></label><button type="button" class="btn sm" data-tp="andere" style="margin-top:6px">Akte suchen</button>`;
  };
  const trefferZeigen = q => {
    const qq = q.trim().toLowerCase();
    const ohne = '<button type="button" class="neu" data-tp="ohne">ohne Akte, nur Name</button>';
    const l = qq ? personen().filter(p => name(aktuell(p)).toLowerCase().includes(qq)).sort((a, b) => name(aktuell(a)).localeCompare(name(aktuell(b)), 'de')).slice(0, 6) : [];
    f.querySelector('#tTreffer').innerHTML = l.map(p => `<button type="button" data-tp="wahl" data-p="${p.id}">${esc(name(aktuell(p)))}</button>`).join('') + ohne;
  };
  box.addEventListener('click', e => {
    const b = e.target.closest('[data-tp]');
    if (!b) return;
    if (!zustand.personId && !zustand.suchen && f.tname) zustand.name = f.tname.value;
    if (b.dataset.tp === 'wahl') { zustand.personId = b.dataset.p; zustand.suchen = false; }
    else if (b.dataset.tp === 'ohne') { zustand.personId = null; zustand.suchen = false; }
    else { zustand.personId = null; zustand.suchen = true; }
    personZeigen();
    (box.querySelector('#tSuche') || box.querySelector('[name=tname]'))?.focus();
  });
  box.addEventListener('input', e => { if (e.target.id === 'tSuche') trefferZeigen(e.target.value); });
  const warnZeigen = () => {
    const d = f.datum.value, m = minuten(f.uhrzeit.value), dauer = Number(f.dauer.value) || terminDauer(t);
    if (!d || m == null) { f.querySelector('#tWarn').innerHTML = ''; return; }
    const ueber = ueberschneidungen(D, d, m, m + dauer, s.id);
    const zeiten = kalZeiten(d);
    f.querySelector('#tWarn').innerHTML = (ueber.length ? `<div class="hint bad" style="margin-top:12px"><div><b>Überschneidet sich</b><span>mit ${ueber.map(y => esc(terminName(aktuell(y))) + ' um ' + esc(aktuell(y).uhrzeit)).join(', ')}</span></div></div>` : '')
      + (zeiten && !innerhalb(zeiten, m, m + dauer) ? '<div class="hint" style="margin-top:12px"><div><b>Außerhalb deiner Arbeitszeit in Cal.com</b><span>Geht trotzdem.</span></div></div>' : '');
  };
  for (const n of ['datum', 'uhrzeit', 'dauer']) f[n].addEventListener('input', warnZeigen);
  const hinweis = f.querySelector('#tWoText').innerHTML;
  let fehlerDa = false;
  function fehlerZeigen(html, feld = null) {
    const el = f.querySelector('#tWoText');
    el.innerHTML = html;
    el.classList.add('fehlertext');
    fehlerDa = true;
    f.querySelectorAll('.fehlt').forEach(y => y.classList.remove('fehlt'));
    if (feld) { feld.classList.add('fehlt'); feld.focus(); }
  }
  f.addEventListener('input', e => {
    e.target.classList?.remove('fehlt');
    if (fehlerDa) { fehlerDa = false; const el = f.querySelector('#tWoText'); el.classList.remove('fehlertext'); el.innerHTML = hinweis; }
  });
  personZeigen();
  entwurfEinrichten(f, {
    schluessel: schluessel || `terminAendern/${s.id}`, art: 'terminAendern', daten: { tid: s.id },
    anzeige: () => ({ titel: zustand.personId ? name(pd(zustand.personId)) : terminName(t), unter: `Termin ändern, ${datumText(t.datum)}` }),
    zustand: {
      holen: () => ({ personId: zustand.personId, suchen: zustand.suchen }),
      setzen: z => { Object.assign(zustand, z); if (zustand.personId && !pd(zustand.personId)) zustand.personId = null; personZeigen(); },
    },
  });
  warnZeigen();
}

// ----- Serie planen und Folgetermin -----
// Geplante Termine stehen nur im Kalender, bis sie gebucht werden. Gebucht wird jeder Termin einzeln.

let planNr = 0;
const planDauer = () => praxisDaten(D).terminMin;
const planAm = iso => (kal.plan ? kal.plan.items.filter(x => x.datum === iso) : []);
const planListe = () => (kal.plan ? [...kal.plan.items].sort((a, b) => (a.datum + uhrzeit(a.m)).localeCompare(b.datum + uhrzeit(b.m))) : []);
const typNameVon = k => TERMINTYPEN.find(x => x.preis === k).name;

function planTypVorgabe(pid) {
  const v = pid && laufendeVerordnung(D, pid);
  if (v) return typNameVon(/lymph/i.test(verordnungsText(aktuell(v))) ? 'lymphdrainage' : 'heilmassage');
  const letzter = pid && gueltig(D, 'termin').map(aktuell).filter(t => t.personId === pid && terminTyp(t.leistung)).sort((a, b) => String(b.datum || '').localeCompare(String(a.datum || '')))[0];
  return letzter ? terminTyp(letzter.leistung).name : typNameVon('entspannung');
}

function planStart(art, pid) {
  kal.plan = { art, personId: pid || null, typ: planTypVorgabe(pid), items: [], laeuft: false };
  kal.sel = null; kal.verschieben = null;
  if (!kal.datum || kal.datum < heuteISO()) kal.datum = heuteISO();
  if (kal.sicht === 'monat' && !schmal()) kal.sicht = 'woche';
  if (route().seite !== 'kalender') location.hash = '#kalender'; else kalZeigen();
  if (schmal() && !pid) setTimeout(planDialog, 0);
}

// Was einem geplanten Termin im Weg steht: ein Termin oder ein anderer geplanter.
function planKonflikt(it) {
  const d = planDauer();
  const t = ueberschneidungen(D, it.datum, it.m, it.m + d)[0];
  if (t) return terminName(aktuell(t)) + ' ' + aktuell(t).uhrzeit;
  const p = kal.plan.items.find(x => x !== it && x.datum === it.datum && x.m < it.m + d && x.m + d > it.m);
  return p ? 'geplant ' + uhrzeit(p.m) : '';
}

// Welche Behandlung der laufenden Verordnung die geplanten Termine werden: nach den gemachten
// Behandlungen und den schon gebuchten offenen Terminen.
function planNummern() {
  const pid = kal.plan && kal.plan.personId;
  const v = pid && laufendeVerordnung(D, pid);
  if (!v) return null;
  const z = zaehler(D, v);
  const gebucht = [...terminNummern(D, heuteISO()).values()].filter(x => x.verordnungId === v.id).length;
  const basis = z.gemacht + gebucht;
  return { nr: new Map(planListe().map((it, i) => [it.id, basis + i + 1])), gesamt: z.gesamt, offen: Math.max(0, z.gesamt - basis - kal.plan.items.length) };
}

function planPanel() {
  const P = kal.plan, folge = P.art === 'folge';
  let h = `<h2>${folge ? 'Folgetermin' : 'Serie planen'}</h2>`;
  if (!P.personId) return h + `<p class="sample">Für wen? Am schnellsten geht es aus der Akte oder vom Termin aus, dann ist die Person schon eingetragen.</p><input class="sucher" id="planSuche" placeholder="Name eintippen …" autocomplete="off"><div class="treffer" id="planTreffer"></div><div class="knoepfe"><button class="btn sm" type="button" data-aktion="planAb">Abbrechen</button></div>`;
  const p = pd(P.personId);
  const nn = planNummern();
  const l = planListe();
  const n = l.length;
  h += `<div class="gewaehlt"><span>${esc(name(p))}</span><button class="btn sm" type="button" data-aktion="planPerson">ändern</button></div>`;
  h += `<label class="plantyp">Termintyp${meta.calSchluessel ? ' in Cal.com' : ''}<select id="planTyp">${TERMINTYPEN.map(x => `<option ${x.name === P.typ ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`;
  if (nn) h += `<p class="sample" style="margin:6px 0">Verordnung ${nn.gesamt} ×, <b>noch offen: ${nn.offen}</b> (gemacht und gebucht abgezogen)</p>`;
  h += `<div class="knoepfe" style="margin-top:6px"><button class="btn sm pri" type="button" data-aktion="planBuchen" ${n && !P.laeuft && (!meta.calSchluessel || telefonInternational(p.telefon)) ? '' : 'disabled'}>${P.laeuft ? 'Wird gebucht …' : `${n || ''} ${n === 1 ? 'Termin' : 'Termine'} ${meta.calSchluessel ? 'buchen' : 'eintragen'}`}</button><button class="btn sm" type="button" data-aktion="planAb">Abbrechen</button></div>`;
  h += `<p class="sample" style="margin:8px 0 0">${schmal() ? 'Tippe im Kalender auf eine freie Stelle. Geplante Termine antippen zum Entfernen.' : 'Klick im Kalender auf freie Zeiten, auch in anderen Wochen. <b>Esc</b> nimmt den zuletzt geplanten zurück. Geplante Termine lassen sich mit der Maus ziehen, ein Klick entfernt sie.'}${folge ? ' Ein weiterer Klick ersetzt den Folgetermin.' : ''}</p>`;
  h += '<h3>Geplant</h3>';
  h += n ? l.map(it => {
    const k = planKonflikt(it);
    const z = kalZeiten(it.datum);
    const st = k ? `<span class="ba">belegt: ${esc(k)}</span>` : z && !innerhalb(z, it.m, it.m + planDauer()) ? '<span class="wa">außerhalb deiner Arbeitszeit</span>' : '<span class="ok">frei</span>';
    const nr = nn && nn.nr.get(it.id);
    const zn = nr ? ` · ${nr} von ${nn.gesamt}${nr === nn.gesamt ? ', letzte' : ''}${nr > nn.gesamt ? ' <span class="ba">einer zu viel</span>' : ''}` : '';
    return `<div class="pl plan"><button class="d" type="button" data-spring="${it.datum}" title="Zu diesem Tag springen">${esc(datumKurz(it.datum))} ${uhrzeit(it.m)}</button><button class="btn sm" type="button" data-aktion="planWeg" data-id="${it.id}" title="weglassen" aria-label="weglassen">✕</button><span class="s">${st}${zn}</span></div>`;
  }).join('') : '<p class="sample" style="margin:0">Noch nichts geplant.</p>';
  if (n && !folge) h += `<div class="knoepfe"><button class="btn sm" type="button" data-aktion="planVorschlag">Gleiche Zeit in den Folgewochen</button></div><p class="sample" style="margin:6px 0 0">Ein Klick auf ein Datum springt zu diesem Tag.</p>`;
  if (meta.calSchluessel) {
    const k = [p.telefon, p.email].filter(Boolean).join(' · ');
    h += `<h3>Kontakt für Cal.com</h3><p class="sample" style="margin:0">${telefonInternational(p.telefon) ? esc(k) : `<span class="ba">${p.telefon ? 'Diese Telefonnummer versteht Cal.com nicht.' : 'Kein Telefon in den Stammdaten.'} Für Cal.com ist es Pflicht.</span> <a href="#akte/${P.personId}/stamm">Zu den Stammdaten</a>`}<br>An Cal.com gehen nur Name, Telefon, E-Mail, Termintyp und Zeit. Ändern lässt sich der Kontakt in den Stammdaten.</p>`;
  }
  return h;
}

function planDialog() {
  if (!kal.plan) return;
  dialog(`<div id="planBox">${planPanel()}</div><div class="save"><button class="btn pri" value="abbrechen" formnovalidate>Schließen</button></div>`, () => true);
  const d = $('#dlg');
  d.dataset.plan = '1';
  d.addEventListener('close', () => { delete d.dataset.plan; }, { once: true });
}

function planNeu() {
  kalZeigen();
  const box = $('#planBox');
  if (box && $('#dlg').open && kal.plan) box.innerHTML = planPanel();
}

function planHinzu(datum, m) {
  if (!kal.plan.personId) { toast('Bitte zuerst die Person wählen.', true); if (schmal()) planDialog(); return; }
  const it = { id: ++planNr, datum, m };
  if (kal.plan.art === 'folge') kal.plan.items = [it]; else kal.plan.items.push(it);
  planNeu();
  if (schmal()) toast(`Geplant: ${datumKurz(datum)} ${uhrzeit(m)}`);
}

function planVorschlag() {
  const l = planListe();
  const last = l[l.length - 1];
  const nn = planNummern();
  let rest = nn ? nn.offen : 1;
  if (!rest) { toast('Die Verordnung ist schon ganz verplant.'); return; }
  let d = last.datum;
  while (rest-- > 0) { d = plusTage(d, 7); kal.plan.items.push({ id: ++planNr, datum: d, m: last.m }); }
  planNeu();
}

async function planBuchen() {
  const P = kal.plan;
  if (!P || P.laeuft || !P.items.length) return;
  const p = pd(P.personId);
  const l = planListe();
  P.laeuft = true;
  planNeu();
  const ok = [], fehler = [];
  for (const it of l) {
    try {
      const ts = meta.calSchluessel
        ? await inCalBuchen({ datum: it.datum, m: it.m, typName: P.typ, personId: P.personId, name: name(p), telefon: p.telefon || '', email: p.email || '' })
        : neuerDatensatz('termin', { datum: it.datum, uhrzeit: uhrzeit(it.m), dauerMin: planDauer(), leistung: P.typ, toolNotiz: '', quelle: 'händisch', personId: P.personId, name: '' });
      await speichern([ts]);
      ok.push(it);
      P.items = P.items.filter(x => x !== it);
    } catch (err) {
      if (!(err instanceof CalFehler)) console.error(err);
      fehler.push({ it, text: err instanceof CalFehler ? err.message : 'Unbekannter Fehler.' });
    }
  }
  P.laeuft = false;
  if (!P.items.length) kal.plan = null;
  if ($('#dlg').open) $('#dlg').close();
  kalZeigen();
  const zeile = it => `${esc(datumKurz(it.datum))} ${uhrzeit(it.m)}`;
  const wort = meta.calSchluessel ? 'gebucht' : 'eingetragen';
  dialog(`<h2 style="margin-top:0">${ok.length} von ${l.length} ${l.length === 1 ? 'Termin' : 'Terminen'} ${wort}</h2>
  ${ok.length ? `<p>${ok.map(zeile).join('<br>')}</p>` : ''}
  ${fehler.length ? `<div class="hint bad"><div><b>Nicht ${wort}</b><span>${fehler.map(f => `${zeile(f.it)}: ${esc(f.text)}`).join('<br>')}</span></div></div><p class="sample">Diese Termine bleiben geplant. Du kannst sie ändern und noch einmal buchen.</p>` : ''}
  <div class="save"><button class="btn pri" value="abbrechen" formnovalidate>OK</button></div>`, () => true);
}

function abgesagtDialog() {
  const l = abgesagteTermine().sort((a, b) => (aktuell(b).datum + aktuell(b).uhrzeit).localeCompare(aktuell(a).datum + aktuell(a).uhrzeit)).slice(0, 300);
  dialog(`<h2 style="margin-top:0">Abgesagte Termine</h2>${l.length ? `<div class="scroll"><table class="liste"><thead><tr><th>Person</th><th>Termintyp</th><th>Termin</th><th>Abgesagt</th></tr></thead><tbody>${l.map(s => { const t = aktuell(s); return `<tr><td class="titel">${t.personId && pd(t.personId) ? `<a href="#akte/${t.personId}">${esc(terminName(t))}</a>` : esc(terminName(t))}</td><td class="unter">${esc(typKurz(t))}</td><td data-l="Termin">${esc(datumText(t.datum))} ${esc(t.uhrzeit || '')}</td><td data-l="Abgesagt">${t.calAbgesagt ? 'in Cal.com' : 'im Tool'}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="leer">Keine abgesagten Termine.</p>'}<div class="save"><button class="btn pri" value="abbrechen" formnovalidate>Schließen</button></div>`, () => true);
}

// Klicks im Kalender
document.addEventListener('click', e => {
  if (route().seite !== 'kalender' || nachZug) return;
  const si = e.target.closest('[data-ksicht]');
  if (si) { kal.sicht = si.dataset.ksicht; kalZeigen(); return; }
  const sc = e.target.closest('[data-kschritt]');
  if (sc) {
    const n = Number(sc.dataset.kschritt);
    kal.datum = !n ? heuteISO() : kal.sicht === 'tag' ? plusTage(kal.datum, n) : kal.sicht === 'woche' ? plusTage(kal.datum, 7 * n) : plusMonate(kal.datum, n);
    kalZeigen(); return;
  }
  const mt = e.target.closest('[data-mtag]');
  if (mt) { kal.datum = mt.dataset.mtag; kal.sicht = 'tag'; kal.sel = null; kalZeigen(); return; }
  const sp = e.target.closest('[data-spring]');
  if (sp) { kal.datum = sp.dataset.spring; if (kal.sicht === 'monat') kal.sicht = 'woche'; if ($('#dlg').open && $('#dlg').dataset.plan) $('#dlg').close(); kalZeigen(); return; }
  const pp = e.target.closest('[data-planp]');
  if (pp && kal.plan) { kal.plan.personId = pp.dataset.planp; kal.plan.typ = planTypVorgabe(pp.dataset.planp); planNeu(); return; }
  const pe = e.target.closest('[data-planid]');
  if (pe && kal.plan) { kal.plan.items = kal.plan.items.filter(x => x.id !== Number(pe.dataset.planid)); planNeu(); return; }
  const ev = e.target.closest('[data-tid]');
  if (ev) { if (!kal.plan) kalDetailZeigen(ev.dataset.tid); return; }
  const tag = e.target.closest('[data-ktag]');
  if (tag) {
    const m = kalOrt(tag, e.clientY);
    if (kal.verschieben) { const s = nachId.get(kal.verschieben); kal.verschieben = null; if (s) kalVerschiebenFragen(s, tag.dataset.ktag, m); return; }
    if (kal.plan) { planHinzu(tag.dataset.ktag, m); return; }
    terminDialog(tag.dataset.ktag, m);
  }
});

document.addEventListener('input', e => {
  if (e.target.id !== 'planSuche') return;
  const q = e.target.value.trim().toLowerCase();
  const l = q ? personen().filter(s => name(aktuell(s)).toLowerCase().includes(q)).sort((a, b) => name(aktuell(a)).localeCompare(name(aktuell(b)), 'de')).slice(0, 6) : [];
  $('#planTreffer').innerHTML = l.map(s => { const v = laufendeVerordnung(D, s.id); const z = v ? zaehler(D, v) : null; return `<button type="button" data-planp="${s.id}">${esc(name(aktuell(s)))}${z ? ` <small>· Verordnung, ${z.offen} offen</small>` : ''}</button>`; }).join('') || (q ? '<p class="sample" style="margin:0">Keine Akte gefunden. Neue Personen legst du über „+ Termin“ oder „+ Neue Akte“ an.</p>' : '');
});
document.addEventListener('change', e => { if (e.target.id === 'planTyp' && kal.plan) kal.plan.typ = e.target.value; });

// Notiz für den Termin speichern, sobald das Feld verlassen wird.
document.addEventListener('change', async e => {
  const id = e.target.dataset?.tnotiz;
  if (!id) return;
  try {
    const s = nachId.get(id);
    const neu = e.target.value.trim();
    if ((aktuell(s).toolNotiz || '') === neu) return;
    await speichern([neueFassung(s, { ...aktuell(s), toolNotiz: neu })]);
    toast('Notiz gespeichert.');
  } catch (err) { zeigeFehler(err); }
});

// Termine und geplante Termine mit gedrückter Maustaste verschieben.
let zug = null, nachZug = false;
document.addEventListener('pointerdown', e => {
  const el = e.target.closest('.ev.zieh-bar, .ev.plan');
  if (!el || e.pointerType !== 'mouse' || e.button !== 0) return;
  zug = { el, id: el.dataset.tid, plan: el.dataset.planid ? Number(el.dataset.planid) : null, x: e.clientX, y: e.clientY, an: false, dy: e.clientY - el.getBoundingClientRect().top, ziel: null };
});
document.addEventListener('pointermove', e => {
  if (!zug) return;
  if (!zug.an && Math.hypot(e.clientX - zug.x, e.clientY - zug.y) < 6) return;
  zug.an = true;
  zug.el.classList.add('zieht');
  zug.el.style.pointerEvents = 'none';
  const tag = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-ktag]');
  if (!tag) return;
  const r = tag.closest('.raster');
  const H = parseFloat(getComputedStyle(r).getPropertyValue('--h'));
  const m = kalOrt(tag, e.clientY - zug.dy + 4);
  if (zug.el.parentElement !== tag) tag.appendChild(zug.el);
  zug.el.style.top = (m - Number(r.dataset.von)) / 60 * H + 'px';
  zug.ziel = [tag.dataset.ktag, m];
});
document.addEventListener('pointerup', () => {
  if (!zug) return;
  const z = zug; zug = null;
  if (!z.an) return;
  nachZug = true; setTimeout(() => { nachZug = false; }, 0);
  if (z.plan) {
    const it = kal.plan && kal.plan.items.find(x => x.id === z.plan);
    if (it && z.ziel) { it.datum = z.ziel[0]; it.m = z.ziel[1]; }
    planNeu(); return;
  }
  const s = nachId.get(z.id);
  if (!z.ziel || !s) { kalZeigen(); return; }
  kalVerschiebenFragen(s, z.ziel[0], z.ziel[1]);
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || route().seite !== 'kalender') return;
  if (kal.verschieben) { kal.verschieben = null; kalZeigen(); return; }
  const offen = $('#dlg')?.open || $('#frage')?.open;
  if (kal.plan && kal.plan.items.length && !offen && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { kal.plan.items.pop(); planNeu(); }
});

let filter = 'alle';
let suche = '';
let zeitraum = '';
let zeitraumEigen = { von: '', bis: '' };
let fundCache = new Map();
// Akte, die aus der Suche geöffnet wurde: dort werden die Treffer markiert.
let sucheInAkte = null;
const SUB_ALLE = n => `${n} ${n === 1 ? 'Akte' : 'Akten'}, nach Nachname sortiert`;
const zeitraumText = () => (zeitraumEigen.von || zeitraumEigen.bis ? `${zeitraumEigen.von ? datumText(zeitraumEigen.von) : '…'} – ${zeitraumEigen.bis ? datumText(zeitraumEigen.bis) : '…'}` : 'Zeitraum wählen …');
const zeitraumOptionen = () => ZEITRAEUME.map(([k, l]) => k === 'eigen'
  ? `<option value="eigen" ${zeitraum === 'eigen' ? 'selected' : ''}>${esc(zeitraum === 'eigen' ? zeitraumText() : l)}</option>${zeitraum === 'eigen' ? '<option value="eigenNeu">Zeitraum ändern …</option>' : ''}`
  : `<option value="${k}" ${zeitraum === k ? 'selected' : ''}>${esc(l)}</option>`).join('');
SEITEN.personen = () => {
  const ps = personen().map(s => ({ s, p: aktuell(s) })).sort((a, b) => (a.p.nachname || '').localeCompare(b.p.nachname || '', 'de') || (a.p.vorname || '').localeCompare(b.p.vorname || '', 'de'));
  fundCache = new Map(ps.map(({ s }) => [s.id, fundstellen(D, s.id)]));
  const zeilen = ps.map(({ s, p }) => {
    const v = laufendeVerordnung(D, s.id);
    const b = behandlungenVon(s.id)[0];
    const g = gewerbeDerPerson(D, s.id);
    const gw = Object.keys(GEWERBE).filter(k => g[k]).join(' ');
    const z = v ? zaehler(D, v) : null;
    const kurz = [p.geburtsdatum ? `geb. ${datumText(p.geburtsdatum)}` : '', p.kasse || '', b ? '' : 'noch keine Behandlung'].filter(Boolean).join(' · ');
    return `<tr data-pid="${s.id}" data-gewerbe="${gw}"><td class="titel"><a href="#akte/${s.id}" class="mk">${esc(p.nachname || '')}${p.nachname && p.vorname ? ', ' : ''}${esc(p.vorname || '')}</a>${g.gewerblich ? ` <span class="pill">${GEWERBE.gewerblich}</span>` : ''}${p.test === true ? ' <span class="pill">Testperson</span>' : ''}<span class="gefunden" hidden></span></td><td class="unter nurhandy mk">${esc(kurz)}</td><td class="nurpc mk">${esc(datumText(p.geburtsdatum))}</td><td class="nurpc mk">${esc(p.kasse || '')}</td><td data-l="Serie">${z ? `${zaehlerHtml(z)}<small>${z.gemacht} von ${z.gesamt}</small>` : ''}</td><td data-l="zuletzt behandelt" class="mk">${b ? esc(datumText(aktuell(b).datum)) : ''}</td></tr>`;
  }).join('');
  return `<div class="spread"><div><h1>KundInnen</h1><p class="sub" id="kSub">${SUB_ALLE(ps.length)}</p></div><button class="btn pri" type="button" data-aktion="neuePerson">+ Neue Akte</button></div>
  <div class="search"><span class="suchfeld"><input id="suche" type="search" placeholder="Name, Beschwerde, Doku oder Datum …" aria-label="In den Akten suchen: Name, Beschwerde, Doku oder Datum" value="${esc(suche)}" autocomplete="off"><button type="button" class="suchweg" data-aktion="sucheLeeren" title="Suche löschen" aria-label="Suche löschen" ${suche ? '' : 'hidden'}>×</button></span><div class="chips">${[['alle', 'Alle'], ['heilmassage', 'Heilmassage'], ['gewerblich', 'Gewerblich']].map(([k, l]) => `<button type="button" class="chip ${filter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div><label class="zeitraum">Behandelt<select id="zeitraum" aria-label="Behandelt im Zeitraum">${zeitraumOptionen()}</select></label></div>
  ${ps.length ? `<div class="scroll"><table class="liste"><thead><tr><th>Name</th><th class="nurhandy"></th><th>Geburtsdatum</th><th>Kasse</th><th>Serie</th><th>Zuletzt</th></tr></thead><tbody>${zeilen}</tbody></table></div><p class="leer" id="keinTreffer" hidden>Keine Akte gefunden.</p>` : '<p class="leer">Noch keine Akten. Leg mit „+ Neue Akte“ die erste an, oder lade eine Sicherung.</p>'}`;
};

// Treffer in den Textknoten eines Elements gold hinterlegen. Vorherige Markierungen werden vorher entfernt.
function markieren(el, woerter) {
  el.querySelectorAll('mark.tr').forEach(m => m.replaceWith(m.textContent));
  el.normalize();
  if (!woerter.length) return;
  const knoten = [];
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: k => (k.parentElement?.closest('textarea, select, option, script, style, [contenteditable]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  while (w.nextNode()) knoten.push(w.currentNode);
  for (const k of knoten) {
    const teile = trefferTeile(k.nodeValue, woerter);
    if (!teile.some(t => t.treffer)) continue;
    const frag = document.createDocumentFragment();
    for (const t of teile) {
      if (!t.treffer) { frag.append(t.text); continue; }
      const m = document.createElement('mark');
      m.className = 'tr';
      m.textContent = t.text;
      frag.append(m);
    }
    k.replaceWith(frag);
  }
}

const markiertHtml = (text, woerter) => trefferTeile(text, woerter).map(t => (t.treffer ? `<mark class="tr">${esc(t.text)}</mark>` : esc(t.text))).join('');
const suchMuster = frage => [...frage.woerter, ...frage.daten.map(datumsMuster)];

// Zeile „gefunden in“: die erste Stelle, die nicht schon in der Liste steht, dazu die Zahl weiterer Einträge.
function gefundenHtml(treffer, frage) {
  const unsichtbar = treffer.filter(t => !t.sichtbar);
  if (!unsichtbar.length) return '';
  const t = unsichtbar[0];
  const weitere = new Set(unsichtbar.map(x => x.ort)).size - 1;
  const kopf = `${t.wo}${t.datum ? ' ' + datumText(t.datum) : ''}${t.feld ? ', ' + t.feld : ''}${t.storniert ? ' (storniert)' : ''}`;
  const text = t.text ? (t.wo === 'Termin' && !t.feld ? `, ${markiertHtml(t.text, frage.woerter)}` : `: „${markiertHtml(ausschnitt(t.text, frage.woerter), frage.woerter)}“`) : '';
  return `<b>gefunden in:</b> ${markiertHtml(kopf, suchMuster(frage))}${text}${weitere > 0 ? ` <span class="weitere">· und ${weitere} ${weitere === 1 ? 'weiterer' : 'weitere'}</span>` : ''}`;
}

function filterAnwenden() {
  const frage = frageZerlegen(suche);
  const grenzen = zeitraumGrenzen(zeitraum, heuteISO(), zeitraumEigen);
  const muster = suchMuster(frage);
  const zeilen = $$('tbody tr[data-pid]');
  let n = 0;
  zeilen.forEach(r => {
    const pid = r.dataset.pid;
    const erg = akteDurchsuchen(fundCache.get(pid) || [], frage);
    const da = erg.passt && behandeltIm(D, pid, grenzen) && (filter === 'alle' || (r.dataset.gewerbe || '').split(' ').includes(filter));
    r.hidden = !da;
    if (!da) return;
    n++;
    r.querySelectorAll('.mk').forEach(el => markieren(el, muster));
    const g = r.querySelector('.gefunden');
    const html = frage.leer ? '' : gefundenHtml(erg.treffer, frage);
    g.innerHTML = html;
    g.hidden = !html;
  });
  const sub = $('#kSub');
  const aktiv = !frage.leer || grenzen || filter !== 'alle';
  if (sub) sub.textContent = aktiv ? `${n} von ${zeilen.length} ${zeilen.length === 1 ? 'Akte' : 'Akten'} gefunden` : SUB_ALLE(zeilen.length);
  const leer = $('#keinTreffer');
  if (leer) leer.hidden = !(zeilen.length && !n);
}

// In einer aus der Suche geöffneten Akte: Treffer markieren, passende Behandlungen im Verlauf aufklappen,
// beim ersten Anzeigen zur ersten passenden Behandlung scrollen.
let sucheScrollen = false;
function akteTrefferZeigen(pid) {
  if (sucheInAkte !== pid) return;
  const frage = frageZerlegen(suche);
  if (frage.leer) return;
  const ids = new Set(akteDurchsuchen(fundstellen(D, pid), frage).treffer.map(t => t.behandlungId).filter(Boolean));
  const muster = suchMuster(frage);
  const kopf = $('#inhalt h1');
  if (kopf) markieren(kopf, muster);
  const inh = $('#akteInhalt');
  if (!inh) return;
  markieren(inh, muster);
  const offen = [...inh.querySelectorAll('details.beh[data-id]')].filter(d => ids.has(d.dataset.id));
  offen.forEach(d => { d.open = true; });
  if (sucheScrollen && offen.length && offen[0].getBoundingClientRect().top > innerHeight * 0.6) offen[0].scrollIntoView({ block: 'center' });
  sucheScrollen = false;
}

// Eigener Zeitraum für „Behandelt“: von und bis, eines darf leer bleiben.
function zeitraumWaehlen(vorher) {
  let gesetzt = false;
  dialog(`<h2 style="margin:0 0 12px">Behandelt im Zeitraum</h2><div class="form"><label>von<input name="von" type="date" value="${esc(zeitraumEigen.von)}"></label><label>bis<input name="bis" type="date" value="${esc(zeitraumEigen.bis)}"></label></div><p class="sample">Es erscheinen alle, die in dieser Zeit eine Behandlung hatten. Ein Feld darf leer bleiben.</p>${dialogKnoepfe('Anwenden')}`, f => {
    const von = f.von.value, bis = f.bis.value;
    if (!von && !bis) { toast('Bitte mindestens ein Datum eintragen.', true); return false; }
    zeitraumEigen = von && bis && von > bis ? { von: bis, bis: von } : { von, bis };
    zeitraum = 'eigen';
    gesetzt = true;
  });
  $('#dlg').addEventListener('close', () => {
    if (!gesetzt) zeitraum = vorher;
    const s = $('#zeitraum');
    if (s) s.innerHTML = zeitraumOptionen();
    filterAnwenden();
  }, { once: true });
}

// ----- Akte -----

let aktTab = 'verlauf';
let stammEdit = false;

function akteKopf(pid, mitForm) {
  const p = pd(pid);
  const v = laufendeVerordnung(D, pid);
  const z = v ? zaehler(D, v) : null;
  const an = anamneseVon(pid);
  const ga = an ? (aktuell(an).gegenanzeigen || []) : [];
  const sub = v ? esc(aktuell(v).diagnose || verordnungsText(aktuell(v))) : 'Keine laufende Verordnung';
  return `<p class="sample" style="margin:0 0 8px"><a href="#personen" style="color:inherit">KundInnen</a> / ${esc(name(p))}</p>
  <div class="spread" style="margin-bottom:12px"><div><h1>${esc(name(p))}</h1><p class="sub" style="margin:0">${z && mitForm ? `Behandlung ${Math.min(z.gemacht + 1, z.gesamt)} von ${z.gesamt} · ` : ''}${sub}${ga.length ? ` · <span class="pill warn">${esc(ga.join(', '))}</span>` : ''}</p></div>
  <span class="row aktknoepfe">${z ? zaehlerHtml(z) : ''}${mitForm ? '' : `<a class="btn pri" href="#behandlung/${pid}" style="text-decoration:none">Behandlung beginnen</a>`}<button class="btn" type="button" data-aktion="verordnung" data-p="${pid}">+ Verordnung</button><button class="btn" type="button" data-aktion="planStart" data-art="folge" data-p="${pid}">+ Folgetermin</button><button class="btn" type="button" data-aktion="planStart" data-art="serie" data-p="${pid}">+ Serie planen</button></span></div>`;
}

function akteTabs(pid) {
  const tabs = [['verlauf', 'Verlauf'], ['verordnungen', 'Verordnungen'], ['rechnungen', 'Rechnungen'], ['anamnese', 'Erstanamnese'], ['stamm', 'Stammdaten']];
  return `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${aktTab === k}" class="${aktTab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div><div id="akteInhalt">${akteInhalt(pid)}</div>`;
}

function akteInhalt(pid) {
  if (aktTab === 'verlauf') return verlaufHtml(pid);
  if (aktTab === 'verordnungen') return verordnungenHtml(pid);
  if (aktTab === 'anamnese') return anamneseHtml(pid);
  if (aktTab === 'rechnungen') return rechnungsTabelle(gueltig(D, 'rechnung').filter(s => aktuell(s).personId === pid), 'Noch keine Rechnung.');
  return stammHtml(pid);
}

function verlaufHtml(pid) {
  const bs = behandlungenVon(pid, true);
  const ereignisse = terminVerlauf(D, pid);
  if (!bs.length && !ereignisse.length) return '<p class="leer">Noch keine Behandlung dokumentiert.</p>';
  const davor = datum => { const x = []; while (ereignisse.length && ereignisse[0].datum > datum) x.push(terminZeile(ereignisse.shift())); return x.join(''); };
  return `<div class="list">${bs.map((s, i) => davor(aktuell(s).datum) + (() => {
    const b = aktuell(s);
    const beleg = belegNummer(D, s);
    const leistung = leistungenDerBehandlung(D, b).join(' + ');
    const gewerbe = GEWERBE[gewerbeVon(b)];
    const info = [leistung.toLowerCase().includes(gewerbe.toLowerCase()) ? '' : gewerbe, leistung, b.zahlung === 'ueberweisung' ? (b.uewEingegangen ? 'Überweisung eingegangen' : 'Überweisung offen') : b.zahlung === 'bar' ? 'bar' : b.zahlung === 'bankomat' ? 'Bankomat' : '', b.preisCent != null ? centZuEuro(b.preisCent) : '', b.hausbesuchCent ? `Hausbesuch ${centZuEuro(b.hausbesuchCent)}` : '', b.dauer ? `${b.dauer} Min.` : '', beleg ? `Beleg ${beleg}` : '', b.schmerz != null ? `Schmerz ${b.schmerz}/10` : ''].filter(Boolean).join(' · ');
    return `<details class="beh" data-id="${s.id}" ${i < 3 && !b.storniert ? 'open' : ''}><summary><b>${esc(datumText(b.datum))}</b><span class="ds">${esc(info)}</span><span class="pill ${b.storniert ? 'bad' : ''}">${b.storniert ? 'storniert' : i === 0 ? 'zuletzt' : 'ansehen'}</span></summary>
    <div class="bbody"><div><div class="doc">${bereinigeDoku(b.doku) || '<span class="sample">Keine Doku.</span>'}</div>
    ${b.vermerk ? `<p class="sample">Vermerk für die Rechnung: ${esc(b.vermerk)}</p>` : ''}
    ${terminNotizAm(pid, b.datum) ? `<p class="sample">Notiz zum Termin: ${esc(terminNotizAm(pid, b.datum))}</p>` : ''}
    <div class="row" style="margin-top:10px">${b.storniert ? '' : `<a class="btn sm" href="#behandlung/${pid}/${s.id}" style="text-decoration:none">Ergänzen oder ändern</a>${belegKnopf(s)}`}${wurdeGeaendert(s) ? `<span class="sample">zuletzt geändert am ${zeitText(geaendertAm(s))}</span>` : ''}</div>
    </div>${(b.striche || []).some(x => !x.radierer) ? vorschau(b.striche) : ''}</div></details>`;
  })()).join('')}${ereignisse.map(terminZeile).join('')}</div>`;
}

// Leise Zeile im Verlauf für einen abgesagten oder verschobenen Termin. Zählt nicht zur Serie.
function terminZeile(e) {
  const wo = e.wo === 'cal.com' ? 'in Cal.com' : 'im Tool';
  const was = e.art === 'abgesagt' ? 'Termin abgesagt' : `verschoben${e.aufDatum ? ` auf ${datumText(e.aufDatum)}${e.aufUhrzeit ? `, ${e.aufUhrzeit}` : ''}` : ''}`;
  return `<div class="terminzeile ${e.art}"><b>${esc(datumText(e.datum))}</b><span>${e.uhrzeit ? `${esc(e.uhrzeit)} · ` : ''}${esc(was)} <small>(${wo})</small></span><span class="pill">zählt nicht</span></div>`;
}

function verordnungenHtml(pid) {
  const vs = verordnungenVon(pid);
  if (!vs.length) return '<p class="leer">Noch keine Verordnung. Mit „+ Verordnung“ oben eintragen.</p>';
  return `<div class="list">${vs.map(s => {
    const v = aktuell(s);
    const z = zaehler(D, s);
    return `<div class="vo"><div class="spread"><b>${esc(verordnungsText(v))}</b><span class="row">${zaehlerHtml(z)}<span class="pill ${z.fertig ? 'ok' : ''}">${z.fertig ? 'abgeschlossen' : `${z.gemacht} von ${z.gesamt}`}</span></span></div>
    <div class="facts"><div>Kasse<b>${esc(v.kasse || '')}</b></div><div>Ausgestellt<b>${esc(datumText(v.datum))}</b></div><div>Ärztin<b>${esc(v.aerztin || '')}</b></div><div>Diagnose<b>${esc(v.diagnose || '')}</b></div>${v.kasse === 'SVS' ? `<div>Bewilligt am<b>${v.bewilligtAm ? esc(datumText(v.bewilligtAm)) : '<span class="fehler">fehlt</span>'}</b></div>` : ''}${v.hausbesuch ? '<div>Hausbesuch<b>verordnet</b></div>' : ''}</div>
    ${z.zuViele ? '<p class="fehler">Es sind mehr Behandlungen gebucht als verordnet.</p>' : ''}
    ${v.foto ? `<details><summary class="sample" style="cursor:pointer">Foto der Verordnung</summary><img class="foto" src="${v.foto}" alt="Foto der Verordnung"></details>` : ''}
    <div class="row"><button class="btn sm" type="button" data-aktion="verordnung" data-p="${pid}" data-id="${s.id}">Ändern</button>${sammelKnopf(s, z)}${wurdeGeaendert(s) ? `<span class="sample">zuletzt geändert am ${zeitText(geaendertAm(s))}</span>` : ''}</div></div>`;
  }).join('')}</div>`;
}


function anamneseWerte(f, roh = false) {
  const fd = new FormData(f);
  const a = {};
  for (const [, felder] of ANAMNESE_FELDER) for (const [k] of felder) a[k] = roh ? String(fd.get(k) || '') : String(fd.get(k) || '').trim();
  a.gegenanzeigen = fd.getAll('ga').map(String).sort();
  a.datenschutz = fd.get('datenschutz') === 'on';
  a.erinnerung = fd.get('erinnerung') === 'on';
  a.foto = f._foto || null;
  return a;
}

function anamneseGrund(alt) {
  const a = {};
  for (const [, felder] of ANAMNESE_FELDER) for (const [k] of felder) a[k] = String(alt[k] || '');
  a.gegenanzeigen = [...(alt.gegenanzeigen || [])].map(String).sort();
  a.datenschutz = !!alt.datenschutz;
  a.erinnerung = !!alt.erinnerung;
  a.foto = null;
  return a;
}

function anamneseHtml(pid) {
  const s = anamneseVon(pid);
  const e = entwuerfe.get(entwurfSchluessel('anamnese', pid));
  const a = { ...(s ? aktuell(s) : {}), ...(e ? e.werte : {}) };
  const ta = (k, l) => `<label class="w">${l}<textarea name="${k}" rows="2">${esc(a[k] || '')}</textarea></label>`;
  const ga = a.gegenanzeigen || [];
  return `<form id="anamneseForm" data-pid="${esc(pid)}">${e ? entwurfHinweis(e) : ''}<div class="spread" style="margin-bottom:12px"><span class="sample">${s ? `Angelegt am ${zeitText(angelegtAm(s))}${wurdeGeaendert(s) ? `, zuletzt geändert am ${zeitText(geaendertAm(s))}` : ''}` : 'Noch nicht ausgefüllt.'}</span></div>
  <div class="grid2"><div class="card"><h2 style="margin-top:0">Beschwerden</h2><div class="form">${ANAMNESE_FELDER[0][1].map(([k, l]) => ta(k, l)).join('')}</div></div>
  <div class="card"><h2 style="margin-top:0">Gesundheit</h2><div class="form">${ANAMNESE_FELDER[1][1].map(([k, l]) => ta(k, l)).join('')}</div></div></div>
  <div class="card" style="margin-top:16px"><h2 style="margin-top:0">Gegenanzeigen</h2><div class="facts checks">${GEGENANZEIGEN.map(x => `<label class="check"><input type="checkbox" name="ga" value="${esc(x)}" ${ga.includes(x) ? 'checked' : ''}> ${esc(x)}</label>`).join('')}</div><p class="sample">Angekreuzte Punkte stehen bei jeder Behandlung oben neben dem Namen.</p></div>
  <div class="card" style="margin-top:16px"><h2 style="margin-top:0">Einverständnis</h2><div class="list">
   <label class="check"><input type="checkbox" name="datenschutz" ${a.datenschutz ? 'checked' : ''}> Datenschutz-Information erhalten und unterschrieben</label>
   <label class="check"><input type="checkbox" name="erinnerung" ${a.erinnerung ? 'checked' : ''}> Terminerinnerung per SMS oder E-Mail erwünscht (schriftlich)</label>
   <div class="fotozeile"><span>Foto des unterschriebenen Blatts</span>${fotoWahl()}</div>
   ${a.foto ? `<details><summary class="sample" style="cursor:pointer">Gespeichertes Foto</summary><img class="foto" src="${a.foto}" alt="Foto des unterschriebenen Blatts"></details>` : ''}</div></div>
  <div class="save"><button class="btn pri" type="submit">Anamnese speichern</button></div></form>`;
}

const STAMM = [['vorname', 'Vorname'], ['nachname', 'Nachname'], ['ansprache', 'In der SMS ansprechen mit', 'ansprache'], ['geburtsdatum', 'Geburtsdatum', 'date'], ['svnr', 'SV-Nummer'], ['kasse', 'Kasse', 'kasse'], ['telefon', 'Telefon', 'tel'], ['email', 'E-Mail', 'email'], ['adresse', 'Adresse'], ['notiz', 'Notiz zur Person', 'notiz']];

// Das Häkchen „Testperson“ lässt sich nur ändern, solange für die Akte kein Beleg ausgestellt ist.
const testGesperrt = pid => Boolean(pid) && gueltig(D, 'rechnung').some(s => aktuell(s).personId === pid && aktuell(s).status === 'ausgestellt');
const testFeld = (p, gesperrt) => `<label class="haken w"><input type="checkbox" name="test" ${p.test === true ? 'checked' : ''} ${gesperrt ? 'disabled' : ''}><span>Testperson<span class="sample" style="display:block;font-size:14px">${gesperrt ? 'Bleibt so, weil schon ein Beleg ausgestellt ist.' : 'Zählt nicht für Geld, eigene Belegnummern, löschbar ohne Frist.'}</span></span></label>`;

const hausbesuchFeld = p => `<label class="haken w"><input type="checkbox" name="hausbesuch" ${p.hausbesuch === true ? 'checked' : ''}><span>Hausbesuch<span class="sample" style="display:block;font-size:14px">Behandlungen zählen nicht zur Miete, die SMS-Bestätigung kommt ohne Praxisadresse.</span></span></label>`;

function stammFelder(p = {}, pid = null) {
  return STAMM.map(([k, l, t]) => {
    if (t === 'notiz') return `<label class="w">${l}<textarea name="notiz" rows="2" placeholder="gilt für alle Termine, z. B. kein Öl mit Duft">${esc(p.notiz || '')}</textarea></label>`;
    if (t === 'ansprache') return `<label>${l}<input name="ansprache" value="${esc(p.ansprache || '')}" placeholder="${esc(p.vorname || 'Vorname')}" autocomplete="off"></label>`;
    if (t === 'kasse') return `<label>${l}<select name="kasse"><option value="">keine</option>${KASSEN.map(x => `<option ${p.kasse === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`;
    return `<label>${l}<input name="${k}" type="${t || 'text'}" value="${esc(p[k] || '')}" ${k === 'vorname' || k === 'nachname' ? 'required' : ''} autocomplete="off"></label>`;
  }).join('') + hausbesuchFeld(p) + testFeld(p, testGesperrt(pid));
}

function stammAusForm(f, roh = false) {
  const fd = new FormData(f);
  const p = {};
  for (const [k] of STAMM) p[k] = roh ? String(fd.get(k) || '') : String(fd.get(k) || '').trim();
  const hb = Boolean(f.elements.hausbesuch && f.elements.hausbesuch.checked);
  p.hausbesuch = roh ? hb : hb || undefined;
  const test = Boolean(f.elements.test && f.elements.test.checked);
  p.test = roh ? test : test || undefined;
  return p;
}

function stammGrund(alt) {
  const p = {};
  for (const [k] of STAMM) p[k] = String(alt[k] || '');
  p.hausbesuch = alt.hausbesuch === true || undefined;
  p.test = alt.test === true || undefined;
  return p;
}

function stammHtml(pid) {
  const s = nachId.get(pid);
  const p = aktuell(s);
  const e = entwuerfe.get(entwurfSchluessel('stamm', pid));
  if (stammEdit || e) return `<form id="stammForm" class="card" data-pid="${esc(pid)}">${e ? entwurfHinweis(e) : ''}<div class="form">${stammFelder(e ? { ...p, ...e.werte } : p, pid)}</div><div class="row" style="margin-top:12px"><button class="btn" type="button" data-aktion="stammAbbrechen">Abbrechen</button><button class="btn pri" type="submit">Stammdaten speichern</button></div></form>`;
  return `<div class="card"><div class="facts">${STAMM.filter(([k]) => !['vorname', 'nachname', 'notiz'].includes(k)).map(([k, l, t]) => `<div>${l}<b>${t === 'ansprache' ? esc(p.ansprache || p.vorname || '') || '<span class="sample">nicht erfasst</span>' : esc(t === 'date' ? datumText(p[k]) : p[k] || '') || '<span class="sample">nicht erfasst</span>'}</b></div>`).join('')}<div>Hausbesuch<b>${p.hausbesuch === true ? 'ja' : 'nein'}</b></div><div>Testperson<b>${p.test === true ? 'ja' : 'nein'}</b></div></div>
  <div class="facts" style="grid-template-columns:minmax(0,1fr)"><div>Notiz zur Person<b style="white-space:pre-wrap">${esc(p.notiz || '') || '<span class="sample">keine</span>'}</b></div></div>
  <div class="row" style="margin-top:12px;justify-content:space-between"><button class="btn sm" type="button" data-aktion="stammAendern">Stammdaten ändern</button><button class="btn sm rand-bad" type="button" data-aktion="akteLoeschen">Akte löschen …</button></div></div>`;
}

SEITEN.akte = pid => {
  if (!pd(pid)) return '<h1>Akte nicht gefunden</h1><p><a href="#personen">Zur Liste</a></p>';
  return akteKopf(pid, false) + akteTabs(pid);
};

// ----- Behandlung -----

let form = null;

SEITEN.behandlung = (pid, bid) => {
  const p = pd(pid);
  if (!p) return '<h1>Akte nicht gefunden</h1>';
  const alt = bid ? nachId.get(bid) : null;
  if (bid && (!alt || alt.art !== 'behandlung')) return '<h1>Behandlung nicht gefunden</h1>';
  const a = alt ? aktuell(alt) : null;
  // Eine Behandlung ohne Verordnung lässt sich nachträglich der laufenden Verordnung zuordnen.
  const gesperrt = !!(a && !a.verordnungId && kleinAusgestellt(D, bid));
  const vSatz = a && a.verordnungId ? nachId.get(a.verordnungId) : gesperrt ? null : laufendeVerordnung(D, pid);
  const v = vSatz ? aktuell(vSatz) : null;
  form = { gesperrt: gesperrt && !!laufendeVerordnung(D, pid) };
  const vorige = behandlungenVon(pid).filter(s => s.id !== bid);
  const pr = praxisDaten(D);
  const vorgabe = behandlungsVorgabe(D, pid, heuteISO(), pr.preise);
  const hbMoeglich = !!(v && v.hausbesuch);
  const hbVorgabe = hbMoeglich && !a ? hausbesuchVorgabe(D, pid, v.kasse, vorgabe.preisCent, pr) : null;
  form.hbKasseCent = hbMoeglich ? hausbesuchKasseCent(pr, v.kasse) : null;
  // Reihenfolge der Felder wie in behandlungStand(), damit der Vergleich stimmt.
  const grund = {
    datum: a ? a.datum : heuteISO(),
    preis: centZuEuro(a ? a.preisCent : hbVorgabe ? hbVorgabe.preisCent : vorgabe.preisCent).replace(' €', ''),
    aufVerordnung: a ? !!a.verordnungId : !!vSatz,
    leistungOhne: a && !a.verordnungId ? a.leistungen[0] : vorgabe.leistungOhne,
    zahlung: a ? zahlungArt(a.zahlung) : 'bankomat',
    eingegangen: !!(a && a.uewEingegangen),
    dauer: String(a ? behandlungsDauer(a, pr) : dauerVorgabe(D, vSatz ? vSatz.id : null, pr)),
    belegNr: a ? a.belegNr || '' : '',
    hausbesuch: a ? (a.hausbesuchCent != null ? centZuEuro(a.hausbesuchCent).replace(' €', '') : '') : hbVorgabe ? centZuEuro(hbVorgabe.hausbesuchCent).replace(' €', '') : '',
    vermerk: a ? a.vermerk || '' : '',
    schmerz: a ? a.schmerz : null,
    doku: dokuNormal(a ? a.doku : ''),
    striche: a ? kopie(a.striche || []) : [],
  };
  const entwurf = entwuerfe.get(entwurfSchluessel('behandlung', pid, bid));
  const w = entwurf ? { ...grund, ...kopie(entwurf.werte) } : grund;
  form = {
    ...form,
    pid, bid, vId: vSatz ? vSatz.id : null,
    aufVerordnung: w.aufVerordnung,
    leistungOhne: w.leistungOhne,
    zahlung: w.zahlung,
    schmerz: w.schmerz,
    striche: kopie(w.striche),
    // Zum Vergleich: die letzte Behandlung, in der etwas eingezeichnet ist.
    geist: kopie(vorige.map(aktuell).find(b => (b.striche || []).length)?.striche || []),
    uebernahme: null,
    grund,
    fertig: false,
  };
  const z = vSatz ? zaehler(D, vSatz) : null;
  const hinweise = [];
  if (entwurf) hinweise.push(entwurfHinweis(entwurf, ' Zählt erst dann zur Serie.'));
  const tNotiz = terminNotizAm(pid, a ? a.datum : heuteISO());
  if (tNotiz) hinweise.push(`<div class="hint"><div><b>Notiz für diesen Termin</b><span>${esc(tNotiz)}</span></div></div>`);
  if (p.notiz) hinweise.push(`<div class="hint"><div><b>Notiz zur Person</b><span>${esc(p.notiz)}</span></div></div>`);
  if (a) hinweise.push(`<div class="hint ok"><div><b>Behandlung vom ${esc(datumText(a.datum))} ergänzen oder ändern</b><span>Beim Speichern ersetzt die neue Fassung die bisherige.</span></div></div>`);
  if (!a && z && z.naechsteIstLetzte) hinweise.push('<div class="hint"><div><b>Letzte Behandlung der Serie</b><span>Danach ist die Sammelrechnung fällig.</span></div></div>');
  if (!a && z && z.fertig) hinweise.push('<div class="hint bad"><div><b>Die Serie ist schon voll</b><span>Trag zuerst eine neue Verordnung ein, oder buche ohne Verordnung.</span></div></div>');
  if (v && v.kasse === 'SVS' && !v.bewilligtAm) hinweise.push('<div class="hint bad"><div><b>SVS-Bewilligung fehlt</b><span>Ohne Bewilligung erstattet die SVS nichts.</span></div></div>');
  return akteKopf(pid, true) + `${hinweise.join('')}
  <form id="behForm">
  <div class="bar" style="margin-top:12px">
  <div class="zeile"><label class="feld">Datum<input type="date" name="datum" required value="${esc(w.datum)}"></label>
  <div class="feld leistung" id="leistungBox"></div>
  <label class="feld">Dauer<span class="mit"><input name="dauer" type="number" min="1" max="600" required value="${esc(w.dauer)}" class="kurz"> Min.</span></label>
  <label class="feld">Preis<span class="mit"><input name="preis" inputmode="decimal" required value="${esc(w.preis)}" aria-label="Preis in Euro" class="kurz"> €</span></label>
  ${hbMoeglich ? `<label class="feld">Hausbesuch<span class="mit"><input name="hausbesuch" inputmode="decimal" value="${esc(w.hausbesuch)}" aria-label="Hausbesuch in Euro" class="kurz"> €</span>${form.hbKasseCent ? `<span class="sample hbkasse" id="hbKasse">Kasse zahlt bis ${esc(centZuEuro(form.hbKasseCent))}</span>` : ''}</label>` : ''}</div>
  <div class="zeile"><div class="feld"><span>Zahlung</span><span class="mit"><span class="seg" id="zahlung">${ZAHLUNGSARTEN.map(([z, , kurz]) => `<button type="button" data-z="${z}"${z === 'ueberweisung' ? ' title="Überweisung"' : ''}>${kurz}</button>`).join('')}</span>
  <label class="check uew" id="uewBox"><input type="checkbox" name="uewEingegangen" ${w.eingegangen ? 'checked' : ''}> eingegangen</label></span></div>
  <label class="feld">Beleg-Nr.<input name="belegNr" value="${esc(w.belegNr)}" placeholder="vom Block" class="beleg"></label>
  <label class="feld vermerk">Vermerk für die Rechnung<input name="vermerk" value="${esc(w.vermerk)}" placeholder="z. B. unterbrochen wegen Krankheit"></label></div></div>
  <p id="gleicherTag" class="fehler" hidden></p>
  <div class="work">
   <section class="panel"><div class="tool"><button type="button" data-cmd="bold" title="Fett (Strg+B)">B</button><button type="button" data-cmd="insertUnorderedList" title="Liste">• Liste</button><span class="sample" style="margin-left:auto">Strg+B macht Text fett</span></div>
   <div class="ed" id="ed" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Doku" data-ph="Was ist dir heute aufgefallen? Befund, Behandlung, Reaktion …">${bereinigeDoku(w.doku)}</div>
   ${vorige.length ? `<details style="border-top:1px solid var(--line);padding:8px 16px"><summary class="sample" style="cursor:pointer">Letzte Behandlungen lesen</summary>${vorige.slice(0, 3).map(s => `<div class="alt"><div class="zeit">${esc(datumText(aktuell(s).datum))}</div><div class="doc">${bereinigeDoku(aktuell(s).doku)}</div></div>`).join('')}</details>` : ''}
   </section>
   <section class="panel zeichenfeld"><div class="tool zeichnen" id="palette"><span class="farben">${FARBEN.map(([c, l, k], i) => `<button type="button" class="sw ${i === 0 ? 'on' : ''}" style="background:var(--${c})" data-farbe="${c}" title="${l}" aria-label="${l}"><span class="lang">${l}</span><span class="kurz" aria-hidden="true">${k}</span></button>`).join('')}</span>
    <span class="werkzeuge"><select id="staerke" aria-label="Stiftstärke"><option value="6">dünn</option><option value="10" selected>mittel</option><option value="18">breit</option></select><button type="button" id="radierer">Radierer</button><button type="button" id="zurueck" title="Rückgängig" aria-label="Rückgängig">↶</button><button type="button" id="leeren">Leeren</button></span></div>
    ${form.geist.length ? '<div class="geistzeile"><label><input type="checkbox" id="geistZeigen" checked> letztes Mal blass</label><button type="button" class="btn sm" id="uebernehmen">Übernehmen</button></div>' : ''}
    <div class="figs">${['v', 'h'].map(f => `<div class="fig" data-fig="${f}"><span class="lbl">${f === 'v' ? 'vorne' : 'hinten'}</span>${figurSvg([], f)}<svg class="ghost" viewBox="0 0 120 ${FIG_H}"></svg><canvas></canvas></div>`).join('')}</div>
    <div class="schmerz" id="schmerzBox"><b id="schmerzTitel">Schmerz</b><span class="stufen" role="group" aria-labelledby="schmerzTitel">${Array.from({ length: 11 }, (_, i) => `<button type="button" data-s="${i}" aria-label="Schmerz ${i} von 10">${i}</button>`).join('')}</span><span class="sample" id="schmerzWert"></span></div>
   </section>
  </div>
  <div class="save">${a ? '<button type="button" class="btn" data-aktion="stornieren">Stornieren</button>' : ''}<button type="button" class="btn" data-aktion="behandlungAbbrechen">Abbrechen</button><button type="submit" class="btn pri">Behandlung speichern</button></div>
  </form><h2 style="margin-top:32px">Bisher</h2>` + akteTabs(pid);
};

function leistungBoxZeigen() {
  const box = $('#leistungBox');
  if (!box) return;
  const v = form.vId ? aktuell(nachId.get(form.vId)) : null;
  const ohne = `<span class="seg" id="leistungOhne">${LEISTUNGEN_OHNE_VERORDNUNG.map(l => `<button type="button" class="${form.leistungOhne === l ? 'on' : ''}" data-l="${esc(l)}">${esc(l)}</button>`).join('')}</span>`;
  // Kopfzeile und Feldzeile haben in beiden Fällen dieselbe Höhe, damit nichts springt.
  if (v) {
    const laut = leistungenLautVerordnung(v).join(' + ');
    box.innerHTML = `<label class="check"><span>Leistung</span><input type="checkbox" id="aufVerordnung" ${form.aufVerordnung ? 'checked' : ''}> auf Verordnung vom ${esc(datumText(v.datum))}</label>${form.aufVerordnung ? `<b class="laut" title="${esc(laut)}">${esc(laut)}</b>` : ohne}`;
  } else box.innerHTML = `<span class="kopfknapp">Leistung${form.gesperrt ? ' <span class="sample" title="Eine Kleinbetragsrechnung ist ausgestellt, deshalb lässt sich die Behandlung keiner Verordnung zuordnen.">· Kleinbetragsrechnung ausgestellt</span>' : ''}</span>${ohne}`;
}

function zahlungZeigen() {
  $$('#zahlung button').forEach(b => b.classList.toggle('on', b.dataset.z === form.zahlung));
  $('#uewBox').classList.toggle('weg', form.zahlung !== 'ueberweisung');
}

function schmerzZeigen() {
  const box = $('#schmerzBox');
  if (!box) return;
  box.querySelectorAll('[data-s]').forEach(b => { const an = +b.dataset.s === form.schmerz; b.classList.toggle('on', an); b.setAttribute('aria-pressed', an); });
  $('#schmerzWert').textContent = form.schmerz == null ? 'nicht erfasst' : '';
}

// Nur auf Verordnung: Die Kasse zahlt die gleiche Leistung nur einmal pro Tag.
function gleicherTagPruefen() {
  const el = $('#gleicherTag');
  const d = $('#behForm [name=datum]')?.value;
  if (!el) return;
  const gleich = form.vId && form.aufVerordnung ? behandlungenVon(form.pid).filter(s => s.id !== form.bid && aktuell(s).datum === d && aktuell(s).verordnungId) : [];
  // Mit Verordnung behält der Satz seinen Platz, auch unsichtbar, damit beim Umschalten nichts springt.
  el.hidden = !form.vId;
  el.textContent = 'An diesem Tag ist für diese Person schon eine Behandlung auf Verordnung gespeichert. Die Kasse zahlt die gleiche Leistung nur einmal pro Tag.';
  el.style.visibility = gleich.length ? '' : 'hidden';
}

let zeichenStatus = { farbe: 'rot', staerke: 10, radierer: false, geist: true };

function zeichnenStarten() {
  const figs = $$('.fig');
  const geist = () => figs.forEach(f => {
    f.querySelector('.ghost').innerHTML = zeichenStatus.geist ? strichePolylines(form.geist.filter(s => s.fig === f.dataset.fig), 0.22) : '';
  });
  geist();
  const malen = () => figs.forEach(f => {
    const c = f.querySelector('canvas');
    const r = c.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    c.width = r.width * dpr; c.height = r.height * dpr;
    const x = c.getContext('2d');
    x.scale(dpr, dpr); x.lineCap = 'round'; x.lineJoin = 'round';
    for (const s of form.striche.filter(s => s.fig === f.dataset.fig)) {
      x.globalCompositeOperation = s.radierer ? 'destination-out' : 'source-over';
      x.strokeStyle = s.radierer ? '#000' : farbWert(s.c);
      x.globalAlpha = s.radierer ? 1 : 0.75;
      x.lineWidth = s.w * r.width / 120 * 0.4;
      x.beginPath();
      s.pts.forEach((p, i) => (i ? x.lineTo(p[0] * r.width, p[1] * r.height) : x.moveTo(p[0] * r.width, p[1] * r.height)));
      if (s.pts.length === 1) x.lineTo(s.pts[0][0] * r.width + 0.01, s.pts[0][1] * r.height);
      x.stroke();
    }
  });
  new ResizeObserver(malen).observe(figs[0]);
  malen();
  for (const f of figs) {
    const c = f.querySelector('canvas');
    let akt = null;
    const pt = e => { const r = c.getBoundingClientRect(); return [+((e.clientX - r.left) / r.width).toFixed(4), +((e.clientY - r.top) / r.height).toFixed(4)]; };
    c.onpointerdown = e => { c.setPointerCapture(e.pointerId); akt = { fig: f.dataset.fig, c: zeichenStatus.farbe, w: zeichenStatus.radierer ? 24 : zeichenStatus.staerke, radierer: zeichenStatus.radierer, pts: [pt(e)] }; form.striche.push(akt); malen(); };
    c.onpointermove = e => { if (!akt) return; akt.pts.push(pt(e)); malen(); };
    c.onpointerup = c.onpointercancel = () => { akt = null; };
  }
  $('#palette').onclick = e => {
    const b = e.target.closest('[data-farbe]');
    if (!b) return;
    zeichenStatus.farbe = b.dataset.farbe; zeichenStatus.radierer = false;
    $('#radierer').classList.remove('on');
    $$('.sw').forEach(s => s.classList.toggle('on', s === b));
  };
  $('#staerke').onchange = e => { zeichenStatus.staerke = +e.target.value; };
  $('#radierer').onclick = e => { zeichenStatus.radierer = !zeichenStatus.radierer; e.target.classList.toggle('on', zeichenStatus.radierer); };
  const gz = $('#geistZeigen');
  const ub = $('#uebernehmen');
  // Übernommen ist die Zeichnung, wenn jeder Strich vom letzten Mal schon in der neuen steckt.
  const uebernommen = () => form.geist.every(g => form.striche.some(x => JSON.stringify(x) === JSON.stringify(g)));
  const knopfZeigen = () => { if (!ub) return; const u = uebernommen(); ub.disabled = u; ub.textContent = u ? 'übernommen ✓' : 'Übernehmen'; };
  const blass = an => { zeichenStatus.geist = an; if (gz) gz.checked = an; geist(); };
  if (gz) gz.onchange = e => blass(e.target.checked);
  if (ub) ub.onclick = () => {
    const start = form.striche.length;
    form.striche.push(...kopie(form.geist));
    form.uebernahme = { start, ende: form.striche.length };
    blass(false); malen(); knopfZeigen();
  };
  // Rückgängig nimmt eine Übernahme als Ganzes zurück.
  $('#zurueck').onclick = () => {
    const u = form.uebernahme;
    if (u && u.ende === form.striche.length) { form.striche.splice(u.start); form.uebernahme = null; blass(true); } else form.striche.pop();
    malen(); knopfZeigen();
  };
  $('#leeren').onclick = () => { form.striche = []; form.uebernahme = null; malen(); knopfZeigen(); };
  knopfZeigen();
}

function behandlungEinrichten() {
  leistungBoxZeigen(); zahlungZeigen(); schmerzZeigen(); gleicherTagPruefen(); zeichnenStarten();
  $('#leistungBox').onclick = e => {
    const b = e.target.closest('[data-l]');
    if (b) { form.leistungOhne = b.dataset.l; leistungBoxZeigen(); }
  };
  $('#leistungBox').onchange = e => { if (e.target.id === 'aufVerordnung') { form.aufVerordnung = e.target.checked; leistungBoxZeigen(); gleicherTagPruefen(); } };
  $('#zahlung').onclick = e => { const b = e.target.closest('[data-z]'); if (b) { form.zahlung = b.dataset.z; zahlungZeigen(); } };
  $('#schmerzBox').onclick = e => {
    const b = e.target.closest('[data-s]');
    if (b) { form.schmerz = form.schmerz === +b.dataset.s ? null : +b.dataset.s; schmerzZeigen(); }
  };
  $('#behForm [name=datum]').onchange = gleicherTagPruefen;
  const hbFeld = $('#behForm [name=hausbesuch]');
  if (hbFeld && $('#hbKasse')) { hbKasseZeigen(); hbFeld.oninput = hbKasseZeigen; }
  $$('[data-cmd]').forEach(b => { b.onmousedown = e => { e.preventDefault(); document.execCommand(b.dataset.cmd); }; });
  $('#behForm').onsubmit = async e => {
    e.preventDefault();
    try { await behandlungSpeichern(); } catch (err) { zeigeFehler(err); }
  };
}

// Liegt der Hausbesuch unter dem Betrag der Kasse, steht leise daneben, was die Kasse zahlen würde. Der Platz bleibt frei.
function hbKasseZeigen() {
  const c = euroZuCent($('#behForm [name=hausbesuch]').value || '0');
  $('#hbKasse').style.visibility = c != null && c < form.hbKasseCent ? 'visible' : 'hidden';
}

// Was gerade im Formular steht, in derselben Feld-Reihenfolge wie „grund“ in SEITEN.behandlung.
function behandlungStand() {
  const f = $('#behForm');
  return {
    datum: f.datum.value,
    preis: f.preis.value.trim(),
    aufVerordnung: form.aufVerordnung,
    leistungOhne: form.leistungOhne,
    zahlung: form.zahlung,
    eingegangen: f.uewEingegangen.checked,
    dauer: f.dauer.value.trim(),
    belegNr: f.belegNr.value,
    hausbesuch: f.hausbesuch ? f.hausbesuch.value.trim() : '',
    vermerk: f.vermerk.value,
    schmerz: form.schmerz,
    doku: dokuNormal($('#ed').innerHTML),
    striche: form.striche,
  };
}

function behandlungFertig() {
  form.fertig = true;
  return entwurfAblegen(entwurfSchluessel('behandlung', form.pid, form.bid), null);
}

// Eingang einer Überweisung: Beim ersten Häkchen gilt heute als Tag des Eingangs, ein früher gemerkter Tag bleibt.
function uewFelder(ein) {
  const vorher = form.bid ? aktuell(nachId.get(form.bid)) : null;
  if (!ein) return { uewEingegangen: false };
  const am = vorher && vorher.uewEingegangen ? vorher.uewEingangAm : heuteISO();
  return am ? { uewEingegangen: true, uewEingangAm: am } : { uewEingegangen: true };
}

function behandlungAusForm() {
  const f = $('#behForm');
  const preisCent = euroZuCent(f.preis.value);
  if (preisCent == null) throw new Error('Der Preis ist keine gültige Zahl (z. B. 70 oder 70,50).');
  const datum = f.datum.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) throw new Error('Bitte ein Datum wählen.');
  const v = form.vId && form.aufVerordnung ? aktuell(nachId.get(form.vId)) : null;
  const dauer = Number(f.dauer.value);
  if (!Number.isInteger(dauer) || dauer < 1 || dauer > 600) throw new Error('Die Dauer muss eine ganze Zahl in Minuten sein (z. B. 50).');
  let hausbesuchCent = null;
  if (v && v.hausbesuch && f.hausbesuch && f.hausbesuch.value.trim()) {
    hausbesuchCent = euroZuCent(f.hausbesuch.value);
    if (hausbesuchCent == null) throw new Error('Der Betrag für den Hausbesuch ist keine gültige Zahl (z. B. 5).');
  }
  return {
    personId: form.pid,
    verordnungId: v ? form.vId : null,
    datum,
    leistungen: v ? leistungenLautVerordnung(v) : [form.leistungOhne],
    preisCent,
    zahlung: zahlungArt(form.zahlung),
    ...(form.zahlung === 'ueberweisung' ? uewFelder(f.uewEingegangen.checked) : {}),
    dauer,
    belegNr: f.belegNr.value.trim(),
    hausbesuchCent,
    vermerk: f.vermerk.value.trim(),
    schmerz: form.schmerz,
    doku: bereinigeDoku($('#ed').innerHTML),
    striche: form.striche,
  };
}

async function behandlungSpeichern() {
  const daten = behandlungAusForm();
  const alt = form.bid ? nachId.get(form.bid) : null;
  const vSatz = daten.verordnungId ? nachId.get(daten.verordnungId) : null;
  if (alt && JSON.stringify(aktuell(alt)) === JSON.stringify(daten)) { await behandlungFertig(); toast('Nichts geändert.'); location.hash = `#akte/${form.pid}`; return; }
  if (vSatz && (!alt || aktuell(alt).verordnungId !== vSatz.id)) {
    if (zaehler(D, vSatz).fertig && !await frage({ titel: 'Serie schon voll', text: 'Alle Behandlungen dieser Verordnung sind schon eingetragen. Trotzdem darauf buchen?', ja: 'Trotzdem buchen' })) return;
    const vd = aktuell(vSatz).datum;
    if (alt && vd && daten.datum < vd && !await frage({ titel: 'Behandlung vor der Verordnung?', text: `Die Behandlung ist vom ${datumText(daten.datum)}, die Verordnung wurde am ${datumText(vd)} ausgestellt. Stimmt das Datum?`, ja: 'Trotzdem zuordnen' })) return;
  }
  if (alt) {
    // Beim Zuordnen werden Entwürfe von Kleinbetragsrechnungen verworfen.
    const dazu = vSatz && !aktuell(alt).verordnungId ? zuordnen(D, vSatz, [alt]).slice(1) : [];
    await speichern([neueFassung(alt, daten), ...dazu]);
    toast(dazu.length ? 'Gespeichert. Der Entwurf der Kleinbetragsrechnung wurde verworfen.' : 'Gespeichert.');
  } else {
    await speichern([neuerDatensatz('behandlung', daten)]);
    const z = daten.verordnungId ? zaehler(D, nachId.get(daten.verordnungId)) : null;
    toast(z ? (z.fertig ? `Gespeichert. Serie abgeschlossen (${z.gemacht} von ${z.gesamt}), die Sammelrechnung ist fällig.` : `Gespeichert. ${z.gemacht} von ${z.gesamt} Behandlungen.`) : 'Gespeichert.');
  }
  await behandlungFertig();
  aktTab = 'verlauf';
  location.hash = `#akte/${form.pid}`;
}

// ----- Rechnungen -----

let rFilter = 'alle';
const rSatz = id => { const s = nachId.get(id); return s && s.art === 'rechnung' ? s : null; };
const rTitel = (r, inh = rechnungsInhalt(D, r, heuteISO())) => (r.berichtigt ? 'Berichtigte ' + (r.typ === 'sammel' ? 'Sammelrechnung' : belegTitel(r, inh)) : belegTitel(r, inh));
const rName = (r, inhalt) => (inhalt.person ? inhalt.person.name : r.personId && pd(r.personId) && r.typ !== 'klein' ? name(pd(r.personId)) : 'ohne Namen');

function rStatus(s) {
  const r = aktuell(s);
  if (r.status === 'entwurf') return '<span class="pill warn">Entwurf</span>';
  const neu = ersetztDurch(D, s.id);
  return neu ? `<span class="pill">ausgestellt, berichtigt durch <a href="#rechnung/${neu.id}">${esc(aktuell(neu).nummer)}</a></span>` : '<span class="pill">ausgestellt</span>';
}

function rechnungsTabelle(saetze, leer) {
  if (!saetze.length) return `<p class="leer">${leer}</p>`;
  const h = heuteISO();
  const sortiert = [...saetze].sort((a, b) => {
    const x = aktuell(a), y = aktuell(b);
    if ((x.status === 'entwurf') !== (y.status === 'entwurf')) return x.status === 'entwurf' ? -1 : 1;
    return String(y.nummer || angelegtAm(b)).localeCompare(String(x.nummer || angelegtAm(a)));
  });
  return `<div class="scroll"><table class="liste"><thead><tr><th>Name</th><th>Art</th><th>Nr.</th><th>Datum</th><th>Status</th><th class="betrag">Betrag</th></tr></thead><tbody>${sortiert.map(s => {
    const r = aktuell(s);
    const inh = rechnungsInhalt(D, r, h);
    const nm = rName(r, inh);
    const nr = r.nummer ? `Nr. ${r.nummer}` : 'noch ohne Nummer';
    return `<tr><td class="titel"><a href="#rechnung/${s.id}"${inh.person || r.typ !== 'klein' ? '' : ' class="leise"'}>${esc(nm)}</a></td><td class="unter">${esc(rTitel(r, inh))}<span class="nurhandy"> · ${esc(nr)}</span></td><td class="nurpc">${r.nummer ? esc(r.nummer) : '<span class="leise">noch keine</span>'}</td><td data-l="Datum">${esc(datumText(inh.datum))}</td><td data-l="Status">${rStatus(s)}</td><td class="betrag">${esc(centZuEuro(summeCent(inh)))}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

// Knopf bei einer Behandlung: vorhandenen Beleg öffnen oder einen Entwurf anlegen.
// Ohne Verordnung gibt es zur Wahl auch eine Zahlungsbestätigung, wenn die Verordnung noch folgt.
function belegKnopf(s) {
  const b = aktuell(s);
  const da = rechnungenZu(D, { typ: 'zahlung', behandlungId: s.id })[0] || (b.verordnungId ? null : rechnungenZu(D, { typ: 'klein', behandlungId: s.id })[0]);
  if (da) { const r = aktuell(da); return `<a class="btn sm" href="#rechnung/${da.id}" style="text-decoration:none">${esc(rTitel(r))} ${r.nummer ? esc(r.nummer) : '(Entwurf)'}</a>`; }
  const ohneGeld = b.zahlung === 'ueberweisung' && !b.uewEingegangen;
  const zahlung = `<button class="btn sm" type="button" data-aktion="rechnungNeu" data-typ="zahlung" data-id="${s.id}">${ohneGeld ? 'Rechnung' : TYPEN.zahlung}${b.verordnungId ? '' : ' (Verordnung folgt)'}</button>`;
  return b.verordnungId ? zahlung : `<button class="btn sm" type="button" data-aktion="rechnungNeu" data-typ="klein" data-id="${s.id}">${TYPEN.klein}</button>${zahlung}`;
}

function sammelKnopf(vSatz, z) {
  const da = rechnungenZu(D, { typ: 'sammel', verordnungId: vSatz.id })[0];
  if (da) { const r = aktuell(da); return `<a class="btn sm" href="#rechnung/${da.id}" style="text-decoration:none">Sammelrechnung ${r.nummer ? esc(r.nummer) : '(Entwurf)'}</a>`; }
  if (!z.gemacht) return '';
  return `<button class="btn sm ${z.fertig ? 'acc' : ''}" type="button" data-aktion="rechnungNeu" data-typ="sammel" data-id="${vSatz.id}">Sammelrechnung${z.fertig ? '' : ' (Serie läuft noch)'}</button>`;
}

SEITEN.rechnungen = () => {
  const alle = gueltig(D, 'rechnung');
  const pr = praxisDaten(D);
  const jahr = Number(heuteISO().slice(0, 4));
  const filter = [['alle', 'Alle'], ['entwurf', 'Entwürfe'], ['zahlung', 'Zahlungsbestätigungen'], ['sammel', 'Sammelrechnungen'], ['klein', 'Kleinbetragsrechnungen']];
  const liste = alle.filter(s => { const r = aktuell(s); return rFilter === 'alle' || (rFilter === 'entwurf' ? r.status === 'entwurf' : r.typ === rFilter); });
  const faellig = faelligeSammelrechnungen(D);
  const doppelt = doppelteNummern(D);
  const uew = offeneUeberweisungen(D);
  return `<div class="spread"><div><h1>Rechnungen</h1><p class="sub">Eine Nummernreihe für alle Belege, jedes Jahr wieder ab 001. Nächste Nummer: <b>${esc(naechsteNummer(D, jahr, pr.nummerAb))}</b></p></div><button class="btn" type="button" data-aktion="kleinFrei">+ Kleinbetragsrechnung</button></div>
  ${grenzeHtml(jahr)}
  ${!pr.name || !pr.adresse ? '<div class="hint bad" style="margin-bottom:12px"><div><b>Praxis-Daten fehlen</b><span>Name und Adresse stehen auf jeder Rechnung. <a href="#praxis">Praxis-Daten eintragen</a></span></div></div>' : ''}
  ${doppelt.length ? `<div class="hint bad" style="margin-bottom:12px"><div><b>Nummer doppelt vergeben: ${esc(doppelt.join(', '))}</b><span>Das passiert, wenn auf zwei Geräten gleichzeitig ausgestellt wird. Stell Rechnungen nur auf einem Gerät aus und korrigiere eine der beiden.</span></div></div>` : ''}
  ${uew.length ? `<h2 style="margin-top:0">Offene Überweisungen</h2><div class="scroll" style="margin-bottom:20px"><table class="liste" id="uewListe"><thead><tr><th>Name</th><th>Termin</th><th>Offen seit</th><th></th><th class="betrag">Betrag</th></tr></thead><tbody>${uew.map(o => `<tr><td class="titel"><a href="#akte/${o.personId}">${esc(name(pd(o.personId) || {}))}</a></td><td data-l="Termin">${esc(datumText(o.datum))}</td><td data-l="Offen seit">${seitText(tageSeit(o.datum))}</td><td class="knopf"><button type="button" class="btn sm" data-aktion="uewEingegangen" data-id="${o.satz.id}">Eingegangen</button></td><td class="betrag">${esc(centZuEuro(o.betragCent))}</td></tr>`).join('')}<tr class="summe"><td class="titel">Summe offen</td><td></td><td></td><td></td><td class="betrag">${esc(centZuEuro(uew.reduce((a, o) => a + o.betragCent, 0)))}</td></tr></tbody></table></div>` : ''}
  ${faellig.length ? `<h2 style="margin-top:0">Fällig</h2><div class="list" style="margin-bottom:20px">${faellig.map(v => { const x = aktuell(v); return `<div class="hint"><div><b>${esc(name(pd(x.personId) || {}))}: Sammelrechnung</b><span>Serie abgeschlossen, Verordnung vom ${esc(datumText(x.datum))}</span></div><button class="btn sm acc" type="button" data-aktion="rechnungNeu" data-typ="sammel" data-id="${v.id}">Erstellen</button></div>`; }).join('')}</div>` : ''}
  <div class="chips" style="margin-bottom:14px">${filter.map(([k, l]) => `<button type="button" class="chip ${rFilter === k ? 'on' : ''}" data-rfilter="${k}">${l}</button>`).join('')}</div>
  ${rechnungsTabelle(liste, alle.length ? 'Keine Rechnung in dieser Auswahl.' : 'Noch keine Rechnung. Belege entstehen in der Akte: bei einer Behandlung „Zahlungsbestätigung“ oder „Kleinbetragsrechnung“, bei einer Verordnung „Sammelrechnung“.')}`;
};

function grenzeHtml(jahr) {
  const g = grenzeStand(umsatzGewerblich(D, jahr));
  const klasse = { ok: 'ok', nah: '', ueber: 'bad', ueberToleranz: 'bad' }[g.stufe];
  const text = {
    ok: `Kleinunternehmergrenze. Heilmassage zählt nicht mit. Noch ${centZuEuro(g.grenzeCent - g.cent)} frei.`,
    nah: `Die Grenze ist bald erreicht, noch ${centZuEuro(g.grenzeCent - g.cent)} frei. Am besten mit der Steuerberaterin besprechen.`,
    ueber: `Über der Grenze. Bis ${centZuEuro(g.toleranzCent)} (${TOLERANZ_PROZENT} %) bleiben Rechnungen bis Jahresende ohne Umsatzsteuer. Bitte mit der Steuerberaterin besprechen.`,
    ueberToleranz: `Mehr als ${TOLERANZ_PROZENT} % über der Grenze: Ab jetzt sind Rechnungen umsatzsteuerpflichtig. Bitte mit der Steuerberaterin klären.`,
  }[g.stufe];
  return `<div class="hint grenze ${klasse}" style="margin-bottom:12px"><div><b>Gewerbliche Massage ${jahr}: ${centZuEuro(g.cent)} von ${centZuEuro(g.grenzeCent)}</b><span>${text}</span><span class="balken"><i style="width:${Math.min(100, g.prozent)}%"></i></span></div></div>`;
}

SEITEN.rechnung = id => {
  const s = rSatz(id);
  if (!s) return '<h1>Rechnung nicht gefunden</h1><p><a href="#rechnungen">Zu den Rechnungen</a></p>';
  const r = aktuell(s);
  const inh = rechnungsInhalt(D, r, heuteISO());
  const entwurf = r.status === 'entwurf';
  const quelle = r.typ === 'sammel' ? r.verordnungId && nachId.get(r.verordnungId) : (r.behandlungIds || []).some(x => nachId.get(x));
  const knoepfe = entwurf
    ? `<button class="btn" type="button" data-aktion="rechnungVerwerfen" data-id="${s.id}">Entwurf verwerfen</button>${r.inhalt && quelle && !r.berichtigt ? `<button class="btn" type="button" data-aktion="rechnungNeuBilden" data-id="${s.id}">Neu aus der Akte bilden</button>` : ''}${r.typ === 'klein' && !r.inhalt && r.personId ? `<button class="btn" type="button" data-aktion="rechnungName" data-id="${s.id}">${r.mitNamen ? 'Ohne Namen' : 'Mit Namen'}</button>` : ''}<button class="btn" type="button" data-aktion="rechnungBearbeiten" data-id="${s.id}">Bearbeiten</button><button class="btn pri" type="button" data-aktion="rechnungAusstellen" data-id="${s.id}">Ausstellen</button>`
    : `${ersetztDurch(D, s.id) ? '' : `<button class="btn" type="button" data-aktion="rechnungKorrigieren" data-id="${s.id}">Korrigieren</button>`}<button class="btn pri" type="button" data-aktion="drucken">Drucken</button>`;
  const hinweis = entwurf
    ? `<p class="sample noprint">${r.inhalt ? 'Von Hand bearbeitet. Änderungen in der Akte kommen erst mit „Neu aus der Akte bilden“ herein.' : 'Wird bei jedem Öffnen aus der Akte gebildet. „Bearbeiten“ hält den Text fest.'} Die Nummer wird beim Ausstellen vergeben, danach lässt sich die Rechnung nur noch über „Korrigieren“ ändern.</p>`
    : `<p class="sample noprint">Ausgestellt am ${esc(datumText(r.ausgestelltAm))}. Drucken: im Druckfenster A4 wählen, am PC geht dort auch „Als PDF speichern“.</p>`;
  return `<p class="sample noprint" style="margin:0 0 8px"><a href="#rechnungen" style="color:inherit">Rechnungen</a>${r.personId && pd(r.personId) ? ` / <a href="#akte/${r.personId}/rechnungen" style="color:inherit">${esc(name(pd(r.personId)))}</a>` : ''}</p>
  <div class="spread noprint" style="margin-bottom:16px"><div><h1>${esc(rTitel(r))}</h1><p class="sub" style="margin:0">${esc(rName(r, inh))} · ${rStatus(s)}</p></div><span class="row">${knoepfe}</span></div>
  ${papierHtml(r, inh)}${hinweis}`;
};

const rechnungSatz = daten => neuerDatensatz('rechnung', { status: 'entwurf', nummer: null, ausgestelltAm: null, personId: null, verordnungId: null, behandlungIds: [], mitNamen: false, berichtigt: null, inhalt: null, ...daten });

async function rechnungAnlegen(daten) {
  const s = rechnungSatz(daten);
  await speichern([s]);
  location.hash = `#rechnung/${s.id}`;
  return s;
}

// Das Wichtigste, das gedruckt wird, als Übersicht vor dem Ausstellen.
function ausstellenUebersicht(r) {
  const inh = r.inhalt;
  const z = (k, v) => (v ? `<tr><th>${k}</th><td>${v}</td></tr>` : '');
  const p = inh.person, v = inh.verordnung, ps = inh.positionen;
  const hb = ps.reduce((a, x) => a + (Number(x.hausbesuchCent) || 0), 0);
  const zahlung = x => esc(zahlungKurz(x.zahlung) + (bezahlt(x) ? '' : ', offen'));
  let reihen = z('Nummer', `<b>${esc(r.nummer)}</b>`);
  if (r.typ === 'sammel') {
    reihen += z('Patientin', p ? [esc(p.name), p.svnr && `SV-Nr. ${esc(p.svnr)}`, esc(p.kasse)].filter(Boolean).join(' · ') : '');
    reihen += z('Verordnung', v ? [v.datum && `vom ${esc(datumText(v.datum))}`, `${ps.length} von ${v.anzahl || ps.length} Behandlungen`].filter(Boolean).join(', ') : '');
    reihen += z('Termine', ps.map(x => `${esc(datumText(x.datum).slice(0, 6))} ${zahlung(x)}`).join(' · '));
  } else {
    const x = ps[0];
    reihen += z(r.typ === 'klein' ? 'Name' : 'Person', p ? esc(p.name) : (r.typ === 'klein' ? 'ohne Namen' : ''));
    reihen += z('Behandlung', `${esc(datumText(x.datum))} · ${esc(x.text)}`);
    reihen += z('Zahlung', zahlung(x));
  }
  reihen += z(r.typ === 'sammel' ? 'Summe' : 'Betrag', `<b>${esc(centZuEuro(summeCent(inh)))}</b>${hb ? ` (davon Hausbesuch ${esc(centZuEuro(hb))})` : ''}`);
  const punkte = pruefpunkte(r, inh);
  return `<table class="uebersicht">${reihen}</table>
  ${punkte.length ? `<div class="hint"><div><b>Bitte prüfen</b><span>${punkte.map(esc).join('<br>')}</span></div></div>` : ''}
  <p class="sample">Danach lässt sich die Rechnung nur noch über „Korrigieren“ ändern.</p>`;
}

const RECHNUNG_AKTIONEN = {
  async rechnungNeu(a) {
    const { typ, id } = a.dataset;
    const da = typ === 'sammel' ? rechnungenZu(D, { typ, verordnungId: id })[0] : rechnungenZu(D, { typ, behandlungId: id })[0];
    if (da) { location.hash = `#rechnung/${da.id}`; return; }
    if (typ === 'sammel') {
      const v = aktuell(nachId.get(id));
      await rechnungAnlegen({ typ, personId: v.personId, verordnungId: id });
    } else {
      const b = aktuell(nachId.get(id));
      await rechnungAnlegen({ typ, personId: b.personId, verordnungId: b.verordnungId || null, behandlungIds: [id] });
    }
  },
  kleinFrei: () => kleinFreiDialog(),
  async rechnungName(a) {
    const s = rSatz(a.dataset.id);
    await speichern([neueFassung(s, { ...aktuell(s), mitNamen: !aktuell(s).mitNamen })]);
    zeigen();
  },
  async rechnungVerwerfen(a) {
    const s = rSatz(a.dataset.id);
    if (!await frage({ titel: 'Entwurf verwerfen?', text: 'Er verschwindet aus der Liste.', ja: 'Verwerfen', gefahr: true })) return;
    await speichern([neueFassung(s, { ...aktuell(s), storniert: true })]);
    toast('Entwurf verworfen.');
    location.hash = '#rechnungen';
  },
  async rechnungNeuBilden(a) {
    const s = rSatz(a.dataset.id);
    if (!await frage({ titel: 'Text neu aus der Akte bilden?', text: 'Deine Änderungen an diesem Entwurf gehen verloren.', ja: 'Neu bilden', gefahr: true })) return;
    await speichern([neueFassung(s, { ...aktuell(s), inhalt: null })]);
    zeigen();
  },
  rechnungBearbeiten: a => rechnungBearbeitenDialog(rSatz(a.dataset.id)),
  async rechnungAusstellen(a) {
    const s = rSatz(a.dataset.id);
    const neu = ausstellen(D, aktuell(s), heuteISO());
    if (!await frage({ titel: `${rTitel(neu)} ausstellen?`, html: ausstellenUebersicht(neu), ja: 'Ausstellen' })) return;
    await speichern([neueFassung(s, neu)]);
    toast(`Ausgestellt: ${neu.nummer}.`);
    zeigen();
  },
  async rechnungKorrigieren(a) {
    const s = rSatz(a.dataset.id);
    const offen = gueltig(D, 'rechnung').find(x => aktuell(x).status === 'entwurf' && aktuell(x).berichtigt?.altId === s.id);
    if (offen) { location.hash = `#rechnung/${offen.id}`; return; }
    rechnungBearbeitenDialog(rechnungSatz(berichtigungEntwurf(s.id, aktuell(s))), true);
  },
  drucken: () => window.print(),
  tarifeBearbeiten: () => tarifeDialog(),
};

const euroFeld = c => (c == null ? '' : centZuEuro(c).replace(' €', '').replace(/\./g, ''));

// Auswahl der Zahlung in Rechnungen: Überweisung gibt es offen oder eingegangen.
const ZAHLUNG_WAHL = [['bankomat', 'Bankomat'], ['bar', 'bar'], ['ueberweisung', 'Überweisung, offen'], ['ueberweisung-ein', 'Überweisung, eingegangen']];
const zahlungWahl = x => (zahlungArt(x.zahlung) === 'ueberweisung' ? (bezahlt(x) ? 'ueberweisung-ein' : 'ueberweisung') : zahlungArt(x.zahlung));
const zahlungOptionen = x => ZAHLUNG_WAHL.map(([k, l]) => `<option value="${k}" ${zahlungWahl(x) === k ? 'selected' : ''}>${l}</option>`).join('');
const zahlungAusWahl = w => (w === 'ueberweisung-ein' ? { zahlung: 'ueberweisung', eingegangen: true } : { zahlung: zahlungArt(String(w)), eingegangen: w !== 'ueberweisung' });

// neu: der Satz ist noch nicht gespeichert und entsteht erst mit „Übernehmen“.
function rechnungBearbeitenDialog(s, neu = false, schluessel = null) {
  const r = aktuell(s);
  const inh = JSON.parse(JSON.stringify(rechnungsInhalt(D, r, heuteISO())));
  const sammel = r.typ === 'sammel';
  const p = inh.person || { name: '', adresse: '', geburtsdatum: '', svnr: '', kasse: '' };
  const v = inh.verordnung;
  const zeile = (x = { datum: heuteISO(), text: '', zahlung: 'bankomat', beleg: '', betragCent: null, hausbesuchCent: null, vermerk: '' }) => `<div class="prow${sammel ? ' sammel' : ''}">
    <label>Datum<input type="date" name="p_datum" value="${esc(x.datum)}" required></label>
    ${sammel ? '' : `<label class="lang">Leistung<input name="p_text" value="${esc(x.text)}" required></label>`}
    <label>Zahlung<select name="p_zahlung">${zahlungOptionen(x)}</select></label>
    ${sammel ? `<label>Beleg-Nr.<input name="p_beleg" value="${esc(x.beleg)}"></label>` : ''}
    <label>Betrag €<input name="p_betrag" inputmode="decimal" value="${esc(euroFeld(x.betragCent))}" required></label>
    <label>Hausbesuch €<input name="p_hausbesuch" inputmode="decimal" value="${esc(euroFeld(x.hausbesuchCent))}"></label>
    <label class="lang">Vermerk<input name="p_vermerk" value="${esc(x.vermerk)}"></label>
    ${sammel ? '<button type="button" class="btn sm" data-weg aria-label="Zeile entfernen">×</button>' : ''}</div>`;
  const f = dialog(`<h2 style="margin-top:0">${esc(rTitel(r))} ${neu ? 'anlegen' : 'bearbeiten'}</h2>${neu && r.berichtigt ? `<p class="sample">Es entsteht eine berichtigte Rechnung mit neuer Nummer und Verweis auf Nr. ${esc(r.berichtigt.altNummer)}. Die alte bleibt unverändert.</p>` : ''}
  <div class="form">
   ${r.berichtigt ? `<label class="w">Grund der Berichtigung<input name="grund" required value="${esc(r.berichtigt.grund)}" placeholder="z. B. Datum der 4. Behandlung richtiggestellt"></label>` : ''}
   <label>Rechnungsdatum<input type="date" name="datum" required value="${esc(inh.datum)}"></label>
   <label>${r.typ === 'klein' ? 'Name (leer: ohne Namen)' : 'Name'}<input name="name" value="${esc(p.name)}"></label>
   ${sammel ? `<label>Geburtsdatum<input type="date" name="geburtsdatum" value="${esc(p.geburtsdatum)}"></label><label>SV-Nummer<input name="svnr" value="${esc(p.svnr)}"></label><label>Kasse<input name="kasse" value="${esc(p.kasse)}"></label><label class="w">Adresse<input name="adresse" value="${esc(p.adresse)}"></label>` : ''}
   ${v && r.typ !== 'klein' ? `<label>Verordnung vom<input type="date" name="v_datum" value="${esc(v.datum)}"></label><label>Ärztin<input name="v_aerztin" value="${esc(v.aerztin)}"></label>${sammel ? `<label class="w">Diagnose<input name="v_diagnose" value="${esc(v.diagnose)}"></label><label class="w">Leistung je Termin<input name="v_leistung" value="${esc(v.leistung)}"></label>` : ''}` : ''}
   <div class="w"><span class="sample">Positionen</span><div id="pzeilen" class="list" style="margin-top:4px">${inh.positionen.map(zeile).join('')}</div>${sammel ? '<button type="button" class="btn sm" id="pDazu" style="margin-top:6px">+ Termin</button>' : ''}</div>
   <label class="w">Steuerhinweis<input name="steuer" value="${esc(inh.steuerhinweis)}"></label>
  </div>${dialogKnoepfe(neu ? 'Anlegen' : 'Übernehmen')}`, async f => {
    const fd = new FormData(f);
    const alle = k => fd.getAll(k).map(x => String(x).trim());
    const datum = alle('p_datum'), text = alle('p_text'), zahlung = alle('p_zahlung'), beleg = alle('p_beleg'), betrag = alle('p_betrag'), hb = alle('p_hausbesuch'), vermerk = alle('p_vermerk');
    const positionen = datum.map((d, i) => {
      const betragCent = euroZuCent(betrag[i]);
      if (betragCent == null) throw new Error(`Position ${i + 1}: Der Betrag ist keine gültige Zahl.`);
      const hausbesuchCent = hb[i] ? euroZuCent(hb[i]) : null;
      if (hb[i] && hausbesuchCent == null) throw new Error(`Position ${i + 1}: Der Hausbesuch ist keine gültige Zahl.`);
      const alt = inh.positionen[i] || {};
      // Auf der Sammelrechnung behält ein Termin mit abweichender Leistung seinen eigenen Text.
      const eigen = sammel && v && alt.text && alt.text !== v.leistung;
      return { datum: d, text: sammel ? (eigen ? alt.text : v ? String(fd.get('v_leistung') || '') : '') : text[i], lautVerordnung: alt.lautVerordnung || '', hinweis: alt.hinweis || '', dauer: alt.dauer ?? null, ...zahlungAusWahl(zahlung[i]), beleg: sammel ? beleg[i] : '', betragCent, hausbesuchCent, ...(hausbesuchCent && (alt.hausbesuchText || v) ? { hausbesuchText: alt.hausbesuchText || HAUSBESUCH_TEXT } : {}), vermerk: vermerk[i] };
    });
    if (!positionen.length) throw new Error('Mindestens eine Position.');
    const nm = String(fd.get('name') || '').trim();
    const person = r.typ === 'klein' && !nm ? null : { name: nm, adresse: sammel ? String(fd.get('adresse') || '').trim() : '', geburtsdatum: sammel ? String(fd.get('geburtsdatum') || '') : '', svnr: sammel ? String(fd.get('svnr') || '').trim() : '', kasse: sammel ? String(fd.get('kasse') || '').trim() : '' };
    const verordnung = v && r.typ !== 'klein' ? { ...v, datum: String(fd.get('v_datum') || ''), aerztin: String(fd.get('v_aerztin') || '').trim(), ...(sammel ? { diagnose: String(fd.get('v_diagnose') || '').trim(), leistung: String(fd.get('v_leistung') || '').trim() } : {}) } : v;
    const inhalt = { ...inh, datum: String(fd.get('datum')), person, verordnung, positionen, steuerhinweis: String(fd.get('steuer') || '').trim() };
    const daten = { ...aktuell(s), inhalt, mitNamen: r.typ === 'klein' ? !!person : r.mitNamen };
    if (r.berichtigt) daten.berichtigt = { ...r.berichtigt, grund: String(fd.get('grund') || '').trim() };
    if (neu) { await rechnungAnlegen(daten); toast('Berichtigte Rechnung angelegt.'); return; }
    await speichern([neueFassung(s, daten)]);
    toast('Übernommen.');
    zeigen();
  });
  $('#dlg').className = 'breit';
  const dazu = f.querySelector('#pDazu');
  if (dazu) dazu.onclick = () => f.querySelector('#pzeilen').insertAdjacentHTML('beforeend', zeile());
  f.querySelector('#pzeilen').onclick = e => { if (e.target.closest('[data-weg]') && f.querySelectorAll('#pzeilen .prow').length > 1) e.target.closest('.prow').remove(); };
  const altId = neu && r.berichtigt ? r.berichtigt.altId : null;
  entwurfEinrichten(f, {
    schluessel: schluessel || (altId ? `berichtigung/${altId}` : `rechnung/${s.id}`), art: 'rechnung', daten: { rid: altId ? null : s.id, altId },
    anzeige: f => ({ titel: f.name.value.trim() || rTitel(r), unter: `${rTitel(r)} ${neu ? 'anlegen' : 'bearbeiten'}` }),
    vorbereiten: w => zeilenAnpassen(f.querySelector('#pzeilen'), '.prow', w.felder.filter(([n]) => n === 'p_datum').length, zeile),
  });
}

function kleinFreiDialog(schluessel = null) {
  const pr = praxisDaten(D);
  const f = dialog(`<h2 style="margin-top:0">Neue Kleinbetragsrechnung</h2><p class="sample">Ohne Akte, z. B. für eine Einzelmassage. Mit Akte geht es schneller über die Behandlung im Verlauf.</p>
  <div class="form"><label>Datum<input type="date" name="datum" required value="${heuteISO()}"></label>
  <label>Leistung<input name="text" required list="leistungenOhne" value="${esc(LEISTUNGEN_OHNE_VERORDNUNG[0])}"></label>
  <label>Betrag €<input name="betrag" inputmode="decimal" required value="${esc(euroFeld(pr.preise.entspannung))}"></label>
  <label>Zahlung<select name="zahlung">${zahlungOptionen({ zahlung: 'bankomat' })}</select></label>
  <label>Name (leer: ohne Namen)<input name="name"></label></div>
  <datalist id="leistungenOhne">${LEISTUNGEN_OHNE_VERORDNUNG.map(x => `<option value="${esc(x)}">`).join('')}</datalist>${dialogKnoepfe('Entwurf anlegen')}`, async f => {
    const fd = new FormData(f);
    const betragCent = euroZuCent(fd.get('betrag'));
    if (betragCent == null) { toast('Der Betrag ist keine gültige Zahl.', true); return false; }
    const nm = String(fd.get('name') || '').trim();
    const datum = String(fd.get('datum'));
    await rechnungAnlegen({
      typ: 'klein', mitNamen: !!nm,
      inhalt: { datum, praxis: praxisAuszug(pr), person: nm ? { name: nm, adresse: '', geburtsdatum: '', svnr: '', kasse: '' } : null, verordnung: null, behandlungNr: null, positionen: [{ datum, text: String(fd.get('text')).trim(), dauer: null, ...zahlungAusWahl(fd.get('zahlung')), beleg: '', betragCent, hausbesuchCent: null, vermerk: '' }], steuerhinweis: steuerhinweis(pr, false) },
    });
  });
  entwurfEinrichten(f, { schluessel: schluessel || `kleinFrei/${neueId()}`, art: 'kleinFrei', anzeige: f => ({ titel: f.name.value.trim() || 'ohne Namen', unter: 'Kleinbetragsrechnung' }) });
}

// ----- Ausgaben -----

let aJahr = null;
let aKat = 'alle';
const aSatz = id => { const s = nachId.get(id); return s && s.art === 'ausgabe' ? s : null; };

function mieteRechnung(m) {
  return `${centZuEuro(m.fixCent)} + ${m.prozent} % von ${centZuEuro(m.basisCent)} = <b>${centZuEuro(m.cent)}</b>`;
}

SEITEN.ausgaben = () => {
  const heute = heuteISO();
  const js = geldJahre(D, heute);
  if (!js.includes(aJahr)) aJahr = Number(heute.slice(0, 4));
  const imJahr = ausgaben(D, aJahr);
  const kats = KATEGORIEN.filter(k => imJahr.some(s => aktuell(s).kategorie === k.k));
  if (aKat !== 'alle' && !kats.some(k => k.k === aKat)) aKat = 'alle';
  const liste = imJahr.filter(s => aKat === 'alle' || aktuell(s).kategorie === aKat);
  const summe = liste.reduce((a, s) => a + (Number(aktuell(s).betragCent) || 0), 0);
  const ohneFoto = imJahr.filter(s => !aktuell(s).foto).length;
  const pr = praxisDaten(D);
  const offen = pr.mieteFixCent || pr.mieteProzent ? mieteOffen(D, heute) : [];
  return `<div class="spread"><div><h1>Ausgaben</h1><p class="sub">Alles, was die Praxis kostet. Jede Kategorie gehört zu einer Kennzahl der Steuererklärung.</p></div><span class="row"><button class="btn" type="button" data-aktion="mieteNeu">+ Miete</button><button class="btn pri" type="button" data-aktion="ausgabeNeu">+ Ausgabe</button></span></div>
  ${offen.length ? `<div class="list" style="margin-bottom:16px">${offen.map(m => { const v = mieteVorschlag(D, m); return `<div class="hint mitknopf"><div><b>Miete ${esc(monatText(m))} noch nicht eingetragen</b><span>${mieteRechnung(v)}</span></div><button class="btn sm acc" type="button" data-aktion="mieteEintragen" data-monat="${m}">Eintragen</button></div>`; }).join('')}</div>` : ''}
  <div class="summen"><div class="card"><span class="sample">Ausgaben ${aJahr}${aKat === 'alle' ? '' : `, ${esc(kategorie(aKat).kurz)}`}</span><b>${centZuEuro(summe)}</b></div><div class="card"><span class="sample">Ohne Foto vom Beleg</span><b>${ohneFoto}</b></div></div>
  <div class="chips" style="margin-bottom:14px">${js.map(j => `<button type="button" class="chip ${j === aJahr ? 'on' : ''}" data-ajahr="${j}">${j}</button>`).join('')}<span class="chipluecke"></span><button type="button" class="chip ${aKat === 'alle' ? 'on' : ''}" data-akat="alle">Alle</button>${kats.map(k => `<button type="button" class="chip ${aKat === k.k ? 'on' : ''}" data-akat="${k.k}">${esc(k.kurz)}</button>`).join('')}</div>
  ${liste.length ? `<div class="scroll"><table class="liste"><thead><tr><th>Wofür</th><th>Kategorie</th><th>Datum</th><th>Bezahlt</th><th>Beleg</th><th class="betrag">Betrag</th></tr></thead><tbody>${liste.map(s => {
    const a = aktuell(s), k = kategorie(a.kategorie);
    return `<tr><td class="titel"><a href="#ausgaben" data-aktion="ausgabe" data-id="${s.id}">${esc(a.wofuer || k.name)}</a>${ueberGwgGrenze(a) ? ' <span class="pill bad">über 1.000 €</span>' : ''}</td><td class="unter">${esc(k.kurz)} · Kennzahl ${k.kz}</td><td data-l="Datum">${esc(datumText(a.datum))}</td><td data-l="Bezahlt">${a.bezahlt ? esc(bezahltText(a.bezahlt)) : '<span class="leise">—</span>'}</td><td data-l="Beleg">${a.foto ? '<span class="gut">Foto</span>' : '<span class="fehltleise">fehlt</span>'}</td><td class="betrag">${centZuEuro(Number(a.betragCent) || 0)}</td></tr>`;
  }).join('')}</tbody></table></div>` : `<p class="leer">${imJahr.length ? 'Keine Ausgabe in dieser Auswahl.' : `Noch keine Ausgaben für ${aJahr}. Trag sie mit „+ Ausgabe“ ein, die Miete mit „+ Miete“.`}</p>`}`;
};

// Fenster für eine neue oder bestehende Ausgabe. vorgabe: Werte für eine neue (z. B. Miete).
function ausgabeDialog(id = null, vorgabe = {}, schluessel = null) {
  const alt = id ? aSatz(id) : null;
  if (id && !alt) return false;
  const a = alt ? aktuell(alt) : { datum: heuteISO(), betragCent: null, wofuer: '', kategorie: '', bezahlt: '', foto: null, mieteMonat: null, ...vorgabe };
  const miete = a.kategorie === 'miete' && a.mieteMonat ? mieteVorschlag(D, a.mieteMonat) : null;
  const f = dialog(`<h2 style="margin:0 0 12px">${alt ? 'Ausgabe ändern' : 'Neue Ausgabe'}</h2>
  <div class="form"><label class="w">Wofür<input name="wofuer" required value="${esc(a.wofuer)}" placeholder="z. B. Massageöl"></label>
  <label>Datum (bezahlt am)<input name="datum" type="date" required value="${esc(a.datum)}"></label>
  <label>Betrag €<input name="betrag" inputmode="decimal" required value="${esc(euroFeld(a.betragCent))}"></label>
  <div class="w spalte"><span class="kopfzeile"><label for="ausgKat">Kategorie</label><button type="button" class="btn sm" id="wieLetztes">Wie letztes Mal</button></span><select id="ausgKat" name="kategorie" required><option value="">bitte wählen</option>${KATEGORIEN.map(k => `<option value="${k.k}" ${a.kategorie === k.k ? 'selected' : ''}>${esc(k.name)} · ${k.kz}</option>`).join('')}</select></div>
  <label class="w">Bezahlt<select name="bezahlt">${BEZAHLT.map(([k, l]) => `<option value="${k}" ${(a.bezahlt || '') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
  <div class="w"><span class="kopfzeile">Foto vom Beleg</span>${fotoWahl()}</div>${a.foto ? `<details class="w"><summary class="sample" style="cursor:pointer">Gespeichertes Foto (ein neues ersetzt es)</summary><img class="foto" src="${a.foto}" alt="Foto vom Beleg"></details>` : ''}
  <p class="w sample ausghinweis" id="ausgHinweis"></p></div>
  <div class="save">${alt ? '<button class="btn" type="button" id="ausgWeg">Entfernen</button>' : ''}<button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">${alt ? 'Speichern' : 'Eintragen'}</button></div>`, async f => {
    const fd = new FormData(f);
    const betragCent = euroZuCent(fd.get('betrag'));
    if (betragCent == null) { toast('Der Betrag ist keine gültige Zahl (z. B. 64,90).', true); return false; }
    const k = String(fd.get('kategorie'));
    const daten = {
      datum: String(fd.get('datum')),
      betragCent,
      wofuer: String(fd.get('wofuer') || '').trim(),
      kategorie: k,
      bezahlt: String(fd.get('bezahlt') || ''),
      foto: (await gewaehltesBild(f)) || a.foto || null,
      mieteMonat: k === 'miete' ? a.mieteMonat || null : null,
    };
    if (alt && JSON.stringify(daten) === JSON.stringify(aktuell(alt))) { toast('Nichts geändert.'); return; }
    await speichern([alt ? neueFassung(alt, daten) : neuerDatensatz('ausgabe', daten)]);
    aJahr = Number(daten.datum.slice(0, 4));
    toast(alt ? 'Ausgabe geändert.' : 'Ausgabe eingetragen.');
    zeigen();
  });
  // Der Hinweis hat immer seinen Platz, damit beim Wechsel der Kategorie nichts springt.
  const hinweis = () => {
    const c = euroZuCent(f.betrag.value);
    const h = f.querySelector('#ausgHinweis');
    h.classList.remove('fehlertext');
    if (f.kategorie.value === 'geraete' && c != null && c > GWG_GRENZE_CENT) { h.innerHTML = 'Über 1.000 € wird ein Gerät abgeschrieben. Das kann das Tool noch nicht: bitte Bescheid geben.'; h.classList.add('fehlertext'); }
    else if (f.kategorie.value === 'miete' && miete) h.innerHTML = `Miete ${esc(monatText(miete.monat))}: ${mieteRechnung(miete)}`;
    else if (f.kategorie.value) h.textContent = `Zählt zur Kennzahl ${kategorie(f.kategorie.value).kz}: ${kennzahlName(kategorie(f.kategorie.value).kz)}.`;
    else h.textContent = 'Die Kategorie bestimmt die Kennzahl in der Steuererklärung.';
    f.querySelector('#wieLetztes').disabled = !(f.kategorie.value && letzteAusgabe(D, f.kategorie.value));
  };
  f.kategorie.addEventListener('change', hinweis);
  f.betrag.addEventListener('input', hinweis);
  f.querySelector('#wieLetztes').onclick = () => {
    const l = letzteAusgabe(D, f.kategorie.value);
    if (!l) return;
    f.wofuer.value = l.wofuer || '';
    f.betrag.value = euroFeld(l.betragCent);
    f.bezahlt.value = l.bezahlt || '';
    hinweis(); entwurfBald();
  };
  const weg = f.querySelector('#ausgWeg');
  if (weg) weg.onclick = async () => {
    if (!await frage({ titel: 'Ausgabe entfernen?', text: 'Sie zählt dann nicht mehr zur Jahresabrechnung.', ja: 'Entfernen', gefahr: true })) return;
    await speichern([neueFassung(alt, { ...aktuell(alt), storniert: true })]);
    f._entwurf?.fertig();
    $('#dlg').close(); toast('Ausgabe entfernt.'); zeigen();
  };
  hinweis();
  entwurfEinrichten(f, {
    schluessel: schluessel || `ausgabe/${id || neueId()}`, art: 'ausgabe', daten: { id, vorgabe },
    anzeige: f => ({ titel: f.wofuer.value.trim() || 'Ausgabe', unter: alt ? 'Ausgabe ändern' : 'Neue Ausgabe' }),
  });
  setTimeout(hinweis, 0);
}

const mieteAusgabe = m => { const v = mieteVorschlag(D, m); return { kategorie: 'miete', mieteMonat: m, wofuer: `Miete ${monatText(m)}`, betragCent: v.cent }; };

// Miete für einen Monat wählen; danach öffnet sich das Fenster der Ausgabe mit dem berechneten Betrag.
function mieteDialog() {
  const pr = praxisDaten(D);
  if (!pr.mieteFixCent && !pr.mieteProzent) {
    toast('Bitte zuerst in den Praxis-Daten eintragen, wie sich die Miete berechnet.', true);
    location.hash = '#praxis';
    return;
  }
  const vormonat = plusMonat(heuteISO().slice(0, 7), -1);
  const eingetragen = new Set(gueltig(D, 'ausgabe').map(aktuell).filter(x => x.kategorie === 'miete').map(x => x.mieteMonat));
  const monate = Array.from({ length: 14 }, (_, i) => plusMonat(vormonat, 1 - i));
  const wahl = mieteOffen(D, heuteISO())[0] || (eingetragen.has(vormonat) ? monate[0] : vormonat);
  const f = dialog(`<h2 style="margin:0 0 12px">Miete eintragen</h2><div class="form"><label class="w">Für den Monat<select name="monat">${monate.map(m => `<option value="${m}" ${m === wahl ? 'selected' : ''}>${esc(monatText(m))}${eingetragen.has(m) ? ' (schon eingetragen)' : ''}</option>`).join('')}</select></label>
  <p class="w" id="mieteText"></p><p class="w sample">Fixbetrag und Anteil stehen in den <a href="#praxis">Praxis-Daten</a>. Gezählt werden die Behandlungen in der Praxis, ohne Hausbesuche und Stornos.</p></div>${dialogKnoepfe('Weiter')}`, () => {
    setTimeout(() => ausgabeDialog(null, mieteAusgabe(f.monat.value)), 0);
  });
  const zeig = () => { f.querySelector('#mieteText').innerHTML = mieteRechnung(mieteVorschlag(D, f.monat.value)); };
  f.monat.onchange = zeig; zeig();
}

// ----- Jahresabrechnung -----

let jJahr = null;

SEITEN.jahr = () => {
  const js = geldJahre(D, heuteISO());
  if (!js.includes(jJahr)) jJahr = Number(heuteISO().slice(0, 4));
  const j = jahresabrechnung(D, jJahr);
  const max = Math.max(1, ...j.proMonat.map(m => m.heilmassage + m.gewerblich));
  const offenCent = j.offeneUeberweisungen.reduce((a, o) => a + o.betragCent, 0);
  const zeile = (kz, text, cent, klasse = '') => `<tr class="${klasse}"><td>${kz ? `<b>${kz}</b>` : ''}</td><td>${esc(text)}</td><td class="r">${centZuEuro(cent)}</td></tr>`;
  const besser = w => (j.pauschale.moeglich && j.guenstiger === w && j.unterschiedCent > 0 ? `<span class="pill ok">günstiger um ${centZuEuro(j.unterschiedCent)}</span>` : '');
  return `<div class="spread"><div><h1>Jahresabrechnung ${jJahr}</h1><p class="sub">Einnahmen-Ausgaben-Rechnung: Es zählt, was im Jahr bezahlt wurde.</p></div><button class="btn" type="button" data-aktion="excel">Excel herunterladen</button></div>
  <div class="chips" style="margin-bottom:14px">${js.map(x => `<button type="button" class="chip ${x === jJahr ? 'on' : ''}" data-jjahr="${x}">${x}</button>`).join('')}</div>
  <div class="summen drei"><div class="card"><span class="sample">Einnahmen</span><b>${centZuEuro(j.einnahmenCent)}</b></div><div class="card"><span class="sample">Ausgaben</span><b>${centZuEuro(j.ausgabenCent)}</b></div><div class="card"><span class="sample">Gewinn vor Freibetrag</span><b>${centZuEuro(j.gewinnCent)}</b></div></div>
  ${j.offeneUeberweisungen.length ? `<div class="hint" style="margin-top:10px"><div><b>Noch offen: ${j.offeneUeberweisungen.length === 1 ? '1 Überweisung' : `${j.offeneUeberweisungen.length} Überweisungen`}, ${centZuEuro(offenCent)}</b><span>Sie zählen erst in dem Jahr, in dem das Geld eingeht. <a href="#rechnungen">Zu den offenen Überweisungen</a></span></div></div>` : ''}
  ${j.geraeteUeberGrenze.length ? `<div class="hint bad" style="margin-top:10px"><div><b>Gerät über 1.000 €</b><span>${j.geraeteUeberGrenze.map(a => esc(a.wofuer)).join(', ')}: muss über mehrere Jahre abgeschrieben werden. Das kann das Tool noch nicht, die Zahlen unten stimmen deshalb nicht.</span></div></div>` : ''}
  <div class="jahrzwei">
  <div><h2>Einnahmen pro Monat</h2><div class="monate" role="img" aria-label="Einnahmen pro Monat">${j.proMonat.map((m, i) => `<div title="${esc(MONATE[i])}: ${esc(centZuEuro(m.heilmassage + m.gewerblich))}"><i class="gew" style="height:${(m.gewerblich / max * 100).toFixed(2)}%"></i><i style="height:${(m.heilmassage / max * 100).toFixed(2)}%"></i></div>`).join('')}</div>
  <div class="monatsnamen">${MONATE.map(m => `<span>${esc(m.slice(0, 3))}</span>`).join('')}</div>
  <div class="legende"><span>Heilmassage (mit Verordnung)</span><span class="gew">gewerblich</span></div></div>
  <div><h2>Einnahmen nach Art</h2><table class="kz"><tbody>
  ${zeile('', 'Heilmassage (mit Verordnung)', j.nachArt.heilmassage)}${zeile('', 'Massage ohne Verordnung', j.nachArt.gewerblich)}${j.nachArt.klein ? zeile('', 'Kleinbetragsrechnungen ohne Akte', j.nachArt.klein) : ''}${j.nachArt.hausbesuch ? zeile('', 'Hausbesuch-Zuschläge', j.nachArt.hausbesuch) : ''}
  ${zeile('', 'Summe', j.einnahmenCent, 'end')}</tbody></table>
  <p class="sample">Umsatz ohne Verordnung für die Kleinunternehmergrenze: ${centZuEuro(j.grenze.cent)} von ${centZuEuro(j.grenze.grenzeCent)} (${j.grenze.prozent} %).</p></div></div>
  <h2>Zwei Wege für die Steuererklärung</h2>
  <div class="jahrzwei">
  <div class="card weg ${besser('e1a') ? 'besser' : ''}"><div class="spread"><b>Weg 1: alle Ausgaben <span class="nw">(Formular E1a)</span></b>${besser('e1a')}</div>
  <table class="kz"><thead><tr><th>Kennzahl</th><th>Bezeichnung</th><th class="r">Betrag</th></tr></thead><tbody>
  ${j.e1a.zeilen.map(([kz, c]) => zeile(kz, kennzahlName(kz), c)).join('')}
  ${zeile('', 'Gewinn', j.e1a.gewinnCent, 'end')}${zeile('', `Grundfreibetrag ${GRUNDFREIBETRAG_PROZENT} %`, -j.e1a.freibetragCent)}${zeile('', 'Gewinn nach Freibetrag', j.e1a.ergebnisCent, 'end')}</tbody></table></div>
  <div class="card weg ${besser('pauschale') ? 'besser' : ''}"><div class="spread"><b>Weg 2: Pauschale für Kleinunternehmen <span class="nw">(E1a-K)</span></b>${besser('pauschale')}</div>
  ${j.pauschale.moeglich ? `<table class="kz"><thead><tr><th></th><th>Bezeichnung</th><th class="r">Betrag</th></tr></thead><tbody>
  ${zeile('', 'Einnahmen', j.pauschale.einnahmenCent)}${zeile('', `Pauschale ${PAUSCHALE_PROZENT} % (Dienstleistung, höchstens ${centZuEuro(PAUSCHALE_HOECHST_CENT)})`, -j.pauschale.pauschaleCent)}${zeile('', 'SVS-Beiträge', -j.pauschale.svsCent)}
  ${zeile('', 'Gewinn', j.pauschale.gewinnCent, 'end')}${zeile('', `Grundfreibetrag ${GRUNDFREIBETRAG_PROZENT} %`, -j.pauschale.freibetragCent)}${zeile('', 'Gewinn nach Freibetrag', j.pauschale.ergebnisCent, 'end')}</tbody></table>
  <p class="sample">Miete, Material, Fahrten und Geräte sind in der Pauschale schon enthalten. Wer die Pauschale freiwillig wieder verlässt, kann sie drei Jahre lang nicht wählen.</p>` : '<p>Nicht möglich: Der Umsatz ohne Verordnung liegt über der Kleinunternehmergrenze samt Toleranz.</p>'}</div></div>
  <p class="sample" style="margin-top:16px">Der Gewinn nach Freibetrag kommt in die Steuererklärung; die Einkommensteuer rechnet das Finanzamt mit allen Einkünften. Kennzahlen laut Formular des Finanzministeriums 2025, vor der Abgabe für das jeweilige Jahr prüfen.</p>`;
};

function excelHerunterladen() {
  herunterladen(xlsx(jahresBlaetter(D, jJahr)), `Jahresabrechnung-${jJahr}.xlsx`);
  toast('Excel-Datei heruntergeladen.');
}

// Überweisung eingegangen: Das Datum zählt für die Jahresabrechnung.
function uewEingangDialog(id) {
  const s = nachId.get(id);
  if (!s) return;
  const b = aktuell(s);
  dialog(`<h2 style="margin:0 0 12px">Überweisung eingegangen</h2><p>${esc(name(pd(b.personId) || {}))}, Termin vom ${esc(datumText(b.datum))}, ${esc(centZuEuro((b.preisCent || 0) + (b.hausbesuchCent || 0)))}</p>
  <div class="form"><label>Eingegangen am<input name="am" type="date" required value="${heuteISO()}"></label><p class="sample" style="align-self:end">Für die Jahresabrechnung zählt dieser Tag.</p></div>${dialogKnoepfe('Eingegangen')}`, async f => {
    await speichern([neueFassung(s, { ...aktuell(s), uewEingegangen: true, uewEingangAm: f.am.value })]);
    toast('Überweisung als eingegangen markiert.'); zeigen();
  });
}

// ----- Praxis-Daten -----

const PRAXIS_FELDER = [
  ['Praxis', [['name', 'Name'], ['beruf', 'Berufsbezeichnung'], ['adresse', 'Adresse', 'w'], ['ort', 'Ort für das Rechnungsdatum'], ['telefon', 'Telefon'], ['email', 'E-Mail', 'w']]],
  ['Bankverbindung', [['iban', 'IBAN', 'w'], ['bic', 'BIC'], ['bank', 'Bank']]],
  ['Steuerhinweise', [['steuerMitVerordnung', 'Mit Verordnung', 'w', 2], ['steuerOhneVerordnung', 'Ohne Verordnung', 'w', 2]]],
];
const PREIS_FELDER = [['heilmassage', 'Heilmassage, Vorgabe mit Verordnung'], ['lymphdrainage', 'Lymphdrainage (Termintyp)'], ['entspannung', 'Entspannungsmassage'], ['team', 'Massage fürs Team']];

const SMS_FELDER = [['smsBestaetigung', 'Bestätigung nach der Buchung'], ['smsBestaetigungHausbesuch', 'Bestätigung bei Hausbesuch'], ['smsErinnerung', 'Erinnerung vor dem Termin']];
function smsBeispiel(vorlage, pr) {
  const h = heuteISO();
  return smsText(vorlage, { datum: plusTage(h, ((2 - wochentag(h) + 7) % 7) || 7), uhrzeit: '14:00' }, { vorname: 'Anna', nachname: 'Beispiel' }, pr);
}

SEITEN.praxis = () => {
  const pr = praxisDaten(D);
  const s = praxisSatz(D);
  const jahr = Number(heuteISO().slice(0, 4));
  return `<form id="praxisForm"><div class="spread"><div><h1>Praxis-Daten</h1><p class="sub">Alles, was auf jeder Rechnung gleich ist, an einer Stelle. Gilt für Entwürfe und künftige Rechnungen. Ausgestellte behalten ihre Angaben.${s ? ` Zuletzt geändert am ${esc(zeitText(geaendertAm(s)))}.` : ''}</p></div><button class="btn pri" type="submit">Speichern</button></div>
  <div class="form schmal">
  ${PRAXIS_FELDER.map(([titel, felder]) => `<h3>${titel}</h3>${felder.map(([k, l, w, zeilen]) => `<label class="${w || ''}">${l}${zeilen ? `<textarea name="${k}" rows="${zeilen}">${esc(pr[k])}</textarea>` : `<input name="${k}" value="${esc(pr[k])}">`}</label>`).join('')}`).join('')}
  <h3>Rechnungsnummern</h3>
  <label>Nächste Nummer ab<input name="nummerAb" value="${esc(pr.nummerAb)}" placeholder="${esc(naechsteNummer(D, jahr))}"></label>
  <p class="sample" style="align-self:end">Leer lassen, dann zählt das Tool einfach weiter. Mit z. B. ${jahr}-050 schließt du an bisherige Nummern an.</p>
  <h3>Vorgaben für neue Behandlungen</h3>
  ${PREIS_FELDER.map(([k, l]) => `<label>${l} (€)<input name="preis_${k}" inputmode="decimal" value="${esc(euroFeld(pr.preise[k]))}"></label>`).join('')}
  <label>Behandlungsdauer (Min.)<input name="dauerMin" type="number" min="1" max="600" value="${esc(pr.dauerMin)}"></label>
  <label>Hausbesuch-Zuschlag (€)<input name="hausbesuch" inputmode="decimal" value="${esc(euroFeld(pr.hausbesuchCent))}"></label>
  <p class="sample w">Bei einer Verordnung mit Hausbesuch bleibt der Gesamtpreis (Preis plus Zuschlag). Der Hausbesuch bekommt mindestens den Betrag der Kasse aus der <a href="#kassen">Kassen-Info</a>, die Behandlung den Rest. Danach gilt die Aufteilung der letzten Behandlung der Person.</p>
  <h3>Miete</h3>
  <label>Fixbetrag pro Monat (€)<input name="mieteFix" inputmode="decimal" value="${esc(euroFeld(pr.mieteFixCent))}"></label>
  <label>Anteil an den Behandlungen (%)<input name="mieteProzent" inputmode="decimal" value="${esc(String(pr.mieteProzent).replace('.', ','))}"></label>
  <p class="sample w">Daraus schlägt das Tool unter <a href="#ausgaben">Ausgaben</a> jeden Monat die Miete vor: Fixbetrag plus Anteil an den Behandlungen in der Praxis, ohne Hausbesuche und Stornos.</p>
  <h3>Kalender</h3>
  <label>Termindauer (Min.)<input name="terminMin" type="number" min="5" max="600" value="${esc(pr.terminMin)}"></label>
  <p class="sample" style="align-self:end">Vorgabe für neue Termine im Kalender, samt Puffer. Die freien Plätze werden damit gezählt. Die Behandlungsdauer ist die Vorgabe für die erste Behandlung einer Serie, danach gilt die Dauer der letzten Behandlung. Auf den Belegen wird mit Heilmassage auf die Dauer der Behandlung aufgefüllt.</p>
  <h3>SMS</h3>
  ${SMS_FELDER.map(([k, l]) => `<label class="w">${l}<textarea name="${k}" rows="4">${esc(pr[k])}</textarea></label><p class="sample w smsvorschau" data-vorschau="${k}">${esc(smsBeispiel(pr[k], pr))}</p>`).join('')}
  <label class="haken w"><input type="checkbox" name="smsGleichAbhaken" ${pr.smsGleichAbhaken === true ? 'checked' : ''}><span>Beim Tippen auf „SMS“ gleich als verschickt abhaken<span class="sample" style="display:block;font-size:14px">Sonst setzt du das Häkchen „verschickt“ auf „Heute“ selbst, wenn die SMS wirklich draußen ist.</span></span></label>
  <p class="sample w">Platzhalter: ${SMS_PLATZHALTER.join(', ')}. {Adresse} kommt aus Adresse und Ort oben, {Absender} ist das erste Wort deines Namens. Die Bestätigung bei Hausbesuch bekommen Personen mit dem Häkchen „Hausbesuch“ in den Stammdaten. Die Vorschau zeigt den Text am Beispiel von Anna Beispiel. Ein leeres Feld setzt den Vorschlag des Tools wieder ein.</p>
  </div>
  <p class="sample">Die Kassen-Tarife änderst du im Reiter <a href="#kassen">Kassen-Info</a>.</p>
  <div class="save"><button class="btn pri" type="submit">Speichern</button></div></form>`;
};

async function praxisSpeichern(f) {
  const fd = new FormData(f);
  const alt = praxisSatz(D);
  const daten = { ...(alt ? aktuell(alt) : {}) };
  for (const [, felder] of PRAXIS_FELDER) for (const [k] of felder) daten[k] = String(fd.get(k) || '').replace(/\s*\n\s*/g, ' ').trim();
  const nummerAb = String(fd.get('nummerAb') || '').trim();
  if (nummerAb && !nummerTeile(nummerAb)) throw new Error('Die Nummer bitte im Format 2026-050 eintragen.');
  daten.nummerAb = nummerAb;
  daten.preise = {};
  for (const [k, l] of PREIS_FELDER) {
    const c = euroZuCent(fd.get('preis_' + k));
    if (c == null) throw new Error(`${l}: Der Preis ist keine gültige Zahl.`);
    daten.preise[k] = c;
  }
  const dauer = Number(fd.get('dauerMin'));
  if (!Number.isInteger(dauer) || dauer < 1) throw new Error('Die Dauer muss eine ganze Zahl in Minuten sein.');
  daten.dauerMin = dauer;
  const terminMin = Number(fd.get('terminMin'));
  if (!Number.isInteger(terminMin) || terminMin < 5 || terminMin > 600) throw new Error('Die Termindauer muss eine ganze Zahl in Minuten sein (5 bis 600).');
  daten.terminMin = terminMin;
  const mf = euroZuCent(fd.get('mieteFix') || '0');
  if (mf == null) throw new Error('Der Fixbetrag der Miete ist keine gültige Zahl.');
  daten.mieteFixCent = mf;
  const mp = Number(String(fd.get('mieteProzent') || '0').replace(',', '.'));
  if (!(mp >= 0 && mp <= 100)) throw new Error('Der Anteil der Miete muss zwischen 0 und 100 % liegen.');
  daten.mieteProzent = mp;
  const hb = euroZuCent(fd.get('hausbesuch'));
  if (hb == null) throw new Error('Der Hausbesuch-Zuschlag ist keine gültige Zahl.');
  daten.hausbesuchCent = hb;
  for (const [k] of SMS_FELDER) daten[k] = String(fd.get(k) || '').trim() || SMS_VORLAGEN[k];
  daten.smsGleichAbhaken = fd.get('smsGleichAbhaken') === 'on';
  if (alt && JSON.stringify(aktuell(alt)) === JSON.stringify(daten)) { f._entwurf?.fertig(); toast('Nichts geändert.'); zeigen('praxis'); return; }
  await speichern([alt ? neueFassung(alt, daten) : { ...neuerDatensatz('praxis', daten), id: PRAXIS_ID }]);
  f._entwurf?.fertig();
  toast('Praxis-Daten gespeichert.');
  zeigen('praxis');
}

// ----- Kassen-Info -----

SEITEN.kassen = () => {
  const pr = praxisDaten(D);
  const t = tarife(pr);
  return `<h1>Kassen-Info</h1><p class="sub">Zum Nachschauen: was auf die Verordnung gehört und was die Kassen zurückzahlen</p>
  <div class="grid2"><section class="card"><h2 style="margin-top:0">Verordnung mit dem höchsten ÖGK-Zuschuss</h2>
  <p style="font-size:20px;margin:0 0 8px"><b>10× Heilmassage 20 Min + 10× Bindegewebsmassage 20 Min</b></p>
  <p>ergibt <b>15,40 €</b> pro Termin. Bei Lymphödem: <b>Manuelle Lymphdrainage 45 Min</b> = 16,90 €.</p>
  <p class="sample">Auf der Verordnung müssen stehen: Anzahl, Bezeichnung, Dauer, Diagnose. Pro Verordnung höchstens zwei verschiedene Maßnahmen. Verschiedene Leistungen dürfen am selben Termin kombiniert werden, dieselbe zweimal nicht. Hausbesuch nur, wenn er verordnet ist, dann als Zuschlag pro Termin.</p></section>
  <section class="card"><h2 style="margin-top:0">Bewilligung und Fristen</h2><div class="scroll"><table class="stack"><thead><tr><th>Kasse</th><th>Bewilligung</th><th>Beginn</th></tr></thead><tbody>
  <tr><td data-l="Kasse">ÖGK</td><td data-l="Bewilligung">nein (bis mind. 30.6.2027)</td><td data-l="Beginn">Empfehlung binnen 30 Tagen</td></tr>
  <tr><td data-l="Kasse">BVAEB</td><td data-l="Bewilligung">nein</td><td data-l="Beginn">binnen 1 Monat; Unterschrift der Patientin</td></tr>
  <tr><td data-l="Kasse">SVS</td><td data-l="Bewilligung"><b>ja, vorher</b></td><td data-l="Beginn">binnen 3 Monaten ab Bewilligung</td></tr></tbody></table></div></section></div>
  <h2>Zuschüsse pro Sitzung</h2><div class="scroll"><table class="stack"><thead><tr><th>Leistung</th>${KASSEN_SPALTEN.map(k => `<th>${k}</th>`).join('')}</tr></thead><tbody>
  ${t.map(z => `<tr><td data-l="Leistung"><b>${esc(z[0])}</b></td>${KASSEN_SPALTEN.map((k, i) => `<td data-l="${k}">${esc(z[i + 1])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <p class="sample">${pr.tarife ? 'Von dir geändert.' : 'Stand: ÖGK ab 1.1.2025 (2026 unverändert), BVAEB 2026, SVS ab 1.1.2026. Quelle: WKO „Heilmasseurzuschüsse nach Kassen 2026“. Die SVS-Lymphdrainage 50 Min gibt es nicht mehr.'}</p>
  <h2>Rechnungen übergeben</h2><div class="card"><p style="margin:0">Ausdrucken und übergeben. Die Patientin kann das Papier abfotografieren und in der Kassen-App hochladen. Nie unverschlüsselt per E-Mail, auch nicht mit Einverständnis.</p></div>
  <div class="row" style="margin-top:16px"><button class="btn" type="button" data-aktion="tarifeBearbeiten">Tarife bearbeiten</button></div>`;
};

function tarifeDialog(schluessel = null) {
  const pr = praxisDaten(D);
  const t = tarife(pr);
  const f = dialog(`<h2 style="margin-top:0">Tarife bearbeiten</h2><p class="sample">Wenn die Kassen neue Tarife veröffentlichen. Text frei, z. B. „10,60 €“.</p>
  <div class="scroll"><table class="tarifedit"><thead><tr><th>Leistung</th>${KASSEN_SPALTEN.map(k => `<th>${k}</th>`).join('')}</tr></thead><tbody>${t.map(z => `<tr>${z.map(c => `<td><input name="t" value="${esc(c)}"></td>`).join('')}</tr>`).join('')}</tbody></table></div>
  <div class="save"><button class="btn" type="button" id="tarifVorgabe">Auf WKO-Stand 2026 zurücksetzen</button><button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`, async f => {
    const werte = new FormData(f).getAll('t').map(x => String(x).trim());
    const n = KASSEN_SPALTEN.length + 1;
    const neu = [];
    for (let i = 0; i < werte.length; i += n) neu.push(werte.slice(i, i + n));
    await tarifeSpeichern(JSON.stringify(neu) === JSON.stringify(KASSEN_TARIFE) ? null : neu);
  });
  $('#dlg').className = 'breit';
  f.querySelector('#tarifVorgabe').onclick = async () => {
    if (!await frage({ titel: 'Tarife zurücksetzen?', text: 'Alle Tarife werden auf den WKO-Stand 2026 gesetzt. Deine Änderungen gehen verloren.', ja: 'Zurücksetzen', gefahr: true })) return;
    f._entwurf.fertig();
    $('#dlg').close();
    try { await tarifeSpeichern(null); } catch (err) { zeigeFehler(err); }
  };
  entwurfEinrichten(f, { schluessel: schluessel || 'tarife', art: 'tarife', anzeige: () => ({ titel: 'Tarife', unter: 'Kassen-Info' }) });
}

async function tarifeSpeichern(neu) {
  const alt = praxisSatz(D);
  const daten = { ...(alt ? aktuell(alt) : {}), tarife: neu };
  await speichern([alt ? neueFassung(alt, daten) : { ...neuerDatensatz('praxis', daten), id: PRAXIS_ID }]);
  toast('Tarife gespeichert.');
  zeigen();
}

// ----- Sicherung -----

const infoKnopf = id => `<button type="button" class="info" data-info="${id}" aria-expanded="false" aria-controls="${id}" aria-label="Erklärung">i</button>`;
const kartenTitel = (titel, id) => `<div class="ctitle"><h2>${titel}</h2>${infoKnopf(id)}</div>`;
const ZUSAMMENFUEHREN_TEXT = 'Neue Akten und Einträge kommen dazu. Gibt es einen Eintrag auf beiden Seiten, gilt die jüngere Fassung. Eine gelöschte Akte bleibt gelöscht, außer du holst sie ausdrücklich zurück.';

SEITEN.sicherung = () => {
  const n = personen().length;
  const akten = `${n} ${n === 1 ? 'Akte' : 'Akten'}`;
  const st = sicherungsStand();
  const dauer = meta.dauerhaft === true ? 'Der Browser hat zugesagt, die Daten nicht von sich aus zu löschen.' : meta.dauerhaft === false ? 'Der Browser hat dauerhaftes Speichern nicht zugesagt. Umso wichtiger sind regelmäßige Sicherungen.' : '';
  return `<h1>Sicherung</h1><p class="sub">${st.text}${st.offen ? ' · <b class="geaendert">seither geändert</b>' : ''}</p>
  <div class="list karten">
  <div class="card">${kartenTitel('Sicherung', 'infoSicherung')}<div class="infotext" id="infoSicherung" hidden><p>Deine Daten liegen in diesem Browser auf diesem Gerät. Eine Sicherung ist eine verschlüsselte Datei mit allen Daten und lässt sich nur mit dem Passwort öffnen.</p><p><b>Speichern</b> legt alle ${akten} mit Verordnungen, Behandlungen und Fotos in eine Datei (${ENDUNG}). Leg sie z. B. in deinen kDrive-Ordner.</p><p><b>Laden</b> führt eine Sicherung mit den Daten hier zusammen, z. B. vom anderen Gerät. ${ZUSAMMENFUEHREN_TEXT}</p></div>
  <div class="row"><button class="btn pri" type="button" data-aktion="sichern">Sicherung speichern</button><button class="btn" type="button" data-aktion="laden">Sicherung laden</button></div></div>
  <div class="card">${kartenTitel('Standardpasswort', 'infoPasswort')}<div class="infotext" id="infoPasswort" hidden><p>Mit dem Standardpasswort werden Sicherungen ohne Nachfrage verschlüsselt und beim Laden zuerst probiert. Es wird nur in diesem Browser gemerkt.</p><p>${dauer} Vergisst du das Passwort, lässt sich die Sicherung nicht mehr öffnen. Schreib es auf Papier.</p></div>
  <p class="ktext">${meta.passwort ? 'Ist gemerkt.' : 'Noch keines gemerkt. Dann fragt das Tool bei jeder Sicherung nach dem Passwort.'}</p><button class="btn" type="button" data-aktion="standardPasswort">${meta.passwort ? 'Ändern' : 'Festlegen'}</button></div>
  <div class="card">${kartenTitel('Cal.com', 'infoCal')}<div class="infotext" id="infoCal" hidden><p>Mit dem API-Schlüssel holt das Tool deine Termine und Arbeitszeiten aus Cal.com, für „Heute“ und den Kalender: die letzten vier Wochen und alles Kommende. „Alles aus Cal.com holen“ holt einmal alle Termine, die es dort gibt, auch ältere. Das Tool liest nur, in Cal.com ändert es nichts. Den Schlüssel legst du in Cal.com an: Einstellungen, Entwickler, API-Schlüssel. Cal.com zeigt ihn nur einmal, kopier ihn gleich hierher.</p><p>Der Schlüssel wird nur in diesem Browser gemerkt. Er kommt nicht in die Sicherung, und „Alles löschen“ lässt ihn stehen. Auf jedem Gerät trägst du deinen eigenen ein. Läuft er ab, meldet sich das Tool auf „Heute“.</p></div>
  <p class="ktext">${meta.calSchluessel ? `Schlüssel ist eingetragen (endet auf …${esc(meta.calSchluessel.slice(-4))}).` : 'Noch kein Schlüssel eingetragen.'}</p><div class="row"><button class="btn" type="button" data-aktion="calSchluessel">${meta.calSchluessel ? 'Ändern' : 'Schlüssel eintragen'}</button>${meta.calSchluessel ? '<button class="btn" type="button" data-aktion="calPruefen">Verbindung prüfen</button><button class="btn" type="button" data-aktion="calAlles">Alles aus Cal.com holen</button><button class="btn" type="button" data-aktion="calEntfernen">Schlüssel entfernen</button>' : ''}</div></div>
  <div class="card">${kartenTitel('Alles löschen', 'infoLoeschen')}<div class="infotext" id="infoLoeschen" hidden><p>Leert den Speicher dieses Browsers: alle Akten mit Verordnungen, Behandlungen und Fotos. Deine Sicherungsdateien bleiben, wo sie sind, und das Standardpasswort bleibt gemerkt. Mit „Sicherung laden“ kommt alles wieder zurück.</p></div>
  <p class="ktext">Löscht alle ${akten} in diesem Browser.</p><button class="btn bad" type="button" data-aktion="allesLoeschen"${n || D.length ? '' : ' disabled'}>Alles löschen …</button></div>
  </div>`;
};

const passwortFelder = `<div class="form"><label class="w">Passwort<input name="pw" type="password" required minlength="8" autocomplete="new-password"></label><label class="w">Passwort wiederholen<input name="pw2" type="password" required minlength="8" autocomplete="new-password"></label></div><p class="sample">Mindestens 8 Zeichen. Ohne dieses Passwort lässt sich eine Sicherung nicht öffnen.</p>`;

async function sichernMit(pw) {
  const p = paket(ALLE);
  const text = await verschluesseln(p, pw);
  const probe = await entschluesseln(text, pw);
  if (fingerabdruck(probe.datensaetze) !== fingerabdruck(ALLE)) throw new Error('Die Probe der Sicherung ist fehlgeschlagen. Es wurde nichts gespeichert.');
  const name = dateiname();
  let ergebnis;
  try {
    ergebnis = await dateiAusgeben(text, name);
  } catch (e) {
    if (!(e instanceof DateiFehler)) throw e;
    downloadAnbieten(text, name, e.message);
    return false;
  }
  if (!ergebnis) return false;
  await gesichert(ergebnis);
  return true;
}

async function gesichert(ergebnis) {
  meta.letzteSicherung = jetzt();
  await metaSchreiben('letzteSicherung', meta.letzteSicherung);
  fussZeigen(); zeigen();
  toast(ergebnis === 'geprueft' ? 'Sicherung gespeichert und geprüft.' : 'Sicherung heruntergeladen. Zur Probe kannst du sie am anderen Gerät laden.');
}

function downloadAnbieten(text, name, grund) {
  dialog(`<h2 style="margin-top:0">Sicherung nicht gespeichert</h2><div class="list"><div class="hint bad"><div><b>${esc(grund)}</b><span>Die Datei „${esc(name)}“ ist unbrauchbar. Lösch sie, damit du sie nicht mit einer echten Sicherung verwechselst.</span></div></div></div>
  <p>Du kannst die Sicherung stattdessen herunterladen. Sie landet dann im Download-Ordner des Browsers.</p>${dialogKnoepfe('Stattdessen herunterladen')}`, async () => {
    herunterladen(text, name);
    await gesichert('heruntergeladen');
  });
}

async function sicherungSpeichern(nachher) {
  if (meta.passwort) {
    toast('Verschlüssle …');
    if (await sichernMit(meta.passwort) && nachher) nachher();
    return;
  }
  dialog(`<h2 style="margin-top:0">Sicherung speichern</h2>${passwortFelder}<label class="check"><input type="checkbox" name="merken" checked> als Standardpasswort merken</label>${dialogKnoepfe('Speichern')}`,
    async (f, knopf) => {
      if (f.pw.value !== f.pw2.value) { toast('Die beiden Passwörter sind verschieden.', true); return false; }
      knopf.disabled = true; knopf.textContent = 'Verschlüssle …';
      try {
        if (f.merken.checked) { meta.passwort = f.pw.value; await metaSchreiben('sicherungsPasswort', meta.passwort); }
        const ok = await sichernMit(f.pw.value);
        if (ok && nachher) setTimeout(nachher, 0);
        return ok;
      } finally { knopf.disabled = false; knopf.textContent = 'Speichern'; }
    });
}

function standardPasswortDialog() {
  dialog(`<h2 style="margin-top:0">Standardpasswort</h2><p>Mit diesem Passwort werden Sicherungen ohne Nachfrage verschlüsselt und beim Laden zuerst probiert. Es wird nur in diesem Browser gemerkt.</p>${passwortFelder}<div class="save">${meta.passwort ? '<button class="btn" type="button" id="pwVergessen">Nicht mehr merken</button>' : ''}<button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Merken</button></div>`, async f => {
    if (f.pw.value !== f.pw2.value) { toast('Die beiden Passwörter sind verschieden.', true); return false; }
    meta.passwort = f.pw.value;
    await metaSchreiben('sicherungsPasswort', meta.passwort);
    toast('Standardpasswort gemerkt.'); zeigen();
  });
  const v = $('#pwVergessen');
  if (v) v.onclick = async () => { meta.passwort = null; await metaSchreiben('sicherungsPasswort', null); $('#dlg').close(); toast('Standardpasswort entfernt.'); zeigen(); };
}

class DateiFehler extends Error {}

// Ein Download bleibt bis zum nächsten verfügbar, weil manche Browser die Daten erst nach einer Rückfrage abholen.
let downloadAdresse = null;
function herunterladen(text, name) {
  if (downloadAdresse) URL.revokeObjectURL(downloadAdresse);
  downloadAdresse = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = downloadAdresse; a.download = name;
  document.body.append(a); a.click(); a.remove();
}

// Liefert 'geprueft' (geschrieben und zurückgelesen), 'heruntergeladen' oder false (abgebrochen).
// Wirft DateiFehler, wenn die gewählte Datei nicht genau den Inhalt enthält. Pro Aufruf entsteht höchstens eine Datei.
// Unter Android schreibt „Speichern unter“ leere Dateien, dort gibt es nur den Download.
const istAndroid = () => navigator.userAgentData?.platform === 'Android' || /Android/i.test(navigator.userAgent);

async function dateiAusgeben(text, name) {
  if (!window.showSaveFilePicker || istAndroid()) { herunterladen(text, name); return 'heruntergeladen'; }
  let h;
  try {
    h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Sicherung des Praxis-Tools', accept: { 'application/octet-stream': [ENDUNG] } }] });
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
    herunterladen(text, name);
    return 'heruntergeladen';
  }
  try {
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
    const zurueck = await (await h.getFile()).text();
    if (zurueck === text) return 'geprueft';
    throw new DateiFehler(zurueck.length ? 'Die Datei wurde nur unvollständig geschrieben.' : 'Die Datei ist leer geblieben.');
  } catch (e) {
    if (e instanceof DateiFehler) throw e;
    console.error(e);
    throw new DateiFehler('Die Datei ließ sich nicht schreiben oder nicht prüfen.');
  }
}

function standHinweis() {
  const st = sicherungsStand();
  if (!D.length) return '';
  if (!meta.letzteSicherung) return '<div class="hint bad"><div><b>Es gibt noch keine Sicherung</b><span>Speichere zuerst eine, dann kannst du jederzeit zum jetzigen Stand zurück.</span></div></div>';
  if (st.offen) return `<div class="hint"><div><b>Seit der letzten Sicherung geändert</b><span>${st.text}. Speichere zuerst eine neue.</span></div></div>`;
  return `<div class="hint ok"><div><b>Alles gesichert</b><span>${st.text}.</span></div></div>`;
}

const zuerstSichernKnopf = () => (D.length && (!meta.letzteSicherung || sicherungsStand().offen) ? '<button class="btn" type="button" id="zuerstSichern">Zuerst Sicherung speichern</button>' : '');
function zuerstSichernEinrichten(danach) {
  const z = $('#zuerstSichern');
  if (z) z.onclick = () => { $('#dlg').close(); sicherungSpeichern(danach).catch(zeigeFehler); };
}

// ----- Einzelne Akte löschen -----

const mehrzahl = (n, eins, viele) => `${n} ${n === 1 ? eins : viele}`;

function akteLoeschenWarnen(pid) {
  const s = nachId.get(pid);
  if (!s) return;
  const p = aktuell(s);
  const test = p.test === true;
  const h = heuteISO();
  const { anzahl: a } = akteLoeschen(D, pid, h);
  const f = aufbewahrenBis(D, pid);
  let frist = '';
  if (!test) {
    const beide = Boolean(f.heilmassage && f.rechnung);
    const teile = [f.heilmassage && `Zehn Jahre nach der letzten Heilmassage am ${datumText(f.heilmassage.datum)}${beide ? `: ${datumText(f.heilmassage.bis)}` : ''}.`, f.rechnung && `Sieben Jahre nach Ende des Jahres der letzten Rechnung (${f.rechnung.jahr})${beide ? `: ${datumText(f.rechnung.bis)}` : ''}.`].filter(Boolean);
    if (beide) teile.push('Es zählt das spätere Datum.');
    frist = !f.bis ? '<div class="hint ok"><div><b>Keine Aufbewahrungsfrist</b><span>In dieser Akte gibt es weder eine Heilmassage noch eine ausgestellte Rechnung.</span></div></div>'
      : f.bis < h ? `<div class="hint ok"><div><b>Frist abgelaufen am ${datumText(f.bis)}</b><span>${teile.join(' ')}</span></div></div>`
      : `<div class="hint bad"><div><b>Noch aufzuheben bis ${datumText(f.bis)}</b><span>${teile.join(' ')}</span></div></div>`;
  }
  const weg = ['Stammdaten', a.anamnese && 'Erstanamnese', a.verordnung && mehrzahl(a.verordnung, 'Verordnung', 'Verordnungen'), a.behandlung && `${mehrzahl(a.behandlung, 'Behandlung', 'Behandlungen')} mit Doku und Körperschema`, a.termin && mehrzahl(a.termin, 'vergangener Termin', 'vergangene Termine'), a.rechnungsentwurf && mehrzahl(a.rechnungsentwurf, 'Rechnungsentwurf', 'Rechnungsentwürfe')].filter(Boolean).join(', ');
  const bleibt = [a.rechnungBleibt && `${a.rechnungBleibt === 1 ? '1 ausgestellter Beleg bleibt' : `${a.rechnungBleibt} ausgestellte Belege bleiben`} unter „Rechnungen“, bis ${a.rechnungBleibt === 1 ? 'seine' : 'ihre'} sieben Jahre um sind.`, a.terminBleibt && `${a.terminBleibt === 1 ? '1 kommender Termin bleibt' : `${a.terminBleibt} kommende Termine bleiben`} im Kalender, ohne Akte.`].filter(Boolean).join(' ');
  dialog(`<h2 style="margin-top:0">${test ? 'Testperson' : 'Akte von'} ${esc(name(p))} löschen?</h2><div class="list">${frist}
  <div class="hint"><div><b>Was gelöscht wird</b><span>${esc(weg)}. Das lässt sich nicht rückgängig machen. Zurück kommt die Akte nur über eine ältere Sicherung.</span></div></div>
  ${bleibt ? `<div class="hint"><div><b>Was bleibt</b><span>${esc(bleibt)}</span></div></div>` : ''}
  ${standHinweis()}</div>
  <div class="save">${zuerstSichernKnopf()}<button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn bad" value="ok">${!test && f.bis && f.bis >= h ? 'Trotzdem löschen' : 'Löschen'}</button></div>`, async (fm, knopf) => {
    knopf.disabled = true;
    const { saetze } = akteLoeschen(D, pid, heuteISO());
    await speichern(saetze);
    for (const k of [...entwuerfe.keys()]) if (k.split('/').includes(pid)) entwurfAblegen(k, null);
    location.hash = '#personen';
    zeigen();
    toast(`${name(p)} gelöscht.`);
  });
  zuerstSichernEinrichten(() => akteLoeschenWarnen(pid));
}

function ladenWarnen() {
  dialog(`<h2 style="margin-top:0">Sicherung laden</h2><div class="list">${standHinweis()}<div class="hint ok"><div><b>Die Sicherung wird zusammengeführt</b><span>${ZUSAMMENFUEHREN_TEXT}</span></div></div></div>
  <div class="save">${zuerstSichernKnopf()}<button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Datei wählen</button></div>`, () => { sicherungLaden(); });
  zuerstSichernEinrichten(ladenWarnen);
}

function loeschenWarnen() {
  const n = personen().length;
  dialog(`<h2 style="margin-top:0">Alles löschen?</h2><div class="list"><div class="hint bad"><div><b>Das lässt sich nicht rückgängig machen</b><span>${n === 1 ? 'Die Akte' : `Alle ${n} Akten`} mit Verordnungen, Behandlungen und Fotos ${n === 1 ? 'wird' : 'werden'} aus diesem Browser gelöscht. Zurück kommen sie nur über eine Sicherung.</span></div></div>
  ${standHinweis()}<div class="hint"><div><b>Aufbewahrungspflicht</b><span>Akten müssen nach der letzten Behandlung zehn Jahre aufgehoben werden. Heb deine Sicherungen also auf.</span></div></div></div>
  <div class="save">${zuerstSichernKnopf()}<button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn bad" value="ok">Alles löschen</button></div>`, async (f, knopf) => {
    knopf.disabled = true;
    await allesLoeschen();
    ALLE = []; indizieren();
    entwuerfe.clear(); form = null; suche = '';
    meta.letzteAenderung = null;
    await metaSchreiben('letzteAenderung', null);
    fussZeigen(); zeigen();
    toast('Alles gelöscht.');
  });
  zuerstSichernEinrichten(loeschenWarnen);
}

function sicherungLaden() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = ENDUNG + ',application/octet-stream';
  inp.onchange = async () => {
    const datei = inp.files[0];
    if (!datei) return;
    const text = await datei.text();
    const fehler = dateiFehler(text);
    if (fehler) { toast(fehler, true); return; }
    if (meta.passwort) {
      try {
        const p = await entschluesseln(text, meta.passwort);
        const { datensaetze, bericht } = zusammenfuehren(ALLE, p.datensaetze);
        ladenBestaetigen(p, datensaetze, bericht);
        return;
      } catch (e) {
        if (!(e instanceof SicherungsFehler) || !/Passwort/.test(e.message)) { toast(e.message || 'Die Sicherung lässt sich nicht öffnen.', true); return; }
      }
    }
    dialog(`<h2 style="margin-top:0">Sicherung laden</h2><p>${esc(datei.name)}</p>${meta.passwort ? '<p class="sample">Das Standardpasswort passt nicht zu dieser Datei.</p>' : ''}<div class="form"><label class="w">Passwort<input name="pw" type="password" required autocomplete="current-password"></label></div>${dialogKnoepfe('Öffnen')}`,
      async (f, knopf) => {
        knopf.disabled = true; knopf.textContent = 'Öffne …';
        let p;
        try { p = await entschluesseln(text, f.pw.value); } catch (e) {
          knopf.disabled = false; knopf.textContent = 'Öffnen';
          toast(e instanceof SicherungsFehler ? e.message : 'Die Sicherung lässt sich nicht öffnen.', true);
          return false;
        }
        const { datensaetze, bericht } = zusammenfuehren(ALLE, p.datensaetze);
        setTimeout(() => ladenBestaetigen(p, datensaetze, bericht), 0);
      });
  };
  inp.click();
}

function ladenBestaetigen(p, zusammen, bericht) {
  const weg = geloeschteInSicherung(zusammen, p.datensaetze);
  const nichts = !bericht.neu && !bericht.aktualisiert && !weg.length;
  const zurueck = weg.length ? `<div class="hint"><div><b>${weg.length === 1 ? 'Eine Akte ist hier gelöscht' : `${weg.length} Akten sind hier gelöscht`}</b><span>Die Sicherung enthält sie noch. Sie bleibt gelöscht, außer du hakst sie an. Dann kommt sie ganz zurück und gilt auch auf deinen anderen Geräten wieder.</span>
  ${weg.map((x, i) => `<label class="check" style="margin-top:6px"><input type="checkbox" name="zurueck" value="${i}"> ${esc(x.name || 'Akte ohne Namen')} zurückholen</label>`).join('')}</div></div>` : '';
  dialog(`<h2 style="margin-top:0">Probeweise geöffnet</h2><p>Sicherung vom ${esc(zeitText(p.erstellt))} mit ${p.datensaetze.length} Einträgen.</p>
  <div class="list"><div class="hint ok"><div><b>${bericht.neu} neu, ${bericht.aktualisiert} aktualisiert, ${bericht.gleich} unverändert</b><span>${ZUSAMMENFUEHREN_TEXT}</span></div></div>${zurueck}</div>
  ${nichts ? '<p>Die Sicherung enthält nichts Neues.</p><div class="save"><button class="btn pri" value="abbrechen">Schließen</button></div>' : dialogKnoepfe('Übernehmen')}`,
    async (f, knopf) => {
      const ids = [...f.querySelectorAll('[name=zurueck]:checked')].flatMap(c => weg[Number(c.value)].ids);
      if (!bericht.neu && !bericht.aktualisiert && !ids.length) { toast('Nichts übernommen. Gelöschte Akten bleiben gelöscht.'); return; }
      knopf.disabled = true;
      const ziel = ids.length ? zusammenfuehren(zusammen, zurueckholen(p.datensaetze, ids)).datensaetze : zusammen;
      const vorher = new Map(ALLE.map(s => [s.id, s]));
      const geaendert = ziel.filter(s => { const alt = vorher.get(s.id); return !alt || JSON.stringify(alt) !== JSON.stringify(s); });
      await schreiben(geaendert);
      const neu = await alleLaden();
      if (fingerabdruck(neu) !== fingerabdruck(ziel)) throw new Error('Nach dem Laden stimmen die Daten nicht mit der Sicherung überein. Bitte die Seite neu laden und nachsehen.');
      ALLE = neu; indizieren();
      meta.letzteAenderung = jetzt();
      await metaSchreiben('letzteAenderung', meta.letzteAenderung);
      fussZeigen(); zeigen();
      const n = ids.length ? weg.filter((x, i) => f.querySelector(`[name=zurueck][value="${i}"]`).checked).length : 0;
      toast(`Übernommen: ${bericht.neu} neu, ${bericht.aktualisiert} aktualisiert${n ? `, ${mehrzahl(n, 'Akte', 'Akten')} zurückgeholt` : ''}.`);
    });
}

// ---------- Dialoge für Einträge ----------

// Neue Akte. Was eingetragen ist, bleibt als Entwurf, auch wenn das Fenster anders als mit
// „Anlegen“ oder „Abbrechen“ zugeht. Aus einem Termin gemerkt wird auch der Termin, damit er
// nach dem Anlegen der Akte zugeordnet wird.
function personDialog(vorgabe = {}, terminId = null, schluessel = null) {
  const start = { kasse: 'ÖGK', ...vorgabe };
  const f = dialog(`<h2 style="margin-top:0">Neue Akte</h2><div class="form">${stammFelder(start)}</div>${dialogKnoepfe('Anlegen')}`, async f => {
    const p = stammAusForm(f);
    const doppelt = personen().find(s => { const x = aktuell(s); return x.vorname.toLowerCase() === p.vorname.toLowerCase() && x.nachname.toLowerCase() === p.nachname.toLowerCase() && (x.geburtsdatum || '') === (p.geburtsdatum || ''); });
    if (doppelt && !await frage({ titel: 'Zweite Akte anlegen?', text: `${name(p)} gibt es schon.`, ja: 'Zweite Akte anlegen' })) return false;
    const s = neuerDatensatz('person', p);
    await speichern([s]);
    f._entwurf.fertig();
    toast('Akte angelegt.');
    const termin = terminId ? nachId.get(terminId) : null;
    if (termin) {
      await speichern([neueFassung(termin, { ...aktuell(termin), personId: s.id, zuordnungHaendisch: true })]);
      location.hash = `#behandlung/${s.id}`;
    } else location.hash = `#akte/${s.id}`;
  });
  f.id = 'personForm';
  entwurfEinrichten(f, { schluessel: schluessel || `neueAkte/${neueId()}`, art: 'neueAkte', daten: { vorgabe: start, terminId }, anzeige: f => ({ titel: name(stammAusForm(f)), unter: ENTWURF_TITEL.neueAkte }) });
}

async function fotoVerkleinern(datei, max = 1600) {
  if (!datei) return null;
  const bild = await createImageBitmap(datei);
  const f = Math.min(1, max / Math.max(bild.width, bild.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bild.width * f); c.height = Math.round(bild.height * f);
  c.getContext('2d').drawImage(bild, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

function verordnungDialog(pid, vid, schluessel = null) {
  const alt = vid ? nachId.get(vid) : null;
  const v = alt ? aktuell(alt) : { kasse: pd(pid).kasse || 'ÖGK', datum: heuteISO(), leistungen: [{ wortlaut: '', anzahl: 10 }] };
  const vs = vorschlaege(D);
  const zeile = (l = { wortlaut: '', anzahl: 10 }) => `<div class="lrow"><input name="wortlaut" list="wortlaute" value="${esc(l.wortlaut)}" placeholder="wie auf Verordnung" aria-label="Leistung, Wortlaut wie auf der Verordnung"><input name="anzahl" type="number" min="1" max="50" value="${esc(l.anzahl)}" aria-label="Anzahl"><button type="button" class="btn sm" data-weg aria-label="Zeile entfernen">×</button></div>`;
  const f = dialog(`<h2 style="margin:0">${alt ? 'Verordnung ändern' : 'Neue Verordnung'}</h2><p class="sample" style="margin:0 0 12px">für ${esc(name(pd(pid)))}</p>
  <div class="form vo-form"><label class="w"><span class="kopfzeile">Kasse<a href="#kassen" target="_blank" rel="noopener">Kassen-Info ↗</a></span><select name="kasse">${KASSEN.map(k => `<option ${v.kasse === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
  <div class="w zwei immer"><label>Ausgestellt am<input name="datum" type="date" required value="${esc(v.datum || '')}"></label>
  <label id="bewBox">SVS bewilligt am<input name="bewilligtAm" type="date" value="${esc(v.bewilligtAm || '')}"></label></div>
  <label class="w">Ärztin<input name="aerztin" list="aerztinnen" value="${esc(v.aerztin || '')}"></label>
  <label class="w">Diagnose<input name="diagnose" value="${esc(v.diagnose || '')}"></label>
  <label class="haken w"><input type="checkbox" name="hausbesuch" ${v.hausbesuch ? 'checked' : ''}> Hausbesuch verordnet</label>
  <div class="w"><span class="kopfzeile">Leistungen<span>Anzahl</span></span><div id="zeilen" class="list" style="margin-top:4px">${(v.leistungen.length ? v.leistungen : [{ wortlaut: '', anzahl: 10 }]).map(zeile).join('')}</div><button type="button" class="btn sm" id="zeileDazu" style="margin-top:6px">+ Leistung</button></div>
  <div class="w"><span class="kopfzeile">Foto oder Scan</span>${fotoWahl()}</div>${v.foto ? '<p class="sample w">Ein Foto ist gespeichert. Ein neues ersetzt es.</p>' : ''}</div>
  <datalist id="aerztinnen">${vs.aerztinnen.map(x => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="wortlaute">${vs.wortlaute.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
  ${dialogKnoepfe(alt ? 'Speichern' : 'Anlegen')}`, async f => {
    const fd = new FormData(f);
    const w = fd.getAll('wortlaut').map(x => String(x).trim());
    const n = fd.getAll('anzahl').map(x => Math.floor(Number(x)));
    const leistungen = w.map((wortlaut, i) => ({ wortlaut, anzahl: n[i] })).filter(l => l.wortlaut);
    if (!leistungen.length) { toast('Bitte mindestens eine Leistung eintragen.', true); return false; }
    if (leistungen.some(l => !(l.anzahl >= 1))) { toast('Die Anzahl muss mindestens 1 sein.', true); return false; }
    const foto = await gewaehltesBild(f);
    const daten = {
      personId: pid,
      kasse: String(fd.get('kasse')),
      datum: String(fd.get('datum')),
      aerztin: String(fd.get('aerztin') || '').trim(),
      diagnose: String(fd.get('diagnose') || '').trim(),
      bewilligtAm: fd.get('kasse') === 'SVS' ? String(fd.get('bewilligtAm') || '') : '',
      leistungen,
      hausbesuch: fd.get('hausbesuch') === 'on',
      foto: foto || v.foto || null,
    };
    const satz = alt ? neueFassung(alt, daten) : neuerDatensatz('verordnung', daten);
    await speichern([satz]);
    const sammel = alt && JSON.stringify(leistungenLautVerordnung(v)) !== JSON.stringify(leistungenLautVerordnung(daten))
      ? rechnungenZu(D, { typ: 'sammel', verordnungId: alt.id }).find(r => aktuell(r).status === 'ausgestellt') : null;
    toast(sammel ? `Verordnung geändert. Die Sammelrechnung ${aktuell(sammel).nummer} ist schon ausgestellt: Für die neue Leistung bitte „Korrigieren“.` : alt ? 'Verordnung geändert.' : 'Verordnung angelegt.', !!sammel);
    if (!alt) setTimeout(() => zuordnenAnbieten(nachId.get(satz.id)));
    zeigen();
  });
  // Das Feld bleibt stehen und ist nur bei SVS bedienbar, damit beim Wechsel der Kasse nichts springt.
  const bew = () => { const an = f.kasse.value === 'SVS'; f.bewilligtAm.disabled = !an; f.querySelector('#bewBox').classList.toggle('aus', !an); };
  f.kasse.onchange = bew; bew();
  f.querySelector('#zeileDazu').onclick = () => f.querySelector('#zeilen').insertAdjacentHTML('beforeend', zeile());
  f.querySelector('#zeilen').onclick = e => { if (e.target.closest('[data-weg]') && f.querySelectorAll('#zeilen .lrow').length > 1) e.target.closest('.lrow').remove(); };
  entwurfEinrichten(f, {
    schluessel: schluessel || `verordnung/${pid}/${vid || 'neu'}`, art: 'verordnung', daten: { pid, vid: vid || null },
    anzeige: () => ({ titel: name(pd(pid)), unter: alt ? 'Verordnung ändern' : 'Neue Verordnung' }),
    vorbereiten: w => zeilenAnpassen(f.querySelector('#zeilen'), '.lrow', w.felder.filter(([n]) => n === 'wortlaut').length, zeile),
  });
}

// Nach dem Anlegen einer Verordnung: Behandlungen der letzten 7 Tage ohne Verordnung zum Zuordnen anbieten.
async function zuordnenAnbieten(vSatz) {
  if (!vSatz) return;
  const bs = zuordenbareBehandlungen(D, vSatz, heuteISO());
  if (!bs.length) return;
  const vd = aktuell(vSatz).datum;
  const zeilen = bs.map(s => {
    const b = aktuell(s);
    const frueh = vd && b.datum < vd ? ' <span class="warnung">liegt vor der Verordnung</span>' : '';
    return `<label class="haken"><input type="checkbox" name="zuordnen" value="${s.id}" ${frueh ? '' : 'checked'}> ${esc(datumText(b.datum))} · ${esc(leistungenDerBehandlung(D, b).join(' + '))}${frueh}</label>`;
  }).join('');
  const titel = bs.length === 1 ? 'Behandlung dieser Verordnung zuordnen?' : 'Behandlungen dieser Verordnung zuordnen?';
  const text = bs.length === 1 ? 'Es gibt eine Behandlung ohne Verordnung aus den letzten 7 Tagen.' : `Es gibt ${bs.length} Behandlungen ohne Verordnung aus den letzten 7 Tagen.`;
  if (!await frage({ titel, text, html: `<div class="list zuordnen">${zeilen}</div>`, ja: 'Zuordnen', nein: 'Nicht zuordnen' })) return;
  const ids = [...$('#frage').querySelectorAll('input[name=zuordnen]:checked')].map(x => x.value);
  if (!ids.length) return;
  try {
    await speichern(zuordnen(D, vSatz, ids.map(id => nachId.get(id))));
    const z = zaehler(D, nachId.get(vSatz.id));
    toast(`Zugeordnet. ${z.gemacht} von ${z.gesamt} Behandlungen.`);
    zeigen();
  } catch (e) { zeigeFehler(e); }
}

// Bringt eine Liste von Zeilen auf die gewünschte Anzahl (mindestens eine).
function zeilenAnpassen(box, sel, anzahl, neueZeile) {
  while (box.querySelectorAll(sel).length < anzahl) box.insertAdjacentHTML('beforeend', neueZeile());
  while (box.querySelectorAll(sel).length > Math.max(1, anzahl)) [...box.querySelectorAll(sel)].pop().remove();
}

function terminZuordnenDialog(s) {
  const t = aktuell(s);
  const ps = personen().map(x => ({ id: x.id, n: name(aktuell(x)) })).sort((a, b) => a.n.localeCompare(b.n, 'de'));
  const vorschlag = vorschlaegeZuTermin(D, t).filter(id => id !== t.personId);
  const typ = terminTyp(t.leistung);
  const kontakt = [t.email, t.telefon].filter(Boolean).join(' · ');
  const f = dialog(`<h2 style="margin-top:0">Termin um ${esc(t.uhrzeit || '')} zuordnen</h2>
  <p>Gebucht als <b>${esc(t.name || 'ohne Namen')}</b>${kontakt ? `<br><span class="sample">${esc(kontakt)}</span>` : ''}${t.leistung ? `<br><span class="sample">${esc(t.leistung)}</span>` : ''}</p>
  ${t.personId && pd(t.personId) ? `<p>Zugeordnet zu <b>${esc(name(pd(t.personId)))}</b>.</p>` : ''}
  ${vorschlag.length ? `<p class="sample">Passt vielleicht zu:</p><div class="row">${vorschlag.map(id => `<button class="btn sm" type="button" data-zu="${id}">${esc(name(pd(id)))}</button>`).join('')}</div>` : ''}
  <div class="form" style="margin-top:12px"><label class="w">Bestehender Akte zuordnen<select name="personId"><option value="">bitte wählen</option>${ps.map(p => `<option value="${p.id}" ${p.id === t.personId ? 'selected' : ''}>${esc(p.n)}</option>`).join('')}</select></label></div>
  <div class="save"><button class="btn" type="button" id="neueAusTermin">Neue Akte anlegen</button>${t.personId ? '<button class="btn" type="button" id="zuordnungLoesen">Zuordnung lösen</button>' : ''}<button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Zuordnen</button></div>`, async f => {
    const pid = String(new FormData(f).get('personId') || '');
    if (!pid) { toast('Bitte eine Akte wählen.', true); return false; }
    await zuordnen(s, pid);
  });
  const zuordnen = async (satz, pid) => {
    await speichern([neueFassung(satz, { ...aktuell(satz), personId: pid, zuordnungHaendisch: true })]);
    toast(pid ? `Zugeordnet zu ${name(pd(pid))}.` : 'Zuordnung gelöst.');
    zeigen();
  };
  f.querySelectorAll('[data-zu]').forEach(b => { b.onclick = async () => { try { $('#dlg').close(); await zuordnen(s, b.dataset.zu); } catch (err) { zeigeFehler(err); } }; });
  const loesen = f.querySelector('#zuordnungLoesen');
  if (loesen) loesen.onclick = async () => { try { $('#dlg').close(); await zuordnen(s, null); } catch (err) { zeigeFehler(err); } };
  f.querySelector('#neueAusTermin').onclick = () => {
    const { vorname, nachname } = namenTeilen(t.name);
    setTimeout(() => personDialog({ vorname, nachname, email: t.email || '', telefon: t.telefon || '', kasse: kasseVorgabe(t.leistung) }, s.id), 0);
  };
}

function calSchluesselDialog() {
  dialog(`<h2 style="margin-top:0">Cal.com-Schlüssel</h2><p>Füg hier den API-Schlüssel aus Cal.com ein (beginnt mit <code>cal_</code>). Er wird nur in diesem Browser gemerkt.</p><div class="form"><label class="w">API-Schlüssel<input name="schluessel" type="password" required autocomplete="off" spellcheck="false"></label></div>${dialogKnoepfe('Prüfen und merken')}`, async (f, knopf) => {
    const k = f.schluessel.value.trim();
    knopf.disabled = true; knopf.textContent = 'Prüfe …';
    try {
      const konto = await verbindungPruefen(k);
      meta.calSchluessel = k;
      await metaSchreiben('calSchluessel', k);
      cal = { zeit: null, fehler: null, laeuft: false };
      toast(`Verbunden${konto ? ' mit ' + konto : ''}.`);
      zeigen();
    } catch (err) {
      knopf.disabled = false; knopf.textContent = 'Prüfen und merken';
      toast(err instanceof CalFehler ? err.message : 'Die Prüfung ist fehlgeschlagen.', true);
      return false;
    }
  });
}

// ---------- Ablauf ----------

function route() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'heute';
  const [seite, a, b] = h.split('/');
  return { seite, a, b };
}

let letzteSeite = '';
let letzterHash = null;
const AKTE_TABS = ['verlauf', 'verordnungen', 'rechnungen', 'anamnese', 'stamm'];
// Am Handy ist die Reiterleiste eine Reihe zum Wischen: der offene Reiter rückt ins Bild,
// an den Rändern zeigt ein Verlauf, dass es weitergeht.
function navRaender() {
  const n = $('nav');
  n.classList.toggle('mehrlinks', n.scrollLeft > 2);
  n.classList.toggle('mehrrechts', n.scrollLeft + n.clientWidth < n.scrollWidth - 2);
}
function navReiterZeigen() {
  const n = $('nav'), a = $('nav a.on');
  if (a && n.scrollWidth > n.clientWidth) {
    const rand = 40;
    if (a.offsetLeft - rand < n.scrollLeft) n.scrollLeft = a.offsetLeft - rand;
    else if (a.offsetLeft + a.offsetWidth + rand > n.scrollLeft + n.clientWidth) n.scrollLeft = a.offsetLeft + a.offsetWidth + rand - n.clientWidth;
  }
  navRaender();
}
$('nav').addEventListener('scroll', navRaender, { passive: true });
addEventListener('resize', navRaender);

function zeigen(ausser = null) {
  entwuerfeFesthalten(ausser);
  const r = route();
  const schluessel = r.seite + '/' + (r.a || '');
  if (schluessel !== letzteSeite) { stammEdit = false; if (r.seite === 'akte' && !letzteSeite.startsWith('behandlung/' + r.a)) aktTab = 'verlauf'; }
  if (location.hash !== letzterHash && r.seite === 'akte' && AKTE_TABS.includes(r.b)) aktTab = r.b;
  letzteSeite = schluessel;
  letzterHash = location.hash;
  offenZeigen();
  const navSeite = r.seite === 'akte' || r.seite === 'behandlung' ? 'personen' : r.seite === 'rechnung' ? 'rechnungen' : r.seite;
  $$('nav a[data-nav]').forEach(x => x.classList.toggle('on', x.dataset.nav === navSeite));
  navReiterZeigen();
  const el = $('#inhalt');
  try {
    if (r.seite !== 'akte' || r.a !== sucheInAkte) sucheInAkte = null;
    if (r.seite === 'akte') { el.innerHTML = SEITEN.akte(r.a); akteTrefferZeigen(r.a); }
    else if (r.seite === 'behandlung') { el.innerHTML = SEITEN.behandlung(r.a, r.b); if ($('#behForm')) behandlungEinrichten(); }
    else if (r.seite === 'praxis') { el.innerHTML = SEITEN.praxis(); praxisEinrichten(); }
    else if (r.seite === 'rechnung') el.innerHTML = SEITEN.rechnung(r.a);
    else el.innerHTML = (SEITEN[r.seite] || SEITEN.heute)();
    if (r.seite === 'personen') filterAnwenden();
    if (r.seite === 'kalender') kalKopfMessen();
    anamneseFotoEinsetzen();
  } catch (err) {
    el.innerHTML = '<h1>Fehler</h1><p class="fehler">Diese Seite ließ sich nicht anzeigen.</p>';
    zeigeFehler(err);
  }
}

function praxisEinrichten() {
  const f = $('#praxisForm');
  if (f) entwurfEinrichten(f, { schluessel: 'praxis', art: 'praxis', imFenster: false, anzeige: () => ({ titel: 'Praxis-Daten', unter: 'Praxis-Daten ändern' }) });
  const vorschau = () => {
    if (!f) return;
    const el = f.elements;
    const pr = { ...praxisDaten(D), name: el.name.value, adresse: el.adresse.value, ort: el.ort.value };
    for (const [k] of SMS_FELDER) f.querySelector(`[data-vorschau="${k}"]`).textContent = smsBeispiel(f[k].value.trim() || SMS_VORLAGEN[k], pr);
  };
  f?.addEventListener('input', vorschau);
  vorschau();
}

// Ein Foto aus dem Entwurf der Erstanamnese ins neu gezeichnete Formular übernehmen.
function anamneseFotoEinsetzen() {
  const af = $('#anamneseForm');
  const e = af && entwuerfe.get(entwurfSchluessel('anamnese', af.dataset.pid));
  if (e?.werte.foto) { af._foto = e.werte.foto; fotoAnzeigen(af); }
}

function aktePid() { const r = route(); return r.seite === 'akte' || r.seite === 'behandlung' ? r.a : null; }

function akteInhaltNeu(ausser = null) {
  entwuerfeFesthalten(ausser);
  const pid = aktePid();
  if (!pid || !$('#akteInhalt')) return;
  $('#akteInhalt').innerHTML = akteInhalt(pid);
  akteTrefferZeigen(pid);
  anamneseFotoEinsetzen();
  $$('[data-tab]').forEach(b => { b.classList.toggle('on', b.dataset.tab === aktTab); b.setAttribute('aria-selected', b.dataset.tab === aktTab); });
}

document.addEventListener('click', async e => {
  const akteAusSuche = e.target.closest('tr[data-pid] .titel a');
  if (akteAusSuche && !frageZerlegen(suche).leer) { sucheInAkte = akteAusSuche.closest('tr').dataset.pid; sucheScrollen = true; }
  const info = e.target.closest('[data-info]');
  if (info) { const t = document.getElementById(info.dataset.info); t.hidden = !t.hidden; info.classList.toggle('on', !t.hidden); info.setAttribute('aria-expanded', !t.hidden); return; }
  const offen = e.target.closest('[data-offen]');
  if (offen && offen.dataset.fenster) {
    e.preventDefault();
    const en = entwuerfe.get(offen.dataset.fenster);
    const oeffnen = en && FENSTER_OEFFNEN[en.art];
    if (oeffnen && oeffnen(en) === false) { entwurfAblegen(en.schluessel, null); toast('Das gehört zu etwas, das es nicht mehr gibt. Der angefangene Eintrag ist verworfen.', true); }
    return;
  }
  if (offen) {
    const ziel = offen.getAttribute('href');
    const [seite, , t] = ziel.slice(1).split('/');
    if (seite === 'akte' && AKTE_TABS.includes(t)) aktTab = t;
    if (location.hash === ziel) { e.preventDefault(); zeigen(); }
    return;
  }
  const tab = e.target.closest('[data-tab]');
  if (tab) { aktTab = tab.dataset.tab; stammEdit = false; akteInhaltNeu(); return; }
  const gf = e.target.closest('[data-ajahr], [data-akat], [data-jjahr]');
  if (gf) { if (gf.dataset.ajahr) aJahr = Number(gf.dataset.ajahr); if (gf.dataset.akat) aKat = gf.dataset.akat; if (gf.dataset.jjahr) jJahr = Number(gf.dataset.jjahr); zeigen(); return; }
  const rf = e.target.closest('[data-rfilter]');
  if (rf) { rFilter = rf.dataset.rfilter; zeigen(); return; }
  const fi = e.target.closest('[data-filter]');
  if (fi) { filter = fi.dataset.filter; $$('[data-filter]').forEach(b => b.classList.toggle('on', b === fi)); filterAnwenden(); return; }
  const a = e.target.closest('[data-aktion]');
  if (!a) return;
  const k = a.dataset.aktion;
  try {
    if (k === 'neuePerson') personDialog();
    else if (k === 'verordnung') verordnungDialog(a.dataset.p, a.dataset.id);
    else if (k === 'termin') terminDialog(a.dataset.d || heuteISO(), a.dataset.m ? Number(a.dataset.m) : null);
    else if (k === 'kalAbgesagt') abgesagtDialog();
    else if (k === 'smsSenden') { if (smsGleichAbhaken()) await smsMerk(a.dataset.id, a.dataset.art); }
    else if (k === 'smsKopieren') await smsKopieren(a.dataset.id, a.dataset.art);
    else if (k === 'smsHaken') await smsMerk(a.dataset.id, a.dataset.art, a.checked);
    else if (k === 'planStart') planStart(a.dataset.art, a.dataset.p || null);
    else if (k === 'planAb') {
      if (kal.plan && kal.plan.items.length && !await frage({ titel: 'Planung verwerfen?', text: 'Die geplanten Termine sind noch nicht gebucht.', ja: 'Verwerfen', gefahr: true })) return;
      kal.plan = null; if ($('#dlg').open && $('#dlg').dataset.plan) $('#dlg').close(); kalZeigen();
    }
    else if (k === 'planPerson') { kal.plan.personId = null; kal.plan.items = []; planNeu(); setTimeout(() => $('#planSuche')?.focus(), 0); }
    else if (k === 'planWeg') { kal.plan.items = kal.plan.items.filter(x => x.id !== Number(a.dataset.id)); planNeu(); }
    else if (k === 'planVorschlag') planVorschlag();
    else if (k === 'planZeigen') planDialog();
    else if (k === 'planBuchen') await planBuchen();
    else if (k === 'kalVerschieben') { kal.verschieben = a.dataset.id; if ($('#dlg').open) $('#dlg').close(); kalZeigen(); }
    else if (k === 'terminAendern') { const s = nachId.get(a.dataset.id); if (s) terminAendernDialog(s); }
    else if (k === 'kalVerschiebenAb') { kal.verschieben = null; kalZeigen(); }
    else if (k === 'calAlles') await calAbholen(true, true);
    else if (k === 'sichern') sicherungSpeichern();
    else if (k === 'laden') ladenWarnen();
    else if (k === 'allesLoeschen') loeschenWarnen();
    else if (k === 'standardPasswort') standardPasswortDialog();
    else if (k === 'calSchluessel') calSchluesselDialog();
    else if (k === 'calAbholen') await calAbholen(true);
    else if (k === 'calPruefen') {
      try { const konto = await verbindungPruefen(meta.calSchluessel); toast(`Verbindung klappt${konto ? ' (' + konto + ')' : ''}.`); } catch (err) { toast(err.message, true); }
    } else if (k === 'calEntfernen') {
      if (!await frage({ titel: 'Cal.com-Schlüssel entfernen?', text: 'Der Schlüssel wird aus diesem Browser gelöscht. Bereits abgeholte Termine bleiben.', ja: 'Entfernen', gefahr: true })) return;
      meta.calSchluessel = null; await metaSchreiben('calSchluessel', null);
      toast('Schlüssel entfernt.'); zeigen();
    }
    else if (k === 'stammAendern') { stammEdit = true; akteInhaltNeu(); }
    else if (k === 'akteLoeschen') akteLoeschenWarnen(aktePid());
    else if (RECHNUNG_AKTIONEN[k]) await RECHNUNG_AKTIONEN[k](a);
    else if (k === 'uewEingegangen') uewEingangDialog(a.dataset.id);
    else if (k === 'ausgabeNeu') ausgabeDialog();
    else if (k === 'ausgabe') { e.preventDefault(); ausgabeDialog(a.dataset.id); }
    else if (k === 'mieteNeu') mieteDialog();
    else if (k === 'mieteEintragen') ausgabeDialog(null, mieteAusgabe(a.dataset.monat));
    else if (k === 'excel') excelHerunterladen();
    else if (k === 'stammAbbrechen') {
      const sf = $('#stammForm');
      const sk = entwurfSchluessel('stamm', sf.dataset.pid);
      if (JSON.stringify(stammAusForm(sf)) !== JSON.stringify(stammGrund(aktuell(nachId.get(sf.dataset.pid)))) && !await frage({ titel: 'Änderungen verwerfen?', text: 'Deine Änderungen an den Stammdaten gehen verloren.', ja: 'Verwerfen', gefahr: true })) return;
      stammEdit = false; await entwurfAblegen(sk, null); akteInhaltNeu(sk);
    } else if (k === 'behandlungAbbrechen') {
      if (JSON.stringify(behandlungStand()) !== JSON.stringify(form.grund) && !await frage({ titel: 'Eingaben verwerfen?', text: 'Deine Eingaben zu dieser Behandlung gehen verloren.', ja: 'Verwerfen', gefahr: true })) return;
      await behandlungFertig();
      location.hash = `#akte/${form.pid}`;
    } else if (k === 'entwurfVerwerfen') {
      if (!await frage({ titel: 'Eingaben verwerfen?', text: 'Was du hier eingetragen hast, geht verloren.', ja: 'Verwerfen', gefahr: true })) return;
      const sk = a.dataset.k;
      if (sk.startsWith('stamm/')) stammEdit = false;
      const ff = a.closest('form[data-entwurf]');
      ff?._entwurf.fertig();
      entwurfAblegen(sk, null);
      toast('Verworfen.');
      if (ff && ff.closest('#dlg')) $('#dlg').close(); else zeigen(sk);
    } else if (k === 'sucheLeeren') {
      suche = '';
      const q = $('#suche');
      if (q) { q.value = ''; q.focus(); }
      a.hidden = true;
      filterAnwenden();
    }
    else if (k === 'terminAbsagen') {
      const s = nachId.get(a.dataset.id);
      const vonCal = aktuell(s).quelle === 'cal.com';
      const mitCal = vonCal && meta.calSchluessel;
      const text = mitCal ? 'Er wird auch in Cal.com abgesagt, die Zeit ist dort wieder frei. Hat die Person eine E-Mail-Adresse, schickt Cal.com ihr eine Absage.' : vonCal ? 'Er wird nur im Tool abgesagt, weil Cal.com auf diesem Gerät nicht verbunden ist. In Cal.com sagst du ihn selbst ab.' : '';
      if (!await frage({ titel: 'Termin absagen?', text, ja: 'Absagen', gefahr: true })) return;
      if (mitCal) {
        try { await calAbsagen(meta.calSchluessel, aktuell(s).calUid); } catch (err) { if (err instanceof CalFehler) { toast(err.message, true); return; } throw err; }
      }
      await speichern([neueFassung(s, { ...aktuell(s), storniert: true, ...(mitCal ? { calAbgesagt: true } : vonCal ? { imToolAbgesagt: true } : {}) })]);
      if ($('#dlg').open) $('#dlg').close();
      toast(mitCal ? 'In Cal.com abgesagt.' : 'Termin abgesagt.'); zeigen();
    } else if (k === 'terminPerson') {
      e.preventDefault();
      terminZuordnenDialog(nachId.get(a.dataset.id));
    } else if (k === 'stornieren') {
      if (!await frage({ titel: 'Behandlung stornieren?', text: 'Sie zählt dann nicht mehr zur Serie, bleibt aber in der Akte sichtbar.', ja: 'Stornieren', gefahr: true })) return;
      const s = nachId.get(form.bid);
      await speichern([neueFassung(s, { ...aktuell(s), storniert: true })]);
      await behandlungFertig();
      toast('Storniert.');
      location.hash = `#akte/${form.pid}`;
    }
  } catch (err) { zeigeFehler(err); }
});

document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.id === 'stammForm') {
    e.preventDefault();
    try {
      const pid = aktePid();
      const s = nachId.get(pid);
      const neu = { ...aktuell(s), ...stammAusForm(f) };
      if (JSON.stringify(neu) !== JSON.stringify(aktuell(s))) { await speichern([neueFassung(s, neu)]); toast('Stammdaten gespeichert.'); }
      const sk = entwurfSchluessel('stamm', pid);
      await entwurfAblegen(sk, null);
      stammEdit = false; zeigen(sk);
    } catch (err) { zeigeFehler(err); }
  } else if (f.id === 'praxisForm') {
    e.preventDefault();
    try { await praxisSpeichern(f); } catch (err) { zeigeFehler(err); }
  } else if (f.id === 'anamneseForm') {
    e.preventDefault();
    try {
      const pid = aktePid();
      const alt = anamneseVon(pid);
      const fd = new FormData(f);
      const a = { personId: pid };
      for (const [, felder] of ANAMNESE_FELDER) for (const [k] of felder) a[k] = String(fd.get(k) || '').trim();
      a.gegenanzeigen = fd.getAll('ga').map(String);
      a.datenschutz = fd.get('datenschutz') === 'on';
      a.erinnerung = fd.get('erinnerung') === 'on';
      const ak = entwurfSchluessel('anamnese', pid);
      a.foto = (await gewaehltesBild(f)) || (alt ? aktuell(alt).foto || null : null);
      if (alt && JSON.stringify(a) === JSON.stringify(aktuell(alt))) { await entwurfAblegen(ak, null); toast('Nichts geändert.'); zeigen(ak); return; }
      await speichern([alt ? neueFassung(alt, a) : neuerDatensatz('anamnese', a)]);
      await entwurfAblegen(ak, null);
      toast('Anamnese gespeichert.');
      zeigen(ak);
    } catch (err) { zeigeFehler(err); }
  }
});

document.addEventListener('change', e => {
  if (e.target.id !== 'zeitraum') return;
  const vorher = zeitraum;
  const wert = e.target.value;
  if (wert === 'eigen' || wert === 'eigenNeu') { zeitraumWaehlen(vorher); return; }
  zeitraum = wert;
  e.target.innerHTML = zeitraumOptionen();
  filterAnwenden();
});

document.addEventListener('change', e => {
  if (!e.target.matches?.('input[data-foto]')) return;
  const box = e.target.closest('.fotowahl');
  box.querySelectorAll('input[data-foto]').forEach(i => { if (i !== e.target) i.value = ''; });
  const d = e.target.files[0];
  box.querySelector('.fotoname').textContent = d ? (e.target.name === 'fotoKamera' ? 'Foto aufgenommen' : d.name) : 'Noch keins gewählt';
  const f = e.target.form;
  if (d && f) fotoVerkleinern(d).then(bild => { f._foto = bild; entwurfBald(); }).catch(zeigeFehler);
});

document.addEventListener('input', e => {
  if (e.target.id !== 'suche') return;
  suche = e.target.value;
  const x = $('.suchweg');
  if (x) x.hidden = !suche;
  filterAnwenden();
});
// Der Browser schlägt beim Speichern als PDF den Seitentitel als Dateinamen vor.
const TITEL = document.title;
addEventListener('beforeprint', () => {
  const [seite, id] = decodeURIComponent(location.hash.slice(1)).split('/');
  const s = seite === 'rechnung' ? rSatz(id) : null;
  if (!s || aktuell(s).status !== 'ausgestellt') return;
  const r = aktuell(s);
  document.title = pdfName(r, r.inhalt, r.personId ? pd(r.personId) : null);
});
addEventListener('afterprint', () => { document.title = TITEL; });

addEventListener('hashchange', () => {
  if ($('#dlg').open) $('#dlg').close();
  zeigen();
  if (['heute', 'kalender'].includes(route().seite) && (!cal.zeit || Date.now() - new Date(cal.zeit).getTime() > 120000)) calAbholen();
});

async function start() {
  try {
    ALLE = await alleLaden();
    indizieren();
    meta.letzteSicherung = (await metaLesen('letzteSicherung')) || null;
    meta.letzteAenderung = (await metaLesen('letzteAenderung')) || null;
    meta.passwort = (await metaLesen('sicherungsPasswort')) || null;
    meta.calSchluessel = (await metaLesen('calSchluessel')) || null;
    meta.calArbeitszeiten = (await metaLesen('calArbeitszeiten')) || null;
    meta.dauerhaft = await dauerhaftAnfordern();
    for (const e of await entwuerfeLaden()) entwuerfe.set(e.schluessel, e);
  } catch (err) {
    $('#inhalt').innerHTML = '<h1>Daten lassen sich nicht öffnen</h1><p class="fehler">Der Browser erlaubt den Zugriff auf den Speicher nicht. In einem privaten Fenster geht das Tool nicht.</p>';
    zeigeFehler(err);
    return;
  }
  try {
    const vereint = doppelteTermineVereinen(ALLE);
    if (vereint.length) await speichern(vereint);
  } catch (err) { zeigeFehler(err); }
  for (const [k, e] of entwuerfe) if (['behandlung', 'stamm', 'anamnese'].includes(e.art) && !nachId.get(e.pid)) entwurfAblegen(k, null);
  fussZeigen();
  zeigen();
  calAbholen();
}

start();
