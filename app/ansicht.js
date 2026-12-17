// Oberfläche des Praxis-Tools.

import {
  neuerDatensatz, neueFassung, aktuell, kopie, jetzt, geaendertAm, angelegtAm, wurdeGeaendert,
  gueltig, zaehler, laufendeVerordnung, verordnungsText, leistungenLautVerordnung,
  LEISTUNGEN_OHNE_VERORDNUNG, KASSEN, vorschlaege,
  euroZuCent, centZuEuro, bereinigeDoku, textSicher as esc, dokuAlsText,
  paket, zusammenfuehren, fingerabdruck, TERMINTYPEN, terminTyp, behandlungsVorgabe, vorschlaegeZuTermin,
} from './daten.js';
import { alleLaden, schreiben, allesLoeschen, metaLesen, metaSchreiben, dauerhaftAnfordern, entwuerfeLaden, entwurfSchreiben, entwurfLoeschen } from './speicher.js';
import { verschluesseln, entschluesseln, dateiFehler, dateiname, ENDUNG, SicherungsFehler } from './sicherung.js';
import { verbindungPruefen, buchungenAbholen, termintypenAbholen, abgleichen, heuteZeitraum, CalFehler } from './calcom.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

// ---------- Zustand ----------

let D = [];
const nachId = new Map();
let meta = { letzteSicherung: null, letzteAenderung: null, dauerhaft: null, passwort: null, calSchluessel: null };
let cal = { zeit: null, fehler: null, laeuft: false };

function indizieren() {
  nachId.clear();
  for (const s of D) nachId.set(s.id, s);
}

async function speichern(saetze) {
  await schreiben(saetze);
  for (const s of saetze) {
    const i = D.findIndex(x => x.id === s.id);
    if (i >= 0) D[i] = kopie(s); else D.push(kopie(s));
  }
  indizieren();
  meta.letzteAenderung = jetzt();
  await metaSchreiben('letzteAenderung', meta.letzteAenderung);
  fussZeigen();
}

// ---------- Entwürfe ----------
// Angefangene Eingaben (Behandlung, Stammdaten, Erstanamnese) werden laufend im Browser abgelegt,
// damit ein Seitenwechsel nichts verliert. Erst „Speichern“ macht daraus einen Eintrag.
// Ein Entwurf entsteht nur, wenn sich die Eingaben vom gespeicherten Stand unterscheiden.

const entwuerfe = new Map();
const ENTWURF_TITEL = { behandlung: 'Behandlung', stamm: 'Stammdaten', anamnese: 'Erstanamnese' };
const entwurfSchluessel = (art, pid, bid) => [art, pid, bid].filter(Boolean).join('/');
let entwurfKette = Promise.resolve();
let entwurfUhr;

function entwurfAblegen(schluessel, entwurf) {
  const alt = entwuerfe.get(schluessel);
  if (!entwurf && !alt) return;
  if (entwurf && alt && JSON.stringify(alt.werte) === JSON.stringify(entwurf.werte)) return;
  if (entwurf) entwuerfe.set(schluessel, entwurf); else entwuerfe.delete(schluessel);
  entwurfKette = entwurfKette.then(() => (entwurf ? entwurfSchreiben(entwurf) : entwurfLoeschen(schluessel))).catch(zeigeFehler);
  offenZeigen();
}

// Liest die offenen Formulare der Seite und legt sie als Entwurf ab (oder entfernt den Entwurf,
// wenn nichts mehr vom gespeicherten Stand abweicht). „ausser“ wird übersprungen.
function entwuerfeFesthalten(ausser = null) {
  clearTimeout(entwurfUhr);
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
  document.addEventListener(ev, e => { if (e.target.closest?.('#behForm, #stammForm, #anamneseForm')) entwurfBald(); });
}
addEventListener('pagehide', () => entwuerfeFesthalten());
document.addEventListener('visibilitychange', () => { if (document.hidden) entwuerfeFesthalten(); });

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

const entwurfHinweis = (e, zusatz = '') => `<div class="hint entwurf"><div><b>Noch nicht gespeichert</b><span>Angefangen, zuletzt geändert ${esc(zeitKurz(e.zeit))}. Gilt erst nach dem Speichern.${zusatz}</span></div><button type="button" class="btn sm" data-aktion="entwurfVerwerfen" data-k="${esc(e.schluessel)}">Entwurf verwerfen</button></div>`;

