// Mesures Netatmo lues dans Homey, pour l'écran TRMNL (D-020, Greg, 23.12.2026).
// Copie de référence du code de la carte HomeyScript « Run code and return Text-tag » du flow
// avancé « Température moyenne maison → TRMNL ». La carte fait foi ; garder les deux identiques.
// Le flow envoie le texte rendu dans le champ `n` du plugin TRMNL « Maison » (564658).
// Noms des champs repris de Netatmo (dashboard_data ; battery_percent et reachable viennent du
// module chez Netatmo ; src, muet_h et int.reachable sont nouveaux) : le markup les lit tels quels.
// Seule une station du salon illisible fait échouer la carte : alors rien n'est envoyé, ni `n` ni
// t_maison, date et heure, et l'écran garde le dernier envoi. Une erreur de l'historique (Insights)
// ne bloque rien : min/max et flèche manquent pour cet envoi.
// Journal de comparaison (transition D-020, à retirer avec « Netatmo Data 2 ») : chaque envoi est
// gardé 6 jours dans la variable HomeyScript « d020_journal » (global.get/set).

const STATION = '211ceb3e-96da-454c-a5c2-5235617c029c'; // salon (Smart Home Weather Station)
const EXTERIEUR = '8fb99906-a4be-493c-9d09-1564c14455c1'; // module extérieur
const MUET_H = 3;        // extérieur figé (température ET humidité) alors que le salon bouge
const TENDANCE_H = 3;    // flèche de pression : écart avec la valeur d'il y a 3 h…
const TENDANCE_HPA = 2;  // …à partir de ±2 hPa (relecture WINGFOIL, 23.12.2026)

const s = await Homey.devices.getDevice({ id: STATION });
let o = null;
try { o = await Homey.devices.getDevice({ id: EXTERIEUR }); } catch (e) { /* extérieur illisible : « HORS LIGNE » */ }
const cs = s.capabilitiesObj || {};
const co = (o && o.capabilitiesObj) || {};
const val = (c, k) => (c[k] && typeof c[k].value === 'number' ? c[k].value : null);
// Homey ne date une valeur que quand elle change (lastUpdated).
const quand = (c, k) => (c[k] && c[k].lastUpdated ? Date.parse(c[k].lastUpdated) : 0);
const maintenant = Date.now();

// Âge de la mesure : dernier changement au salon (bruit et CO2 bougent presque à chaque relevé).
const tSalon = Math.max(...['measure_temperature', 'measure_humidity', 'measure_co2', 'measure_noise', 'measure_pressure'].map((k) => quand(cs, k)));
const tExt = Math.max(quand(co, 'measure_temperature'), quand(co, 'measure_humidity'));
if (!tSalon) throw new Error('station du salon sans aucune date de mesure');

// Historique Homey ; en cas d'erreur ou de forme inattendue, une série vide (jamais d'exception).
async function serie(dev, cap, resolution) {
  try {
    const r = await Homey.insights.getLogEntries({ id: `homey:device:${dev}:${cap}`, resolution });
    const v = Array.isArray(r) ? r : (r && Array.isArray(r.values) ? r.values : []);
    return v.filter((e) => e && typeof e.v === 'number' && typeof e.t === 'string');
  } catch (e) {
    return [];
  }
}

// Min/max du jour : historique Homey « today », qui part de minuit heure de Zurich (vérifié le
// 23.12.2026 : premier point à 23h00 UTC), plus la valeur actuelle. Pas d'historique : actuelle seule.
async function minMax(dev, cap, actuelle) {
  const v = (await serie(dev, cap, 'today')).map((e) => e.v);
  if (actuelle !== null) v.push(actuelle);
  if (!v.length) return [null, null];
  return [Math.round(Math.min(...v) * 10) / 10, Math.round(Math.max(...v) * 10) / 10];
}

// Tendance : pression actuelle contre la moyenne Homey la plus proche d'il y a TENDANCE_H heures.
async function tendance(actuelle) {
  if (actuelle === null) return null;
  const v = await serie(STATION, 'measure_pressure', 'last24Hours');
  const cible = maintenant - TENDANCE_H * 3600e3;
  let avant = null, ecart = Infinity;
  for (const e of v) {
    const d = Math.abs(Date.parse(e.t) - cible);
    if (d < ecart) { ecart = d; avant = e.v; }
  }
  if (avant === null || ecart > 30 * 60e3) return null; // pas d'historique autour d'il y a 3 h
  const delta = actuelle - avant;
  return delta >= TENDANCE_HPA ? 'up' : delta <= -TENDANCE_HPA ? 'down' : 'stable';
}

const tIn = val(cs, 'measure_temperature');
const tOut = val(co, 'measure_temperature');
const [inMin, inMax] = await minMax(STATION, 'measure_temperature', tIn);
const [outMin, outMax] = await minMax(EXTERIEUR, 'measure_temperature', tOut);
const pression = val(cs, 'measure_pressure');

const ext = {
  Temperature: tOut,
  Humidity: val(co, 'measure_humidity'),
  min_temp: outMin,
  max_temp: outMax,
  time_utc: Math.floor(tSalon / 1000), // l'extérieur suit l'âge du salon (même liaison Netatmo)
  battery_percent: val(co, 'measure_battery'),
  // Module hors ligne seulement si le salon, lui, répond : sinon c'est la liaison Netatmo
  // (jeton, panne), et l'âge du salon fait déjà monter « PÉRIMÉ » des deux côtés.
  reachable: !(o === null || o.available === false) || s.available === false,
  muet_h: null,
};
if (ext.reachable && tExt && tSalon - tExt >= MUET_H * 3600e3) {
  ext.muet_h = Math.floor((maintenant - tExt) / 3600e3);
}

const n = {
  src: 'homey',
  int: {
    Temperature: tIn,
    Humidity: val(cs, 'measure_humidity'),
    CO2: val(cs, 'measure_co2'),
    Pressure: pression,
    min_temp: inMin,
    max_temp: inMax,
    pressure_trend: await tendance(pression),
    time_utc: Math.floor(tSalon / 1000),
    reachable: s.available !== false,
  },
  ext,
};

try {
  const journal = (global.get('d020_journal') || []).filter((e) => e && e.t > maintenant / 1000 - 6 * 86400);
  journal.push({ t: Math.floor(maintenant / 1000), int: n.int, ext: n.ext });
  global.set('d020_journal', journal);
} catch (e) { /* le journal ne doit jamais bloquer l'envoi */ }

return JSON.stringify(n);
