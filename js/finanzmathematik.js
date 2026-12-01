/* Tilgungsrechnung – reine Funktionen, keine Oberfläche.

   Konvention: Die erste Rate wird im Monat NACH der Auszahlung fällig,
   Zinsen werden monatlich auf die Restschuld zu Monatsbeginn berechnet
   (nachschüssige Annuität, monatliche Verrechnung).

   Nach Ablauf der Zinsbindung läuft die bisherige Rate weiter, sofern sie
   noch mindestens MINDEST_TILGUNG der Restschuld tilgt. Sonst wird sie auf
   Zins + Mindesttilgung angehoben.

   Ist ein Tilgungsstart hinterlegt, fließen bis dahin nur Zinsen; im Monat
   des Tilgungsstarts wird die Rate als Annuität auf die dann offene
   Restschuld neu bestimmt.
*/

const MAX_MONATE = 12 * 60;   // Notbremse: 60 Jahre

/**
 * Mindesttilgung nach Ablauf der Zinsbindung, in Prozent der Restschuld.
 * Ohne sie käme die Tilgung bei einem kräftigen Zinssprung fast zum
 * Erliegen – eine Bank würde das nicht mittragen.
 */
export const MINDEST_TILGUNG = 1;

const monatsSchluessel = (jahr, monat) => `${jahr}-${String(monat).padStart(2, '0')}`;

/** Addiert Monate auf ein Jahr/Monat-Paar. */
function plusMonat(jahr, monat) {
  return monat === 12 ? [jahr + 1, 1] : [jahr, monat + 1];
}

/**
 * Anfängliche Monatsrate einer Annuität: Betrag × (Zins + Tilgung) / 12.
 */
export function annuitaet(betrag, sollzins, tilgung) {
  return (betrag || 0) * ((sollzins || 0) + (tilgung || 0)) / 100 / 12;
}

/**
 * Auszahlungen eines Darlehens, nach Datum sortiert: [{datum, betrag, rest}].
 *
 * Ohne Abrufe: eine Auszahlung des vollen Betrags am Auszahlungsdatum.
 * Mit Abrufen: die Abrufe in zeitlicher Folge, zusammen höchstens bis zum
 * Darlehensbetrag (was darüber hinausgeht, zählt nicht). Decken sie den
 * Betrag nicht, gilt der Rest als am Auszahlungsdatum abgerufen – frühestens
 * am Tag des letzten Abrufs (`rest: true`). Ohne Auszahlungsdatum bleibt
 * der Rest offen.
 */
export function auszahlungen(fin) {
  const betrag = fin?.betrag || 0;
  if (!betrag) return [];
  const abrufe = (fin.abrufe || [])
    .filter((a) => a?.datum && a.betrag > 0)
    .sort((a, b) => (a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : 0));
  if (!abrufe.length) return fin.auszahlung ? [{ datum: fin.auszahlung, betrag, rest: false }] : [];
  const raus = [];
  let summe = 0;
  for (const a of abrufe) {
    const b = Math.min(a.betrag, betrag - summe);
    if (b <= 0.005) break;
    raus.push({ datum: a.datum, betrag: b, rest: false });
    summe += b;
  }
  const offen = betrag - summe;
  if (offen > 0.005 && fin.auszahlung) {
    const letzter = raus.at(-1).datum;
    raus.push({ datum: fin.auszahlung > letzter ? fin.auszahlung : letzter, betrag: offen, rest: true });
  }
  return raus;
}

/** Summe der Abrufe, wie erfasst (ohne angenommenen Rest, ohne Kappung). */
export function abrufSumme(fin) {
  return (fin?.abrufe || []).reduce((s, a) => s + (a?.datum && a.betrag > 0 ? a.betrag : 0), 0);
}

/**
 * Noch nicht ausgezahlter Betrag zu einem Stichtag: Darlehensbetrag minus
 * alles, was bis einschließlich Stichtag ausgezahlt ist. Ohne Abrufe: bis
 * zum Auszahlungstag der volle Betrag, danach nichts mehr.
 */
export function nochNichtAusgezahlt(fin, stichtag) {
  const liste = auszahlungen(fin);
  if (!liste.length) return 0;
  const raus = liste.reduce((s, a) => s + (a.datum <= stichtag ? a.betrag : 0), 0);
  return Math.max(0, (fin.betrag || 0) - raus);
}

/** Tag der letzten Auszahlung (Vollauszahlung), null ohne Auszahlungen. */
export function vollauszahlung(fin) {
  return auszahlungen(fin).at(-1)?.datum || null;
}

