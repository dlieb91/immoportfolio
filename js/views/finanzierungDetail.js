/* Darlehen im Detail: Konditionen, Sondertilgungen, vollständiger Tilgungsplan. */

import { el, leeren, eur, num, datum, uid, heuteISO, toast, bestaetigen } from '../util.js';
import { state, aendern, protokollieren, objekt as objektMit, verkehrswert } from '../store.js';
import {
  sondertilgungPruefen, MINDEST_TILGUNG, ersatzGuthabenZu, ersatzEingezahltBis, anschlussVarianten,
  bereitstellungszinsen, nochNichtAusgezahlt, auszahlungen, abrufSumme, vollauszahlung,
} from '../finanzmathematik.js';
import {
  textFeld, zahlFeld, datumFeld, auswahlFeld, schalterFeld, textBereich,
  anzeigeFeld, felderGitter, abschnitt, hinweis, parseZahl, ansichtsFeld,
  tabellenDatum, tabellenZahl, tabellenText,
} from '../felder.js';
import { DARLEHENSARTEN, finanzierungKennzahlen, balken } from './finanzierungen.js';
import { dokumenteKarte, protokollKarte, dokumenteEntfernenFuer } from './dokumente.js';

let planAnsicht = 'jahre';   // jahre | monate

/* Annahmen der Anschlussrechnung. Sie gehören zur Ansicht, nicht zum
   Portfolio: Es sind Was-wäre-wenn-Werte, die niemand speichern will –
   und über setzen() landeten sie im Protokoll. null = Vorgabe aus den
   Einstellungen. */
const anschlussAnnahme = { zins: null, jahre: 15, markt: null };

export const finanzierungDetail = {
  render(container) {
    const id = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
    const fin = id ? state.daten.finanzierungen.find((f) => f.id === id) : null;

    if (!fin) {
      container.append(el('div.view-inner', {}, [
        el('div.card', {}, [
          el('div.empty', {}, [
            el('div.empty-icon', { text: '🤷' }),
            el('h3', { text: 'Darlehen nicht gefunden' }),
            el('a.btn.btn-primary', { href: '#/finanzierungen' }, ['Zur Übersicht']),
          ]),
        ]),
      ]));
      return;
    }

    const inner = el('div.view-inner', { style: 'display:grid;gap:16px' });
    container.append(inner);

    const kopfBox = el('div', {}, [kopf(fin)]);
    const kpiBox = el('div', {}, [kennzahlen(fin)]);
    const planBox = el('div');

    const anschlussBox = el('div');
    const anschlussNeu = () => {
      const k = anschlussKarte(fin, anschlussNeu);
      leeren(anschlussBox);
      if (k) anschlussBox.append(k);
    };

    const planNeu = () => { leeren(planBox).append(tilgungsplanKarte(fin, planNeu)); };
    const obenNeu = () => {
      leeren(kopfBox).append(kopf(fin));
      leeren(kpiBox).append(kennzahlen(fin));
      planNeu();
      anschlussNeu();
    };
    planNeu();
    anschlussNeu();

    inner.append(kopfBox, kpiBox);
    // Zwei Rückmeldungen: reine Werte ziehen nur Kopf, Kennzahlen und Plan
    // nach, während Darlehensart und Tilgungsersatz-Schalter die Karte
    // umbauen – sonst verlöre man beim Tippen den Fokus.
    let kondNeu = () => {};
    inner.append(neuZeichnend((z) => { kondNeu = z; return konditionen(fin, obenNeu, () => { z(); obenNeu(); }); }));
    // Abrufe ändern auch die Anzeige der Bereitstellungszinsen in den Konditionen
    inner.append(neuZeichnend((z) => abrufeKarte(fin, () => { z(); kondNeu(); obenNeu(); })));
    inner.append(neuZeichnend((z) => sondertilgungen(fin, () => { z(); obenNeu(); })));
    inner.append(planBox);
    inner.append(anschlussBox);
    inner.append(neuZeichnend((z) => dokumenteKarte('finanzierung', fin.id, z)));
    inner.append(abschnitt('Notizen', null, textBereich(null, fin, 'notizen', {
      zeilen: 4, platzhalter: 'Vereinbarungen, Ansprechpartner, Bereitstellungszinsen …',
      protokollLabel: 'Notizen', bezug: fin.id,
    })));
    inner.append(protokollKarte(fin.id));
  },
};

function neuZeichnend(bauen) {
  const wrap = el('div');
  const zeichne = () => { leeren(wrap); wrap.append(bauen(zeichne)); };
  zeichne();
  return wrap;
}

/* ---------- Kopf & Kennzahlen ---------- */

function kopf(fin) {
  const o = objektMit(fin.objektId);
  const art = DARLEHENSARTEN.find((a) => a.wert === fin.art)?.text || fin.art;

  return el('div.detail-kopf', {}, [
    el('div', { style: 'min-width:0;flex:1' }, [
      el('a.zurueck', { href: '#/finanzierungen' }, ['← Finanzierungen']),
      el('h2', { text: fin.bank || 'Ohne Bank', style: 'font-size:20px;margin-top:4px' }),
      o
        ? el('a.faint', { href: '#/objekt?id=' + o.id, style: 'display:inline-block;margin-top:3px;text-decoration:none', text: o.bezeichnung })
        : el('div.faint', { text: 'Keinem Objekt zugeordnet' }),
      el('div.obj-badges', { style: 'margin-top:9px' }, [
        el('span.badge', { text: art }),
        fin.mitTilgungsersatz ? el('span.badge.blau', { text: 'Tilgungsersatz' }) : null,
        fin.darlehensnummer ? el('span.badge', { text: 'Nr. ' + fin.darlehensnummer }) : null,
        abrufeVon(fin).length
          ? el('span.badge', { text: `${abrufeVon(fin).length} ${abrufeVon(fin).length === 1 ? 'Abruf' : 'Abrufe'} · voll ausgezahlt ${vollauszahlung(fin) ? datum(vollauszahlung(fin)) : 'offen'}` })
          : el('span.badge', { text: 'ausgezahlt ' + datum(fin.auszahlung) }),
        fin.zinsbindungBis
          ? el('span.badge' + (fin.zinsbindungBis < heuteISO() ? '.gelb' : ''), { text: 'Bindung bis ' + datum(fin.zinsbindungBis) })
          : el('span.badge', { text: 'ohne Zinsbindung' }),
      ]),
    ]),
    el('button.btn.btn-danger.btn-sm', { type: 'button', onclick: () => loeschen(fin) }, ['Darlehen löschen']),
  ]);
}

