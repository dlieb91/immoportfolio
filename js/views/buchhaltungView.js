/* Buchhaltung: das Hauptbuch der App – abgeleitete Zahlungen, korrigierbar
   wie bisher, dazu frei erfasste Buchungen und Fahrten. Eine Tabelle, zwei
   Herkünfte: 'abgeleitet' bleibt wie in der bisherigen Zahlungen-Ansicht,
   'manuell' ist direkt editierbar und löschbar.
*/

import { el, leeren, eur, num, toast, bestaetigen, csvZeile, istHandy, modal, datum } from '../util.js';
import {
  state, aendern, protokollieren, einheitenVon, einheitName, neueBuchung, neueFahrt,
  SONSTIGE_FAHRTEN, SONSTIGE_FAHRTEN_TEXT,
} from '../store.js';
import {
  GRUPPEN, KATEGORIEN, artInfo, buchungsliste, fahrtBetrag,
} from '../buchhaltung.js';
import { korrekturFinden, neueKorrektur, laufenderMonat } from '../zahlungen.js';
import { parseZahl, hinweis, tabellenDatum, tabellenText, tabellenZahl, tabellenAuswahl } from '../felder.js';

const MONATE = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const monatText = (z) => `${MONATE[z.monat - 1]} ${z.jahr}`;
const monatName = (p) => `${MONATE[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const SCHRITT = 300;

const filter = {
  jahr: new Date().getFullYear(),
  objektId: '',
  einheitId: '',
  art: '',
  herkunft: '',
  nurKorrigiert: false,
  nurOffen: false,
  mitGeplanten: false,
};
let sichtbar = SCHRITT;

/* Nur am Handy: Filter aufgeklappt? Welche Monate sind offen? Sicht, nicht
   Daten – beides lebt nur in dieser Sitzung. */
let filterOffen = false;
let offeneMonate = null;   // null = noch nie gesetzt, dann der laufende Monat

export const buchhaltung = {
  render(container) {
    const inner = el('div.view-inner', { style: 'display:grid;gap:16px' });
    container.append(inner);

    if (!state.daten.objekte.length) {
      inner.append(el('div.card', {}, [
        el('div.empty', {}, [
          el('div.empty-icon', { text: '🧾' }),
          el('h3', { text: 'Noch keine Buchhaltung' }),
          el('p', { text: 'Buchungen entstehen aus Mietverträgen, Kosten und Tilgungsplänen – oder werden frei erfasst. Lege zuerst ein Objekt an.' }),
          el('a.btn.btn-primary', { href: '#/objekte' }, ['Zur Objektliste']),
        ]),
      ]));
      return;
    }

    const neu = () => { leeren(container); this.render(container); };
    const liste = buchungsliste(abfrage());

    /* Am Handy eine eigene Darstellung: 113 Zeilen voller Eingabefelder
       waren dort 52 Bildschirme lang und kaum zu treffen. */
    if (istHandy()) {
      inner.append(...handyKopf(neu, liste.length));
      inner.append(summen(liste));
      inner.append(handyListe(liste, neu));
      return;
    }

    inner.append(filterKarte(neu, liste.length));
    inner.append(summen(liste));
    inner.append(hinweis(
      'Abgeleitete Zeilen (Miete, Nebenkosten, Zins, Tilgung …) stammen aus den Stammdaten und lassen sich hier korrigieren – '
      + 'der Tilgungsplan selbst bleibt dabei unberührt. Frei erfasste Buchungen und Fahrten sind direkt editierbar und löschbar.'
      + '<br><br>Angezeigt werden Monate bis einschließlich ' + monatName(laufenderMonat())
      + ' sowie alle frei erfassten Buchungen des gewählten Jahres. Über „Geplante Monate einblenden" siehst du auch die restlichen '
      + 'Monate des Kalenderjahres.'
    ));
    inner.append(tabelle(liste, neu));
  },
};

/* ---------- Filter ---------- */

function abfrage() {
  const jahre = jahreAuswahl();
  return {
    vonJahr: filter.jahr ?? jahre.at(-1),
    bisJahr: filter.jahr ?? jahre[0],
    objektId: filter.objektId || null,
    einheitId: filter.einheitId || null,
    art: filter.art || null,
    herkunft: filter.herkunft || null,
    nurKorrigiert: filter.nurKorrigiert,
    nurOffen: filter.nurOffen,
    mitGeplanten: filter.mitGeplanten,
  };
}

function jahreAuswahl() {
  const jetzt = new Date().getFullYear();
  let ab = jetzt;
  for (const o of state.daten.objekte) {
    if (o.kaufdatum) ab = Math.min(ab, Number(o.kaufdatum.slice(0, 4)));
  }
  for (const mv of state.daten.mietvertraege) {
    if (mv.beginn) ab = Math.min(ab, Number(mv.beginn.slice(0, 4)));
  }
  const raus = [];
  for (let j = jetzt; j >= ab; j--) raus.push(j);
  return raus;
}

function filterKarte(neu, treffer) {
  const jahre = jahreAuswahl();
  const einheiten = filter.objektId ? einheitenVon(filter.objektId) : [];

  const feld = (label, control) => el('div', { style: 'display:flex;flex-direction:column;gap:5px' }, [
    el('label.faint', { text: label, style: 'font-size:12px' }), control,
  ]);

  const jahrSel = el('select', {
    style: 'width:auto',
    onchange: (e) => { filter.jahr = e.target.value === 'alle' ? null : Number(e.target.value); sichtbar = SCHRITT; neu(); },
  }, [
    ...jahre.map((j) => el('option', { value: String(j), selected: filter.jahr === j }, [String(j)])),
    el('option', { value: 'alle', selected: filter.jahr === null }, ['Alle Jahre']),
  ]);

  const objektSel = el('select', {
    style: 'width:auto;max-width:230px',
    onchange: (e) => { filter.objektId = e.target.value; filter.einheitId = ''; sichtbar = SCHRITT; neu(); },
  }, [
    el('option', { value: '', selected: !filter.objektId }, ['Alle Objekte']),
    ...state.daten.objekte.map((o) => el('option', { value: o.id, selected: filter.objektId === o.id }, [o.bezeichnung || 'Ohne Bezeichnung'])),
    el('option', { value: SONSTIGE_FAHRTEN, selected: filter.objektId === SONSTIGE_FAHRTEN }, [SONSTIGE_FAHRTEN_TEXT]),
  ]);

  const einheitSel = el('select', {
    style: 'width:auto;max-width:200px',
    disabled: !einheiten.length,
    onchange: (e) => { filter.einheitId = e.target.value; sichtbar = SCHRITT; neu(); },
  }, [
    el('option', { value: '', selected: !filter.einheitId }, [einheiten.length ? 'Alle Wohnungen' : 'Erst Objekt wählen']),
    ...einheiten.map((x) => el('option', { value: x.id, selected: filter.einheitId === x.id }, [einheitName(x)])),
  ]);

  const artSel = el('select', {
    style: 'width:auto;max-width:230px',
    onchange: (e) => { filter.art = e.target.value; sichtbar = SCHRITT; neu(); },
  }, [
    el('option', { value: '', selected: !filter.art }, ['Alle Kategorien']),
    ...GRUPPEN.map((g) => el('optgroup', { label: g },
      KATEGORIEN.filter((a) => a.gruppe === g).map((a) => el('option', { value: a.key, selected: filter.art === a.key }, [a.text])))),
  ]);

  const herkunftSel = el('select', {
    style: 'width:auto',
    onchange: (e) => { filter.herkunft = e.target.value; sichtbar = SCHRITT; neu(); },
  }, [
    el('option', { value: '', selected: !filter.herkunft }, ['Abgeleitet + manuell']),
    el('option', { value: 'abgeleitet', selected: filter.herkunft === 'abgeleitet' }, ['Nur abgeleitet']),
    el('option', { value: 'manuell', selected: filter.herkunft === 'manuell' }, ['Nur manuell']),
  ]);

  const nurKorr = el('button.btn.btn-sm' + (filter.nurKorrigiert ? '.btn-primary' : ''), {
    type: 'button',
    onclick: () => { filter.nurKorrigiert = !filter.nurKorrigiert; sichtbar = SCHRITT; neu(); },
  }, [filter.nurKorrigiert ? '✓ Nur Korrekturen' : 'Nur Korrekturen']);

  const nurOffen = el('button.btn.btn-sm' + (filter.nurOffen ? '.btn-primary' : ''), {
    type: 'button',
    title: 'Nur Mieten und Nebenkosten, bei denen noch etwas aussteht',
    onclick: () => { filter.nurOffen = !filter.nurOffen; sichtbar = SCHRITT; neu(); },
  }, [filter.nurOffen ? '✓ Nur offene Posten' : 'Nur offene Posten']);

  const geplante = el('button.btn.btn-sm' + (filter.mitGeplanten ? '.btn-primary' : ''), {
    type: 'button',
    title: 'Monate, die im Kalenderjahr noch kommen – rechnerisch enthalten, aber noch nicht geflossen',
    onclick: () => { filter.mitGeplanten = !filter.mitGeplanten; sichtbar = SCHRITT; neu(); },
  }, [filter.mitGeplanten ? '✓ Mit geplanten Monaten' : 'Geplante Monate einblenden']);

  const anzahlKorr = (state.daten.zahlungen || []).length;
  const anzahlManuell = (state.daten.buchungen || []).length + (state.daten.fahrten || []).length;

  return el('div.card', {}, [
    el('div.card-body', { style: 'display:flex;gap:14px;align-items:flex-end;flex-wrap:wrap' }, [
      feld('Jahr', jahrSel),
      feld('Objekt', objektSel),
      feld('Wohnung', einheitSel),
      feld('Kategorie', artSel),
      feld('Herkunft', herkunftSel),
      feld(' ', nurKorr),
      feld(' ', nurOffen),
      feld(' ', geplante),
      el('span', { style: 'flex:1' }),
      el('div', { style: 'text-align:right' }, [
        el('div.faint', {
          text: `${num(treffer, 0)} Zeilen` + (filter.mitGeplanten ? '' : ' bis ' + monatName(laufenderMonat())),
          style: 'font-size:12.5px',
        }),
        el('div.faint', {
          text: `${anzahlKorr} Korrektur${anzahlKorr === 1 ? '' : 'en'} · ${anzahlManuell} freie Buchung${anzahlManuell === 1 ? '' : 'en'}`,
          style: 'font-size:11.5px',
        }),
      ]),
      el('button.btn.btn-sm.btn-primary', { type: 'button', onclick: () => anlegen('buchung', neu) }, ['+ Buchung']),
      el('button.btn.btn-sm', { type: 'button', onclick: () => anlegen('fahrt', neu) }, ['+ Fahrt']),
      anzahlKorr
        ? el('button.btn.btn-sm.btn-danger', { type: 'button', onclick: () => alleVerwerfen(neu) }, ['Korrekturen verwerfen'])
        : null,
      el('button.btn.btn-sm', { type: 'button', onclick: () => exportieren(buchungsliste(abfrage())) }, ['CSV']),
    ]),
  ]);
}

/* Zuletzt gewähltes Objekt für neue Buchungen – eine Sichtfrage, deshalb im
   localStorage und nicht im Portfolio. */
const OBJEKT_MERKER = 'immo-buchung-objekt';
function gemerktesObjekt(fahrt = false) {
  const id = localStorage.getItem(OBJEKT_MERKER);
  if (fahrt && id === SONSTIGE_FAHRTEN) return id;
  return state.daten.objekte.some((o) => o.id === id) ? id : null;
}

/**
 * Objektwahl für eine freie Buchung oder Fahrt. Wechselt das Objekt, gehört
 * eine zugeordnete Wohnung (Nebenkostenabrechnung) nicht mehr dazu und wird
 * geleert. Fahrten können zusätzlich „Sonstige Fahrten“ wählen – für
 * Besichtigungen von Wohnungen, die nicht gekauft wurden.
 */
function objektAuswahl(eintrag, nach, fahrt = false) {
  return el('select', {
    'aria-label': 'Objekt',
    onchange: (e) => {
      const id = e.target.value;
      if (eintrag.objektId === id) return;
      aendern(() => {
        eintrag.objektId = id;
        if (eintrag.einheitId) eintrag.einheitId = null;
      });
      localStorage.setItem(OBJEKT_MERKER, id);
      if (filter.objektId && filter.objektId !== id) {
        const o = state.daten.objekte.find((x) => x.id === id);
        toast(`Zu „${o?.bezeichnung || SONSTIGE_FAHRTEN_TEXT}“ verschoben – der Filter zeigt gerade etwas anderes`, 'info');
      }
      if (nach) nach();
    },
  }, [
    ...state.daten.objekte.map((o) => el('option', { value: o.id, selected: o.id === eintrag.objektId }, [o.bezeichnung || 'Ohne Bezeichnung'])),
    fahrt ? el('option', { value: SONSTIGE_FAHRTEN, selected: eintrag.objektId === SONSTIGE_FAHRTEN }, [SONSTIGE_FAHRTEN_TEXT]) : null,
  ].filter(Boolean));
}

/** Freitext zur sonstigen Fahrt: welches Objekt besichtigt wurde. */
const zielFeld = (fahrt, opt) => tabellenText(fahrt, 'ziel', { ...opt, platzhalter: 'Besichtigtes Objekt, Adresse' });

/**
 * Löscht eine freie Buchung oder Fahrt über ihre ID – aus **beiden** Listen.
 * Die IDs sind eindeutig (buch-…, fahrt-…), ein Treffer in der falschen Liste
 * ist also ausgeschlossen. So hängt das Löschen nicht davon ab, wie die
 * Zeile eingeordnet wurde. Liefert true, wenn wirklich etwas entfernt wurde.
 */
function eintragLoeschen(eintrag) {
  if (!eintrag) return false;
  const id = eintrag.id;
  // Treffer über die Kennung oder – falls sie fehlt – über den Eintrag selbst
  const bleibt = (x) => x !== eintrag && !(id && x.id === id);
  const vorher = state.daten.buchungen.length + state.daten.fahrten.length;
  aendern((d) => {
    d.buchungen = d.buchungen.filter(bleibt);
    d.fahrten = d.fahrten.filter(bleibt);
  });
  const geloescht = state.daten.buchungen.length + state.daten.fahrten.length < vorher;
  if (geloescht) toast('Gelöscht', 'ok');
  else toast('Die Zeile ließ sich nicht löschen. Bitte die App neu laden (Einstellungen → Programm erneuern) und es noch einmal versuchen.', 'err');
  return geloescht;
}

/** Legt eine Buchung oder Fahrt an. Am Handy öffnet sich gleich ihr Fenster. */
function anlegen(art, neu) {
  // Objekt: das gefilterte, sonst das zuletzt gewählte, sonst das erste.
  // „Sonstige Fahrten“ gibt es nur für Fahrten.
  const istFahrt = art === 'fahrt';
  const gefiltert = filter.objektId === SONSTIGE_FAHRTEN && !istFahrt ? '' : filter.objektId;
  const oid = gefiltert || gemerktesObjekt(istFahrt) || state.daten.objekte[0]?.id;
  if (!oid) return;
  const eintrag = art === 'fahrt' ? neueFahrt(oid) : neueBuchung(oid);
  aendern((d) => { (art === 'fahrt' ? d.fahrten : d.buchungen).push(eintrag); });
  sichtbar += 1;
  neu();
  if (istHandy()) {
    const z = buchungsliste(abfrage()).find((x) => x.herkunft === 'manuell' && x.quelle?.id === eintrag.id);
    if (z) {
      // Der Monat der neuen Buchung soll danach offen sein.
      if (offeneMonate) offeneMonate.add(z.periode);
      zeileBearbeiten(z, neu);
    }
  }
}

/* ---------- Handy: Kopf, Liste, Fenster ---------- */

/** Wie viele Filter weichen von der Vorgabe ab? */
function aktiveFilter() {
  return [
    filter.jahr !== new Date().getFullYear(), filter.objektId, filter.einheitId, filter.art,
    filter.herkunft, filter.nurKorrigiert, filter.nurOffen, filter.mitGeplanten,
  ].filter(Boolean).length;
}

function handyKopf(neu, treffer) {
  const n = aktiveFilter();
  const kopf = el('div.card', {}, [
    el('div.card-body', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' }, [
      el('button.btn' + (filterOffen ? '.btn-primary' : ''), {
        type: 'button', 'aria-expanded': String(filterOffen),
        onclick: () => { filterOffen = !filterOffen; neu(); },
      }, [n ? `Filter (${n} aktiv)` : 'Filter']),
      el('button.btn.btn-primary', { type: 'button', onclick: () => anlegen('buchung', neu) }, ['+ Buchung']),
      el('button.btn', { type: 'button', onclick: () => anlegen('fahrt', neu) }, ['+ Fahrt']),
      el('div.faint', {
        style: 'font-size:12px;flex-basis:100%',
        text: `${num(treffer, 0)} Zeilen · ${filter.jahr ?? 'alle Jahre'}`
          + (filter.mitGeplanten ? '' : ' · bis ' + monatName(laufenderMonat())),
      }),
    ]),
  ]);
  if (!filterOffen) return [kopf];
  return [
    kopf,
    filterKarte(neu, treffer),
    hinweis('Abgeleitete Zeilen (Miete, Zins, Tilgung …) stammen aus den Stammdaten und lassen sich korrigieren; '
      + 'frei erfasste Buchungen und Fahrten sind direkt bearbeitbar. Antippen öffnet eine Zeile.'),
  ];
}

const MONAT_LANG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monatLang = (p) => `${MONAT_LANG[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;
const wirkungVon = (z) => (z.entfaellt ? 0 : (z.ist ?? z.betrag)) * artInfo(z.art).vorzeichen;

/** Die Liste: nach Monaten gruppiert, nur der laufende ist anfangs offen. */
function handyListe(liste, neu) {
  if (!liste.length) return tabelle(liste, neu);

  const gruppen = new Map();
  for (const z of liste) {
    if (!gruppen.has(z.periode)) gruppen.set(z.periode, []);
    gruppen.get(z.periode).push(z);
  }
  const perioden = [...gruppen.keys()].sort((a, b) => b.localeCompare(a));
  if (!offeneMonate) {
    offeneMonate = new Set([perioden.includes(laufenderMonat()) ? laufenderMonat() : perioden[0]]);
  }

  return el('div.card.bh-liste', {}, perioden.map((p) => {
    const zeilen = gruppen.get(p);
    const offen = offeneMonate.has(p);
    const saldo = zeilen.reduce((sum, z) => sum + wirkungVon(z), 0);
    const offenePosten = zeilen.filter((z) => z.rueckstand > 0.005).length;
    return el('div.bh-gruppe', {}, [
      el('button.bh-monat', {
        type: 'button', 'aria-expanded': String(offen),
        onclick: () => { if (offen) offeneMonate.delete(p); else offeneMonate.add(p); neu(); },
      }, [
        el('span', {}, [
          el('span.bh-pfeil' + (offen ? '.offen' : '')),
          monatLang(p),
          el('span.faint', { text: ` · ${zeilen.length}`, style: 'font-weight:400' }),
          offenePosten ? el('span.badge.gelb', { text: `${offenePosten} offen`, style: 'margin-left:8px' }) : null,
        ]),
        el('span.num' + (saldo >= 0 ? '.pos' : '.neg'), { text: eur(saldo, 0) }),
      ]),
      ...(offen ? zeilen.map((z) => handyZeile(z, neu)) : []),
    ]);
  }));
}

function zeilenTitel(z) {
  if (z.herkunft === 'manuell') return z.bezugText || (IST_FAHRT(z) ? 'Fahrt' : (z.art ? artInfo(z.art).text : 'Neue Buchung'));
  return artInfo(z.art).text + (z.bezugText ? ' · ' + z.bezugText : '');
}

function handyZeile(z, neu) {
  const wert = wirkungVon(z);
  const status = z.entfaellt ? el('span.badge', { text: 'entfällt' })
    : z.rueckstand > 0.005 ? el('span.badge.gelb', { text: 'offen' })
      : z.verfolgt ? el('span.badge.gruen', { text: '✓ da' })
        : z.geplant ? el('span.badge', { text: 'geplant' })
          : z.korrigiert && z.herkunft !== 'manuell' ? el('span.badge.blau', { text: 'korrigiert' })
            : null;
  const unter = [
    z.herkunft === 'manuell' && z.datum ? datum(z.datum).slice(0, 6) : null,
    z.herkunft === 'manuell' && !IST_FAHRT(z) ? artInfo(z.art).text : null,
    z.objektName,
  ].filter(Boolean).join(' · ');

  return el('button.bh-zeile' + (z.entfaellt ? '.entfaellt' : ''), {
    type: 'button', onclick: () => zeileBearbeiten(z, neu),
  }, [
    el('span.bh-links', {}, [
      el('span.bh-titel', { text: zeilenTitel(z) }),
      el('span.bh-unter', { text: unter }),
    ]),
    el('span.bh-rechts', {}, [
      el('span.bh-betrag' + (wert > 0 ? '.pos' : ''), { text: eur(wert) }),
      status,
    ]),
  ]);
}

const feldMit = (label, control, hint) => el('div.field', {}, [
  el('label', { text: label }), control, hint ? el('div.hint', { text: hint }) : null,
]);

/**
 * Das Fenster von unten. Änderungen wirken sofort, wie in den Feldern am
 * Rechner; „Fertig“ schließt nur. Danach baut die Liste neu.
 */
async function zeileBearbeiten(z, neu) {
  const a = artInfo(z.art);
  const inhalt = el('div', { style: 'display:grid;gap:4px' });
  const knoepfe = [];

  if (z.herkunft === 'manuell') {
    const q = z.quelle;
    const opt = { nach: () => {}, umbauen: () => {} };
    const zielHuelle = el('div');
    const zielNeu = () => {
      leeren(zielHuelle);
      if (q.objektId === SONSTIGE_FAHRTEN) {
        zielHuelle.append(feldMit('Besichtigtes Objekt', zielFeld(q, opt),
          'Fahrt zu einer Wohnung, die du nicht gekauft hast – Werbungskosten im Jahr der Fahrt'));
      }
    };
    if (IST_FAHRT(z) || state.daten.objekte.length > 1) {
      inhalt.append(feldMit('Objekt', objektAuswahl(q, zielNeu, IST_FAHRT(z))));
    }
    if (IST_FAHRT(z)) {
      zielNeu();
      inhalt.append(zielHuelle);
      inhalt.append(
        feldMit('Datum', tabellenDatum(q, 'datum', opt)),
        feldMit('Anlass', tabellenText(q, 'anlass', { ...opt, platzhalter: 'Anlass der Fahrt' })),
        feldMit('Kilometer', tabellenZahl(q, 'km', { ...opt, nachkomma: 0 }),
          'der Betrag ergibt sich aus der Pauschale unter Einstellungen'),
        feldMit('Notiz', tabellenText(q, 'notiz', { ...opt, platzhalter: 'Notiz' })),
      );
    } else {
      inhalt.append(
        feldMit('Datum', tabellenDatum(q, 'datum', opt), 'Tag der Zahlung (§ 11 EStG)'),
        feldMit('Kategorie', tabellenAuswahl(q, 'kategorie',
          KATEGORIEN.filter((k) => !k.abgeleitet).map((k) => ({ wert: k.key, text: k.text })), opt)),
        feldMit('Bezeichnung', tabellenText(q, 'bezeichnung', { ...opt, platzhalter: 'Bezeichnung' })),
        feldMit('Betrag', tabellenZahl(q, 'betrag', opt)),
        feldMit('Notiz', tabellenText(q, 'notiz', { ...opt, platzhalter: 'Notiz' })),
      );
    }
    knoepfe.push({ text: 'Löschen', wert: 'loeschen', klasse: 'btn-danger' });
  } else {
    const betrag = el('input', {
      type: 'text', inputmode: 'decimal', value: z.entfaellt ? '0,00' : num(z.betrag, 2),
      disabled: z.entfaellt,
      onchange: (ev) => korrekturSetzen(z, { betrag: parseZahl(ev.target.value), entfaellt: false }),
    });
    inhalt.append(feldMit('Betrag', betrag,
      z.entfaellt ? 'als ausgefallen markiert'
        : `Vorgabe aus den Stammdaten: ${eur(z.standard)}` + (z.korrigiert ? ' · korrigiert' : '')));

    if (EINGANG_ARTEN.has(z.art) && !z.entfaellt && !z.geplant) {
      const stufen = [['nicht verfolgt', null], ['offen', 0], ['eingegangen', z.betrag]];
      const aktuell = !z.verfolgt ? 0 : z.rueckstand > 0.005 ? 1 : 2;
      const seg = el('div.seg', { style: 'width:100%' });
      stufen.forEach(([text, wert], i) => {
        seg.append(el('button' + (i === aktuell ? '.aktiv' : ''), {
          type: 'button', text, style: 'flex:1',
          onclick: () => {
            korrekturSetzen(z, { eingegangen: wert });
            for (const b of seg.children) b.classList.toggle('aktiv', b === seg.children[i]);
          },
        }));
      });
      inhalt.append(feldMit('Zahlungseingang', seg, 'nicht verfolgt: der Sollbetrag gilt als geflossen'));
    }

    inhalt.append(feldMit('Notiz', el('input', {
      type: 'text', value: z.notiz, placeholder: z.korrigiert ? 'Grund der Korrektur' : '',
      onchange: (ev) => korrekturSetzen(z, { notiz: ev.target.value }),
    })));

    inhalt.append(el('div.hint', {
      style: 'margin-top:6px',
      text: 'Diese Zeile entsteht aus Mietvertrag, Kostenposition oder Darlehen und lässt sich nicht löschen – '
        + 'nur korrigieren oder als ausgefallen markieren. Dauerhaft änderst du sie dort.',
    }));
    knoepfe.push({ text: z.entfaellt ? 'Wieder ansetzen' : 'Ausgefallen', wert: 'entfaellt' });
    if (z.korrigiert) knoepfe.push({ text: 'Auf Vorgabe', wert: 'zuruecksetzen' });
  }
  knoepfe.push({ text: 'Fertig', wert: 'fertig', klasse: 'btn-primary' });

  const wahl = await modal({
    titel: zeilenTitel(z),
    beschreibung: [z.herkunft === 'manuell' ? (IST_FAHRT(z) ? 'Fahrt' : 'Freie Buchung') : monatText(z), a.text, z.objektName]
      .filter((x, i, l) => x && l.indexOf(x) === i).join(' · '),
    inhalt, buttons: knoepfe, fokus: false,
  });

  if (wahl === 'entfaellt') korrekturSetzen(z, { entfaellt: !z.entfaellt });
  if (wahl === 'zuruecksetzen') korrekturEntfernen(z);
  if (wahl === 'loeschen') {
    const ok = await bestaetigen('Buchung löschen?', `„${zeilenTitel(z)}“ wird endgültig entfernt.`, { okText: 'Löschen', gefahr: true });
    if (ok) eintragLoeschen(z.quelle);
  }
  neu();
}

/* ---------- Summen ---------- */

function summen(liste) {
  const proGruppe = {};
  for (const g of GRUPPEN) proGruppe[g] = 0;
  let einnahmen = 0, ausgaben = 0, durchlaufend = 0, neutral = 0;

  let rueckstand = 0;
  for (const z of liste) {
    const a = artInfo(z.art);
    /* Gerechnet wird mit dem Ist. Ohne Verfolgung ist `ist` gleich `betrag`,
       die Kacheln bleiben also unveraendert – siehe zahlungen.js. */
    const wert = z.ist ?? z.betrag;
    rueckstand += z.rueckstand || 0;
    // Aus der Rücklage bezahlt: kein neuer Abfluss, das Geld ging mit dem Hausgeld
    if (z.art === 'erhaltung' && z.quelle?.ausRuecklage) continue;
    proGruppe[a.gruppe] = (proGruppe[a.gruppe] || 0) + wert * a.vorzeichen;
    if (a.durchlaufend) durchlaufend += wert * a.vorzeichen;
    else if (a.gruppe === 'Neutral') neutral += wert * a.vorzeichen;
    else if (a.vorzeichen > 0) einnahmen += wert;
    else ausgaben += wert;
  }

  const kachel = (label, wert, sub, klasse) => el('div.summe', {}, [
    el('div.summe-label', { text: label }),
    el('div.summe-wert' + (klasse ? '.' + klasse : ''), { text: wert }),
    sub ? el('div.summe-sub', { text: sub }) : null,
  ]);

  const saldo = einnahmen - ausgaben;
  // Ausgaben stehen positiv da. Ohne den Umweg zeigte eine leere Gruppe „-0 €“.
  const aus = (v) => (v ? -v : 0);

  return el('div.summen', {}, [
    kachel('Einnahmen', eur(einnahmen, 0), 'Miete + freie Einnahmen'),
    kachel('Betriebskosten', eur(aus(proGruppe.Betriebskosten), 0), 'nicht umlagefähig'),
    kachel('Erhaltung', eur(aus(proGruppe.Erhaltung), 0), 'Reparaturen, Rücklage'),
    kachel('Sonst. Werbungskosten', eur(aus(proGruppe['Sonstige Werbungskosten']), 0), 'Fahrten, Beratung …'),
    kachel('Finanzierung', eur(aus(proGruppe.Finanzierung), 0), 'Zins, Tilgung, Sondertilgung'),
    kachel('Saldo', eur(saldo, 0), 'Einnahmen abzüglich Ausgaben', saldo >= 0 ? 'pos' : 'neg'),
    kachel('Durchlaufend', eur(durchlaufend, 0), 'Umlagen ↔ umlagefähige Kosten'),
    // Nur zeigen, wo der Zahlungseingang überhaupt verfolgt wird.
    rueckstand > 0.005 ? kachel('Offen', eur(rueckstand, 0), 'noch nicht eingegangen', 'neg') : null,
    neutral ? kachel('Neutral', eur(neutral, 0), 'Kaution, Privatentnahme/-einlage') : null,
  ].filter(Boolean));
}

/* ---------- Tabelle ---------- */

function tabelle(liste, neu) {
  if (!liste.length) {
    return el('div.card', {}, [
      el('div.empty', {}, [
        el('div.empty-icon', { text: '🔍' }),
        el('h3', { text: 'Keine Buchungen in dieser Auswahl' }),
        el('p', { text: 'Passe Jahr, Objekt oder Kategorie an, oder erfasse eine neue Buchung.' }),
      ]),
    ]);
  }

  const zeilen = liste.slice(0, sichtbar).map((z) => (z.herkunft === 'manuell' ? manuelleZeile(z, neu) : abgeleiteteZeile(z, neu)));

  const box = el('div.card', {}, [
    el('div', { style: 'overflow-x:auto' }, [
      el('table.data.kompakt.liste', {}, [
        el('thead', {}, [el('tr', {}, [
          el('th', { text: 'Datum' }),
          el('th', { text: 'Objekt' }),
          el('th', { text: 'Kategorie' }),
          el('th', { text: 'Zuordnung / Bezeichnung' }),
          el('th', { style: 'text-align:right', text: 'Betrag' }),
          el('th', { style: 'text-align:right', text: 'Vorgabe / km' }),
          el('th', { text: 'Notiz' }),
          /* Beschriftet, damit die Knopfspalte in der Kartendarstellung auf
             schmalen Geräten nicht als zwei rätselhafte Zeichen dasteht –
             dort gibt es kein Überfahren und damit keinen Tooltip. */
          el('th', { text: 'Status' }),
        ])]),
        el('tbody', {}, zeilen),
      ]),
    ]),
  ]);

  if (liste.length > sichtbar) {
    box.append(el('div', { style: 'padding:12px 16px;border-top:1px solid var(--border)' }, [
      el('button.btn.btn-sm', {
        type: 'button',
        onclick: () => { sichtbar += SCHRITT; neu(); },
      }, [`Weitere ${Math.min(SCHRITT, liste.length - sichtbar)} von ${num(liste.length, 0)} anzeigen`]),
    ]));
  }

  return box;
}

/* ---------- Zahlungseingang ----------

   Nur bei Miete und Nebenkosten; `verfolgt` und `rueckstand` liefert
   monatszahlungen(). Drei Zustaende, ein Klick im Kreis:
   nicht verfolgt → offen → eingegangen → nicht verfolgt.

   „Nicht verfolgt" ist der Ausgangszustand und bedeutet: Der Sollbetrag
   gilt als geflossen, so wie vor der Einfuehrung des Feldes. */

const EINGANG_ARTEN = new Set(['miete', 'nebenkosten']);

function eingangsKnopf(z, neu) {
  if (!EINGANG_ARTEN.has(z.art) || z.entfaellt || z.geplant) return null;

  const offen = z.verfolgt && z.rueckstand > 0.005;
  const da = z.verfolgt && !offen;
  const naechster = !z.verfolgt ? 0 : (offen ? z.betrag : null);

  return el('button.icon-mini' + (offen ? '.warnend' : da ? '.bestaetigt' : ''), {
    type: 'button',
    title: offen ? `${eur(z.rueckstand)} offen – klicken: als eingegangen buchen`
      : da ? 'eingegangen – klicken: Verfolgung aufheben'
        : 'Zahlungseingang verfolgen – klicken: als offen buchen',
    text: offen ? '!' : da ? '✓' : '○',
    onclick: () => { korrekturSetzen(z, { eingegangen: naechster }); neu(); },
  });
}

function abgeleiteteZeile(z, neu) {
  const a = artInfo(z.art);
  const betragInput = el('input', {
    type: 'text', inputmode: 'decimal',
    style: 'text-align:right;width:110px' + (z.entfaellt ? ';text-decoration:line-through;opacity:.55' : ''),
    value: z.entfaellt ? '0,00' : num(z.betrag, 2),
    onchange: (ev) => {
      const wert = parseZahl(ev.target.value);
      korrekturSetzen(z, { betrag: wert, entfaellt: false });
      neu();
    },
  });

  return el('tr' + (z.korrigiert ? '.zeile-korrigiert' : '') + (z.geplant ? '.zeile-geplant' : ''), {}, [
    el('td', { style: 'white-space:nowrap' }, [
      monatText(z),
      z.geplant ? el('span.badge', { text: 'geplant', style: 'margin-left:6px' }) : null,
    ]),
    el('td', { text: z.objektName }),
    el('td', {}, [
      el('span', { text: a.text }),
      a.durchlaufend ? el('span.badge', { text: 'durchlaufend', style: 'margin-left:6px' }) : null,
    ]),
    el('td.faint', { text: z.bezugText || '–', style: 'font-size:12.5px' }),
    el('td', { style: 'width:130px' }, [betragInput]),
    el('td.num.faint', {
      style: 'width:100px;font-size:12px',
      text: z.korrigiert ? (a.vorzeichen > 0 ? '' : '−') + num(z.standard, 2) : '',
    }),
    el('td', {}, [el('input', {
      type: 'text', value: z.notiz, placeholder: z.korrigiert ? 'Grund der Korrektur' : '',
      onchange: (ev) => korrekturSetzen(z, { notiz: ev.target.value }),
    })]),
    el('td', { style: 'width:132px;white-space:nowrap' }, [
      eingangsKnopf(z, neu),
      el('button.icon-mini', {
        type: 'button', title: z.entfaellt ? 'Zahlung wieder ansetzen'
          : 'Zahlung ist ausgefallen – abgeleitete Zeilen lassen sich nicht löschen, sie entstehen aus Vertrag, Kosten oder Darlehen',
        text: z.entfaellt ? '↺' : '∅',
        onclick: () => { korrekturSetzen(z, { entfaellt: !z.entfaellt }); neu(); },
      }),
      z.korrigiert
        ? el('button.icon-mini', {
            type: 'button', title: 'Auf Vorgabewert zurücksetzen', html: '&times;',
            onclick: () => { korrekturEntfernen(z); neu(); },
          })
        : null,
    ]),
  ]);
}

/* Fahrt aus dem Fahrtenbuch – erkannt an der Herkunft, nicht an der Art:
   Eine freie Buchung darf ebenfalls die Kategorie „Fahrtkosten“ tragen
   (etwa ein Bahnticket). Früher galt sie dann als Fahrt, zeigte ein
   Kilometerfeld und wurde beim Löschen in der falschen Liste gesucht –
   sie blieb stehen. */
const IST_FAHRT = (z) => z.quelleTyp === 'fahrt';

function manuelleZeile(z, neu) {
  const a = artInfo(z.art);
  const buchung = z.quelle;
  const opt = { nach: () => {}, umbauen: neu };

  const kategorieZelle = IST_FAHRT(z)
    ? el('span', { text: 'Fahrtkosten' })
    : tabellenAuswahl(buchung, 'kategorie',
        KATEGORIEN.filter((k) => !k.abgeleitet).map((k) => ({ wert: k.key, text: k.text })),
        opt);

  const zuordnungZelle = IST_FAHRT(z)
    ? tabellenText(buchung, 'anlass', { ...opt, platzhalter: 'Anlass der Fahrt' })
    : tabellenText(buchung, 'bezeichnung', { ...opt, platzhalter: 'Bezeichnung' });

  const betragZelle = IST_FAHRT(z)
    ? el('td.num', { text: eur(z.betrag), style: 'width:130px' })
    : el('td', { style: 'width:130px' }, [tabellenZahl(buchung, 'betrag', opt)]);

  const vorgabeZelle = IST_FAHRT(z)
    ? el('td', { style: 'width:100px' }, [tabellenZahl(buchung, 'km', { ...opt, nachkomma: 0, style: 'text-align:right' })])
    : el('td.num.faint', { style: 'width:100px;font-size:12px' });

  const markierungen = [];
  if (!IST_FAHRT(z) && buchung.kategorie === 'erhaltung') {
    if (buchung.aktiviert) markierungen.push(el('span.badge.blau', { text: 'aktiviert', style: 'margin-left:6px' }));
    else if (buchung.verteilenJahre) markierungen.push(el('span.badge', { text: `verteilt ${buchung.verteilenJahre}J`, style: 'margin-left:6px' }));
    if (buchung.ausRuecklage) markierungen.push(el('span.badge', { text: 'aus Rücklage', title: 'kein Abfluss, steuerlich abziehbar', style: 'margin-left:6px' }));
  }

  /* Ohne farbige Markierung: Die gilt in der Tabelle für korrigierte
     abgeleitete Zeilen, bei freien Buchungen verwirrte sie nur. */
  const objektZelle = IST_FAHRT(z) || state.daten.objekte.length > 1
    ? el('td', { style: 'min-width:200px' }, [
        objektAuswahl(buchung, neu, IST_FAHRT(z)),
        IST_FAHRT(z) && buchung.objektId === SONSTIGE_FAHRTEN
          ? el('div', { style: 'margin-top:6px' }, [zielFeld(buchung, opt)]) : null,
      ])
    : el('td', { text: z.objektName });

  return el('tr.zeile-manuell', {}, [
    el('td', { style: 'width:150px' }, [tabellenDatum(buchung, 'datum', opt)]),
    objektZelle,
    el('td', {}, [kategorieZelle, ...markierungen]),
    el('td', {}, [zuordnungZelle]),
    betragZelle,
    vorgabeZelle,
    el('td', { style: 'min-width:120px' }, [tabellenText(buchung, 'notiz', { ...opt, platzhalter: 'Notiz' })]),
    el('td', { style: 'width:96px;white-space:nowrap' }, [
      el('button.btn.btn-sm.btn-danger', {
        type: 'button', title: 'Buchung löschen',
        onclick: async () => {
          const ok = await bestaetigen(IST_FAHRT(z) ? 'Fahrt löschen?' : 'Buchung löschen?',
            `„${zeilenTitel(z)}“ vom ${datum(buchung.datum)} wird endgültig entfernt.`, { okText: 'Löschen', gefahr: true });
          if (!ok) return;
          eintragLoeschen(buchung);
          neu();
        },
      }, ['Löschen']),
    ]),
  ]);
}

/* ---------- Korrekturen schreiben (abgeleitete Zeilen) ---------- */

function korrekturSetzen(z, aenderung) {
  aendern((d) => {
    const vorhanden = korrekturFinden(z.periode, z.art, z.bezugId);
    const eintrag = vorhanden
      ? { ...vorhanden }
      : neueKorrektur(z.periode, z.art, z.objektId, z.bezugId);

    if (aenderung.betrag !== undefined) eintrag.betrag = aenderung.betrag;
    if (aenderung.entfaellt !== undefined) eintrag.entfaellt = aenderung.entfaellt;
    if (aenderung.notiz !== undefined) eintrag.notiz = aenderung.notiz;
    if (aenderung.eingegangen !== undefined) eintrag.eingegangen = aenderung.eingegangen;

    /* `eingegangen` muss hier mitgeprueft werden. Sonst gilt eine Zeile, in
       der nur der Zahlungseingang verfolgt wird, als „wie die Vorgabe" –
       der Eintrag floege raus und die Verfolgung waere beim naechsten
       Aufbau wieder weg. */
    const wieVorgabe = !eintrag.entfaellt
      && (eintrag.betrag == null || Math.abs(eintrag.betrag - z.standard) < 0.005)
      && eintrag.eingegangen == null
      && !eintrag.notiz;

    d.zahlungen = (d.zahlungen || []).filter((x) => x.id !== (vorhanden?.id));
    if (!wieVorgabe) d.zahlungen.push(eintrag);

    protokollieren(
      z.objektId,
      `${artInfo(z.art).text} ${z.periode}`,
      z.standard,
      wieVorgabe ? z.standard : (eintrag.entfaellt ? 'entfällt' : eintrag.betrag),
    );
  });
}

function korrekturEntfernen(z) {
  const vorhanden = korrekturFinden(z.periode, z.art, z.bezugId);
  if (!vorhanden) return;
  aendern((d) => {
    d.zahlungen = d.zahlungen.filter((x) => x.id !== vorhanden.id);
    protokollieren(z.objektId, `${artInfo(z.art).text} ${z.periode}`, 'Korrektur', 'zurückgesetzt');
  });
  toast('Auf Vorgabewert zurückgesetzt', 'ok');
}

async function alleVerwerfen(neu) {
  const anzahl = (state.daten.zahlungen || []).length;
  const ok = await bestaetigen(
    'Alle Korrekturen verwerfen?',
    `${anzahl} Korrektur${anzahl === 1 ? '' : 'en'} werden gelöscht. Alle abgeleiteten Zahlungen entsprechen danach wieder den Stammdaten. Frei erfasste Buchungen und Fahrten bleiben erhalten.`,
    { okText: 'Verwerfen', gefahr: true }
  );
  if (!ok) return;
  aendern((d) => { d.zahlungen = []; });
  toast('Korrekturen verworfen', 'ok');
  neu();
}

/* ---------- Export ---------- */

function exportieren(liste) {
  const kopf = ['Datum', 'Objekt', 'Kategorie', 'Herkunft', 'Zuordnung', 'Betrag', 'Vorzeichen', 'Wirkung', 'Notiz'];
  const zeilen = liste.map((z) => {
    const a = artInfo(z.art);
    return csvZeile([
      z.datum, z.objektName, a.text, z.herkunft, z.bezugText || '',
      z.betrag.toFixed(2).replace('.', ','),
      a.vorzeichen > 0 ? '+' : '-',
      (z.betrag * a.vorzeichen).toFixed(2).replace('.', ','),
      z.notiz || '',
    ]);
  });
  const csv = '﻿' + [csvZeile(kopf), ...zeilen].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = el('a', { href: url, download: `buchhaltung-${filter.jahr || 'alle'}.csv` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('CSV exportiert', 'ok');
}
