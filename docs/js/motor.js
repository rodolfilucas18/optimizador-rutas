/*
 * motor.js — Motor de ruteo del Planificador de Rutas.
 *
 * Resuelve un problema de ruteo de vehículos con capacidad (CVRP) y
 * ventanas horarias blandas:
 *   1. Matriz de distancias (Haversine × factor de desvío, o red vial OSRM).
 *   2. Construcción con el algoritmo de ahorros de Clarke & Wright,
 *      respetando capacidad, jornada máxima y sin empeorar atrasos.
 *   3. Mejora local de cada ruta con 2-opt y Or-opt.
 *   4. Línea base "sin optimizar" (orden de carga) para medir el ahorro.
 *
 * Funciona en el navegador (window.Motor) y en Node (module.exports),
 * así se puede testear con `node --test`.
 */
(function (global) {
  'use strict';

  const R_TIERRA_KM = 6371.0088;
  const rad = (g) => (g * Math.PI) / 180;

  /** Distancia ortodrómica en km entre {lat, lon} a y b (fórmula de Haversine). */
  function haversine(a, b) {
    const dLat = rad(b.lat - a.lat);
    const dLon = rad(b.lon - a.lon);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R_TIERRA_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /** Matriz n×n de km en línea recta multiplicada por un factor de desvío vial. */
  function matrizHaversine(puntos, factorDesvio = 1.3) {
    return puntos.map((a) => puntos.map((b) => haversine(a, b) * factorDesvio));
  }

  /** "08:30" → 510 (minutos desde medianoche). Devuelve null si está vacío o es inválido. */
  function hhmmAMin(s) {
    if (s === null || s === undefined) return null;
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
    if (!m) return null;
    const h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }

  /** 510 → "08:30" (admite más de 24 h: "26:10" = 02:10 del día siguiente, mostrado como "+1d 02:10"). */
  function minAHhmm(min) {
    if (min === null || min === undefined || !isFinite(min)) return '';
    const total = Math.round(min);
    const dias = Math.floor(total / 1440);
    const r = total - dias * 1440;
    const txt = String(Math.floor(r / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
    return dias > 0 ? `+${dias}d ${txt}` : txt;
  }

  /**
   * Simula una ruta: sale del depósito (nodo 0), visita `ruta` en orden y,
   * si ctx.regreso, vuelve al depósito.
   * ctx = { dist, nodos, salida, velocidad, regreso }
   * nodos[i] = { demanda, ini, fin, servicio }  (ini/fin en minutos o null)
   */
  function evaluarRuta(ruta, ctx) {
    const { dist, nodos, salida, velocidad } = ctx;
    const minPorKm = 60 / velocidad;
    let t = salida, km = 0, prev = 0, carga = 0, atraso = 0, espera = 0, tardias = 0;
    const paradas = [];
    for (const i of ruta) {
      const tramo = dist[prev][i];
      km += tramo;
      t += tramo * minPorKm;
      const n = nodos[i];
      let esperaAqui = 0;
      if (n.ini !== null && n.ini !== undefined && t < n.ini) {
        esperaAqui = n.ini - t;
        espera += esperaAqui;
        t = n.ini;
      }
      const atrasoAqui = n.fin !== null && n.fin !== undefined && t > n.fin ? t - n.fin : 0;
      if (atrasoAqui > 0.5) tardias += 1;
      atraso += atrasoAqui;
      carga += n.demanda || 0;
      paradas.push({ nodo: i, llegada: t, espera: esperaAqui, atraso: atrasoAqui, kmTramo: tramo, cargaAcum: carga });
      t += n.servicio || 0;
      prev = i;
    }
    let kmRegreso = 0;
    if (ctx.regreso !== false && ruta.length) {
      kmRegreso = dist[prev][0];
      km += kmRegreso;
      t += kmRegreso * minPorKm;
    }
    return { km, kmRegreso, fin: t, duracion: t - salida, carga, atraso, espera, tardias, paradas };
  }

  /** Penalización de la función objetivo: km + atraso (min) × penalidad + exceso de jornada. */
  function costoObjetivo(ev, ctx) {
    let c = ev.km + ev.atraso * (ctx.penalAtraso ?? 2);
    if (ctx.jornada && ev.duracion > ctx.jornada) c += (ev.duracion - ctx.jornada) * 50;
    return c;
  }

  function factible(ev, ctx) {
    if (ctx.capacidad && ev.carga > ctx.capacidad + 1e-9) return false;
    if (ctx.jornada && ev.duracion > ctx.jornada + 1e-9) return false;
    return true;
  }

  /** Algoritmo de ahorros de Clarke & Wright (versión paralela). Devuelve lista de rutas (índices de nodos). */
  function clarkeWright(ctx) {
    const { dist, nodos } = ctx;
    const n = nodos.length;
    const regreso = ctx.regreso !== false;
    const hayVentanas = nodos.some((x) => x.ini != null || x.fin != null);

    const rutas = new Map();
    const rutaDe = new Array(n).fill(-1);
    for (let i = 1; i < n; i++) {
      rutas.set(i, [i]);
      rutaDe[i] = i;
    }
    const evals = new Map();
    for (const [id, r] of rutas) evals.set(id, evaluarRuta(r, ctx));

    // Ahorro de enlazar "…→ i" con "j → …" en lugar de volver al depósito y salir de nuevo.
    const ahorros = [];
    for (let i = 1; i < n; i++) {
      for (let j = 1; j < n; j++) {
        if (i === j) continue;
        const s = (regreso ? dist[i][0] : 0) + dist[0][j] - dist[i][j];
        if (s > 1e-9) ahorros.push([s, i, j]);
      }
    }
    ahorros.sort((a, b) => b[0] - a[0] || a[1] - b[1] || a[2] - b[2]);

    for (const [, i, j] of ahorros) {
      const ri = rutaDe[i], rj = rutaDe[j];
      if (ri === rj) continue;
      let A = rutas.get(ri), B = rutas.get(rj);
      // i debe ser el último de A y j el primero de B (se permite invertir rutas).
      if (A[A.length - 1] !== i) {
        if (A[0] === i) A = A.slice().reverse();
        else continue;
      }
      if (B[0] !== j) {
        if (B[B.length - 1] === j) B = B.slice().reverse();
        else continue;
      }
      const unida = A.concat(B);
      const ev = evaluarRuta(unida, ctx);
      if (!factible(ev, ctx)) continue;
      if (hayVentanas) {
        const antes = evals.get(ri).atraso + evals.get(rj).atraso;
        if (ev.atraso > antes + 1e-6) continue;
      }
      rutas.set(ri, unida);
      evals.set(ri, ev);
      rutas.delete(rj);
      evals.delete(rj);
      for (const k of B) rutaDe[k] = ri;
    }
    return [...rutas.values()];
  }

  /** Mejora local de una ruta: 2-opt (invertir tramos) + Or-opt (reubicar 1–3 paradas). */
  function mejorarRuta(ruta, ctx, maxIter = 200) {
    let mejor = ruta.slice();
    let costoMejor = costoObjetivo(evaluarRuta(mejor, ctx), ctx);
    const n = mejor.length;
    if (n < 2) return mejor;
    let mejoro = true, iter = 0;
    while (mejoro && iter++ < maxIter) {
      mejoro = false;
      // 2-opt
      for (let a = 0; a < n - 1 && !mejoro; a++) {
        for (let b = a + 1; b < n; b++) {
          const cand = mejor.slice(0, a).concat(mejor.slice(a, b + 1).reverse(), mejor.slice(b + 1));
          const c = costoObjetivo(evaluarRuta(cand, ctx), ctx);
          if (c < costoMejor - 1e-7) {
            mejor = cand; costoMejor = c; mejoro = true; break;
          }
        }
      }
      if (mejoro) continue;
      // Or-opt: mover un segmento de largo 1..3 a otra posición
      for (let len = 1; len <= 3 && !mejoro; len++) {
        for (let a = 0; a + len <= n && !mejoro; a++) {
          const seg = mejor.slice(a, a + len);
          const resto = mejor.slice(0, a).concat(mejor.slice(a + len));
          for (let p = 0; p <= resto.length; p++) {
            if (p === a) continue;
            const cand = resto.slice(0, p).concat(seg, resto.slice(p));
            const c = costoObjetivo(evaluarRuta(cand, ctx), ctx);
            if (c < costoMejor - 1e-7) {
              mejor = cand; costoMejor = c; mejoro = true; break;
            }
          }
        }
      }
    }
    return mejor;
  }

  /** Línea base sin optimizar: se cargan los vehículos en el orden de la lista. */
  function ordenDeCarga(ctx) {
    const n = ctx.nodos.length;
    const rutas = [];
    let actual = [];
    for (let i = 1; i < n; i++) {
      const cand = actual.concat([i]);
      if (actual.length && !factible(evaluarRuta(cand, ctx), ctx)) {
        rutas.push(actual);
        actual = [i];
      } else {
        actual = cand;
      }
    }
    if (actual.length) rutas.push(actual);
    return rutas;
  }

  /** Arma el contexto de cálculo a partir de los datos de la app. */
  function crearContexto(deposito, paradas, flota, dist) {
    const nodos = [{ demanda: 0, ini: null, fin: null, servicio: 0 }].concat(
      paradas.map((p) => ({
        demanda: Number(p.demanda) || 0,
        ini: hhmmAMin(p.ventanaInicio),
        fin: hhmmAMin(p.ventanaFin),
        servicio: Number(p.servicio ?? flota.servicioMin ?? 0) || 0,
      }))
    );
    const puntos = [deposito].concat(paradas);
    return {
      dist: dist || matrizHaversine(puntos, flota.factorDesvio ?? 1.3),
      nodos,
      salida: hhmmAMin(flota.salida) ?? 480,
      velocidad: Number(flota.velocidad) || 40,
      capacidad: Number(flota.capacidad) || 0,
      jornada: (Number(flota.jornadaHoras) || 0) * 60,
      regreso: flota.regreso !== false,
      penalAtraso: 2,
    };
  }

  /** Indicadores de una solución (lista de rutas). */
  function indicadores(rutas, ctx, flota) {
    const evs = rutas.map((r) => evaluarRuta(r, ctx));
    const km = evs.reduce((s, e) => s + e.km, 0);
    const horas = evs.reduce((s, e) => s + e.duracion, 0) / 60;
    const litros = (km * (Number(flota.consumo) || 0)) / 100;
    const costoComb = litros * (Number(flota.precioLitro) || 0);
    const costoChofer = horas * (Number(flota.costoHora) || 0);
    const costoFijo = rutas.length * (Number(flota.costoFijo) || 0);
    const costo = costoComb + costoChofer + costoFijo;
    const entregas = rutas.reduce((s, r) => s + r.length, 0);
    const tardias = evs.reduce((s, e) => s + e.tardias, 0);
    const cargaTotal = evs.reduce((s, e) => s + e.carga, 0);
    const capTotal = (Number(flota.capacidad) || 0) * rutas.length;
    return {
      vehiculos: rutas.length,
      km, horas, litros,
      co2: litros * 2.68, // kg CO₂ por litro de gasoil
      costo, costoComb, costoChofer, costoFijo,
      costoPorEntrega: entregas ? costo / entregas : 0,
      entregas, tardias,
      puntualidad: entregas ? (entregas - tardias) / entregas : 1,
      utilizacion: capTotal ? cargaTotal / capTotal : 0,
      evaluaciones: evs,
    };
  }

  /**
   * Resuelve el ruteo completo.
   * deposito = {lat, lon}; paradas = [{lat, lon, demanda, ventanaInicio, ventanaFin, servicio}]
   * flota = {capacidad, velocidad, salida, jornadaHoras, servicioMin, consumo, precioLitro, costoHora, costoFijo, regreso, factorDesvio}
   */
  function resolver(deposito, paradas, flota, dist) {
    const ctx = crearContexto(deposito, paradas, flota, dist);
    const t0 = Date.now();
    const base = ordenDeCarga(ctx);
    const rutas = clarkeWright(ctx).map((r) => mejorarRuta(r, ctx));
    // Rutas más cargadas primero, para numerar los vehículos de forma estable.
    rutas.sort((a, b) => evaluarRuta(b, ctx).carga - evaluarRuta(a, ctx).carga);
    return {
      rutas,
      ctx,
      kpi: indicadores(rutas, ctx, flota),
      base: { rutas: base, kpi: indicadores(base, ctx, flota) },
      ms: Date.now() - t0,
    };
  }

  const Motor = {
    haversine, matrizHaversine, hhmmAMin, minAHhmm,
    evaluarRuta, clarkeWright, mejorarRuta, ordenDeCarga,
    crearContexto, indicadores, resolver,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Motor;
  else global.Motor = Motor;
})(typeof window !== 'undefined' ? window : globalThis);