/**
 * Bereitstellungszinsen je Monat ('JJJJ-MM' → Betrag).
 *
 * Ab `bereitstellungAb` bis zum Tag vor der letzten Auszahlung auf den noch
 * nicht ausgezahlten Betrag, mit dem Satz in % **pro Monat** (üblich 0,25 %).
 * Mit Abrufen sinkt die Bemessung ab dem Tag jedes Abrufs. Ein angebrochener
 * Monat zählt tagesgenau anteilig. Fällig im jeweiligen Monat – die Bank
 * belastet sie meist monatlich oder mit der Auszahlung. Steuerlich
 * Finanzierungskosten wie Schuldzinsen, im Jahr der Zahlung.
 */
export function bereitstellungszinsen(fin) {
  const raus = new Map();
  const satz = fin?.bereitstellungszinsMonat;
  const ab = fin?.bereitstellungAb;
  const liste = auszahlungen(fin);
  const bis = liste.at(-1)?.datum;
  if (!satz || !ab || !bis || !fin.betrag || ab >= bis) return raus;
  const tag = (iso) => { const [j, m, t] = iso.split('-').map(Number); return Date.UTC(j, m - 1, t); };
  const TAG = 86400000;
  const wechsel = liste.map((a) => tag(a.datum));   // ab diesen Tagen sinkt der offene Betrag
  let von = tag(ab);
  const ende = tag(bis);                       // Tag der letzten Auszahlung kostet nichts mehr
  while (von < ende) {
    const d = new Date(von);
    const j = d.getUTCFullYear(), m = d.getUTCMonth();
    const monatsende = Date.UTC(j, m + 1, 1);
    const tageImMonat = (monatsende - Date.UTC(j, m, 1)) / TAG;
    const naechster = wechsel.find((w) => w > von) ?? ende;
    const bisHier = Math.min(monatsende, ende, naechster);
    const tage = (bisHier - von) / TAG;
    const betrag = nochNichtAusgezahlt(fin, new Date(von).toISOString().slice(0, 10)) * satz / 100 * tage / tageImMonat;
    const periode = `${j}-${String(m + 1).padStart(2, '0')}`;
    raus.set(periode, Math.round(((raus.get(periode) || 0) + betrag) * 100) / 100);
    von = bisHier;
  }
  return raus;
}

/**
 * Vollständiger Tilgungsplan.
 *
 * @param fin            Finanzierungsobjekt aus dem Store
 * @param anschlusszins  Portfolio-Vorgabe in %, greift nach Ablauf der Zinsbindung,
 *                       sofern am Darlehen kein eigener Wert hinterlegt ist
 */