function kennzahlen(fin) {
  const k = finanzierungKennzahlen(fin);
  const o = objektMit(fin.objektId);
  const wert = o ? verkehrswert(o) : 0;
  const fortschritt = fin.betrag ? k.getilgt / fin.betrag * 100 : 0;

  const kachel = (label, wert2, sub, extra) => el('div.kpi', {}, [
    el('div.kpi-label', { text: label }),
    el('div.kpi-value', { text: wert2 }),
    sub ? el('div.kpi-sub', { text: sub }) : null,
    extra || null,
  ]);

  return el('div.grid.grid-kpi', {}, [
    kachel('Rate / Monat', k.rateAktuell ? eur(k.rateAktuell) : '–', eur(k.rateAktuell * 12, 0) + ' pro Jahr'),
    kachel('Restschuld heute', eur(k.restschuld, 0),
      nochNichtAusgezahlt(fin, heuteISO()) && abrufeVon(fin).length
        ? `noch ${eur(nochNichtAusgezahlt(fin, heuteISO()), 0)} nicht abgerufen`
        : `${num(fortschritt, 1)} % getilgt`, balken(fortschritt)),
    kachel('Restschuld bei Bindungsende',
      k.restschuldZinsbindung != null ? eur(k.restschuldZinsbindung, 0) : '–',
      fin.zinsbindungBis ? datum(fin.zinsbindungBis) : 'keine Zinsbindung'),
    kachel('Volltilgung', k.volltilgung ? datum(k.volltilgung) : 'nicht erreicht',
      k.volltilgung ? `Laufzeit ${num(k.laufzeitJahre, 1)} Jahre` : 'innerhalb von 60 Jahren'),
    kachel('Zinsen gesamt', eur(k.zinsenGesamt, 0), `davon ${eur(k.zinsenGezahlt, 0)} bereits gezahlt`),
    kachel('Beleihungsauslauf', wert ? num(k.restschuld / wert * 100, 1) + ' %' : '–',
      wert ? 'Restschuld / Verkehrswert' : 'kein Verkehrswert erfasst'),
    ...(k.plan.mitErsatz ? [
      kachel('Ansparguthaben heute', eur(ersatzGuthabenZu(k.plan, heuteISO()), 0),
        `${eur(ersatzEingezahltBis(k.plan, heuteISO()), 0)} eingezahlt`),
      kachel('Guthaben bei Ablauf', eur(k.plan.ersatzGuthabenEnde, 0),
        `${eur(k.plan.ersatzEingezahltGesamt, 0)} eingezahlt · `
        + `${eur(k.plan.ersatzGuthabenEnde - k.plan.ersatzEingezahltGesamt, 0)} Zinsertrag`),
      kachel('Deckung der Restschuld',
        fin.betrag ? num(k.plan.ersatzGuthabenEnde / fin.betrag * 100, 1) + ' %' : '–',
        k.plan.ersatzGuthabenEnde >= fin.betrag
          ? 'Guthaben deckt die Restschuld'
          : `es fehlen ${eur(fin.betrag - k.plan.ersatzGuthabenEnde, 0)}`),
    ] : []),
  ]);
}

/* ---------- Konditionen ---------- */