function offenZeigen() {
  const liste = [...entwuerfe.values()].filter(e => pd(e.pid)).sort((a, b) => b.zeit.localeCompare(a.zeit));
  const hier = location.hash;
  const links = liste.map(e => {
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
const tageSeit = iso => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

const personen = () => gueltig(D, 'person');
const pd = id => (nachId.get(id) ? aktuell(nachId.get(id)) : null);
const name = p => [p.vorname, p.nachname].filter(Boolean).join(' ') || 'ohne Namen';
const istKundin = p => p.typ === 'kundin';
const verordnungenVon = pid => gueltig(D, 'verordnung').filter(s => aktuell(s).personId === pid).sort((a, b) => (aktuell(b).datum || '').localeCompare(aktuell(a).datum || ''));
const behandlungenVon = (pid, mitStorno = false) => D.filter(s => s.art === 'behandlung' && aktuell(s).personId === pid && (mitStorno || !aktuell(s).storniert))
  .sort((a, b) => (aktuell(b).datum + angelegtAm(b)).localeCompare(aktuell(a).datum + angelegtAm(a)));
const anamneseVon = pid => D.find(s => s.art === 'anamnese' && aktuell(s).personId === pid) || null;

const FARBEN = [['rot', 'Schmerz'], ['blau', 'Schwellung'], ['lila', 'Verspannung'], ['grau', 'Taubheit'], ['gruen', 'Narbe']];
const farbWert = c => getComputedStyle(document.documentElement).getPropertyValue('--' + c).trim();
const FIG_H = 233.5;

const GEGENANZEIGEN = ['Thrombose', 'Fieber, akute Infekte', 'Akute Entzündung', 'Schwangerschaft', 'Tumorerkrankung', 'Blutgerinnungshemmer', 'Bluthochdruck', 'Hauterkrankung', 'Offene Wunden', 'Herzerkrankung', 'Osteoporose'];

let toastUhr;
function toast(text, fehler = false) {
  const t = $('#toast');
  t.textContent = text;
  t.style.background = fehler ? 'var(--bad)' : '';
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

function dialog(html, beiAbsenden) {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog" class="dl">${html}</form>`;
  const f = d.querySelector('form');
  f.onsubmit = async e => {
    if (e.submitter && e.submitter.value === 'abbrechen') return;
    e.preventDefault();
    try {
      const ok = await beiAbsenden(f, e.submitter);
      if (ok !== false) d.close();
    } catch (err) {
      zeigeFehler(err);
    }
  };
  d.showModal();
  return f;
}
const dialogKnoepfe = (ok = 'Speichern') => `<div class="save"><button class="btn" value="abbrechen" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">${ok}</button></div>`;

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
  $('#fuss').innerHTML = `<div>${t}</div>${offen ? '<div class="warn">Seither geändert</div>' : ''}<div class="sicher"><button type="button" data-aktion="sichern">Sicherung speichern</button><button type="button" data-aktion="laden">Sicherung laden</button></div>`;
  $('#sicherBadge').hidden = !sicherungNoetig();
}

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
    const unter = [v ? verordnungsText(aktuell(v)) : t.leistung || (p && istKundin(p) ? 'Kundin' : ''), vonCal && t.dauerMin && !String(t.leistung || '').includes(`${t.dauerMin} Min`) ? `${t.dauerMin} Min.` : '', vonCal ? 'Cal.com' : ''].filter(Boolean).join(' · ');
    const anders = p && t.name && name(p).toLowerCase() !== t.name.toLowerCase() ? `<span class="m">gebucht als ${esc(t.name)}</span><br>` : '';
    return `<div class="term"><span class="t">${esc(t.uhrzeit || '')}</span><a href="${ziel}" ${p ? '' : `data-aktion="terminPerson" data-id="${s.id}"`} style="color:inherit;text-decoration:none"><span class="n">${esc(p ? name(p) : t.name || 'ohne Namen')}</span><br>${anders}<span class="m">${esc(unter)}${p ? '' : ' · <b>noch keine Akte</b>'}</span>${t.notiz ? `<br><span class="m notiz">„${esc(t.notiz)}“</span>` : ''}</a><span class="row">${z ? zaehlerHtml(z) : ''}<button class="btn sm" type="button" data-aktion="terminPerson" data-id="${s.id}" title="Akte anlegen oder zuordnen">${p ? 'Zuordnung' : 'Akte …'}</button><button class="btn sm" type="button" data-aktion="terminAbsagen" data-id="${s.id}" title="Termin absagen">Absagen</button></span></div>`;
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
  const d = new Date();
  return `<div class="spread"><div><h1>Heute</h1><p class="sub">${d.toLocaleDateString('de-AT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p></div><span class="row"><button class="btn" type="button" data-aktion="termin">+ Termin</button><button class="btn" type="button" data-aktion="neuePerson">+ Neue Akte</button></span></div>
  <div class="grid2"><section><h2 style="margin-top:0">Termine</h2>${calZeile()}<div class="list">${liste || '<p class="leer">Heute sind keine Termine eingetragen.</p>'}</div></section>
  <section><h2 style="margin-top:0">Zu erledigen</h2><div class="list">${todo.join('') || '<p class="leer">Nichts offen.</p>'}</div></section></div>`;
};

function calZeile() {
  if (!meta.calSchluessel) return '<p class="sample" style="margin-top:0">Cal.com ist nicht verbunden. Den Schlüssel trägst du auf der Seite <a href="#sicherung">Sicherung</a> ein.</p>';
  const stand = cal.laeuft ? 'Hole Termine aus Cal.com …' : cal.zeit ? `Cal.com abgeholt um ${zeitText(cal.zeit).slice(-5)} Uhr` : 'Cal.com noch nicht abgeholt';
  return `<div class="row" style="margin-bottom:8px"><span class="sample">${stand}</span><button class="btn sm" type="button" data-aktion="calAbholen"${cal.laeuft ? ' disabled' : ''}>Aktualisieren</button></div>${cal.fehler ? `<p class="fehler" style="margin-top:0">${esc(cal.fehler)}</p>` : ''}`;
}

// Holt die heutigen Termine aus Cal.com und speichert neue oder geänderte.
async function calAbholen(meldung = false) {
  if (!meta.calSchluessel || cal.laeuft) return;
  cal.laeuft = true;
  if (route().seite === 'heute') zeigen();
  try {
    const { von, bis } = heuteZeitraum();
    const [buchungen, typen] = await Promise.all([buchungenAbholen(meta.calSchluessel, von, bis), termintypenAbholen(meta.calSchluessel)]);
    const { aenderungen, bericht } = abgleichen(D, buchungen, typen);
    if (aenderungen.length) await speichern(aenderungen);
    cal.zeit = jetzt(); cal.fehler = null;
    if (meldung || aenderungen.length) toast(aenderungen.length ? `Cal.com: ${bericht.neu} neu, ${bericht.geaendert} geändert, ${bericht.abgesagt} abgesagt.` : 'Cal.com: nichts Neues.');
  } catch (err) {
    cal.fehler = err instanceof CalFehler ? err.message : 'Die Termine aus Cal.com ließen sich nicht übernehmen.';
    if (!(err instanceof CalFehler)) console.error(err);
  } finally {
    cal.laeuft = false;
    if (route().seite === 'heute' && !$('#dlg').open) zeigen();
  }
}

let filter = 'alle';
let suche = '';
SEITEN.personen = () => {
  const ps = personen().map(s => ({ s, p: aktuell(s) })).sort((a, b) => (a.p.nachname || '').localeCompare(b.p.nachname || '', 'de') || (a.p.vorname || '').localeCompare(b.p.vorname || '', 'de'));
  const zeilen = ps.map(({ s, p }) => {
    const v = laufendeVerordnung(D, s.id);
    const b = behandlungenVon(s.id)[0];
    return `<tr data-typ="${istKundin(p) ? 'kundin' : 'patientin'}"><td data-l="Name"><a href="#akte/${s.id}">${esc(p.nachname || '')}${p.nachname && p.vorname ? ', ' : ''}${esc(p.vorname || '')}</a>${istKundin(p) ? ' <span class="pill">Kundin</span>' : ''}</td><td data-l="Geburtsdatum">${esc(datumText(p.geburtsdatum))}</td><td data-l="Kasse">${esc(istKundin(p) ? '' : p.kasse || '')}</td><td data-l="Serie">${v ? zaehlerHtml(zaehler(D, v)) : ''}</td><td data-l="Zuletzt">${b ? esc(datumText(aktuell(b).datum)) : ''}</td></tr>`;
  }).join('');
  return `<div class="spread"><div><h1>Patientinnen und Kundinnen</h1><p class="sub">${ps.length} ${ps.length === 1 ? 'Akte' : 'Akten'}, nach Nachname sortiert</p></div><button class="btn pri" type="button" data-aktion="neuePerson">+ Neue Akte</button></div>
  <div class="search"><span class="suchfeld"><input id="suche" type="search" placeholder="Name suchen …" aria-label="Name suchen" value="${esc(suche)}"><button type="button" class="suchweg" data-aktion="sucheLeeren" title="Suche löschen" aria-label="Suche löschen" ${suche ? '' : 'hidden'}>×</button></span><div class="chips">${[['alle', 'Alle'], ['patientin', 'Patientinnen'], ['kundin', 'Kundinnen']].map(([k, l]) => `<button type="button" class="chip ${filter === k ? 'on' : ''}" data-filter="${k}">${l}</button>`).join('')}</div></div>
  ${ps.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Geburtsdatum</th><th>Kasse</th><th>Serie</th><th>Zuletzt</th></tr></thead><tbody>${zeilen}</tbody></table></div>` : '<p class="leer">Noch keine Akten. Leg mit „+ Neue Akte“ die erste an, oder lade eine Sicherung.</p>'}`;
};

function filterAnwenden() {
  const q = suche.trim().toLowerCase();
  $$('tbody tr').forEach(r => { r.hidden = !(r.textContent.toLowerCase().includes(q) && (filter === 'alle' || r.dataset.typ === filter)); });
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
  const sub = v ? esc(aktuell(v).diagnose || verordnungsText(aktuell(v))) : istKundin(p) ? 'Kundin, ohne Verordnung' : 'Keine laufende Verordnung';
  return `<p class="sample" style="margin:0 0 8px"><a href="#personen" style="color:inherit">Patientinnen</a> / ${esc(name(p))}</p>
  <div class="spread" style="margin-bottom:12px"><div><h1>${esc(name(p))}</h1><p class="sub" style="margin:0">${z && mitForm ? `Behandlung ${Math.min(z.gemacht + 1, z.gesamt)} von ${z.gesamt} · ` : ''}${sub}${ga.length ? ` · <span class="pill warn">${esc(ga.join(', '))}</span>` : ''}</p></div>
  <span class="row">${z ? zaehlerHtml(z) : ''}${mitForm ? '' : `<a class="btn pri" href="#behandlung/${pid}" style="text-decoration:none">Behandlung beginnen</a>`}<button class="btn" type="button" data-aktion="verordnung" data-p="${pid}">+ Verordnung</button></span></div>`;
}

function akteTabs(pid) {
  const tabs = [['verlauf', 'Verlauf'], ['verordnungen', 'Verordnungen'], ['anamnese', 'Erstanamnese'], ['stamm', 'Stammdaten']];
  return `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${aktTab === k}" class="${aktTab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div><div id="akteInhalt">${akteInhalt(pid)}</div>`;
}

function akteInhalt(pid) {
  if (aktTab === 'verlauf') return verlaufHtml(pid);
  if (aktTab === 'verordnungen') return verordnungenHtml(pid);
  if (aktTab === 'anamnese') return anamneseHtml(pid);
  return stammHtml(pid);
}

function verlaufHtml(pid) {
  const bs = behandlungenVon(pid, true);
  if (!bs.length) return '<p class="leer">Noch keine Behandlung dokumentiert.</p>';
  return `<div class="list">${bs.map((s, i) => {
    const b = aktuell(s);
    const info = [b.leistungen.join(' + '), b.zahlung === 'bar' ? 'bar' : b.zahlung === 'bankomat' ? 'Bankomat' : '', b.preisCent != null ? centZuEuro(b.preisCent) : '', b.schmerz != null ? `Schmerz ${b.schmerz}/10` : ''].filter(Boolean).join(' · ');
    return `<details class="beh" ${i < 3 && !b.storniert ? 'open' : ''}><summary><b>${esc(datumText(b.datum))}</b><span class="ds">${esc(info)}</span><span class="pill ${b.storniert ? 'bad' : ''}">${b.storniert ? 'storniert' : i === 0 ? 'zuletzt' : 'ansehen'}</span></summary>
    <div class="bbody"><div><div class="doc">${bereinigeDoku(b.doku) || '<span class="sample">Keine Doku.</span>'}</div>
    <div class="row" style="margin-top:10px">${b.storniert ? '' : `<a class="btn sm" href="#behandlung/${pid}/${s.id}" style="text-decoration:none">Ergänzen oder ändern</a>`}${wurdeGeaendert(s) ? `<span class="sample">zuletzt geändert am ${zeitText(geaendertAm(s))}</span>` : ''}</div>
    </div>${vorschau(b.striche || [])}</div></details>`;
  }).join('')}</div>`;
}

function verordnungenHtml(pid) {
  const vs = verordnungenVon(pid);
  if (!vs.length) return '<p class="leer">Noch keine Verordnung. Mit „+ Verordnung“ oben eintragen.</p>';
  return `<div class="list">${vs.map(s => {
    const v = aktuell(s);
    const z = zaehler(D, s);
    return `<div class="vo"><div class="spread"><b>${esc(verordnungsText(v))}</b><span class="row">${zaehlerHtml(z)}<span class="pill ${z.fertig ? 'ok' : ''}">${z.fertig ? 'abgeschlossen' : `${z.gemacht} von ${z.gesamt}`}</span></span></div>
    <div class="facts"><div>Kasse<b>${esc(v.kasse || '')}</b></div><div>Ausgestellt<b>${esc(datumText(v.datum))}</b></div><div>Ärztin<b>${esc(v.aerztin || '')}</b></div><div>Diagnose<b>${esc(v.diagnose || '')}</b></div>${v.kasse === 'SVS' ? `<div>Bewilligt am<b>${v.bewilligtAm ? esc(datumText(v.bewilligtAm)) : '<span class="fehler">fehlt</span>'}</b></div>` : ''}</div>
    ${z.zuViele ? '<p class="fehler">Es sind mehr Behandlungen gebucht als verordnet.</p>' : ''}
    ${v.foto ? `<details><summary class="sample" style="cursor:pointer">Foto der Verordnung</summary><img class="foto" src="${v.foto}" alt="Foto der Verordnung"></details>` : ''}
    <div class="row"><button class="btn sm" type="button" data-aktion="verordnung" data-p="${pid}" data-id="${s.id}">Ändern</button>${wurdeGeaendert(s) ? `<span class="sample">zuletzt geändert am ${zeitText(geaendertAm(s))}</span>` : ''}</div></div>`;
  }).join('')}</div>`;
}

const ANAMNESE_FELDER = [
  ['beschwerden', [['wo', 'Wo und wie (stechend, dumpf, ziehend …)'], ['seit', 'Seit wann, Auslöser'], ['verlauf', 'Was verschlimmert, was hilft'], ['ziel', 'Ziel der Behandlung']]],
  ['gesundheit', [['vorerkrankungen', 'Vorerkrankungen, Operationen, Unfälle'], ['medikamente', 'Medikamente'], ['allergien', 'Allergien (auch Öle, Cremes)'], ['alltag', 'Beruf, Sport, Alltag']]],
];

function anamneseWerte(f, roh = false) {
  const fd = new FormData(f);
  const a = {};
  for (const [, felder] of ANAMNESE_FELDER) for (const [k] of felder) a[k] = roh ? String(fd.get(k) || '') : String(fd.get(k) || '').trim();
  a.gegenanzeigen = fd.getAll('ga').map(String).sort();
  a.datenschutz = fd.get('datenschutz') === 'on';
  a.erinnerung = fd.get('erinnerung') === 'on';
  return a;
}

function anamneseGrund(alt) {
  const a = {};
  for (const [, felder] of ANAMNESE_FELDER) for (const [k] of felder) a[k] = String(alt[k] || '');
  a.gegenanzeigen = [...(alt.gegenanzeigen || [])].map(String).sort();
  a.datenschutz = !!alt.datenschutz;
  a.erinnerung = !!alt.erinnerung;
  return a;
}

function anamneseHtml(pid) {
  const s = anamneseVon(pid);
  const e = entwuerfe.get(entwurfSchluessel('anamnese', pid));
  const a = { ...(s ? aktuell(s) : {}), ...(e ? e.werte : {}) };
  const ta = (k, l) => `<label class="w">${l}<textarea name="${k}" rows="2">${esc(a[k] || '')}</textarea></label>`;
  const ga = a.gegenanzeigen || [];
  return `<form id="anamneseForm" data-pid="${esc(pid)}">${e ? entwurfHinweis(e, ' Ein gewähltes Foto wird nicht gemerkt.') : ''}<div class="spread" style="margin-bottom:12px"><span class="sample">${s ? `Angelegt am ${zeitText(angelegtAm(s))}${wurdeGeaendert(s) ? `, zuletzt geändert am ${zeitText(geaendertAm(s))}` : ''}` : 'Noch nicht ausgefüllt.'}</span></div>
  <div class="grid2"><div class="card"><h2 style="margin-top:0">Beschwerden</h2><div class="form">${ANAMNESE_FELDER[0][1].map(([k, l]) => ta(k, l)).join('')}</div></div>
  <div class="card"><h2 style="margin-top:0">Gesundheit</h2><div class="form">${ANAMNESE_FELDER[1][1].map(([k, l]) => ta(k, l)).join('')}</div></div></div>
  <div class="card" style="margin-top:16px"><h2 style="margin-top:0">Gegenanzeigen</h2><div class="facts checks">${GEGENANZEIGEN.map(x => `<label class="check"><input type="checkbox" name="ga" value="${esc(x)}" ${ga.includes(x) ? 'checked' : ''}> ${esc(x)}</label>`).join('')}</div><p class="sample">Angekreuzte Punkte stehen bei jeder Behandlung oben neben dem Namen.</p></div>
  <div class="card" style="margin-top:16px"><h2 style="margin-top:0">Einverständnis</h2><div class="list">
   <label class="check"><input type="checkbox" name="datenschutz" ${a.datenschutz ? 'checked' : ''}> Datenschutz-Information erhalten und unterschrieben</label>
   <label class="check"><input type="checkbox" name="erinnerung" ${a.erinnerung ? 'checked' : ''}> Terminerinnerung per SMS oder E-Mail erwünscht (schriftlich)</label>
   <label class="check">Foto des unterschriebenen Blatts <input type="file" name="foto" accept="image/*" style="font-size:14px;width:auto;height:auto"></label>
   ${a.foto ? `<details><summary class="sample" style="cursor:pointer">Gespeichertes Foto</summary><img class="foto" src="${a.foto}" alt="Foto des unterschriebenen Blatts"></details>` : ''}</div></div>
  <div class="save"><button class="btn pri" type="submit">Anamnese speichern</button></div></form>`;
}

const STAMM = [['vorname', 'Vorname'], ['nachname', 'Nachname'], ['geburtsdatum', 'Geburtsdatum', 'date'], ['svnr', 'SV-Nummer'], ['kasse', 'Kasse', 'kasse'], ['telefon', 'Telefon', 'tel'], ['email', 'E-Mail', 'email'], ['adresse', 'Adresse']];

function stammFelder(p = {}) {
  return STAMM.map(([k, l, t]) => {
    if (t === 'kasse') return `<label>${l}<select name="kasse"><option value="">keine</option>${KASSEN.map(x => `<option ${p.kasse === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`;
    return `<label>${l}<input name="${k}" type="${t || 'text'}" value="${esc(p[k] || '')}" ${k === 'vorname' || k === 'nachname' ? 'required' : ''} autocomplete="off"></label>`;
  }).join('') + `<label>Art<select name="typ"><option value="patientin" ${p.typ !== 'kundin' ? 'selected' : ''}>Patientin (mit Verordnung)</option><option value="kundin" ${p.typ === 'kundin' ? 'selected' : ''}>Kundin (ohne Verordnung)</option></select></label>`;
}

function stammAusForm(f, roh = false) {
  const fd = new FormData(f);
  const p = {};
  for (const [k] of STAMM) p[k] = roh ? String(fd.get(k) || '') : String(fd.get(k) || '').trim();
  p.typ = fd.get('typ') === 'kundin' ? 'kundin' : 'patientin';
  return p;
}

function stammGrund(alt) {
  const p = {};
  for (const [k] of STAMM) p[k] = String(alt[k] || '');
  p.typ = alt.typ === 'kundin' ? 'kundin' : 'patientin';
  return p;
}

function stammHtml(pid) {
  const s = nachId.get(pid);
  const p = aktuell(s);
  const e = entwuerfe.get(entwurfSchluessel('stamm', pid));
  if (stammEdit || e) return `<form id="stammForm" class="card" data-pid="${esc(pid)}">${e ? entwurfHinweis(e) : ''}<div class="form">${stammFelder(e ? { ...p, ...e.werte } : p)}</div><div class="row" style="margin-top:12px"><button class="btn" type="button" data-aktion="stammAbbrechen">Abbrechen</button><button class="btn pri" type="submit">Stammdaten speichern</button></div></form>`;
  return `<div class="card"><div class="facts">${STAMM.filter(([k]) => k !== 'vorname' && k !== 'nachname').map(([k, l, t]) => `<div>${l}<b>${esc(t === 'date' ? datumText(p[k]) : p[k] || '') || '<span class="sample">nicht erfasst</span>'}</b></div>`).join('')}<div>Art<b>${istKundin(p) ? 'Kundin' : 'Patientin'}</b></div></div>
  <div class="row" style="margin-top:12px"><button class="btn sm" type="button" data-aktion="stammAendern">Stammdaten ändern</button></div></div>`;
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
  const vSatz = a ? (a.verordnungId ? nachId.get(a.verordnungId) : null) : laufendeVerordnung(D, pid);
  const v = vSatz ? aktuell(vSatz) : null;
  const vorige = behandlungenVon(pid).filter(s => s.id !== bid);
  const vorgabe = behandlungsVorgabe(D, pid, heuteISO());
  // Reihenfolge der Felder wie in behandlungStand(), damit der Vergleich stimmt.
  const grund = {
    datum: a ? a.datum : heuteISO(),
    preis: centZuEuro(a ? a.preisCent : vorgabe.preisCent).replace(' €', ''),
    aufVerordnung: a ? !!a.verordnungId : !!vSatz,
    leistungOhne: a && !a.verordnungId ? a.leistungen[0] : vorgabe.leistungOhne,
    zahlung: a ? a.zahlung : 'bankomat',
    schmerz: a ? a.schmerz : null,
    doku: dokuNormal(a ? a.doku : ''),
    striche: a ? kopie(a.striche || []) : [],
  };
  const entwurf = entwuerfe.get(entwurfSchluessel('behandlung', pid, bid));
  const w = entwurf ? { ...grund, ...kopie(entwurf.werte) } : grund;
  form = {
    pid, bid, vId: vSatz ? vSatz.id : null,
    aufVerordnung: w.aufVerordnung,
    leistungOhne: w.leistungOhne,
    zahlung: w.zahlung,
    schmerz: w.schmerz,
    striche: kopie(w.striche),
    geist: (vorige[0] && aktuell(vorige[0]).striche) || [],
    grund,
    fertig: false,
  };
  const z = vSatz ? zaehler(D, vSatz) : null;
  const hinweise = [];
  if (entwurf) hinweise.push(entwurfHinweis(entwurf, ' Zählt erst dann zur Serie.'));
  if (a) hinweise.push(`<div class="hint ok"><div><b>Behandlung vom ${esc(datumText(a.datum))} ergänzen oder ändern</b><span>Beim Speichern ersetzt die neue Fassung die bisherige.</span></div></div>`);
  if (!a && z && z.naechsteIstLetzte) hinweise.push('<div class="hint"><div><b>Letzte Behandlung der Serie</b><span>Danach ist die Sammelrechnung fällig.</span></div></div>');
  if (!a && z && z.fertig) hinweise.push('<div class="hint bad"><div><b>Die Serie ist schon voll</b><span>Trag zuerst eine neue Verordnung ein, oder buche ohne Verordnung.</span></div></div>');
  if (v && v.kasse === 'SVS' && !v.bewilligtAm) hinweise.push('<div class="hint bad"><div><b>SVS-Bewilligung fehlt</b><span>Ohne Bewilligung erstattet die SVS nichts.</span></div></div>');
  const feld = 'min-height:40px;border:1px solid var(--line);border-radius:8px;padding:4px 8px;background:var(--bg)';
  return akteKopf(pid, true) + `${hinweise.join('')}
  <form id="behForm">
  <div class="bar" style="margin-top:12px"><label>Datum <input type="date" name="datum" required value="${esc(w.datum)}" style="${feld}"></label>
  <span id="leistungBox"></span>
  <label>Preis <input name="preis" inputmode="decimal" required value="${esc(w.preis)}" aria-label="Preis in Euro" style="width:100px;${feld}"> €</label>
  <span class="row" style="gap:8px">Zahlung <span class="seg" id="zahlung"><button type="button" data-z="bankomat">Bankomat</button><button type="button" data-z="bar">bar</button></span></span>
  <span class="pain" id="schmerzBox">Schmerz <input type="range" min="0" max="10" id="schmerz" aria-label="Schmerz 0 bis 10"><b id="schmerzWert"></b><button type="button" class="btn sm" id="schmerzWeg">nicht erfassen</button></span></div>
  <p id="gleicherTag" class="fehler" hidden></p>
  <div class="work">
   <section class="panel"><div class="tool"><button type="button" data-cmd="bold" title="Fett (Strg+B)">B</button><button type="button" data-cmd="insertUnorderedList" title="Liste">• Liste</button><span class="sample" style="margin-left:auto">Strg+B macht Text fett</span></div>
   <div class="ed" id="ed" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Doku" data-ph="Was ist dir heute aufgefallen? Befund, Behandlung, Reaktion …">${bereinigeDoku(w.doku)}</div>
   ${vorige.length ? `<details style="border-top:1px solid var(--line);padding:8px 16px"><summary class="sample" style="cursor:pointer">Letzte Behandlungen lesen</summary>${vorige.slice(0, 3).map(s => `<div class="alt"><div class="zeit">${esc(datumText(aktuell(s).datum))}</div><div class="doc">${bereinigeDoku(aktuell(s).doku)}</div></div>`).join('')}</details>` : ''}
   </section>
   <section class="panel"><div class="tool" id="palette">${FARBEN.map(([c, l], i) => `<button type="button" class="sw ${i === 0 ? 'on' : ''}" style="background:var(--${c})" data-farbe="${c}" title="${l}" aria-label="${l}"></button>`).join('')}
    <select id="staerke" aria-label="Stiftstärke" style="min-height:40px;border:1px solid var(--line);border-radius:8px;background:var(--bg)"><option value="6">dünn</option><option value="10" selected>mittel</option><option value="18">breit</option></select>
    <button type="button" id="radierer">Radierer</button><button type="button" id="zurueck" title="Rückgängig" aria-label="Rückgängig">↶</button><button type="button" id="leeren">Leeren</button></div>
    <div class="legend">${FARBEN.map(([c, l]) => `<span style="--c:var(--${c})">${l}</span>`).join('')}${form.geist.length ? '<label style="margin-left:auto;display:flex;gap:6px;align-items:center"><input type="checkbox" id="geistZeigen" checked> letztes Mal blass zeigen</label>' : ''}</div>
    <div class="figs">${['v', 'h'].map(f => `<div class="fig" data-fig="${f}"><span class="lbl">${f === 'v' ? 'vorne' : 'hinten'}</span>${figurSvg([], f)}<svg class="ghost" viewBox="0 0 120 ${FIG_H}"></svg><canvas></canvas></div>`).join('')}</div>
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
  if (v) {
    box.innerHTML = `<label class="check" style="font-weight:500"><input type="checkbox" id="aufVerordnung" ${form.aufVerordnung ? 'checked' : ''}> auf Verordnung vom ${esc(datumText(v.datum))}</label><br>${form.aufVerordnung ? `<span class="sample">Laut Verordnung</span><br><b>${esc(leistungenLautVerordnung(v).join(' + '))}</b>` : ohne}`;
  } else box.innerHTML = `<span class="sample">Leistung</span><br>${ohne}`;
}

function zahlungZeigen() {
  $$('#zahlung button').forEach(b => b.classList.toggle('on', b.dataset.z === form.zahlung));
}

function schmerzZeigen() {
  const r = $('#schmerz');
  if (!r) return;
  const an = form.schmerz != null;
  r.value = an ? form.schmerz : 5;
  $('#schmerzWert').textContent = an ? `${form.schmerz}/10` : 'nicht erfasst';
  $('#schmerzBox').style.opacity = an ? 1 : 0.55;
  $('#schmerzWeg').hidden = !an;
}

function gleicherTagPruefen() {
  const el = $('#gleicherTag');
  const d = $('#behForm [name=datum]')?.value;
  if (!el) return;
  const gleich = behandlungenVon(form.pid).filter(s => s.id !== form.bid && aktuell(s).datum === d);
  el.hidden = !gleich.length;
  el.textContent = gleich.length ? 'An diesem Tag ist für diese Person schon eine Behandlung gespeichert. Die Kasse zahlt die gleiche Leistung nur einmal pro Tag.' : '';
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
  $('#zurueck').onclick = () => { form.striche.pop(); malen(); };
  $('#leeren').onclick = () => { form.striche = []; malen(); };
  const gz = $('#geistZeigen');
  if (gz) gz.onchange = e => { zeichenStatus.geist = e.target.checked; geist(); };
}

function behandlungEinrichten() {
  leistungBoxZeigen(); zahlungZeigen(); schmerzZeigen(); gleicherTagPruefen(); zeichnenStarten();
  $('#leistungBox').onclick = e => {
    const b = e.target.closest('[data-l]');
    if (b) { form.leistungOhne = b.dataset.l; leistungBoxZeigen(); }
  };
  $('#leistungBox').onchange = e => { if (e.target.id === 'aufVerordnung') { form.aufVerordnung = e.target.checked; leistungBoxZeigen(); } };
  $('#zahlung').onclick = e => { const b = e.target.closest('[data-z]'); if (b) { form.zahlung = b.dataset.z; zahlungZeigen(); } };
  $('#schmerz').oninput = e => { form.schmerz = +e.target.value; schmerzZeigen(); };
  $('#schmerzWeg').onclick = () => { form.schmerz = null; schmerzZeigen(); };
  $('#behForm [name=datum]').onchange = gleicherTagPruefen;
  $$('[data-cmd]').forEach(b => { b.onmousedown = e => { e.preventDefault(); document.execCommand(b.dataset.cmd); }; });
  $('#behForm').onsubmit = async e => {
    e.preventDefault();
    try { await behandlungSpeichern(); } catch (err) { zeigeFehler(err); }
  };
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
    schmerz: form.schmerz,
    doku: dokuNormal($('#ed').innerHTML),
    striche: form.striche,
  };
}

function behandlungFertig() {
  form.fertig = true;
  entwurfAblegen(entwurfSchluessel('behandlung', form.pid, form.bid), null);
}

function behandlungAusForm() {
  const f = $('#behForm');
  const preisCent = euroZuCent(f.preis.value);
  if (preisCent == null) throw new Error('Der Preis ist keine gültige Zahl (z. B. 70 oder 70,50).');
  const datum = f.datum.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) throw new Error('Bitte ein Datum wählen.');
  const v = form.vId && form.aufVerordnung ? aktuell(nachId.get(form.vId)) : null;
  return {
    personId: form.pid,
    verordnungId: v ? form.vId : null,
    datum,
    leistungen: v ? leistungenLautVerordnung(v) : [form.leistungOhne],
    preisCent,
    zahlung: form.zahlung === 'bar' ? 'bar' : 'bankomat',
    schmerz: form.schmerz,
    doku: bereinigeDoku($('#ed').innerHTML),
    striche: form.striche,
  };
}

async function behandlungSpeichern() {
  const daten = behandlungAusForm();
  if (form.bid) {
    const alt = nachId.get(form.bid);
    if (JSON.stringify(aktuell(alt)) === JSON.stringify(daten)) { behandlungFertig(); toast('Nichts geändert.'); location.hash = `#akte/${form.pid}`; return; }
    await speichern([neueFassung(alt, daten)]);
    toast('Gespeichert.');
  } else {
    if (form.vId && form.aufVerordnung && zaehler(D, nachId.get(form.vId)).fertig) {
      if (!confirm('Die Serie dieser Verordnung ist schon voll. Trotzdem darauf buchen?')) return;
    }
    await speichern([neuerDatensatz('behandlung', daten)]);
    const z = daten.verordnungId ? zaehler(D, nachId.get(daten.verordnungId)) : null;
    toast(z ? (z.fertig ? `Gespeichert. Serie abgeschlossen (${z.gemacht} von ${z.gesamt}), die Sammelrechnung ist fällig.` : `Gespeichert. ${z.gemacht} von ${z.gesamt} Behandlungen.`) : 'Gespeichert.');
  }
  behandlungFertig();
  aktTab = 'verlauf';
  location.hash = `#akte/${form.pid}`;
}

// ----- Sicherung -----

const infoKnopf = id => `<button type="button" class="info" data-info="${id}" aria-expanded="false" aria-controls="${id}" aria-label="Erklärung">i</button>`;
const kartenTitel = (titel, id) => `<div class="ctitle"><h2>${titel}</h2>${infoKnopf(id)}</div>`;
const ZUSAMMENFUEHREN_TEXT = 'Neue Akten und Einträge kommen dazu. Gibt es einen Eintrag auf beiden Seiten, gilt die jüngere Fassung. Nichts wird gelöscht.';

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
  <div class="card">${kartenTitel('Cal.com', 'infoCal')}<div class="infotext" id="infoCal" hidden><p>Mit dem API-Schlüssel holt das Tool deine heutigen Termine aus Cal.com auf die Seite „Heute“. Den Schlüssel legst du in Cal.com an: Einstellungen, Entwickler, API-Schlüssel. Cal.com zeigt ihn nur einmal, kopier ihn gleich hierher.</p><p>Der Schlüssel wird nur in diesem Browser gemerkt. Er kommt nicht in die Sicherung, und „Alles löschen“ lässt ihn stehen. Auf jedem Gerät trägst du deinen eigenen ein. Läuft er ab, meldet sich das Tool auf „Heute“.</p></div>
  <p class="ktext">${meta.calSchluessel ? `Schlüssel ist eingetragen (endet auf …${esc(meta.calSchluessel.slice(-4))}).` : 'Noch kein Schlüssel eingetragen.'}</p><div class="row"><button class="btn" type="button" data-aktion="calSchluessel">${meta.calSchluessel ? 'Ändern' : 'Schlüssel eintragen'}</button>${meta.calSchluessel ? '<button class="btn" type="button" data-aktion="calPruefen">Verbindung prüfen</button><button class="btn" type="button" data-aktion="calEntfernen">Schlüssel entfernen</button>' : ''}</div></div>
  <div class="card">${kartenTitel('Alles löschen', 'infoLoeschen')}<div class="infotext" id="infoLoeschen" hidden><p>Leert den Speicher dieses Browsers: alle Akten mit Verordnungen, Behandlungen und Fotos. Deine Sicherungsdateien bleiben, wo sie sind, und das Standardpasswort bleibt gemerkt. Mit „Sicherung laden“ kommt alles wieder zurück.</p></div>
  <p class="ktext">Löscht alle ${akten} in diesem Browser.</p><button class="btn bad" type="button" data-aktion="allesLoeschen"${n || D.length ? '' : ' disabled'}>Alles löschen …</button></div>
  </div>`;
};

const passwortFelder = `<div class="form"><label class="w">Passwort<input name="pw" type="password" required minlength="8" autocomplete="new-password"></label><label class="w">Passwort wiederholen<input name="pw2" type="password" required minlength="8" autocomplete="new-password"></label></div><p class="sample">Mindestens 8 Zeichen. Ohne dieses Passwort lässt sich eine Sicherung nicht öffnen.</p>`;

async function sichernMit(pw) {
  const p = paket(D);
  const text = await verschluesseln(p, pw);
  const probe = await entschluesseln(text, pw);
  if (fingerabdruck(probe.datensaetze) !== fingerabdruck(D)) throw new Error('Die Probe der Sicherung ist fehlgeschlagen. Es wurde nichts gespeichert.');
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
    D = []; indizieren();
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
        const { datensaetze, bericht } = zusammenfuehren(D, p.datensaetze);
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
        const { datensaetze, bericht } = zusammenfuehren(D, p.datensaetze);
        setTimeout(() => ladenBestaetigen(p, datensaetze, bericht), 0);
      });
  };
  inp.click();
}

function ladenBestaetigen(p, zusammen, bericht) {
  const nichts = !bericht.neu && !bericht.aktualisiert;
  dialog(`<h2 style="margin-top:0">Probeweise geöffnet</h2><p>Sicherung vom ${esc(zeitText(p.erstellt))} mit ${p.datensaetze.length} Einträgen.</p>
  <div class="list"><div class="hint ok"><div><b>${bericht.neu} neu, ${bericht.aktualisiert} aktualisiert, ${bericht.gleich} unverändert</b><span>${ZUSAMMENFUEHREN_TEXT}</span></div></div></div>
  ${nichts ? '<p>Die Sicherung enthält nichts Neues.</p><div class="save"><button class="btn pri" value="abbrechen">Schließen</button></div>' : dialogKnoepfe('Übernehmen')}`,
    async (f, knopf) => {
      knopf.disabled = true;
      const geaendert = zusammen.filter(s => { const alt = nachId.get(s.id); return !alt || JSON.stringify(alt) !== JSON.stringify(s); });
      await schreiben(geaendert);
      const neu = await alleLaden();
      if (fingerabdruck(neu) !== fingerabdruck(zusammen)) throw new Error('Nach dem Laden stimmen die Daten nicht mit der Sicherung überein. Bitte die Seite neu laden und nachsehen.');
      D = neu; indizieren();
      meta.letzteAenderung = jetzt();
      await metaSchreiben('letzteAenderung', meta.letzteAenderung);
      fussZeigen(); zeigen();
      toast(`Übernommen: ${bericht.neu} neu, ${bericht.aktualisiert} aktualisiert.`);
    });
}

// ---------- Dialoge für Einträge ----------

function personDialog(vorgabe = {}, nachher) {
  const start = { typ: 'patientin', ...vorgabe };
  if (start.kasse === undefined) start.kasse = start.typ === 'kundin' ? '' : 'ÖGK';
  dialog(`<h2 style="margin-top:0">Neue Akte</h2><div class="form">${stammFelder(start)}</div>${dialogKnoepfe('Anlegen')}`, async f => {
    const p = stammAusForm(f);
    const doppelt = personen().find(s => { const x = aktuell(s); return x.vorname.toLowerCase() === p.vorname.toLowerCase() && x.nachname.toLowerCase() === p.nachname.toLowerCase() && (x.geburtsdatum || '') === (p.geburtsdatum || ''); });
    if (doppelt && !confirm(`${name(p)} gibt es schon. Trotzdem eine zweite Akte anlegen?`)) return false;
    const s = neuerDatensatz('person', p);
    await speichern([s]);
    toast('Akte angelegt.');
    if (nachher) await nachher(s); else location.hash = `#akte/${s.id}`;
  });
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