export function tilgungsplan(fin, anschlusszins = null) {
  const betrag = fin?.betrag || 0;
  /* Auszahlungen: ohne Abrufe eine einzige am Auszahlungsdatum. Ein Abruf
     trägt Zinsen ab dem Folgemonat – wie bisher die eine Auszahlung, deren
     erste Rate im Folgemonat fällig ist. Bis zur letzten Auszahlung werden
     nur Zinsen auf den abgerufenen Betrag gezahlt; danach beginnt die
     Annuität auf den vollen Betrag. */
  const liste = auszahlungen(fin);
  const start = liste[0]?.datum;
  const leer = {
    monate: [], jahre: [], rateStart: 0, zinsenGesamt: 0, laufzeitMonate: 0, volltilgung: null,
    bereitstellung: new Map(), bereitstellungJahre: new Map(), mitAbrufen: false,
  };
  if (!betrag || !start) return leer;
  const mitAbrufen = (fin.abrufe || []).some((a) => a?.datum && a.betrag > 0);
  const vollMonat = liste.at(-1).datum.slice(0, 7);
  let naechsterAbruf = 0;

  const zinsProzent = fin.sollzins || 0;
  const anschlussProzent = fin.anschlusszins ?? anschlusszins ?? zinsProzent;
  const tilgProzent = fin.tilgungAnfang || 0;
  const endfaellig = fin.art === 'endfaellig';

  /* Tilgungsersatz: als Option an jedem Darlehen. Es wird nicht getilgt,
     stattdessen fließt ein fester Prozentsatz des Darlehensbetrags auf ein
     verzinstes Konto. Die Restschuld bleibt konstant, die Zinslast ebenfalls.
     (`art === 'tilgungsersatz'` stammt aus einer Zwischenfassung.) */
  const mitErsatz = !!fin.mitTilgungsersatz || fin.art === 'tilgungsersatz';
  const ohneTilgung = endfaellig || mitErsatz;
  const ersatzRate = mitErsatz ? betrag * (fin.tilgungsersatzProzent || 0) / 100 / 12 : 0;
  const ersatzZinsMonat = (fin.tilgungsersatzZins || 0) / 100 / 12;
  let ersatzGuthaben = 0;
  let ersatzEingezahlt = 0;
  /* Tilgungsstart: bis dahin werden nur die Zinsen gezahlt. Das entlastet den
     Cashflow der Anlaufmonate spuerbar – die Rate ist in dieser Zeit um den
     Tilgungsanteil kleiner. Verglichen wird auf Monatsebene, ein Datum
     mitten im Monat heisst also „ab diesem Monat wird getilgt".
     Leer = es wird von der ersten Rate an getilgt. */
  const tilgungAbMonat = fin.tilgungStart ? String(fin.tilgungStart).slice(0, 7) : null;

  // Sondertilgungen nach Monat bündeln
  const sonder = new Map();
  for (const s of fin.sondertilgungen || []) {
    if (!s.datum || !s.betrag) continue;
    const key = s.datum.slice(0, 7);
    sonder.set(key, (sonder.get(key) || 0) + s.betrag);
  }

  let [jahr, monat] = start.split('-').map(Number);
  let rest = 0;
  let ausgezahlt = 0;
  let rate = ohneTilgung ? 0 : annuitaet(betrag, zinsProzent, tilgProzent);
  let zinssatzAktuell = zinsProzent;
  let umgestellt = false;
  let warTilgungsfrei = false;

  const monate = [];
  let zinsenGesamt = 0;

  for (let i = 0; i < MAX_MONATE && (rest > 0.005 || naechsterAbruf < liste.length); i++) {
    [jahr, monat] = plusMonat(jahr, monat);
    const key = monatsSchluessel(jahr, monat);
    const stichtag = `${key}-01`;

    // Abrufe der Vormonate erhöhen die Schuld zu Beginn dieses Monats
    let abruf = 0;
    while (naechsterAbruf < liste.length && liste[naechsterAbruf].datum.slice(0, 7) < key) {
      abruf += liste[naechsterAbruf].betrag;
      naechsterAbruf++;
    }
    rest += abruf;
    ausgezahlt += abruf;
    // Bis zur letzten Auszahlung nur Zinsen (Teilauszahlungsphase)
    const auszahlungsphase = key <= vollMonat;

    // Zinsbindung abgelaufen -> Anschlusszins
    const inBindung = !fin.zinsbindungBis || stichtag <= fin.zinsbindungBis;

    // Endfällige Darlehen und Tilgungsersatz laufen bis zum Bindungsende.
    if (ohneTilgung && (fin.zinsbindungBis ? !inBindung : i >= 12 * 30)) break;

    if (!inBindung && !umgestellt) {
      zinssatzAktuell = anschlussProzent;
      umgestellt = true;
      // Die Rate bleibt bestehen, solange sie noch mindestens die
      // Mindesttilgung trägt; andernfalls wird sie auf
      // Zins + Mindesttilgung der Restschuld angehoben.
      if (!ohneTilgung) {
        const mindestRate = rest * (zinssatzAktuell + MINDEST_TILGUNG) / 100 / 12;
        if (rate < mindestRate) rate = mindestRate;
      }
    }

    const zins = rest * zinssatzAktuell / 100 / 12;
    zinsenGesamt += zins;

    const tilgungsfrei = ohneTilgung || auszahlungsphase || (tilgungAbMonat && key < tilgungAbMonat);
    if (tilgungsfrei) {
      warTilgungsfrei = true;
    } else if (warTilgungsfrei) {
      /* Uebergang in die Tilgung: die Rate wird neu bestimmt – Annuitaet auf
         die dann noch offene Restschuld, mit dem dann geltenden Zinssatz.
         Ab hier steigt die Rate also um den Tilgungsanteil. */
      rate = annuitaet(rest, zinssatzAktuell, tilgProzent);
      warTilgungsfrei = false;
    }

    /* Ansparkonto: erst verzinsen, dann die Rate gutschreiben */
    const ersatzErtrag = ersatzGuthaben * ersatzZinsMonat;
    ersatzGuthaben += ersatzErtrag + ersatzRate;
    ersatzEingezahlt += ersatzRate;

    let tilgung = tilgungsfrei ? 0 : Math.max(0, rate - zins);
    if (tilgung > rest) tilgung = rest;

    const restNachRate = rest - tilgung;
    let sondertilgung = Math.min(sonder.get(key) || 0, restNachRate);
    const restEnde = restNachRate - sondertilgung;

    monate.push({
      key, datum: stichtag, jahr,
      abruf, ausgezahlt, auszahlungsphase,
      restschuldAnfang: rest,
      rate: (tilgungsfrei ? zins : Math.min(rate, zins + tilgung)) + ersatzRate,
      zins, tilgung, sondertilgung,
      tilgungsersatz: ersatzRate,
      ersatzErtrag,
      ersatzGuthaben,
      ersatzEingezahlt,
      restschuldEnde: restEnde,
      zinssatz: zinssatzAktuell,
      inBindung,
    });

    rest = restEnde;
  }

  // Jahresweise verdichten
  const jahreMap = new Map();
  for (const m of monate) {
    if (!jahreMap.has(m.jahr)) {
      jahreMap.set(m.jahr, {
        jahr: m.jahr, rate: 0, zins: 0, tilgung: 0, sondertilgung: 0,
        tilgungsersatz: 0, ersatzErtrag: 0, abruf: 0,
        restschuldAnfang: m.restschuldAnfang, restschuldEnde: m.restschuldEnde,
        ersatzGuthaben: m.ersatzGuthaben, ersatzEingezahlt: m.ersatzEingezahlt,
        zinssatz: m.zinssatz,
      });
    }
    const j = jahreMap.get(m.jahr);
    j.rate += m.rate; j.zins += m.zins; j.tilgung += m.tilgung; j.sondertilgung += m.sondertilgung;
    j.abruf += m.abruf;
    j.tilgungsersatz += m.tilgungsersatz; j.ersatzErtrag += m.ersatzErtrag;
    j.restschuldEnde = m.restschuldEnde;
    j.ersatzGuthaben = m.ersatzGuthaben;
    j.ersatzEingezahlt = m.ersatzEingezahlt;
    j.zinssatz = m.zinssatz;
  }

  const letzter = monate.at(-1);
  const bereitstellung = bereitstellungszinsen(fin);
  const bereitstellungJahre = new Map();
  for (const [periode, b] of bereitstellung) {
    const j = Number(periode.slice(0, 4));
    bereitstellungJahre.set(j, (bereitstellungJahre.get(j) || 0) + b);
  }
  return {
    bereitstellung,
    bereitstellungJahre,
    mitAbrufen,
    monate,
    jahre: [...jahreMap.values()],
    rateStart: monate[0]?.rate || 0,
    zinsenGesamt,
    laufzeitMonate: monate.length,
    volltilgung: letzter && letzter.restschuldEnde <= 0.005 ? letzter.datum : null,
    mitErsatz,
    ersatzEingezahltGesamt: letzter?.ersatzEingezahlt || 0,
    ersatzGuthabenEnde: letzter?.ersatzGuthaben || 0,
  };
}

