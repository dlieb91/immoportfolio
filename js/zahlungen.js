/* Zahlungsebene: abgeleitete Zeilen aus den Stammdaten, einzeln korrigierbar,
   plus freie Buchungen und Fahrten – zusammen das Hauptbuch der App.

   Abgeleitete Zeilen speichert die App nicht, sondern nur Abweichungen: Jede
   Zeile entsteht aus Mietvertrag, Kostenfeld oder Tilgungsplan. Trägst du für
   einen Monat einen anderen Betrag ein oder streichst die Zahlung, wird das
   als Korrektur abgelegt und überall dort berücksichtigt, wo dieses Jahr
   gerechnet wird – Cashflow, Steuer und kumulierte Summen.

   Nicht berührt wird der Tilgungsplan selbst: Eine gestrichene Tilgung
   ändert den Cashflow, nicht die rechnerische Restschuld.

   Freie Buchungen (`state.daten.buchungen`) und Fahrten (`state.daten.fahrten`)
   sind dagegen echte Geschäftsvorfälle mit eigenem Datum – sie werden nicht
   korrigiert, sondern bearbeitet oder gelöscht. `jahresSummen()` zählt sie im
   Jahr des tatsächlichen Zahlungsflusses (§ 11 EStG) mit; die zusammengeführte
   Sicht für die Oberfläche liefert `buchhaltung.js`.
*/

import { uid, heuteISO } from './util.js';
import { monatsSummen } from './betriebskosten.js';
import {
  state, einheitenVon, finanzierungenVon, aktiveVertraege, mieteVon,
  objekt as objektMit, einheitMit, einheitName, besitzMonate, darlehenPlan, imBestandIm, kaltmieteAnteil, mieteMoeglichIm,
  datenRevision,
} from './store.js';

/**
 * Buchungskategorien – abgeleitete Arten (aus den Stammdaten, wie bisher)
 * und frei erfassbare (siehe buchhaltung.js). Eine Tabelle für beide, damit
 * Filter, Summen und die Anlage-V-Zuordnung an einer Stelle stehen.
 *
 * `durchlaufend`  bleibt außerhalb des Cashflows vor/nach Steuern (dafür
 *                 gibt es den separaten Nebenkosten-Saldo).
 * `steuerlich`    zaehlt in die Einkünfte aus Vermietung (Anlage V). Die
 *                 Tilgung mindert den Cashflow, aber nicht die Steuer – sie
 *                 ist keine Werbungskostenposition, ebenso wenig wie eine
 *                 Kaution, die dem Mieter gehört.
 * `umlagefaehig`  fliesst in die Nebenkostenabrechnung je Einheit ein.
 * `abgeleitet`    kommt aus Mietvertrag, Kostenfeld oder Tilgungsplan und
 *                 ist nur korrigierbar, nicht frei buchbar.
 */
