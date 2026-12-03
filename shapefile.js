// Gera shapefiles (.shp, .shx, .dbf, .prj, .cpg) dentro de um .zip, sem bibliotecas externas.
// Um shapefile guarda um só tipo de geometria, então pontos, linhas e polígonos viram arquivos separados.
const Shapefile = (() => {
  const enc = new TextEncoder();

  // ---------- Sistemas de coordenadas (.prj, no formato ESRI que o QGIS e o ArcGIS leem) ----------
  const GCS_SIRGAS = 'GEOGCS["GCS_SIRGAS_2000",DATUM["D_SIRGAS_2000",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
  const GCS_WGS84 = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
  function prj(crs) {
    if (crs.type === 'wgs84') return GCS_WGS84;
    if (crs.type === 'sirgas') return GCS_SIRGAS;
    const z = crs.zone;
    return `PROJCS["SIRGAS_2000_UTM_Zone_${z}${crs.south ? 'S' : 'N'}",${GCS_SIRGAS},PROJECTION["Transverse_Mercator"],` +
      `PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",${crs.south ? '10000000.0' : '0.0'}],` +
      `PARAMETER["Central_Meridian",${UTM.centralMeridian(z).toFixed(1)}],PARAMETER["Scale_Factor",0.9996],` +
      'PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
  }

  // ---------- Geometria ----------
  // Área com sinal (positiva = anti-horária). No shapefile o anel externo é horário e os furos anti-horários.
  const signedArea = (ring) => ring.reduce((s, p, i) => {
    const q = ring[(i + 1) % ring.length];
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;
  const orient = (ring, clockwise) => (signedArea(ring) < 0) === clockwise ? ring : ring.slice().reverse();

  // Separa as geometrias GeoJSON (já no sistema de saída) em pontos, linhas e polígonos
  function splitByType(features) {
    const out = { point: [], line: [], polygon: [] };
    for (const f of features) {
      const g = f.geometry;
      if (!g) continue;
      const p = f.properties || {};
      if (g.type === 'Point') out.point.push({ parts: [[g.coordinates]], p });
      else if (g.type === 'MultiPoint') g.coordinates.forEach((c) => out.point.push({ parts: [[c]], p }));
      else if (g.type === 'LineString') out.line.push({ parts: [g.coordinates], p });
      else if (g.type === 'MultiLineString') out.line.push({ parts: g.coordinates, p });
      else if (g.type === 'Polygon') out.polygon.push({ parts: g.coordinates.map((r, i) => orient(r, i === 0)), p });
      else if (g.type === 'MultiPolygon') out.polygon.push({ parts: g.coordinates.flatMap((poly) => poly.map((r, i) => orient(r, i === 0))), p });
    }
    return out;
  }

  // ---------- .shp e .shx ----------
  function writeShp(records, shapeType) {
    const contents = records.map((r) => {
      if (shapeType === 1) {
        const b = new DataView(new ArrayBuffer(20));
        b.setInt32(0, 1, true);
        b.setFloat64(4, r.parts[0][0][0], true);
        b.setFloat64(12, r.parts[0][0][1], true);
        return b;
      }
      const pts = r.parts.flat();
      const len = 44 + 4 * r.parts.length + 16 * pts.length;
      const b = new DataView(new ArrayBuffer(len));
      const xs = pts.map((c) => c[0]), ys = pts.map((c) => c[1]);
      b.setInt32(0, shapeType, true);
      [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].forEach((v, i) => b.setFloat64(4 + 8 * i, v, true));
      b.setInt32(36, r.parts.length, true);
      b.setInt32(40, pts.length, true);
      let o = 44, start = 0;
      r.parts.forEach((part) => { b.setInt32(o, start, true); o += 4; start += part.length; });
      pts.forEach((c) => { b.setFloat64(o, c[0], true); b.setFloat64(o + 8, c[1], true); o += 16; });
      return b;
    });
    const all = records.flatMap((r) => r.parts.flat());
    const bbox = all.length
      ? [Math.min(...all.map((c) => c[0])), Math.min(...all.map((c) => c[1])), Math.max(...all.map((c) => c[0])), Math.max(...all.map((c) => c[1]))]
      : [0, 0, 0, 0];
    const shpLen = 100 + contents.reduce((s, c) => s + 8 + c.byteLength, 0);
    const shxLen = 100 + 8 * contents.length;
    const header = (len) => {
      const h = new DataView(new ArrayBuffer(100));
      h.setInt32(0, 9994, false);
      h.setInt32(24, len / 2, false);
      h.setInt32(28, 1000, true);
      h.setInt32(32, shapeType, true);
      bbox.forEach((v, i) => h.setFloat64(36 + 8 * i, v, true));
      return new Uint8Array(h.buffer);
    };
    const shp = new Uint8Array(shpLen);
    const shx = new Uint8Array(shxLen);
    shp.set(header(shpLen));
    shx.set(header(shxLen));
    const shxView = new DataView(shx.buffer);
    let o = 100;
    contents.forEach((c, i) => {
      const rh = new DataView(new ArrayBuffer(8));
      rh.setInt32(0, i + 1, false);
      rh.setInt32(4, c.byteLength / 2, false);
      shxView.setInt32(100 + 8 * i, o / 2, false);
      shxView.setInt32(104 + 8 * i, c.byteLength / 2, false);
      shp.set(new Uint8Array(rh.buffer), o);
      shp.set(new Uint8Array(c.buffer), o + 8);
      o += 8 + c.byteLength;
    });
    return { shp, shx };
  }

  // ---------- .dbf ----------
  // Corta o texto num limite de bytes sem quebrar um caractere acentuado (UTF-8)
  function fitBytes(text, max) {
    let b = enc.encode(text);
    if (b.length <= max) return b;
    let s = text;
    while (enc.encode(s).length > max) s = s.slice(0, -1);
    return enc.encode(s);
  }
  function writeDbf(fields, rows) {
    const recLen = 1 + fields.reduce((s, f) => s + f.len, 0);
    const headLen = 32 + 32 * fields.length + 1;
    const buf = new Uint8Array(headLen + recLen * rows.length + 1);
    const v = new DataView(buf.buffer);
    const now = new Date();
    buf[0] = 0x03;
    buf[1] = now.getFullYear() - 1900; buf[2] = now.getMonth() + 1; buf[3] = now.getDate();
    v.setUint32(4, rows.length, true);
    v.setUint16(8, headLen, true);
    v.setUint16(10, recLen, true);
    fields.forEach((f, i) => {
      const o = 32 + 32 * i;
      buf.set(enc.encode(f.name.slice(0, 10)), o);
      buf[o + 11] = f.type.charCodeAt(0);
      buf[o + 16] = f.len;
      buf[o + 17] = f.dec || 0;
    });
    buf[headLen - 1] = 0x0d;
    rows.forEach((row, r) => {
      let o = headLen + r * recLen;
      buf.fill(0x20, o, o + recLen);
      o += 1;
      fields.forEach((f) => {
        const val = row[f.name];
        if (f.type === 'N') {
          if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
            const t = enc.encode(Number(val).toFixed(f.dec || 0).slice(0, f.len));
            buf.set(t, o + f.len - t.length);
          }
        } else {
          buf.set(fitBytes(String(val ?? ''), f.len), o);
        }
        o += f.len;
      });
    });
    buf[buf.length - 1] = 0x1a;
    return buf;
  }

  // ---------- .zip (sem compressão) ----------
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[i] = c >>> 0;
    }
    return t;
  })();
  const crc32 = (d) => {
    let c = 0xffffffff;
    for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  function zip(files) {
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const { name, data } of files) {
      const nameB = enc.encode(name);
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, nameB.length, true);
      parts.push(new Uint8Array(lh.buffer), nameB, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(12, time, true); ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, nameB.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nameB);
      offset += 30 + nameB.length + data.length;
    }
    const cdSize = central.reduce((s, c) => s + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }

  // ---------- Montagem ----------
  // features: GeoJSON já no sistema de saída. fields: [{ name, type: 'C'|'N', len, dec }]
  function build(baseName, features, fields, crs) {
    const groups = splitByType(features);
    const kinds = [['point', 1, '_pontos'], ['line', 3, '_linhas'], ['polygon', 5, '_poligonos']];
    const files = [];
    for (const [k, type, suffix] of kinds) {
      const recs = groups[k];
      if (!recs.length) continue;
      const name = baseName + suffix;
      const { shp, shx } = writeShp(recs, type);
      files.push({ name: `${name}.shp`, data: shp });
      files.push({ name: `${name}.shx`, data: shx });
      files.push({ name: `${name}.dbf`, data: writeDbf(fields, recs.map((r) => r.p)) });
      files.push({ name: `${name}.prj`, data: enc.encode(prj(crs)) });
      files.push({ name: `${name}.cpg`, data: enc.encode('UTF-8') });
    }
    if (!files.length) throw new Error('O desenho não tem feições para exportar.');
    return zip(files);
  }

  return { build, zip, prj };
})();