/** Angespartes Guthaben der Tilgungsersatzleistung zu einem Stichtag. */
export function ersatzGuthabenZu(plan, stichtag) {
  let wert = 0;
  for (const m of plan.monate) {
    if (m.datum > stichtag) break;
    wert = m.ersatzGuthaben;
  }
  return wert;
}

/** Bis zum Stichtag eingezahlte Tilgungsersatzleistungen, ohne Verzinsung. */
export function ersatzEingezahltBis(plan, stichtag) {
  let wert = 0;
  for (const m of plan.monate) {
    if (m.datum > stichtag) break;
    wert = m.ersatzEingezahlt;
  }
  return wert;
}

/** Restschuld zu einem Stichtag (YYYY-MM-DD). */
export function restschuldZu(plan, stichtag, betrag = 0) {
  if (!plan.monate.length) return betrag;
  if (stichtag < plan.monate[0].datum) return plan.monate[0].restschuldAnfang;
  let rest = plan.monate[0].restschuldAnfang;
  for (const m of plan.monate) {
    if (m.datum > stichtag) break;
    rest = m.restschuldEnde;
  }
  return rest;
}

/**
 * Im Plan ausgezahlter Betrag zu einem Stichtag (Abrufe zählen ab dem
 * Folgemonat, wie in der Restschuld). Vor der ersten Rate: der Stand der
 * ersten Rate – so bleibt „getilgt" dort 0.
 */
