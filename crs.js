// Converte coordenadas de qualquer sistema (do .prj, de um código EPSG ou do fuso digitado) para lat/long WGS 84 / SIRGAS 2000.
// Usa a biblioteca proj4 (vendor/proj4.js), que funciona sem internet.
const CRS = (() => {
  // Parâmetros de transformação para o WGS 84 / SIRGAS 2000 (IBGE), pelo nome do datum
  const DATUMS = [
    { re: /SIRGAS|WGS.?(19)?84|World.?Geodetic.?System.?1984/i, towgs84: [0, 0, 0], label: 'SIRGAS 2000 / WGS 84' },
    { re: /1969.?96|SAD.?69.?96/i, towgs84: [-66.87, 4.37, -38.52], label: 'SAD69(96)' },
    { re: /SAD.?69|South.?American.?(Datum.?)?1969/i, towgs84: [-67.35, 3.88, -38.22], label: 'SAD69' },
    { re: /C[oó]rrego.?Alegre/i, towgs84: [-206.05, 168.28, -3.82], label: 'Córrego Alegre' },
    { re: /Aratu/i, towgs84: [-151.99, 287.04, -147.45], label: 'Aratu' },
  ];
  const datumOf = (name) => DATUMS.find((d) => d.re.test(name || ''));

  // ---------- Códigos EPSG mais usados no Brasil ----------
  const SIR = '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0';
  const WGS = '+datum=WGS84';
  const SAD = '+ellps=aust_SA +towgs84=-67.35,3.88,-38.22,0,0,0,0';
  const SAD96 = '+ellps=aust_SA +towgs84=-66.87,4.37,-38.52,0,0,0,0';
  const CA = '+ellps=intl +towgs84=-206.05,168.28,-3.82,0,0,0,0';
  const utm = (z, south, datum) => `+proj=utm +zone=${z}${south ? ' +south' : ''} ${datum} +units=m +no_defs`;
  const POLY = '+proj=poly +lat_0=0 +lon_0=-54 +x_0=5000000 +y_0=10000000 +units=m +no_defs';
  function epsgDef(c) {
    const ll = (d) => `+proj=longlat ${d} +no_defs`;
    const t = {
      4326: [ll(WGS), 'WGS 84 (lat/long)'], 4674: [ll(SIR), 'SIRGAS 2000 (lat/long)'], 4989: [ll(SIR), 'SIRGAS 2000 (lat/long)'],
      4618: [ll(SAD), 'SAD69 (lat/long)'], 5527: [ll(SAD96), 'SAD69(96) (lat/long)'], 4225: [ll(CA), 'Córrego Alegre (lat/long)'],
      3857: ['+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs', 'Web Mercator'],
      5880: [`${POLY} ${SIR}`, 'SIRGAS 2000 / Policônica do Brasil'],
      29101: [`${POLY} ${SAD}`, 'SAD69 / Policônica do Brasil'],
      5641: [`+proj=merc +lon_0=-43 +lat_ts=-2 +x_0=5000000 +y_0=10000000 ${SIR} +units=m +no_defs`, 'SIRGAS 2000 / Mercator do Brasil'],
      102033: [`+proj=aea +lat_1=-5 +lat_2=-42 +lat_0=-32 +lon_0=-60 +x_0=0 +y_0=0 ${SAD} +units=m +no_defs`, 'South America Albers (SAD69)'],
    };
    t[900913] = t[3857]; t[102100] = t[3857]; t[4019] = t[4674];
    if (t[c]) return t[c];
    const z = (lo, hi, base, south, datum, name) => (c >= lo && c <= hi ? [utm(c - base, south, datum), `${name} / UTM ${c - base}${south ? 'S' : 'N'}`] : null);
    return z(31965, 31976, 31954, false, SIR, 'SIRGAS 2000') || z(31977, 31985, 31960, true, SIR, 'SIRGAS 2000')
      || z(32601, 32660, 32600, false, WGS, 'WGS 84') || z(32701, 32760, 32700, true, WGS, 'WGS 84')
      || z(29168, 29172, 29150, false, SAD, 'SAD69') || z(29187, 29195, 29170, true, SAD, 'SAD69')
      || z(22521, 22525, 22500, true, CA, 'Córrego Alegre') || z(31917, 31924, 31900, false, SIR, 'SIRGAS 2000')
      || null;
  }

  // ---------- Conversor ----------
  function make(def, label, warning) {
    let tr;
    try { tr = proj4(def, 'EPSG:4326'); } catch (err) { throw new Error(`não foi possível interpretar o sistema "${label}"`); }
    const forward = ([x, y]) => {
      const [lon, lat] = tr.forward([x, y]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        throw new Error(`as coordenadas não combinam com o sistema ${label}`);
      }
      return [lon, lat];
    };
    return { forward, label, warning, geographic: /\+proj=longlat/.test(def) || /^\s*GEOGCS/i.test(def) };
  }
  const identity = (label) => ({ forward: (c) => [c[0], c[1]], label, geographic: true, noop: true });

  function fromEpsg(code) {
    const c = Number(code);
    if (c === 4326 || c === 4674 || c === 4989 || c === 4019) return identity(epsgDef(c)[1]);
    const d = epsgDef(c);
    if (!d) throw new Error(`o código EPSG:${c} não está na lista do app; no QGIS, reprojete para SIRGAS 2000 (EPSG:4674) ou SIRGAS 2000 / UTM`);
    return make(d[0], `${d[1]} (EPSG:${c})`);
  }

  // Acha o colchete que fecha o que abre em `open`
  function closing(s, open) {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
      if (s[i] === '[' || s[i] === '(') depth++;
      else if (s[i] === ']' || s[i] === ')') { depth--; if (!depth) return i; }
    }
    return -1;
  }

  // Texto do .prj (WKT) -> conversor
  function fromPrj(text) {
    let wkt = text.trim().replace(/\s+/g, ' ');
    const name = (wkt.match(/^\w+\s*\[\s*"([^"]+)"/) || [])[1] || 'desconhecido';
    const datumName = (wkt.match(/DATUM\s*\[\s*"([^"]+)"/i) || [])[1] || '';
    const known = datumOf(datumName) || datumOf(name);
    let warning = null;

    // WKT1 (formato ESRI e do QGIS): o proj4 lê direto; os parâmetros do datum são completados quando faltam
    if (/^(PROJCS|GEOGCS)\s*\[/i.test(wkt)) {
      if (!/TOWGS84/i.test(wkt)) {
        const at = wkt.search(/DATUM\s*\[/i);
        if (at >= 0 && known) {
          const end = closing(wkt, wkt.indexOf('[', at));
          wkt = `${wkt.slice(0, end)},TOWGS84[${known.towgs84.join(',')},0,0,0,0]${wkt.slice(end)}`;
        } else if (!known) {
          warning = `datum "${datumName || name}" sem parâmetros de conversão conhecidos: pode haver deslocamento de dezenas de metros`;
        }
      }
      if (/^GEOGCS/i.test(wkt) && (!known || known.towgs84.every((v) => v === 0))) return { ...identity(name), warning };
      try {
        return make(wkt, name, warning);
      } catch { /* tenta pelos caminhos abaixo */ }
    }

    // WKT2 ou WKT que o proj4 não entendeu: usa o código EPSG ou o nome
    const ids = [...wkt.matchAll(/(?:ID|AUTHORITY)\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?\s*\]/gi)];
    if (ids.length) {
      const code = Number(ids[ids.length - 1][1]);
      if (epsgDef(code)) return fromEpsg(code);
    }
    const u = name.match(/UTM[ _]?zone[ _]?(\d{1,2})\s*([NS])/i);
    if (u) {
      const d = known || DATUMS[0];
      const datum = d === DATUMS[0] ? SIR : d.label === 'SAD69' ? SAD : d.label === 'SAD69(96)' ? SAD96 : d.label === 'Córrego Alegre' ? CA : `+ellps=intl +towgs84=${d.towgs84.join(',')},0,0,0,0`;
      return make(utm(Number(u[1]), u[2].toUpperCase() === 'S', datum), name, warning);
    }
    if (/^\s*GEOG(CS|CRS)/i.test(wkt)) return { ...identity(name), warning };
    throw new Error(`não foi possível interpretar o sistema de coordenadas "${name}"`);
  }

  // O que a pessoa digitou: "22S", "UTM 23 S", "31982" ou "EPSG:31982"
  function fromUserText(text) {
    const t = String(text || '').trim();
    const e = t.match(/^(?:EPSG\s*:*\s*)?(\d{4,6})$/i);
    if (e) return fromEpsg(Number(e[1]));
    const u = t.match(/^(?:UTM\s*)?(\d{1,2})\s*([NS])$/i);
    if (u && Number(u[1]) >= 1 && Number(u[1]) <= 60) {
      const south = u[2].toUpperCase() === 'S';
      return make(utm(Number(u[1]), south, SIR), `SIRGAS 2000 / UTM ${u[1]}${south ? 'S' : 'N'}`);
    }
    throw new Error(`"${t}" não é um fuso (ex.: 22S) nem um código EPSG (ex.: 31982)`);
  }

  // Aplica o conversor a todas as coordenadas de uma geometria GeoJSON
  function transformGeometry(geom, conv) {
    if (!geom) return geom;
    if (geom.type === 'GeometryCollection') return { ...geom, geometries: geom.geometries.map((g) => transformGeometry(g, conv)) };
    const walk = (c) => (typeof c[0] === 'number' ? conv.forward(c) : c.map(walk));
    return { ...geom, coordinates: walk(geom.coordinates) };
  }

  return { fromPrj, fromEpsg, fromUserText, transformGeometry };
})();
