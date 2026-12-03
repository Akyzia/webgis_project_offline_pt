// Conversão entre coordenadas geográficas (lat/long) e UTM.
// Elipsoide GRS 80 (SIRGAS 2000). Na prática coincide com o WGS 84 (diferença abaixo de 1 mm na projeção).
// Usa as séries de Krüger (6ª ordem), precisas mesmo quando o fuso é forçado fora da faixa padrão.
const UTM = (() => {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const k0 = 0.9996;
  const e = Math.sqrt(f * (2 - f));
  const n = f / (2 - f);
  const n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n;
  const A = (a / (1 + n)) * (1 + n2 / 4 + n4 / 64 + n6 / 256);
  const alpha = [
    n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180 - (127 * n5) / 288 + (7891 * n6) / 37800,
    (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440 + (281 * n5) / 630 - (1983433 * n6) / 1935360,
    (61 * n3) / 240 - (103 * n4) / 140 + (15061 * n5) / 26880 + (167603 * n6) / 181440,
    (49561 * n4) / 161280 - (179 * n5) / 168 + (6601661 * n6) / 7257600,
    (34729 * n5) / 80640 - (3418889 * n6) / 1995840,
    (212378941 * n6) / 319334400,
  ];
  const beta = [
    n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360 - (81 * n5) / 512 + (96199 * n6) / 604800,
    n2 / 48 + n3 / 15 - (437 * n4) / 1440 + (46 * n5) / 105 - (1118711 * n6) / 3870720,
    (17 * n3) / 480 - (37 * n4) / 840 - (209 * n5) / 4480 + (5569 * n6) / 90720,
    (4397 * n4) / 161280 - (11 * n5) / 504 - (830251 * n6) / 7257600,
    (4583 * n5) / 161280 - (108847 * n6) / 3991680,
    (20648693 * n6) / 638668800,
  ];
  const rad = Math.PI / 180;

  // Fuso padrão, com as exceções da Noruega e de Svalbard
  function zoneOf(lat, lon) {
    let z = Math.floor((lon + 180) / 6) + 1;
    if (z > 60) z = 60;
    if (z < 1) z = 1;
    if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) z = 32;
    if (lat >= 72 && lat < 84) {
      if (lon >= 0 && lon < 9) z = 31;
      else if (lon >= 9 && lon < 21) z = 33;
      else if (lon >= 21 && lon < 33) z = 35;
      else if (lon >= 33 && lon < 42) z = 37;
    }
    return z;
  }
  const band = (lat) => (lat < -80 || lat > 84 ? '' : 'CDEFGHJKLMNPQRSTUVWXX'[Math.floor((lat + 80) / 8)]);
  const centralMeridian = (zone) => (zone - 1) * 6 - 180 + 3;

  // Código EPSG do SIRGAS 2000 / UTM, quando existe
  function epsg(zone, south) {
    if (south && zone >= 17 && zone <= 25) return 31960 + zone;
    if (!south && zone >= 17 && zone <= 23) return 31954 + zone;
    return null;
  }

  // lat/lon em graus decimais -> { zone, south, band, easting, northing, mc, epsg }
  function toUTM(lat, lon, forcedZone) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('Coordenada inválida.');
    if (lat < -80 || lat > 84) throw new Error('A projeção UTM só vale entre 80° S e 84° N.');
    const zone = forcedZone || zoneOf(lat, lon);
    const lam = (lon - centralMeridian(zone)) * rad;
    const phi = lat * rad;
    const cosL = Math.cos(lam), sinL = Math.sin(lam);
    const tau = Math.tan(phi);
    const sigma = Math.sinh(e * Math.atanh((e * tau) / Math.sqrt(1 + tau * tau)));
    const tauP = tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
    const xiP = Math.atan2(tauP, cosL);
    const etaP = Math.asinh(sinL / Math.sqrt(tauP * tauP + cosL * cosL));
    let xi = xiP, eta = etaP;
    for (let j = 1; j <= 6; j++) {
      xi += alpha[j - 1] * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
      eta += alpha[j - 1] * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
    }
    const south = lat < 0;
    return {
      zone, south, band: band(lat),
      easting: k0 * A * eta + 500000,
      northing: k0 * A * xi + (south ? 10000000 : 0),
      mc: centralMeridian(zone),
      epsg: epsg(zone, south),
      outside: Math.abs(lon - centralMeridian(zone)) > 3.0001,
    };
  }

  // UTM -> { lat, lon } em graus decimais
  function toLatLon(zone, south, easting, northing) {
    if (!(zone >= 1 && zone <= 60)) throw new Error('O fuso precisa estar entre 1 e 60.');
    if (!Number.isFinite(easting) || !Number.isFinite(northing)) throw new Error('Coordenada inválida.');
    const x = easting - 500000;
    const y = south ? northing - 10000000 : northing;
    const xi = y / (k0 * A), eta = x / (k0 * A);
    let xiP = xi, etaP = eta;
    for (let j = 1; j <= 6; j++) {
      xiP -= beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
      etaP -= beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    }
    const sinhEtaP = Math.sinh(etaP), sinXiP = Math.sin(xiP), cosXiP = Math.cos(xiP);
    const tauP = sinXiP / Math.sqrt(sinhEtaP * sinhEtaP + cosXiP * cosXiP);
    let tau = tauP;
    for (let i = 0; i < 20; i++) {
      const sigma = Math.sinh(e * Math.atanh((e * tau) / Math.sqrt(1 + tau * tau)));
      const tauI = tau * Math.sqrt(1 + sigma * sigma) - sigma * Math.sqrt(1 + tau * tau);
      const d = ((tauP - tauI) / Math.sqrt(1 + tauI * tauI)) *
        ((1 + (1 - e * e) * tau * tau) / ((1 - e * e) * Math.sqrt(1 + tau * tau)));
      tau += d;
      if (Math.abs(d) < 1e-12) break;
    }
    const lat = Math.atan(tau) / rad;
    const lon = Math.atan2(sinhEtaP, cosXiP) / rad + centralMeridian(zone);
    return { lat, lon: ((lon + 540) % 360) - 180 };
  }

  // Lê um ângulo em graus decimais ou em graus, minutos e segundos.
  // Aceita: -28.735 | -28,735 | 28°44'06"S | 28 44 06,5 S | S 28 44 6 | 49°18'57.6" O
  function parseAngle(text, kind) {
    let t = String(text ?? '').trim().toUpperCase();
    if (!t) return NaN;
    let sign = 1;
    const hemi = t.match(/[NSEWLO]/g);
    if (hemi) {
      const h = hemi[hemi.length - 1];
      if (h === 'S' || h === 'W' || h === 'O') sign = -1;
      if (kind === 'lat' && /[EWLO]/.test(h)) return NaN;
      if (kind === 'lon' && /[NS]/.test(h)) return NaN;
      t = t.replace(/[NSEWLO]/g, ' ');
    }
    if (/^\s*[-−–]/.test(t)) sign = -sign;
    const nums = (t.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(',', '.')));
    if (!nums.length || nums.length > 3) return NaN;
    const [d, m = 0, s = 0] = nums;
    if (m >= 60 || s >= 60) return NaN;
    const v = sign * (d + m / 60 + s / 3600);
    const max = kind === 'lat' ? 90 : 180;
    return Math.abs(v) <= max ? v : NaN;
  }

  function toDMS(v, kind) {
    const h = kind === 'lat' ? (v < 0 ? 'S' : 'N') : (v < 0 ? 'O' : 'L');
    let x = Math.abs(v);
    let d = Math.floor(x);
    let m = Math.floor((x - d) * 60);
    let s = ((x - d) * 60 - m) * 60;
    if (s >= 59.995) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    return `${d}°${String(m).padStart(2, '0')}'${s.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).padStart(5, '0')}" ${h}`;
  }

  return { toUTM, toLatLon, zoneOf, band, centralMeridian, epsg, parseAngle, toDMS };
})();
if (typeof module !== 'undefined') module.exports = UTM;