function konditionen(fin, neuRechnen, neuAufbauen) {
  const objekte = state.daten.objekte.map((o) => ({ wert: o.id, text: o.bezeichnung || 'Ohne Bezeichnung' }));
  const e = state.daten.einstellungen;
  const ohneTilgung = fin.mitTilgungsersatz || fin.art === 'endfaellig';

  /* Was der Tilgungsstart konkret bedeutet – wird nachgezogen statt neu
     aufgebaut, sonst verschwände das Datumsfeld beim Tippen unter dem Cursor. */
  const tilgungHinweis = el('div');
  const tilgungHinweisNeu = () => {
    leeren(tilgungHinweis);
    if (!fin.tilgungStart || ohneTilgung) return;
    const plan = finanzierungKennzahlen(fin).plan;
    if (!plan.monate.length) return;

    const abMonat = String(fin.tilgungStart).slice(0, 7);
    const frei = plan.monate.filter((m) => m.datum.slice(0, 7) < abMonat);
    const erste = plan.monate.find((m) => m.datum.slice(0, 7) >= abMonat);

    if (!frei.length) {
      tilgungHinweis.append(hinweis(
        'Der Tilgungsstart liegt nicht nach der ersten Rate – es wird von Anfang an getilgt.'
      ));
      return;
    }
    if (!erste) {
      tilgungHinweis.append(hinweis(
        '<strong>Der Tilgungsstart liegt hinter dem Ende der Laufzeit.</strong> Das Darlehen wird '
        + 'in diesem Plan nie getilgt – bitte das Datum prüfen.'
      ));
      return;
    }

    const jahre = frei.length / 12;
    tilgungHinweis.append(hinweis(
      `<strong>${frei.length} tilgungsfreie Raten</strong> (${num(jahre, jahre % 1 ? 1 : 0)} Jahre), `
      + `von ${datum(frei[0].datum)} bis ${datum(frei.at(-1).datum)}. `
      + `In dieser Zeit werden nur Zinsen gezahlt: <strong>${eur(frei[0].rate)}</strong> statt `
      + `${eur(erste.rate)} pro Monat – das entlastet den Cashflow um ${eur(erste.rate - frei[0].rate)} monatlich. `
      + `Die Restschuld bleibt bis dahin bei ${eur(erste.restschuldAnfang, 0)}, die Laufzeit verlängert sich entsprechend.`
    ));
  };

  /* Bereitstellungszinsen: noch nicht ausgezahlter Betrag und was bis zur
     Auszahlung anfällt – nachgezogen, ohne die Karte neu zu bauen. */
  const offenWert = el('div.readonly');
  const offenHint = el('div.hint');
  const bereitWert = el('div.readonly');
  const bereitHint = el('div.hint');
  const bereitNeu = () => {
    const heute = heuteISO();
    const offen = nochNichtAusgezahlt(fin, heute);
    const voll = vollauszahlung(fin);
    const mitAbrufen = abrufeVon(fin).length > 0;
    offenWert.textContent = eur(offen);
    offenHint.textContent = !voll ? 'ohne Auszahlungsdatum'
      : offen ? (mitAbrufen ? `laut Abrufen · voll ausgezahlt am ${datum(voll)}` : `bis zur Auszahlung am ${datum(voll)}`)
      : `ausgezahlt am ${datum(voll)}`;
    const plan = bereitstellungszinsen(fin);
    const summe = [...plan.values()].reduce((x, y) => x + y, 0);
    const bisHeute = [...plan.entries()].filter(([per]) => per <= heute.slice(0, 7)).reduce((x, [, y]) => x + y, 0);
    bereitWert.textContent = eur(summe);
    bereitHint.textContent = !fin.bereitstellungAb || !fin.bereitstellungszinsMonat
      ? 'Datum und Satz eintragen'
      : fin.bereitstellungAb >= (voll || '')
        ? 'keine – die Auszahlung liegt vor dem Beginn'
        : (offen ? `${eur(offen * fin.bereitstellungszinsMonat / 100)} je vollem Monat auf den offenen Betrag · ` : '')
          + `bisher ${eur(bisHeute)} · in Buchhaltung, Steuer und Forecast enthalten`;
  };
  bereitNeu();

  // Abgeleitete Anzeige, die sich ohne Neuaufbau der Karte aktualisiert
  const einzahlungWert = el('div.readonly');
  const einzahlungNeu = () => {
    einzahlungWert.textContent = eur((fin.betrag || 0) * (fin.tilgungsersatzProzent || 0) / 100 / 12);
  };
  einzahlungNeu();
  const wertGeaendert = () => { einzahlungNeu(); bereitNeu(); neuRechnen(); };

  const felder = [
    auswahlFeld('Objekt', fin, 'objektId', objekte, { nach: neuRechnen }),
    textFeld('Bank', fin, 'bank', { nach: neuRechnen }),
    textFeld('Darlehensnummer', fin, 'darlehensnummer', { nach: neuRechnen }),
    auswahlFeld('Darlehensart', fin, 'art', DARLEHENSARTEN, { nach: neuAufbauen }),
    zahlFeld('Darlehensbetrag', fin, 'betrag', { suffix: '€', nach: wertGeaendert }),
    datumFeld('Auszahlung', fin, 'auszahlung', {
      nach: () => { bereitNeu(); neuRechnen(); },
      hint: !abrufeVon(fin).length ? 'erste Rate im Folgemonat'
        : abrufSumme(fin) >= (fin.betrag || 0) - 0.005 ? 'ohne Wirkung – die Abrufe decken den Betrag'
        : 'für den Rest, der nicht als Abruf erfasst ist',
    }),
    zahlFeld('Sollzins p. a.', fin, 'sollzins', { suffix: '%', nach: neuRechnen }),
    zahlFeld('Anfängliche Tilgung', fin, 'tilgungAnfang', {
      suffix: '%', nach: neuRechnen,
      hint: fin.mitTilgungsersatz ? 'bei Tilgungsersatz ohne Wirkung'
        : fin.art === 'endfaellig' ? 'bei endfälligen Darlehen ohne Wirkung'
        : fin.tilgungStart ? 'greift ab dem Tilgungsstart' : '',
    }),
    datumFeld('Tilgungsstart', fin, 'tilgungStart', {
      nach: () => { tilgungHinweisNeu(); neuRechnen(); },
      hint: ohneTilgung ? 'ohne Wirkung, dieses Darlehen tilgt nicht' : 'leer = Tilgung ab der ersten Rate',
    }),
    datumFeld('Zinsbindung bis', fin, 'zinsbindungBis', { nach: () => { hinweisNeu(); neuRechnen(); } }),
    zahlFeld('Anschlusszins', fin, 'anschlusszins', {
      suffix: '%', nach: neuRechnen,
      hint: `leer = Portfolio-Vorgabe (${num(e.anschlusszins, 2)} %)`,
    }),
  ];

  /* Bereitstellungszins wahlweise pro Monat oder pro Jahr. Gespeichert wird
     der Monatssatz – so steht er meist im Vertrag; p. a. = 12 × p. M.
     Was man in das eine Feld schreibt, rechnet das andere nach. */
  const satzEingabe = () => el('input', { type: 'text', inputmode: 'decimal', style: 'text-align:right;padding-right:58px' });
  const satzMonat = satzEingabe();
  const satzJahr = satzEingabe();
  const satzZeigen = () => {
    const m = fin.bereitstellungszinsMonat;
    satzMonat.value = m == null ? '' : num(m, 3);
    satzJahr.value = m == null ? '' : num(m * 12, 2);
  };
  const satzSetzen = (monat) => {
    const neu = monat == null ? null : Math.round(Math.max(0, monat) * 1e6) / 1e6;
    const alt = fin.bereitstellungszinsMonat ?? null;
    if (neu !== alt) {
      aendern(() => { fin.bereitstellungszinsMonat = neu; });
      protokollieren(fin.id, 'Bereitstellungszins % p. M.', alt, neu);
    }
    satzZeigen();
    bereitNeu();
    neuRechnen();
  };
  satzMonat.addEventListener('change', (e) => satzSetzen(parseZahl(e.target.value)));
  satzJahr.addEventListener('change', (e) => {
    const jahr = parseZahl(e.target.value);
    satzSetzen(jahr == null ? null : jahr / 12);
  });
  satzZeigen();
  const satzFeld = (label, input, suffix, hint) => el('div.field', {}, [
    el('label', { text: label }),
    el('div.input-suffix', {}, [input, el('span', { text: suffix })]),
    el('div.hint', { text: hint }),
  ]);

  const bereitFelder = felderGitter([
    datumFeld('Bereitstellungszinsen ab', fin, 'bereitstellungAb', {
      nach: () => { bereitNeu(); neuRechnen(); },
      hint: 'laut Darlehensvertrag, meist einige Monate nach Zusage',
    }),
    satzFeld('Bereitstellungszins pro Monat', satzMonat, '% p. M.', 'auf den nicht ausgezahlten Betrag · üblich 0,25 %'),
    satzFeld('Bereitstellungszins pro Jahr', satzJahr, '% p. a.', '= 12 × Monatssatz · eines der beiden Felder genügt'),
    el('div.field', {}, [el('label', { text: 'Noch nicht ausgezahlt' }), offenWert, offenHint]),
    el('div.field', {}, [el('label', { text: 'Bereitstellungszinsen bis zur Auszahlung' }), bereitWert, bereitHint]),
  ]);

  felder.push(zahlFeld('Sondertilgungsrecht', fin, 'sondertilgungMaxProzent', {
    suffix: '%', nachkomma: 1, hint: 'pro Jahr, vom Darlehensbetrag', nach: neuRechnen,
  }));

  /* Tilgungsersatz als Option zum bestehenden Darlehen */
  const ersatzSchalter = schalterFeld('Tilgungsersatz statt Tilgung', fin, 'mitTilgungsersatz', {
    nach: neuAufbauen,
    hint: 'Das Darlehen wird nicht getilgt; stattdessen wird auf ein verzinstes Konto gespart.',
  });

  const ersatzFelder = fin.mitTilgungsersatz
    ? felderGitter([
        zahlFeld('Tilgungsersatz p. a.', fin, 'tilgungsersatzProzent', {
          suffix: '%', nachkomma: 2, nach: wertGeaendert,
          hint: 'vom Darlehensbetrag, monatlich aufs Ansparkonto',
        }),
        zahlFeld('Verzinsung des Guthabens', fin, 'tilgungsersatzZins', {
          suffix: '%', nachkomma: 2, nach: neuRechnen, hint: 'p. a., monatlich verzinst',
        }),
        el('div.field', {}, [
          el('label', { text: 'Einzahlung pro Monat' }),
          einzahlungWert,
          el('div.hint', { text: 'zusätzlich zur Zinsrate' }),
        ]),
      ])
    : null;

  const ersatzHinweis = fin.mitTilgungsersatz
    ? hinweis('Das Darlehen wird <strong>nicht getilgt</strong> – die Restschuld und damit die Zinslast '
      + 'bleiben über die gesamte Laufzeit konstant. Stattdessen fließt der Tilgungsersatz monatlich auf ein '
      + 'verzinstes Konto. Die Einzahlungen mindern den Cashflow wie eine Tilgung, sind aber ebenso wenig '
      + 'steuerlich abzugsfähig. Das Guthaben wird getrennt ausgewiesen, es fließt nicht in die Restschuld ein.')
    : null;

  /* Der Hinweis hängt am Datum, wird aber nachgezogen statt neu aufgebaut –
     sonst verschwände das Datumsfeld beim Tippen unter dem Cursor. */
  const anschlussHinweis = el('div');
  const hinweisNeu = () => {
    leeren(anschlussHinweis);
    if (!fin.zinsbindungBis || fin.mitTilgungsersatz) return;
    anschlussHinweis.append(hinweis(
      'Nach Ablauf der Zinsbindung rechnet die App mit dem Anschlusszins weiter und behält '
      + '<strong>die bisherige Monatsrate bei</strong> – der Tilgungsanteil verändert sich entsprechend. '
      + `Sinkt die Tilgung dadurch unter <strong>${num(MINDEST_TILGUNG, 0)} % der Restschuld</strong>, `
      + 'wird die Rate auf Zins + Mindesttilgung angehoben; ohne das käme die Tilgung bei einem '
      + 'kräftigen Zinssprung fast zum Erliegen.'));
  };
  hinweisNeu();
  tilgungHinweisNeu();

  return abschnitt('Konditionen', 'Grundlage der Tilgungsrechnung', [
    anschlussHinweis,
    felderGitter(felder),
    tilgungHinweis,
    el('div', { style: 'margin-top:6px;padding-top:14px;border-top:1px solid var(--border)' }, [
      el('div', { style: 'font-weight:600;font-size:14px;margin-bottom:8px', text: 'Bereitstellungszinsen' }),
      bereitFelder,
    ]),
    el('div', { style: 'margin-top:6px;padding-top:14px;border-top:1px solid var(--border)' }, [
      ersatzSchalter,
    ]),
    ersatzHinweis,
    ersatzFelder,
  ]);
}