export function ausgezahltZu(plan, stichtag, betrag = 0) {
  if (!plan.monate.length) return betrag;
  let wert = plan.monate[0].ausgezahlt ?? betrag;
  for (const m of plan.monate) {
    if (m.datum > stichtag) break;
    wert = m.ausgezahlt ?? betrag;
  }
  return wert;
}

/** Summe der Zinsen bis zu einem Stichtag. */
export function zinsenBis(plan, stichtag) {
  let summe = 0;
  for (const m of plan.monate) {
    if (m.datum > stichtag) break;
    summe += m.zins;
  }
  return summe;
}

/**
 * Kennzahlen eines Darlehens zum Stichtag.
 *
 * Der Tilgungsplan wird übergeben statt hier gerechnet – so kann der Aufrufer
 * den Zwischenspeicher des Stores nutzen, statt den Plan je Ansicht mehrfach
 * neu aufzubauen (bis zu 720 Monatszeilen je Darlehen).
 */
export function darlehenKennzahlen(fin, stichtag, plan) {
  const restschuld = restschuldZu(plan, stichtag, fin.betrag || 0);
  const laufend = plan.monate.find((m) => m.datum > stichtag) || plan.monate.at(-1) || null;

  return {
    plan,
    rateAktuell: laufend ? laufend.rate : 0,
    rateStart: plan.rateStart,
    restschuld,
    getilgt: Math.max(0, ausgezahltZu(plan, stichtag, fin.betrag || 0) - restschuld),
    zinsenGezahlt: zinsenBis(plan, stichtag),
    zinsenGesamt: plan.zinsenGesamt,
    restschuldZinsbindung: fin.zinsbindungBis ? restschuldZu(plan, fin.zinsbindungBis, fin.betrag || 0) : null,
    volltilgung: plan.volltilgung,
    laufzeitJahre: plan.laufzeitMonate / 12,
  };
}

/* ---------- Anschlussfinanzierung ---------- */

/** Volle Monate von einem Datum bis zu einem späteren (YYYY-MM-DD), nie negativ. */
function monateZwischen(von, bis) {
  const [j1, m1, t1] = von.split('-').map(Number);
  const [j2, m2, t2] = bis.split('-').map(Number);
  const m = (j2 - j1) * 12 + (m2 - m1) + (t2 > t1 ? 1 : 0);
  return Math.max(0, m);
}

/**
 * Anfänglicher Tilgungssatz in %, bei dem eine Annuität genau `rate` im Monat
 * kostet – die Umkehrung von annuitaet().
 */
function tilgungFuerRate(betrag, zins, rate) {
  return rate * 12 / betrag * 100 - zins;
}

/** Monatsrate, die `betrag` bei `zins` % in `monate` Monaten genau auf null bringt. */
function rateFuerLaufzeit(betrag, zins, monate) {
  const r = zins / 100 / 12;
  if (!r) return betrag / monate;
  return betrag * r / (1 - Math.pow(1 + r, -monate));
}

/**
 * Wie es nach Ablauf der Zinsbindung weitergehen könnte.
 *
 * Gerechnet wird die Restschuld, die zum Bindungsende noch offen ist – jede
 * Variante ist eine **neue Finanzierung über genau diesen Betrag**, ab dem
 * Bindungsende, und läuft durch tilgungsplan(). Eine zweite Tilgungsformel
 * neben der bestehenden gäbe zwei Wahrheiten über dieselbe Rate.
 *
 * Je angenommenem Zins drei Gestalten:
 *   rate     – die heutige Rate bleibt, die Laufzeit gibt nach
 *   tilgung  – der anfängliche Tilgungssatz bleibt, die Rate gibt nach
 *   voll     – ein Zieljahr ist fest, die Rate richtet sich danach
 *
 * Der Zins bleibt je Variante bis zur Volltilgung gleich. Das ist keine
 * Prognose, sondern die Frage „was wäre, wenn", die man vor dem Gespräch
 * mit der Bank beantwortet haben möchte.
 *
 * @param fin       Finanzierungsobjekt
 * @param plan      sein Tilgungsplan (wird übergeben, nicht neu gerechnet)
 * @param opt.zinsen            angenommene Anschlusszinsen in %
 * @param opt.volltilgungJahre  Zieldauer ab Bindungsende für die Variante „voll"
 * @param opt.stichtag          heute (YYYY-MM-DD) – das Modul kennt keine Uhr
 * @param opt.zinsHeute         aktueller Marktzins für neue Darlehen, für den
 *                              Forward-Vergleich; leer = kein Vergleich
 * @param opt.aufschlagMonat    Forward-Aufschlag in Prozentpunkten je Monat
 *                              Vorlauf ab dem 13. Monat
 * @returns null, wenn es nichts zu rechnen gibt (keine Zinsbindung, schon
 *          abgelaufen, kein Betrag)
 */