export const KATEGORIEN = [
  // Einnahmen
  { key: 'miete', text: 'Mieteinnahme', gruppe: 'Einnahmen', vorzeichen: 1, abgeleitet: true, steuerlich: true, anlageV: 'Einnahmen: Miete' },
  { key: 'nebenkosten', text: 'Nebenkosten-Vorauszahlung', gruppe: 'Einnahmen', vorzeichen: 1, abgeleitet: true, durchlaufend: true, steuerlich: true, anlageV: 'Einnahmen: Umlagen' },
  { key: 'nkNachzahlung', text: 'Nebenkosten-Nachzahlung', gruppe: 'Einnahmen', vorzeichen: 1, steuerlich: true, anlageV: 'Einnahmen: Umlagen' },
  { key: 'nkErstattung', text: 'Nebenkosten-Erstattung an Mieter', gruppe: 'Einnahmen', vorzeichen: -1, steuerlich: true, anlageV: 'Einnahmen: Umlagen' },
  { key: 'sonstigeEinnahme', text: 'Sonstige Einnahme', gruppe: 'Einnahmen', vorzeichen: 1, steuerlich: true, anlageV: 'Einnahmen: Sonstiges' },
  // Betriebskosten
  { key: 'betriebskostenUmlagefaehig', text: 'Umlagefähige Betriebskosten', gruppe: 'Betriebskosten', vorzeichen: -1, abgeleitet: true, durchlaufend: true, steuerlich: true, umlagefaehig: true, anlageV: 'Werbungskosten: Betriebskosten' },
  { key: 'hausgeld', text: 'Hausgeld, nicht umlagefähig', gruppe: 'Betriebskosten', vorzeichen: -1, abgeleitet: true, steuerlich: true, anlageV: 'Werbungskosten: Betriebskosten' },
  { key: 'verwaltung', text: 'Verwaltung', gruppe: 'Betriebskosten', vorzeichen: -1, abgeleitet: true, steuerlich: true, anlageV: 'Werbungskosten: Verwaltungskosten' },
  { key: 'grundsteuer', text: 'Grundsteuer', gruppe: 'Betriebskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Betriebskosten' },
  { key: 'versicherung', text: 'Versicherung', gruppe: 'Betriebskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Betriebskosten' },
  { key: 'sonstige', text: 'Sonstige Kosten', gruppe: 'Betriebskosten', vorzeichen: -1, abgeleitet: true, steuerlich: true, anlageV: 'Werbungskosten: Betriebskosten' },
  // Erhaltung – eigene Gruppe wegen 15-%-Grenze und § 82b, siehe buchhaltung.js
  { key: 'erhaltung', text: 'Erhaltungsaufwand / Reparatur', gruppe: 'Erhaltung', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Erhaltungsaufwand' },
  /* Zahlungen in die Erhaltungsrücklage sind **keine** Werbungskosten im Jahr
     der Einzahlung (BFH IX R 19/24 vom 14.01.2025). Abziehbar werden sie erst,
     wenn die Gemeinschaft das Geld tatsächlich verausgabt – vorher lässt sich
     gar nicht beurteilen, ob daraus sofort abziehbarer Erhaltungsaufwand oder
     nur über die AfA wirkender Herstellungsaufwand wird. Im Cashflow steht die
     Zahlung trotzdem, denn das Geld ist weg. */
  { key: 'instandhaltung', text: 'Erhaltungsrücklage', gruppe: 'Erhaltung', vorzeichen: -1, abgeleitet: true, steuerlich: false },
  // Sonstige Werbungskosten
  { key: 'fahrtkosten', text: 'Fahrtkosten', gruppe: 'Sonstige Werbungskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Fahrtkosten' },
  { key: 'steuerberatung', text: 'Steuerberatung', gruppe: 'Sonstige Werbungskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Sonstiges' },
  { key: 'rechtsberatung', text: 'Rechtsberatung', gruppe: 'Sonstige Werbungskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Sonstiges' },
  { key: 'buero', text: 'Büro & Porto', gruppe: 'Sonstige Werbungskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Sonstiges' },
  { key: 'mitgliedsbeitrag', text: 'Mitgliedsbeitrag (z. B. Haus & Grund)', gruppe: 'Sonstige Werbungskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Sonstiges' },
  { key: 'kontofuehrung', text: 'Kontoführung', gruppe: 'Sonstige Werbungskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Sonstiges' },
  { key: 'sonstigeWk', text: 'Sonstige Werbungskosten', gruppe: 'Sonstige Werbungskosten', vorzeichen: -1, steuerlich: true, anlageV: 'Werbungskosten: Sonstiges' },
  // Finanzierung – wie bisher, weiterhin nicht steuerlich abzugsfähig (die Tilgung) bzw. schon (Zinsen)
  { key: 'zins', text: 'Zinsen', gruppe: 'Finanzierung', vorzeichen: -1, abgeleitet: true, steuerlich: true, anlageV: 'Werbungskosten: Schuldzinsen' },
  /* Bereitstellungszinsen: Finanzierungskosten wie Schuldzinsen, im Jahr der
     Zahlung abziehbar – in der Anlage V bei den Schuldzinsen. */
  { key: 'bereitstellungszins', text: 'Bereitstellungszinsen', gruppe: 'Finanzierung', vorzeichen: -1, abgeleitet: true, steuerlich: true, anlageV: 'Werbungskosten: Schuldzinsen' },
  { key: 'tilgung', text: 'Tilgung', gruppe: 'Finanzierung', vorzeichen: -1, abgeleitet: true, steuerlich: false },
  { key: 'sondertilgung', text: 'Sondertilgung', gruppe: 'Finanzierung', vorzeichen: -1, abgeleitet: true, steuerlich: false },
  { key: 'tilgungsersatz', text: 'Tilgungsersatzleistung', gruppe: 'Finanzierung', vorzeichen: -1, abgeleitet: true, steuerlich: false },
  // Neutral – berührt weder Cashflow-Bewirtschaftung noch die Steuer
  { key: 'kautionErhalten', text: 'Kaution erhalten', gruppe: 'Neutral', vorzeichen: 1, steuerlich: false },
  { key: 'kautionZurueck', text: 'Kaution zurückgezahlt', gruppe: 'Neutral', vorzeichen: -1, steuerlich: false },
  { key: 'privatentnahme', text: 'Privatentnahme', gruppe: 'Neutral', vorzeichen: -1, steuerlich: false },
  { key: 'privateinlage', text: 'Privateinlage', gruppe: 'Neutral', vorzeichen: 1, steuerlich: false },
];

export const artInfo = (key) => KATEGORIEN.find((a) => a.key === key) || { key, text: key, vorzeichen: 1 };
export const GRUPPEN = ['Einnahmen', 'Betriebskosten', 'Erhaltung', 'Sonstige Werbungskosten', 'Finanzierung', 'Neutral'];
/** Nur die abgeleiteten Arten – Grundlage von monatszahlungen(). */
export const ARTEN = KATEGORIEN.filter((k) => k.abgeleitet);

const periode = (jahr, monat) => `${jahr}-${String(monat).padStart(2, '0')}`;
const schluessel = (p, art, bezugId) => `${p}|${art}|${bezugId || ''}`;

/** Laufender Monat als YYYY-MM – alles danach ist geplant, nicht geflossen. */
export const laufenderMonat = () => heuteISO().slice(0, 7);

/* ---------- Korrekturen ---------- */

let korrekturRevision = -1;
let korrekturIndex = new Map();

function index() {
  if (datenRevision() !== korrekturRevision) {
    korrekturIndex = new Map();
    for (const k of state.daten.zahlungen || []) {
      korrekturIndex.set(schluessel(k.periode, k.art, k.bezugId), k);
    }
    korrekturRevision = datenRevision();
  }
  return korrekturIndex;
}

export function korrekturFinden(p, art, bezugId) {
  return index().get(schluessel(p, art, bezugId)) || null;
}

export function neueKorrektur(p, art, objektId, bezugId) {
  return {
    id: uid('zk'), periode: p, art, objektId, bezugId,
    betrag: null, entfaellt: false, notiz: '',
    /* Tatsaechlich geflossener Betrag. null heisst „nicht verfolgt" – dann
       gilt wie bisher der Sollbetrag als zugeflossen. 0 heisst „steht noch
       aus", ein Teilbetrag heisst Teilzahlung. Ein einziges Zahlenfeld
       statt eines zweiten Statusfeldes: sonst gaebe es zwei Wahrheiten
       ueber denselben Sachverhalt, die auseinanderlaufen koennen. */
    eingegangen: null,
  };
}

/* ---------- Erzeugung ---------- */

/* ---------- Soll und Ist ----------

   Verfolgt wird nur bei den abgeleiteten Einnahmen. Beim Hausgeld einen
   Zahlungseingang abzuhaken ergaebe keinen Sinn: Das ist eine Ausgabe, die
   man selbst ausloest. Frei erfasste Buchungen tragen ohnehin ein echtes
   Zahlungsdatum und brauchen die Unterscheidung nicht. */

const EINGANG_ARTEN = new Set(['miete', 'nebenkosten']);

/**
 * `eingegangen` null heisst „nicht verfolgt" – dann gilt der Sollbetrag als
 * zugeflossen, genau wie vor der Einfuehrung des Feldes. Das ist die
 * Regressionsgrenze des ganzen Umbaus: Bestehende Portfolios haben ueberall
 * null stehen und duerfen sich um keinen Cent bewegen.
 */
function eingangsfelder(art, betrag, korr) {
  if (!EINGANG_ARTEN.has(art) || korr?.eingegangen == null) {
    return { verfolgt: false, eingegangen: null, rueckstand: 0, ist: betrag };
  }
  const eingegangen = Math.max(0, korr.eingegangen);
  return {
    verfolgt: true,
    eingegangen,
    rueckstand: Math.max(0, betrag - eingegangen),
    ist: eingegangen,
  };
}

/**
 * Alle Zahlungen eines Objekts in einem Monat, Korrekturen bereits angewendet.
 * Liefert auch Zeilen mit Betrag 0, damit gestrichene Zahlungen sichtbar bleiben.
 */
export function monatszahlungen(o, jahr, monat) {
  const p = periode(jahr, monat);
  const stichtag = `${p}-15`;
  const geplant = p > laufenderMonat();
  const raus = [];
  const imBestand = besitzMonate(o, jahr) > 0 && imBestandIm(o, p);

  const zeile = (art, bezugId, bezugText, standard) => {
    const korr = korrekturFinden(p, art, bezugId);
    const betrag = korr ? (korr.entfaellt ? 0 : (korr.betrag ?? standard)) : standard;
    raus.push({
      id: schluessel(p, art, bezugId),
      periode: p, jahr, monat, art, geplant,
      objektId: o.id, objektName: o.bezeichnung || 'Ohne Bezeichnung',
      bezugId, bezugText,
      standard, betrag,
      korrigiert: !!korr && (korr.entfaellt || (korr.betrag != null && Math.abs(korr.betrag - standard) > 0.005)),
      entfaellt: !!korr?.entfaellt,
      notiz: korr?.notiz || '',
      ...eingangsfelder(art, betrag, korr),
    });
  };

  /* Miete und Nebenkosten je laufendem Vertrag – erst nach dem Übergang von
     Nutzen und Lasten (am 15. des Monats Eigentümer). Ein übernommener
     Vertrag beginnt oft Jahre vor dem Kauf; die Miete davor stand dem
     Verkäufer zu, nicht dir. */
  for (const e of imBestand && mieteMoeglichIm(o, p) ? einheitenVon(o.id) : []) {
    for (const mv of aktiveVertraege(e.id, stichtag)) {
      const m = mieteVon(mv, stichtag);
      const name = (einheitenVon(o.id).length > 1 ? einheitName(e) + ' · ' : '') + (mv.mieter || 'Ohne Mieter');
      // Einzug am 15.: halbe Kaltmiete im ersten Monat
      zeile('miete', mv.id, name, m.kalt * kaltmieteAnteil(mv, p));
      if (m.nk) zeile('nebenkosten', mv.id, name, m.nk);
    }
  }

  /* Bewirtschaftung, solange das Objekt im Bestand ist */
  if (imBestand) {
    /* Je Zahlungsart die Summe der Positionen, die in diesem Monat fällig
       sind (betriebskosten.js). bezugId bleibt das Objekt, damit Korrekturen
       aus der Zeit der Sammelfelder weiter greifen.
       Umlagefaehig heisst: der Mieter zahlt es letztlich ueber die Vorauszahlung
       (Art 'nebenkosten'). Steuerlich ist es trotzdem eine Werbungskostenposition –
       bei Leerstand ist es das sogar ohne Gegenbuchung, siehe kennzahlen.js. */
    const summen = monatsSummen(o, monat, jahr);
    for (const art of ['betriebskostenUmlagefaehig', 'hausgeld', 'verwaltung', 'instandhaltung', 'sonstige']) {
      const s = summen.get(art);
      if (s?.betrag) zeile(art, o.id, s.namen.join(', '), s.betrag);
    }
  }

  /* Finanzierung aus dem Tilgungsplan */
  for (const fin of finanzierungenVon(o.id)) {
    const plan = darlehenPlan(fin);
    const name = fin.bank || 'Darlehen';
    const bereit = plan.bereitstellung?.get(p);
    if (bereit) zeile('bereitstellungszins', fin.id, name, bereit);
    const m = plan.monate.find((x) => x.datum.slice(0, 7) === p);
    if (!m) continue;
    if (m.zins) zeile('zins', fin.id, name, m.zins);
    if (m.tilgung) zeile('tilgung', fin.id, name, m.tilgung);
    if (m.sondertilgung) zeile('sondertilgung', fin.id, name, m.sondertilgung);
    if (m.tilgungsersatz) zeile('tilgungsersatz', fin.id, name, m.tilgungsersatz);
  }

  // Zeilen, die es nur als Korrektur gibt (z. B. nachträglich erfasst)
  for (const korr of state.daten.zahlungen || []) {
    if (korr.periode !== p || korr.objektId !== o.id) continue;
    if (raus.some((z) => z.art === korr.art && z.bezugId === korr.bezugId)) continue;
    raus.push({
      id: schluessel(p, korr.art, korr.bezugId),
      periode: p, jahr, monat, art: korr.art, geplant,
      objektId: o.id, objektName: o.bezeichnung || 'Ohne Bezeichnung',
      bezugId: korr.bezugId, bezugText: bezugName(korr),
      standard: 0, betrag: korr.entfaellt ? 0 : (korr.betrag || 0),
      korrigiert: true, entfaellt: !!korr.entfaellt, notiz: korr.notiz || '',
      nurKorrektur: true,
      ...eingangsfelder(korr.art, korr.entfaellt ? 0 : (korr.betrag || 0), korr),
    });
  }

  return raus;
}

function bezugName(korr) {
  const e = einheitMit(korr.bezugId);
  if (e) return einheitName(e);
  const mv = state.daten.mietvertraege.find((x) => x.id === korr.bezugId);
  if (mv) return mv.mieter || 'Ohne Mieter';
  const fin = state.daten.finanzierungen.find((x) => x.id === korr.bezugId);
  if (fin) return fin.bank || 'Darlehen';
  return objektMit(korr.bezugId)?.bezeichnung || 'Objekt';
}

/**
 * Zahlungen über einen Zeitraum, optional gefiltert.
 *
 * Standardmäßig endet die Liste im laufenden Monat – künftige Monate des
 * Kalenderjahres sind rechnerisch vorhanden, aber noch nicht geflossen.
 * Mit `mitGeplanten` lassen sie sich einblenden.
 *
 * @param filter { vonJahr, bisJahr, objektId, einheitId, art, nurKorrigiert, nurOffen, mitGeplanten }
 */
export function zahlungsliste(filter = {}) {
  const objekte = filter.objektId
    ? state.daten.objekte.filter((o) => o.id === filter.objektId)
    : state.daten.objekte;

  const heute = new Date();
  const bisJahr = filter.bisJahr ?? heute.getFullYear();
  const vonJahr = filter.vonJahr ?? bisJahr;

  const einheitVertraege = filter.einheitId
    ? new Set(state.daten.mietvertraege.filter((m) => m.einheitId === filter.einheitId).map((m) => m.id))
    : null;

  const raus = [];
  for (const o of objekte) {
    for (let jahr = vonJahr; jahr <= bisJahr; jahr++) {
      for (let monat = 1; monat <= 12; monat++) {
        if (periode(jahr, monat) > laufenderMonat() && !filter.mitGeplanten) continue;
        for (const z of monatszahlungen(o, jahr, monat)) {
          if (filter.art && z.art !== filter.art) continue;
          if (filter.nurKorrigiert && !z.korrigiert) continue;
          if (filter.nurOffen && !(z.rueckstand > 0.005)) continue;
          if (einheitVertraege && !einheitVertraege.has(z.bezugId)) continue;
          raus.push(z);
        }
      }
    }
  }
  raus.sort((a, b) => b.periode.localeCompare(a.periode)
    || a.objektName.localeCompare(b.objektName)
    || ARTEN.findIndex((x) => x.key === a.art) - ARTEN.findIndex((x) => x.key === b.art));
  return raus;
}

/** Vorzeichenbehafteter Betrag – Einnahmen positiv, Kosten negativ. */
export const wirkung = (z) => (z.ist ?? z.betrag) * artInfo(z.art).vorzeichen;

/* Jahressummen sind der teuerste Pfad der App: die Kapitalbindung ruft sie
   je Objekt fuer jedes Jahr seit dem Kauf auf, und jeder Aufruf laeuft zwoelf
   Monate lang durch alle Vertraege. Deshalb je Objekt und Jahr gemerkt. */
let summenRevision = -1;
const summenCache = new Map();

/**
 * Jahressummen eines Objekts je Zahlungsart, Korrekturen eingerechnet.
 * Grundlage aller historischen Berechnungen.
 *
 * `bisMonat` schneidet das Jahr ab: mit 12 (Vorgabe) ergibt sich der volle
 * Kalenderjahreswert, mit dem laufenden Monat nur das, was bis dahin
 * tatsächlich geflossen ist.
 */
export function jahresSummen(objektId, jahr, bisMonat = 12) {
  if (datenRevision() !== summenRevision) {
    summenCache.clear();
    summenRevision = datenRevision();
  }
  const grenze = Math.max(0, Math.min(12, bisMonat));
  const key = `${objektId}|${jahr}|${grenze}`;
  if (!summenCache.has(key)) summenCache.set(key, jahresSummenRechnen(objektId, jahr, grenze));
  return summenCache.get(key);
}

/**
 * Betrag einer Fahrt aus Kilometern und der Portfolio-Pauschale.
 * Reisekosten (Vorgabe): gefahrene km, also hin und zurueck – der Regelfall
 * laut BFH IX R 18/15. Entfernungspauschale: nur die einfache Strecke, fuer
 * den Ausnahmefall einer regelmaessigen Taetigkeitsstaette am Objekt.
 */
export function fahrtBetrag(fahrt, einstellungen) {
  const km = fahrt.km || 0;
  if (einstellungen?.fahrtModus === 'pendler') {
    return km * (einstellungen.fahrtSatzPendler ?? 0.38);
  }
  const satz = einstellungen?.fahrtSatzReise ?? 0.30;
  return km * satz * (fahrt.hinRueck === false ? 1 : 2);
}

/**
 * Fahrten ohne Objekt (Besichtigungen nicht gekaufter Wohnungen) eines
 * Jahres. Sie gehören zu keinem Objekt, mindern aber die Einkünfte aus
 * Vermietung im Jahr der Fahrt (vorab entstandene bzw. vergebliche
 * Werbungskosten, sofern die Vermietungsabsicht ernsthaft ist).
 */
export function sonstigeFahrten(jahr, bisMonat = 12) {
  return (state.daten.fahrten || [])
    .filter((f) => f.objektId === 'sonstige' && imZeitraum(f.datum, jahr, bisMonat))
    .map((f) => ({ fahrt: f, betrag: fahrtBetrag(f, state.daten.einstellungen) }));
}

export const sonstigeFahrtenSumme = (jahr, bisMonat = 12) =>
  sonstigeFahrten(jahr, bisMonat).reduce((s, x) => s + x.betrag, 0);

/** Datum faellt in [Jahr-01-01 .. Jahr-bisMonat-Monatsende]. */
function imZeitraum(datum, jahr, bisMonat) {
  if (!datum) return false;
  const j = Number(datum.slice(0, 4));
  const m = Number(datum.slice(5, 7));
  return j === jahr && m <= bisMonat;
}

/** Erhaltungsbuchung, die die Gemeinschaft aus der Rücklage bezahlt hat. */
export const ausRuecklageBezahlt = (b) => b?.kategorie === 'erhaltung' && !!b.ausRuecklage;

function jahresSummenRechnen(objektId, jahr, bisMonat) {
  const o = objektMit(objektId);
  const summe = { mieteMonate: 0, korrekturen: 0, mietrueckstand: 0, rueckstandSeit: null };
  for (const k of KATEGORIEN) summe[k.key] = 0;
  if (!o) return summe;

  for (let monat = 1; monat <= bisMonat; monat++) {
    let mieteImMonat = 0;
    for (const z of monatszahlungen(o, jahr, monat)) {
      /* `ist` ist der tatsaechlich geflossene Betrag. Ohne Verfolgung ist er
         gleich `betrag` – deshalb aendert das hier nichts an bestehenden
         Portfolios. Steuerlich ist das zugleich das Richtige: Nicht gezahlte
         Miete ist nach dem Zuflussprinzip (§ 11 EStG) keine Einnahme. */
      if (summe[z.art] !== undefined) summe[z.art] += z.ist;
      if (z.art === 'miete') mieteImMonat += z.ist;
      if (z.korrigiert) summe.korrekturen++;
      if (z.rueckstand > 0) {
        summe.mietrueckstand += z.rueckstand;
        if (!summe.rueckstandSeit || z.periode < summe.rueckstandSeit) summe.rueckstandSeit = z.periode;
      }
    }
    if (mieteImMonat > 0) summe.mieteMonate++;
  }

  // Frei erfasste Buchungen zaehlen im Jahr des tatsaechlichen Zahlungsflusses
  // (§ 11 EStG) – die Verteilung groesseren Erhaltungsaufwands auf mehrere
  // Jahre (§ 82b EStDV) ist eine rein steuerliche Zuordnung und wird erst in
  // kennzahlen.js auf die Einkuenfte angewendet, nicht hier auf den Cashflow.
  summe.erhaltungAusRuecklage = 0;
  for (const b of state.daten.buchungen || []) {
    if (b.objektId !== objektId || !imZeitraum(b.datum, jahr, bisMonat)) continue;
    /* Aus der Erhaltungsrücklage der Gemeinschaft bezahlt: Das Geld ist
       schon mit dem Hausgeld abgeflossen (Art 'instandhaltung'), im Cashflow
       stünde es sonst doppelt. Steuerlich zählt es dagegen jetzt – über
       erhaltungSteuerlich(), das die Buchung selbst liest (BFH IX R 19/24). */
    if (ausRuecklageBezahlt(b)) { summe.erhaltungAusRuecklage += b.betrag || 0; continue; }
    if (summe[b.kategorie] !== undefined) summe[b.kategorie] += b.betrag || 0;
  }
  for (const f of state.daten.fahrten || []) {
    if (f.objektId !== objektId || !imZeitraum(f.datum, jahr, bisMonat)) continue;
    summe.fahrtkosten += fahrtBetrag(f, state.daten.einstellungen);
  }

  // Umlagen: vereinnahmte Vorauszahlung, Nachzahlung abzueglich Erstattung.
  summe.umlagen = summe.nebenkosten + summe.nkNachzahlung - summe.nkErstattung;

  /* Die Gruppe "Sonstige Werbungskosten" bekommt eine eigene Summe – und
     zwar unter eigenem Namen.

     Frueher wurde summe.sonstigeWk dafuer ueberschrieben. Das war eine
     Falle: Der Schluessel ist zugleich eine echte Kategorie des Katalogs,
     und wer wie anlageVAufstellung() ueber alle KATEGORIEN laeuft, zaehlte
     Steuerberatung, Buero und die uebrigen dann zweimal – einmal einzeln
     und einmal in der Gruppensumme. Ein Name, eine Bedeutung. */
  summe.sonstigeWkGesamt = summe.sonstigeWk + summe.steuerberatung + summe.rechtsberatung
    + summe.buero + summe.mitgliedsbeitrag + summe.kontofuehrung;

  // Nicht umlagefaehige Bewirtschaftung: die bestehenden Kostenfelder plus
  // die frei erfassten, immer landlordseitig getragenen Positionen.
  summe.bewirtschaftung = summe.hausgeld + summe.verwaltung + summe.instandhaltung
    + summe.sonstige + summe.grundsteuer + summe.versicherung;
  /* Dasselbe ohne die Erhaltungsrücklage – sie mindert den Cashflow, aber
     nicht die Einkünfte (BFH IX R 19/24). Zwei Groessen, weil hier genau
     zwei verschiedene Fragen beantwortet werden. */
  summe.bewirtschaftungSteuerlich = summe.bewirtschaftung - summe.instandhaltung;
  summe.kapitaldienst = summe.zins + summe.bereitstellungszins + summe.tilgung + summe.sondertilgung + summe.tilgungsersatz;
  /* Zinsen samt Bereitstellungszinsen – so stehen sie in Einkünften und
     Kennzahlen. `zins` allein bleibt der Wert aus dem Tilgungsplan. */
  summe.zinsGesamt = summe.zins + summe.bereitstellungszins;
  // Frei erfasste Werbungskosten ausserhalb der laufenden Bewirtschaftung –
  // mindern Cashflow wie Einkuenfte gleichermassen.
  summe.werbungskostenFrei = summe.erhaltung + summe.fahrtkosten + summe.sonstigeWkGesamt;
  // Nettobewegung der steuerlich neutralen Posten (Kaution, Privatentnahme/-einlage).
  summe.neutral = summe.kautionErhalten - summe.kautionZurueck
    - summe.privatentnahme + summe.privateinlage;

  return summe;
}