/* ---------- Abrufe ---------- */

/** Erfasste Abrufe mit Datum und Betrag. */
const abrufeVon = (fin) => (fin.abrufe || []).filter((a) => a?.datum && a.betrag > 0);

/**
 * Abrufe (Teilauszahlungen): wann wie viel vom Darlehen genommen wurde
 * oder geplant ist. Daraus rechnen Tilgungsplan (Zinsen nur auf den
 * abgerufenen Betrag) und Bereitstellungszinsen (auf den offenen Rest).
 */
function abrufeKarte(fin, neuZeichnen) {
  const heute = heuteISO();
  const liste = [...(fin.abrufe || [])].sort((a, b) => String(a.datum || '9').localeCompare(String(b.datum || '9')));
  const betrag = fin.betrag || 0;
  const summe = abrufSumme(fin);
  const offen = Math.max(0, betrag - summe);
  const rest = auszahlungen(fin).find((a) => a.rest);

  const eingabeOpt = { umbauen: neuZeichnen };
  const zeilen = liste.map((a) => el('tr', {}, [
    el('td', { style: 'width:160px' }, [tabellenDatum(a, 'datum', eingabeOpt)]),
    el('td', { style: 'width:160px' }, [tabellenZahl(a, 'betrag', eingabeOpt)]),
    el('td', { style: 'width:110px' }, [
      !a.datum ? null
        : a.datum <= heute ? el('span.badge.gruen', { text: 'ausgezahlt' }) : el('span.badge.blau', { text: 'geplant' }),
    ]),
    el('td', {}, [tabellenText(a, 'notiz', { platzhalter: 'Notiz, z. B. Rechnung Bauträger' })]),
    el('td', { style: 'width:40px' }, [el('button.icon-mini', {
      type: 'button', title: 'Abruf entfernen', html: '&times;',
      onclick: () => { aendern(() => { fin.abrufe = fin.abrufe.filter((x) => x !== a); }); neuZeichnen(); },
    })]),
  ]));

  const inhalt = liste.length
    ? el('div.plan-scroll', {}, [el('table.data.kompakt', { style: 'min-width:640px' }, [
        el('thead', {}, [el('tr', {}, [
          el('th', { text: 'Datum' }),
          el('th', { style: 'text-align:right', text: 'Betrag (€)' }),
          el('th', { text: 'Stand' }),
          el('th', { text: 'Notiz' }), el('th', {}),
        ])]),
        el('tbody', {}, zeilen),
        el('tfoot', {}, [
          el('tr', {}, [
            el('td', { text: 'Abgerufen', style: 'font-weight:600' }),
            el('td.num', { text: eur(summe), style: 'font-weight:600' }),
            el('td', {}), el('td', {}), el('td', {}),
          ]),
          el('tr', {}, [
            el('td', { text: 'Noch offen' }),
            el('td.num', { text: eur(offen) }),
            el('td', {}), el('td', {}), el('td', {}),
          ]),
        ]),
      ])])
    : null;
  const restText = liste.length
    ? el('div.faint', {
        style: 'font-size:12.5px;margin-top:8px',
        text: !offen ? 'Darlehen voll abgerufen.'
          : rest ? `Der offene Rest von ${eur(offen)} gilt als am ${datum(rest.datum)} ausgezahlt (Feld „Auszahlung" in den Konditionen).`
          : 'Ohne Auszahlungsdatum in den Konditionen bleibt der Rest offen.',
      })
    : el('div.faint', {
        style: 'font-size:13px',
        text: fin.auszahlung
          ? `Keine Abrufe erfasst – der volle Betrag gilt als am ${datum(fin.auszahlung)} ausgezahlt.`
          : 'Keine Abrufe erfasst.',
      });

  const zuViel = summe > betrag + 0.005
    ? hinweis(`<strong>Die Abrufe übersteigen den Darlehensbetrag um ${eur(summe - betrag)}.</strong> `
      + 'Gerechnet wird höchstens mit dem Darlehensbetrag – bitte Abrufe oder Betrag prüfen.', 'warn')
    : null;

  return abschnitt('Abrufe', 'Teilauszahlungen mit Datum – daraus rechnen Zinsen und Bereitstellungszinsen', [
    inhalt,
    restText,
    zuViel,
    liste.length ? hinweis('Bis zur letzten Auszahlung zahlst du nur Zinsen auf den abgerufenen Betrag, '
      + 'ein Abruf trägt Zinsen ab dem Folgemonat. Danach beginnt die Rate mit Tilgung auf den vollen Betrag '
      + '(oder ab dem Tilgungsstart). Bereitstellungszinsen laufen tagesgenau auf den noch nicht abgerufenen Teil.') : null,
    el('button.btn.btn-sm', {
      type: 'button', style: 'margin-top:12px',
      onclick: () => {
        aendern(() => {
          fin.abrufe = [...(fin.abrufe || []), { id: uid('abruf'), datum: heute, betrag: offen > 0.005 ? Math.round(offen * 100) / 100 : null, notiz: '' }];
        });
        neuZeichnen();
      },
    }, ['+ Abruf']),
  ]);
}