function verordnungDialog(pid, vid) {
  const alt = vid ? nachId.get(vid) : null;
  const v = alt ? aktuell(alt) : { kasse: pd(pid).kasse || 'ÖGK', datum: heuteISO(), leistungen: [{ wortlaut: '', anzahl: 10 }] };
  const vs = vorschlaege(D);
  const zeile = (l = { wortlaut: '', anzahl: 10 }) => `<div class="lrow"><input name="wortlaut" list="wortlaute" value="${esc(l.wortlaut)}" placeholder="z. B. Heilmassage 20 Minuten" aria-label="Leistung, Wortlaut wie auf der Verordnung"><input name="anzahl" type="number" min="1" max="50" value="${esc(l.anzahl)}" aria-label="Anzahl"><button type="button" class="btn sm" data-weg aria-label="Zeile entfernen">×</button></div>`;
  const f = dialog(`<h2 style="margin-top:0">${alt ? 'Verordnung ändern' : 'Neue Verordnung'}</h2><p class="sample">für ${esc(name(pd(pid)))}</p>
  <div class="form"><label>Kasse<select name="kasse">${KASSEN.map(k => `<option ${v.kasse === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
  <label>Ausgestellt am<input name="datum" type="date" required value="${esc(v.datum || '')}"></label>
  <label>Ärztin<input name="aerztin" list="aerztinnen" value="${esc(v.aerztin || '')}"></label>
  <label>Diagnose<input name="diagnose" value="${esc(v.diagnose || '')}"></label>
  <label id="bewBox">SVS bewilligt am<input name="bewilligtAm" type="date" value="${esc(v.bewilligtAm || '')}"></label>
  <div class="w"><span class="sample">Leistungen genau wie auf der Verordnung, mit Anzahl</span><div id="zeilen" class="list" style="margin-top:4px">${(v.leistungen.length ? v.leistungen : [{ wortlaut: '', anzahl: 10 }]).map(zeile).join('')}</div><button type="button" class="btn sm" id="zeileDazu" style="margin-top:6px">+ Leistung</button></div>
  <label class="w">Foto oder Scan<input name="foto" type="file" accept="image/*"></label>${v.foto ? '<p class="sample w">Ein Foto ist gespeichert. Ein neues ersetzt es.</p>' : ''}</div>
  <datalist id="aerztinnen">${vs.aerztinnen.map(x => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="wortlaute">${vs.wortlaute.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
  ${dialogKnoepfe(alt ? 'Speichern' : 'Verordnung anlegen')}`, async f => {
    const fd = new FormData(f);
    const w = fd.getAll('wortlaut').map(x => String(x).trim());
    const n = fd.getAll('anzahl').map(x => Math.floor(Number(x)));
    const leistungen = w.map((wortlaut, i) => ({ wortlaut, anzahl: n[i] })).filter(l => l.wortlaut);
    if (!leistungen.length) { toast('Bitte mindestens eine Leistung eintragen.', true); return false; }
    if (leistungen.some(l => !(l.anzahl >= 1))) { toast('Die Anzahl muss mindestens 1 sein.', true); return false; }
    const foto = await fotoVerkleinern(f.foto.files[0]);
    const daten = {
      personId: pid,
      kasse: String(fd.get('kasse')),
      datum: String(fd.get('datum')),
      aerztin: String(fd.get('aerztin') || '').trim(),
      diagnose: String(fd.get('diagnose') || '').trim(),
      bewilligtAm: fd.get('kasse') === 'SVS' ? String(fd.get('bewilligtAm') || '') : '',
      leistungen,
      foto: foto || v.foto || null,
    };
    await speichern([alt ? neueFassung(alt, daten) : neuerDatensatz('verordnung', daten)]);
    toast(alt ? 'Verordnung geändert.' : 'Verordnung angelegt.');
    zeigen();
  });
  const bew = () => { f.querySelector('#bewBox').hidden = f.kasse.value !== 'SVS'; };
  f.kasse.onchange = bew; bew();
  f.querySelector('#zeileDazu').onclick = () => f.querySelector('#zeilen').insertAdjacentHTML('beforeend', zeile());
  f.querySelector('#zeilen').onclick = e => { if (e.target.closest('[data-weg]') && f.querySelectorAll('#zeilen .lrow').length > 1) e.target.closest('.lrow').remove(); };
}

function terminDialog() {
  const ps = personen().map(s => ({ id: s.id, n: name(aktuell(s)) })).sort((a, b) => a.n.localeCompare(b.n, 'de'));
  dialog(`<h2 style="margin-top:0">Termin eintragen</h2><div class="form"><label>Datum<input name="datum" type="date" required value="${heuteISO()}"></label><label>Uhrzeit<input name="uhrzeit" type="time" required></label>
  <label class="w">Person<select name="personId"><option value="">neue Person (noch keine Akte)</option>${ps.map(p => `<option value="${p.id}">${esc(p.n)}</option>`).join('')}</select></label>
  <label class="w">Name, falls noch keine Akte<input name="name"></label><label class="w">Leistung (frei)<input name="leistung" list="termintypen" placeholder="z. B. Heilmassage, 50 Min."></label></div><datalist id="termintypen">${TERMINTYPEN.map(x => `<option value="${esc(x.name)}">`).join('')}</datalist>${dialogKnoepfe('Eintragen')}`, async f => {
    const fd = new FormData(f);
    const t = { datum: String(fd.get('datum')), uhrzeit: String(fd.get('uhrzeit')), personId: String(fd.get('personId') || '') || null, name: String(fd.get('name') || '').trim(), leistung: String(fd.get('leistung') || '').trim(), quelle: 'händisch' };
    if (!t.personId && !t.name) { toast('Bitte eine Person wählen oder einen Namen eintragen.', true); return false; }
    await speichern([neuerDatensatz('termin', t)]);
    toast('Termin eingetragen.');
    zeigen();
  });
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
    const [vorname, ...rest] = (t.name || '').trim().split(/\s+/);
    setTimeout(() => personDialog({ vorname, nachname: rest.join(' '), email: t.email || '', telefon: t.telefon || '', typ: typ ? typ.typ : 'patientin' }, async p => {
      await speichern([neueFassung(nachId.get(s.id), { ...aktuell(nachId.get(s.id)), personId: p.id, zuordnungHaendisch: true })]);
      location.hash = `#behandlung/${p.id}`;
    }), 0);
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
const AKTE_TABS = ['verlauf', 'verordnungen', 'anamnese', 'stamm'];
function zeigen(ausser = null) {
  entwuerfeFesthalten(ausser);
  const r = route();
  const schluessel = r.seite + '/' + (r.a || '');
  if (schluessel !== letzteSeite) { stammEdit = false; if (r.seite === 'akte' && !letzteSeite.startsWith('behandlung/' + r.a)) aktTab = 'verlauf'; }
  if (location.hash !== letzterHash && r.seite === 'akte' && AKTE_TABS.includes(r.b)) aktTab = r.b;
  letzteSeite = schluessel;
  letzterHash = location.hash;
  offenZeigen();
  $$('nav a[data-nav]').forEach(x => x.classList.toggle('on', x.dataset.nav === (r.seite === 'akte' || r.seite === 'behandlung' ? 'personen' : r.seite)));
  const el = $('#inhalt');
  try {
    if (r.seite === 'akte') el.innerHTML = SEITEN.akte(r.a);
    else if (r.seite === 'behandlung') { el.innerHTML = SEITEN.behandlung(r.a, r.b); if ($('#behForm')) behandlungEinrichten(); }
    else el.innerHTML = (SEITEN[r.seite] || SEITEN.heute)();
    if (r.seite === 'personen') filterAnwenden();
  } catch (err) {
    el.innerHTML = '<h1>Fehler</h1><p class="fehler">Diese Seite ließ sich nicht anzeigen.</p>';
    zeigeFehler(err);
  }
}

function aktePid() { const r = route(); return r.seite === 'akte' || r.seite === 'behandlung' ? r.a : null; }

function akteInhaltNeu(ausser = null) {
  entwuerfeFesthalten(ausser);
  const pid = aktePid();
  if (!pid || !$('#akteInhalt')) return;
  $('#akteInhalt').innerHTML = akteInhalt(pid);
  $$('[data-tab]').forEach(b => { b.classList.toggle('on', b.dataset.tab === aktTab); b.setAttribute('aria-selected', b.dataset.tab === aktTab); });
}

document.addEventListener('click', async e => {
  const info = e.target.closest('[data-info]');
  if (info) { const t = document.getElementById(info.dataset.info); t.hidden = !t.hidden; info.classList.toggle('on', !t.hidden); info.setAttribute('aria-expanded', !t.hidden); return; }
  const offen = e.target.closest('[data-offen]');
  if (offen) {
    const ziel = offen.getAttribute('href');
    const [seite, , t] = ziel.slice(1).split('/');
    if (seite === 'akte' && AKTE_TABS.includes(t)) aktTab = t;
    if (location.hash === ziel) { e.preventDefault(); zeigen(); }
    return;
  }
  const tab = e.target.closest('[data-tab]');
  if (tab) { aktTab = tab.dataset.tab; stammEdit = false; akteInhaltNeu(); return; }
  const fi = e.target.closest('[data-filter]');
  if (fi) { filter = fi.dataset.filter; $$('[data-filter]').forEach(b => b.classList.toggle('on', b === fi)); filterAnwenden(); return; }
  const a = e.target.closest('[data-aktion]');
  if (!a) return;
  const k = a.dataset.aktion;
  try {
    if (k === 'neuePerson') personDialog();
    else if (k === 'verordnung') verordnungDialog(a.dataset.p, a.dataset.id);
    else if (k === 'termin') terminDialog();
    else if (k === 'sichern') sicherungSpeichern();
    else if (k === 'laden') ladenWarnen();
    else if (k === 'allesLoeschen') loeschenWarnen();
    else if (k === 'standardPasswort') standardPasswortDialog();
    else if (k === 'calSchluessel') calSchluesselDialog();
    else if (k === 'calAbholen') await calAbholen(true);
    else if (k === 'calPruefen') {
      try { const konto = await verbindungPruefen(meta.calSchluessel); toast(`Verbindung klappt${konto ? ' (' + konto + ')' : ''}.`); } catch (err) { toast(err.message, true); }
    } else if (k === 'calEntfernen') {
      if (!confirm('Cal.com-Schlüssel aus diesem Browser entfernen? Bereits abgeholte Termine bleiben.')) return;
      meta.calSchluessel = null; await metaSchreiben('calSchluessel', null);
      toast('Schlüssel entfernt.'); zeigen();
    }
    else if (k === 'stammAendern') { stammEdit = true; akteInhaltNeu(); }
    else if (k === 'stammAbbrechen') {
      const sf = $('#stammForm');
      const sk = entwurfSchluessel('stamm', sf.dataset.pid);
      if (JSON.stringify(stammAusForm(sf)) !== JSON.stringify(stammGrund(aktuell(nachId.get(sf.dataset.pid)))) && !confirm('Deine Änderungen an den Stammdaten verwerfen?')) return;
      stammEdit = false; entwurfAblegen(sk, null); akteInhaltNeu(sk);
    } else if (k === 'behandlungAbbrechen') {
      if (JSON.stringify(behandlungStand()) !== JSON.stringify(form.grund) && !confirm('Deine Eingaben zu dieser Behandlung verwerfen?')) return;
      behandlungFertig();
      location.hash = `#akte/${form.pid}`;
    } else if (k === 'entwurfVerwerfen') {
      if (!confirm('Entwurf verwerfen? Deine Eingaben gehen verloren.')) return;
      const sk = a.dataset.k;
      if (sk.startsWith('stamm/')) stammEdit = false;
      entwurfAblegen(sk, null);
      toast('Entwurf verworfen.');
      zeigen(sk);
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
      if (!confirm(vonCal ? 'Termin im Tool absagen? In Cal.com bleibt er bestehen. Absagen in Cal.com machst du dort.' : 'Termin absagen?')) return;
      await speichern([neueFassung(s, { ...aktuell(s), storniert: true, ...(vonCal ? { imToolAbgesagt: true } : {}) })]);
      toast('Termin abgesagt.'); zeigen();
    } else if (k === 'terminPerson') {
      e.preventDefault();
      terminZuordnenDialog(nachId.get(a.dataset.id));
    } else if (k === 'stornieren') {
      if (!confirm('Diese Behandlung stornieren? Sie zählt dann nicht mehr zur Serie, bleibt aber in der Akte sichtbar.')) return;
      const s = nachId.get(form.bid);
      await speichern([neueFassung(s, { ...aktuell(s), storniert: true })]);
      behandlungFertig();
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
      const neu = stammAusForm(f);
      if (JSON.stringify(neu) !== JSON.stringify(aktuell(s))) { await speichern([neueFassung(s, neu)]); toast('Stammdaten gespeichert.'); }
      const sk = entwurfSchluessel('stamm', pid);
      entwurfAblegen(sk, null);
      stammEdit = false; zeigen(sk);
    } catch (err) { zeigeFehler(err); }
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
      a.foto = (await fotoVerkleinern(f.foto.files[0])) || (alt ? aktuell(alt).foto || null : null);
      if (alt && JSON.stringify(a) === JSON.stringify(aktuell(alt))) { entwurfAblegen(ak, null); toast('Nichts geändert.'); zeigen(ak); return; }
      await speichern([alt ? neueFassung(alt, a) : neuerDatensatz('anamnese', a)]);
      entwurfAblegen(ak, null);
      toast('Anamnese gespeichert.');
      zeigen(ak);
    } catch (err) { zeigeFehler(err); }
  }
});

document.addEventListener('input', e => {
  if (e.target.id !== 'suche') return;
  suche = e.target.value;
  const x = $('.suchweg');
  if (x) x.hidden = !suche;
  filterAnwenden();
});
addEventListener('hashchange', () => {
  if ($('#dlg').open) $('#dlg').close();
  zeigen();
  if (route().seite === 'heute' && (!cal.zeit || Date.now() - new Date(cal.zeit).getTime() > 120000)) calAbholen();
});

async function start() {
  try {
    D = await alleLaden();
    indizieren();
    meta.letzteSicherung = (await metaLesen('letzteSicherung')) || null;
    meta.letzteAenderung = (await metaLesen('letzteAenderung')) || null;
    meta.passwort = (await metaLesen('sicherungsPasswort')) || null;
    meta.calSchluessel = (await metaLesen('calSchluessel')) || null;
    meta.dauerhaft = await dauerhaftAnfordern();
    for (const e of await entwuerfeLaden()) entwuerfe.set(e.schluessel, e);
  } catch (err) {
    $('#inhalt').innerHTML = '<h1>Daten lassen sich nicht öffnen</h1><p class="fehler">Der Browser erlaubt den Zugriff auf den Speicher nicht. In einem privaten Fenster geht das Tool nicht.</p>';
    zeigeFehler(err);
    return;
  }
  for (const [k, e] of entwuerfe) if (!nachId.get(e.pid)) entwurfAblegen(k, null);
  fussZeigen();
  zeigen();
  if (route().seite === 'heute') calAbholen();
}

start();