export function anschlussVarianten(fin, plan, opt = {}) {
  const { zinsen = [], volltilgungJahre = 20, stichtag, zinsHeute = null, aufschlagMonat = 0 } = opt;
  const ende = fin?.zinsbindungBis;
  if (!ende || !fin.betrag || !plan?.monate?.length || !stichtag) return null;
  if (ende <= stichtag) return null;

  const restschuld = restschuldZu(plan, ende, fin.betrag);
  const monateBis = monateZwischen(stichtag, ende);
  const basis = { restschuld, bindungsEnde: ende, monateBisBindungsende: monateBis, varianten: [], forward: null };
  if (restschuld <= 0.005) return { ...basis, getilgt: true };

  /* Heutige Rate: die im letzten Monat der Bindung. Der Anteil fürs
     Ansparkonto gehört nicht dazu – er tilgt die Schuld ja nicht. */
  const imBindungsende = plan.monate.filter((m) => m.datum <= ende).at(-1) || plan.monate[0];
  const rateHeute = imBindungsende.rate - (imBindungsende.tilgungsersatz || 0);

  const bauen = (zins, tilgungSatz) => {
    const synth = {
      betrag: restschuld, auszahlung: ende, sollzins: zins, tilgungAnfang: tilgungSatz,
      art: 'annuitaet', sondertilgungen: [], zinsbindungBis: null,
    };
    const p = tilgungsplan(synth);
    return {
      zins, tilgungAnfang: tilgungSatz,
      rate: p.rateStart, laufzeitMonate: p.laufzeitMonate,
      zinsenGesamt: p.zinsenGesamt, volltilgung: p.volltilgung,
    };
  };

  for (const zins of zinsen) {
    const tilgRate = tilgungFuerRate(restschuld, zins, rateHeute);
    basis.varianten.push(tilgRate > 0.005
      ? { art: 'rate', moeglich: true, ...bauen(zins, tilgRate) }
      : { art: 'rate', moeglich: false, zins, grund: 'Die heutige Rate deckt bei diesem Zins nur die Zinsen.' });

    basis.varianten.push({ art: 'tilgung', moeglich: true, ...bauen(zins, fin.tilgungAnfang || 0) });

    const n = Math.round(volltilgungJahre * 12);
    if (n > 0) {
      const r = rateFuerLaufzeit(restschuld, zins, n);
      basis.varianten.push({ art: 'voll', moeglich: true, jahre: volltilgungJahre, ...bauen(zins, tilgungFuerRate(restschuld, zins, r)) });
    }
  }

  /* Forward-Darlehen: Wer sich den Zins heute für später sichert, zahlt
     einen Aufschlag je Monat Vorlauf, meist ab dem 13. Monat. Welches
     Zinsniveau dann herrscht, weiß niemand – deshalb wird keine Empfehlung
     abgegeben, sondern die Schwelle genannt: Liegt der Marktzins bei
     Bindungsende über dem Forward-Zins, hat sich das Forward gelohnt. */
  if (zinsHeute != null && aufschlagMonat > 0) {
    const aufschlag = aufschlagMonat * Math.max(0, monateBis - 12);
    basis.forward = { zinsHeute, aufschlag, forwardZins: zinsHeute + aufschlag, monateVorlauf: monateBis };
  }
  return basis;
}

/**
 * Prüft, ob die Sondertilgungen eines Jahres das vereinbarte Recht überschreiten.
 * Liefert die betroffenen Jahre.
 */
export function sondertilgungPruefen(fin) {
  const max = (fin.sondertilgungMaxProzent || 0) / 100 * (fin.betrag || 0);
  if (!max) return [];
  const proJahr = new Map();
  for (const s of fin.sondertilgungen || []) {
    if (!s.datum || !s.betrag) continue;
    const jahr = s.datum.slice(0, 4);
    proJahr.set(jahr, (proJahr.get(jahr) || 0) + s.betrag);
  }
  return [...proJahr.entries()]
    .filter(([, betrag]) => betrag > max + 0.01)
    .map(([jahr, betrag]) => ({ jahr, betrag, max }));
}