/* ---------- Sondertilgungen ---------- */

function sondertilgungen(fin, neuZeichnen) {
  const liste = [...(fin.sondertilgungen || [])].sort((a, b) => String(a.datum).localeCompare(String(b.datum)));
  const summe = liste.reduce((s, x) => s + (x.betrag || 0), 0);
  const verstoss = sondertilgungPruefen(fin);

  const eingabeOpt = { umbauen: neuZeichnen };
  const zeilen = liste.map((s) => el('tr', {}, [
    el('td', { style: 'width:160px' }, [tabellenDatum(s, 'datum', eingabeOpt)]),
    el('td', { style: 'width:160px' }, [tabellenZahl(s, 'betrag', eingabeOpt)]),
    el('td', {}, [tabellenText(s, 'notiz', { platzhalter: 'Notiz' })]),
    el('td', { style: 'width:40px' }, [el('button.icon-mini', {
      type: 'button', title: 'Entfernen', html: '&times;',
      onclick: () => { aendern(() => { fin.sondertilgungen = fin.sondertilgungen.filter((x) => x !== s); }); neuZeichnen(); },
    })]),
  ]));

  const inhalt = liste.length
    ? el('table.data.kompakt', {}, [
        el('thead', {}, [el('tr', {}, [
          el('th', { text: 'Datum' }),
          el('th', { style: 'text-align:right', text: 'Betrag (€)' }),
          el('th', { text: 'Notiz' }), el('th', {}),
        ])]),
        el('tbody', {}, zeilen),
        el('tfoot', {}, [el('tr', {}, [
          el('td', { text: 'Summe', style: 'font-weight:600' }),
          el('td.num', { text: eur(summe), style: 'font-weight:600' }),
          el('td', {}), el('td', {}),
        ])]),
      ])
    : el('div.faint', { text: 'Keine Sondertilgungen erfasst.', style: 'font-size:13px' });

  const warnung = verstoss.length
    ? el('div.note', { style: 'margin-top:14px;background:var(--warn-soft);border-color:color-mix(in srgb, var(--warn) 30%, transparent)' }, [
        el('div.note-icon', { style: 'color:var(--warn)', html: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>' }),
        el('div', {
          html: verstoss.map((v) => `<strong>${v.jahr}:</strong> ${eur(v.betrag, 0)} Sondertilgung überschreiten das vereinbarte Recht von ${eur(v.max, 0)} pro Jahr.`).join('<br>'),
        }),
      ])
    : null;

  return abschnitt('Sondertilgungen', 'werden im Tilgungsplan im jeweiligen Monat verrechnet', [
    inhalt,
    warnung,
    el('button.btn.btn-sm', {
      type: 'button', style: 'margin-top:12px',
      onclick: () => {
        aendern(() => {
          fin.sondertilgungen = [...(fin.sondertilgungen || []), { id: uid('st'), datum: heuteISO(), betrag: null, notiz: '' }];
        });
        neuZeichnen();
      },
    }, ['+ Sondertilgung']),
  ]);
}

/* ---------- Anschlussfinanzierung ---------- */

const VARIANTEN_TEXT = {
  rate: () => 'Heutige Rate bleibt',
  tilgung: (fin) => `Tilgung ${num(fin.tilgungAnfang || 0, 1)} % bleibt`,
  voll: (fin, v) => `Volltilgung in ${num(v.jahre, 0)} Jahren`,
};

/**
 * Was nach Ablauf der Zinsbindung käme – nur, solange die Bindung noch läuft.
 * Danach gibt es nichts mehr durchzurechnen, und die Karte bleibt weg.
 */
function anschlussKarte(fin, neu) {
  const e = state.daten.einstellungen;
  const heute = heuteISO();
  /* Dieselbe Rangfolge wie im Tilgungsplan: der Zins am Darlehen, sonst die
     Vorgabe des Portfolios. Sonst rechnete die Karte mit einem anderen
     Anschlusszins als der Plan direkt darüber. */
  const vorgabeZins = fin.anschlusszins ?? e.anschlusszins ?? 4.5;
  const basisZins = anschlussAnnahme.zins ?? vorgabeZins;
  const zinsen = [basisZins - 1, basisZins, basisZins + 1].filter((z) => z >= 0);

  const a = anschlussVarianten(fin, finanzierungKennzahlen(fin).plan, {
    zinsen, volltilgungJahre: anschlussAnnahme.jahre || 15, stichtag: heute,
    zinsHeute: anschlussAnnahme.markt ?? basisZins,
    aufschlagMonat: e.forwardAufschlagMonat ?? 0,
  });
  if (!a) return null;

  if (a.getilgt) {
    return abschnitt('Anschlussfinanzierung', `Zinsbindung endet ${datum(a.bindungsEnde)}`, [
      el('div.faint', { text: 'Bis zum Ende der Zinsbindung ist das Darlehen voll getilgt – es gibt nichts anzuschließen.', style: 'font-size:13px' }),
    ]);
  }

  const feld = (label, key, opt) => ansichtsFeld({
    label, ...opt, wert: anschlussAnnahme[key],
    nach: (v) => { anschlussAnnahme[key] = v; neu(); },
  });

  const zeilen = [];
  for (const zins of zinsen) {
    a.varianten.filter((v) => v.zins === zins).forEach((v, i) => {
      const erste = i === 0;
      zeilen.push(el('tr', {}, [
        el('td.num', { text: erste ? num(zins, 2) + ' %' : '', style: erste ? 'font-weight:600' : '' }),
        el('td', { text: VARIANTEN_TEXT[v.art](fin, v) }),
        ...(v.moeglich
          ? [
              el('td.num', { text: eur(v.rate) }),
              el('td.num', { text: `${num(v.laufzeitMonate / 12, 1)} J.` }),
              el('td.num', { text: eur(v.zinsenGesamt, 0) }),
            ]
          : [el('td.faint', { colspan: '3', text: v.grund, style: 'font-size:12px' })]),
      ]));
    });
  }

  const f = a.forward;
  const forwardText = f
    ? `Forward-Darlehen: Wer sich den Zins heute sichert, zahlt bei ${f.monateVorlauf} Monaten Vorlauf `
      + (f.aufschlag > 0
        ? `${num(f.aufschlag, 2)} Prozentpunkte Aufschlag – also ${num(f.forwardZins, 2)} % statt ${num(f.zinsHeute, 2)} %. `
        : 'noch keinen Aufschlag (er beginnt erst ab dem 13. Monat Vorlauf). ')
      + `Liegt der Marktzins bei Bindungsende über ${num(f.forwardZins, 2)} %, hat sich das Forward gelohnt, `
      + 'darunter wäre Abwarten günstiger gewesen. Wie sich der Zins entwickelt, kann die App nicht wissen.'
    : null;

  const ohneTilgung = fin.art === 'endfaellig' || fin.mitTilgungsersatz;

  return el('div.card', {}, [
    el('div.card-head', {}, [
      el('div', {}, [
        el('h2', { text: 'Anschlussfinanzierung' }),
        el('div.sub', {
          text: `Zinsbindung endet ${datum(a.bindungsEnde)} · noch ${a.monateBisBindungsende} Monate`
            + ` · Restschuld dann ${eur(a.restschuld, 0)}`,
        }),
      ]),
    ]),
    el('div.card-body', {}, [
      felderGitter([
        // Nicht „Anschlusszins": So heißt das Feld am Darlehen weiter oben auf der Seite.
        feld('Angenommener Zins', 'zins', {
          suffix: '%', platzhalter: num(vorgabeZins, 2),
          hint: 'Mitte der Rechnung, darum ± 1 Prozentpunkt',
        }),
        feld('Volltilgung nach', 'jahre', { suffix: 'Jahren', nachkomma: 0, hint: 'ab Bindungsende' }),
        feld('Marktzins heute', 'markt', {
          suffix: '%', platzhalter: num(basisZins, 2), hint: 'für den Forward-Vergleich',
        }),
      ]),
      el('div.plan-scroll', { style: 'margin-top:14px' }, [
        el('table.data.kompakt', {}, [
          el('thead', {}, [el('tr', {}, [
            el('th', { style: 'text-align:right', text: 'Zins' }),
            el('th', { text: 'Variante' }),
            el('th', { style: 'text-align:right', text: 'Rate' }),
            el('th', { style: 'text-align:right', text: 'Laufzeit' }),
            el('th', { style: 'text-align:right', text: 'Zinsen gesamt' }),
          ])]),
          el('tbody', {}, zeilen),
        ]),
      ]),
      forwardText ? hinweis(forwardText) : null,
      hinweis('Gerechnet wird die Restschuld zum Bindungsende, mit gleichbleibendem Zins bis zur Volltilgung '
        + 'und ohne Sondertilgungen. Bearbeitungsgebühr und Vorfälligkeitsentschädigung sind nicht enthalten. '
        + (ohneTilgung
          ? '<strong>Dieses Darlehen tilgt nicht:</strong> die Restschuld bleibt bis zum Bindungsende stehen, '
            + 'das angesparte Guthaben ist hier nicht gegengerechnet. '
          : '')
        + 'Eine Entscheidungshilfe, keine Finanzberatung.'),
    ]),
  ]);
}

/* ---------- Tilgungsplan ---------- */

function tilgungsplanKarte(fin, neuZeichnen) {
  const { plan } = finanzierungKennzahlen(fin);

  if (!plan.monate.length) {
    return abschnitt('Tilgungsplan', null, [
      el('div.faint', { text: 'Für den Tilgungsplan werden Darlehensbetrag, Auszahlungsdatum und Sollzins benötigt.', style: 'font-size:13px' }),
    ]);
  }

  const umschalter = el('div.seg.seg-sm', {}, [
    el('button' + (planAnsicht === 'jahre' ? '.aktiv' : ''), {
      type: 'button', text: 'Jahre',
      onclick: () => { planAnsicht = 'jahre'; if (neuZeichnen) neuZeichnen(); },
    }),
    el('button' + (planAnsicht === 'monate' ? '.aktiv' : ''), {
      type: 'button', text: 'Monate',
      onclick: () => { planAnsicht = 'monate'; if (neuZeichnen) neuZeichnen(); },
    }),
  ]);

  const heute = heuteISO();
  const ersatz = plan.mitErsatz;

  /* Monate vor dem Tilgungsstart werden gekennzeichnet – dort steht in der
     Tilgungsspalte eine Null, und das soll erklärt sein statt zu verwundern. */
  const abMonat = (!ersatz && fin.art !== 'endfaellig' && fin.tilgungStart)
    ? String(fin.tilgungStart).slice(0, 7) : null;
  const tilgungsfrei = (m) => abMonat && m.datum.slice(0, 7) < abMonat;
  const freieRaten = abMonat ? plan.monate.filter(tilgungsfrei).length : 0;
  const abrufSpalte = plan.mitAbrufen;
  const teilauszahlung = (m) => abrufSpalte && m.auszahlungsphase;

  const zeilen = planAnsicht === 'jahre'
    ? plan.jahre.map((j) => el('tr' + (j.jahr === Number(heute.slice(0, 4)) ? '.zeile-aktiv' : ''), {}, [
        el('td', { text: String(j.jahr) }),
        abrufSpalte ? el('td.num', { text: j.abruf ? eur(j.abruf, 0) : '–' }) : null,
        el('td.num', { text: num(j.zinssatz, 2) + ' %' }),
        el('td.num', { text: eur(j.rate, 0) }),
        el('td.num', { text: eur(j.zins, 0) }),
        el('td.num', { text: eur(j.tilgung, 0) }),
        el('td.num', { text: j.sondertilgung ? eur(j.sondertilgung, 0) : '–' }),
        ersatz ? el('td.num', { text: eur(j.tilgungsersatz, 0) }) : null,
        ersatz ? el('td.num', { text: eur(j.ersatzGuthaben, 0) }) : null,
        el('td.num', { text: eur(j.restschuldEnde, 0) }),
      ].filter(Boolean)))
    : plan.monate.map((m) => el('tr' + (m.datum.slice(0, 7) === heute.slice(0, 7) ? '.zeile-aktiv' : ''), {}, [
        el('td', { style: 'white-space:nowrap' }, [
          datum(m.datum).slice(3),
          teilauszahlung(m) ? el('span.badge.blau', { text: 'Teilauszahlung', style: 'margin-left:6px' })
            : tilgungsfrei(m) ? el('span.badge.blau', { text: 'tilgungsfrei', style: 'margin-left:6px' }) : null,
        ]),
        abrufSpalte ? el('td.num', { text: m.abruf ? eur(m.abruf, 0) : '–' }) : null,
        el('td.num', { text: num(m.zinssatz, 2) + ' %' }),
        el('td.num', { text: eur(m.rate) }),
        el('td.num', { text: eur(m.zins) }),
        el('td.num', { text: eur(m.tilgung) }),
        el('td.num', { text: m.sondertilgung ? eur(m.sondertilgung, 0) : '–' }),
        ersatz ? el('td.num', { text: eur(m.tilgungsersatz) }) : null,
        ersatz ? el('td.num', { text: eur(m.ersatzGuthaben, 0) }) : null,
        el('td.num', { text: eur(m.restschuldEnde, 0) }),
      ].filter(Boolean)));

  const summeRate = plan.monate.reduce((s, m) => s + m.rate, 0);
  const summeSonder = plan.monate.reduce((s, m) => s + m.sondertilgung, 0);

  return el('div.card', {}, [
    el('div.card-head', {}, [
      el('div', {}, [
        el('h2', { text: 'Tilgungsplan' }),
        el('div.sub', {
          text: `${plan.monate.length} Raten · ${num(plan.laufzeitMonate / 12, 1)} Jahre`
            + (abrufSpalte ? ` · ${plan.monate.filter(teilauszahlung).length} in der Teilauszahlung` : '')
            + (freieRaten ? ` · davon ${freieRaten} tilgungsfrei` : '')
            + (plan.volltilgung ? ` · Volltilgung ${datum(plan.volltilgung)}` : ' · keine Volltilgung im Betrachtungszeitraum'),
        }),
      ]),
      umschalter,
    ]),
    el('div.plan-scroll', {}, [
      el('table.data.kompakt', {}, [
        el('thead', {}, [el('tr', {}, [
          el('th', { text: planAnsicht === 'jahre' ? 'Jahr' : 'Monat' }),
          abrufSpalte ? el('th', { style: 'text-align:right', text: 'Abruf', title: 'wirksam ab diesem Monat' }) : null,
          el('th', { style: 'text-align:right', text: 'Zins %' }),
          el('th', { style: 'text-align:right', text: 'Rate' }),
          el('th', { style: 'text-align:right', text: 'Zinsanteil' }),
          el('th', { style: 'text-align:right', text: 'Tilgung' }),
          el('th', { style: 'text-align:right', text: 'Sondertilgung' }),
          ersatz ? el('th', { style: 'text-align:right', text: 'Tilgungsersatz' }) : null,
          ersatz ? el('th', { style: 'text-align:right', text: 'Guthaben' }) : null,
          el('th', { style: 'text-align:right', text: 'Restschuld' }),
        ].filter(Boolean))]),
        el('tbody', {}, zeilen),
        el('tfoot', {}, [el('tr', {}, [
          el('td', { text: 'Summe', style: 'font-weight:600' }),
          abrufSpalte ? el('td.num', { text: eur(plan.monate.reduce((x, m) => x + m.abruf, 0), 0), style: 'font-weight:600' }) : null,
          el('td', {}),
          el('td.num', { text: eur(summeRate, 0), style: 'font-weight:600' }),
          el('td.num', { text: eur(plan.zinsenGesamt, 0), style: 'font-weight:600' }),
          el('td.num', { text: eur(summeRate - plan.zinsenGesamt - plan.ersatzEingezahltGesamt, 0), style: 'font-weight:600' }),
          el('td.num', { text: summeSonder ? eur(summeSonder, 0) : '–', style: 'font-weight:600' }),
          ersatz ? el('td.num', { text: eur(plan.ersatzEingezahltGesamt, 0), style: 'font-weight:600' }) : null,
          ersatz ? el('td.num', { text: eur(plan.ersatzGuthabenEnde, 0), style: 'font-weight:600' }) : null,
          el('td.num', { text: eur(plan.monate.at(-1).restschuldEnde, 0) }),
        ].filter(Boolean))]),
      ]),
    ]),
  ]);
}

/* ---------- Löschen ---------- */

async function loeschen(fin) {
  const ok = await bestaetigen(
    `Darlehen „${fin.bank || 'ohne Bank'}" löschen?`,
    'Das Darlehen inklusive Sondertilgungen wird entfernt. Im Ordner „backups" liegt der Stand von heute.',
    { okText: 'Endgültig löschen', gefahr: true }
  );
  if (!ok) return;
  const dokIds = new Set(await dokumenteEntfernenFuer('finanzierung', fin.id));
  aendern((d) => {
    d.finanzierungen = d.finanzierungen.filter((x) => x.id !== fin.id);
    d.dokumente = d.dokumente.filter((x) => !dokIds.has(x.id));
    d.protokoll = d.protokoll.filter((p) => p.bezugId !== fin.id);
  });
  toast('Darlehen gelöscht', 'ok');
  location.hash = '#/finanzierungen';
}
