/*
 * app.js — Interfaz del Planificador de Rutas (mapa Leaflet + panel).
 * El cálculo vive en motor.js; acá se maneja el estado, el mapa y los paneles.
 */
(() => {
  'use strict';

  const COLORES = ['#0d7680', '#e4572e', '#6a4c93', '#d69e00', '#1d6fb8', '#c2185b', '#2e7d32', '#8d5b3e', '#00838f', '#5d4037'];
  const CLAVE = 'planificador-rutas-v3';
  const OSRM = 'https://router.project-osrm.org';
  const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
  const DURACION_SIM_MS = 16000;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 0) => Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pesos = (n) => '$ ' + fmt(Math.round(n));
  const pct = (x) => fmt(x * 100) + ' %';
  const colorDe = (v) => COLORES[v % COLORES.length];

  let estado = null;      // { escenario, deposito, paradas, flota, osrm }
  let solucion = null;    // resultado de Motor.resolver + metadatos
  let uid = 1;
  let modoAgregar = false;
  let sim = null;
  let temporizador = null;
  let corrida = 0; // descarta resultados de optimizaciones viejas
  const marcadores = new Map();

  /* ---------- Mapa ---------- */
  const mapa = L.map('mapa', { zoomControl: true, preferCanvas: false }).setView([-34.61, -58.44], 11);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 19,
  }).addTo(mapa);
  L.control.scale({ imperial: false }).addTo(mapa);
  const capaRutas = L.layerGroup().addTo(mapa);
  const capaParadas = L.layerGroup().addTo(mapa);
  const capaSim = L.layerGroup().addTo(mapa);

  /* ---------- Estado ---------- */
  function desdeEscenario(esc) {
    return {
      escenario: esc.id,
      deposito: { ...esc.deposito },
      paradas: esc.paradas.map(([nombre, lat, lon, demanda, ventanaInicio, ventanaFin]) => ({
        id: uid++, nombre, lat, lon, demanda, ventanaInicio, ventanaFin,
      })),
      flota: { ...esc.flota },
      osrm: true, // por defecto, distancias y trazado por calles reales
    };
  }

  function guardar() {
    try { localStorage.setItem(CLAVE, JSON.stringify(estado)); } catch (e) { /* sin almacenamiento */ }
  }

  function restaurar() {
    try {
      const s = JSON.parse(localStorage.getItem(CLAVE));
      if (s && s.deposito && Array.isArray(s.paradas) && s.flota) {
        s.paradas.forEach((p) => { p.id = uid++; });
        return s;
      }
    } catch (e) { /* datos viejos o inválidos */ }
    return null;
  }

  /* ---------- Avisos ---------- */
  let avisoT = null;
  function avisar(texto, error = false, ms = 3500) {
    const a = $('aviso');
    a.textContent = texto;
    a.classList.toggle('error', error);
    a.hidden = false;
    clearTimeout(avisoT);
    if (ms) avisoT = setTimeout(() => { a.hidden = true; }, ms);
  }

  /* ---------- Marcadores ---------- */
  function asignaciones() {
    const m = new Map();
    if (!solucion) return m;
    solucion.rutas.forEach((ruta, v) => {
      const ev = solucion.kpi.evaluaciones[v];
      ruta.forEach((nodo, k) => {
        const id = solucion.ids[nodo - 1];
        m.set(id, { vehiculo: v, orden: k + 1, parada: ev.paradas[k] });
      });
    });
    return m;
  }

  function popupParada(p, a) {
    let html = `<b>${esc(p.nombre)}</b><br>Demanda: ${fmt(p.demanda)} kg`;
    if (p.ventanaInicio || p.ventanaFin) html += `<br>Ventana: ${esc(p.ventanaInicio || '—')} a ${esc(p.ventanaFin || '—')}`;
    if (a) {
      html += `<br>Vehículo ${a.vehiculo + 1}, parada ${a.orden} · llega ${Motor.minAHhmm(a.parada.llegada)}`;
      if (a.parada.atraso > 0.5) html += `<br><span class="tarde">${fmt(a.parada.atraso)} min tarde</span>`;
    }
    html += `<br><a href="https://www.google.com/maps?q=${p.lat},${p.lon}" target="_blank" rel="noopener">Ver en Google Maps</a>`;
    return html;
  }

  function dibujarParadas() {
    capaParadas.clearLayers();
    marcadores.clear();
    const asig = asignaciones();
    const d = estado.deposito;
    L.marker([d.lat, d.lon], {
      draggable: true, zIndexOffset: 1000, title: d.nombre,
      icon: L.divIcon({ className: '', html: '<div class="pin-dep">CD</div>', iconSize: [30, 30], iconAnchor: [15, 15] }),
    })
      .bindPopup(`<b>${esc(d.nombre)}</b><br>Depósito / centro de distribución`)
      .on('dragend', (e) => moverPunto(estado.deposito, e.target.getLatLng()))
      .addTo(capaParadas);

    for (const p of estado.paradas) {
      const a = asig.get(p.id);
      const tarde = a && a.parada.atraso > 0.5;
      const html = `<div class="pin ${a ? '' : 'sin'} ${tarde ? 'tarde' : ''}" style="${a ? `background:${colorDe(a.vehiculo)}` : ''}">${a ? a.orden : ''}</div>`;
      const m = L.marker([p.lat, p.lon], {
        draggable: true, title: p.nombre,
        icon: L.divIcon({ className: '', html, iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -12] }),
      })
        .bindPopup(() => popupParada(p, asignaciones().get(p.id)))
        .on('dragend', (e) => moverPunto(p, e.target.getLatLng()))
        .addTo(capaParadas);
      marcadores.set(p.id, m);
    }
  }

  function moverPunto(obj, ll) {
    obj.lat = +ll.lat.toFixed(6);
    obj.lon = +ll.lng.toFixed(6);
    cambio();
  }

  function encuadrar() {
    const pts = [[estado.deposito.lat, estado.deposito.lon], ...estado.paradas.map((p) => [p.lat, p.lon])];
    if (pts.length > 1) mapa.fitBounds(pts, { padding: [40, 40] });
    else mapa.setView(pts[0], 12);
  }

  /* ---------- Rutas en el mapa ---------- */
  function dibujarRutas() {
    capaRutas.clearLayers();
    if (!solucion) return;
    solucion.geometrias.forEach((geo, v) => {
      L.polyline(geo, { color: '#fff', weight: 8, opacity: 0.9 }).addTo(capaRutas);
      L.polyline(geo, { color: colorDe(v), weight: 4.5, opacity: 0.95, dashArray: solucion.fuente === 'osrm' ? null : '7 7' })
        .bindTooltip(`Vehículo ${v + 1}`, { sticky: true })
        .addTo(capaRutas);
    });
  }

  function lineaRecta(v, sol = solucion) {
    const d = sol.puntos[0];
    const pts = [[d.lat, d.lon], ...sol.rutas[v].map((n) => {
      const p = sol.puntos[n];
      return [p.lat, p.lon];
    })];
    if (estado.flota.regreso !== false) pts.push([d.lat, d.lon]);
    return pts;
  }

  /* ---------- OSRM ---------- */
  async function pedirJSON(url, ms = 20000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j.code && j.code !== 'Ok') throw new Error(j.message || j.code);
      return j;
    } finally {
      clearTimeout(t);
    }
  }

  const coordsOSRM = (pts) => pts.map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');

  async function matrizOSRM(puntos) {
    if (puntos.length > 100) throw new Error('OSRM admite hasta 100 puntos');
    const j = await pedirJSON(`${OSRM}/table/v1/driving/${coordsOSRM(puntos)}?annotations=distance`);
    const factor = Number(estado.flota.factorDesvio) || 1.3;
    return j.distances.map((fila, i) => fila.map((m, k) =>
      m === null ? Motor.haversine(puntos[i], puntos[k]) * factor : m / 1000));
  }

  async function geometriaOSRM(pts) {
    const j = await pedirJSON(`${OSRM}/route/v1/driving/${coordsOSRM(pts)}?overview=full&geometries=geojson`);
    return j.routes[0].geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  }

  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- Optimización ---------- */
  async function optimizar({ silencioso = false } = {}) {
    const mia = ++corrida;
    detenerSimulacion();
    if (!estado.paradas.length) {
      solucion = null;
      renderTodo();
      if (!silencioso) avisar('Agregá al menos una parada para optimizar.', true);
      return;
    }
    const puntos = [estado.deposito, ...estado.paradas];
    let dist = null;
    let fuente = 'haversine';
    const btn = $('btnOptimizar');
    btn.disabled = true;
    try {
      if (estado.osrm) {
        btn.textContent = 'Consultando calles…';
        try {
          dist = await matrizOSRM(puntos);
          if (mia !== corrida) return;
          fuente = 'osrm';
        } catch (e) {
          avisar('No se pudo consultar OSRM (' + e.message + '). Se usa Haversine × factor de desvío.', true, 6000);
        }
      }
      btn.textContent = 'Optimizando…';
      await esperar(0);
      if (mia !== corrida) return;
      const r = Motor.resolver(estado.deposito, estado.paradas, estado.flota, dist);
      const nueva = { ...r, ids: estado.paradas.map((p) => p.id), puntos, fuente, geometrias: [] };
      nueva.geometrias = r.rutas.map((_, v) => lineaRecta(v, nueva));
      if (fuente === 'osrm') {
        btn.textContent = 'Trazando calles…';
        for (let v = 0; v < r.rutas.length; v++) {
          try {
            nueva.geometrias[v] = await geometriaOSRM(lineaRecta(v, nueva).map(([lat, lon]) => ({ lat, lon })));
          } catch (e) { /* queda la línea recta */ }
          if (mia !== corrida) return;
          await esperar(150);
        }
      }
      solucion = nueva;
      renderTodo();
      if (!silencioso) {
        const k = r.kpi, b = r.base.kpi;
        const ahorro = b.km ? 1 - k.km / b.km : 0;
        avisar(`Listo: ${k.vehiculos} ${k.vehiculos === 1 ? 'vehículo' : 'vehículos'}, ${fmt(k.km)} km, ${pct(ahorro)} menos que sin optimizar.`);
        seleccionarTab('resultados');
      }
    } finally {
      if (mia === corrida) {
        btn.disabled = false;
        btn.textContent = 'Optimizar rutas';
      }
    }
  }

  /* Cada cambio re-optimiza solo (con OSRM se espera un momento para no saturar el servicio). */
  function cambio() {
    guardar();
    renderLista();
    if (solucion) {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => optimizar({ silencioso: true }), estado.osrm ? 700 : 250);
    } else {
      solucion = null;
      detenerSimulacion();
      renderTodo();
    }
  }

  /* ---------- KPIs ---------- */
  function renderKpis() {
    const caja = $('kpis');
    if (!solucion) {
      caja.innerHTML = '<p class="vacio">Elegí un escenario o cargá tus paradas y tocá <b>Optimizar rutas</b>.</p>';
      return;
    }
    const k = solucion.kpi, b = solucion.base.kpi;
    const dif = (a, base, menosEsMejor = true) => {
      if (!base) return '<small>&nbsp;</small>';
      const x = (a - base) / base;
      if (Math.abs(x) < 0.005) return '<small>igual que sin optimizar</small>';
      const bien = menosEsMejor ? x < 0 : x > 0;
      return `<small class="${bien ? 'bien' : 'mal'}">${x < 0 ? '−' : '+'}${fmt(Math.abs(x) * 100)} % vs sin optimizar</small>`;
    };
    const tiles = [
      ['Distancia total', `${fmt(k.km)} km`, dif(k.km, b.km)],
      ['Vehículos', `${k.vehiculos} de ${estado.flota.vehiculos}`, k.vehiculos > estado.flota.vehiculos ? '<small class="mal">faltan vehículos</small>' : `<small>uso de capacidad ${estado.flota.capacidad ? pct(k.utilizacion) : '—'}</small>`],
      ['Costo operativo', pesos(k.costo), dif(k.costo, b.costo)],
      ['Costo por entrega', pesos(k.costoPorEntrega), `<small>${k.entregas} entregas</small>`],
      ['Entregas a tiempo', pct(k.puntualidad), k.tardias ? `<small class="mal">${k.tardias} fuera de ventana</small>` : `<small class="bien">sin atrasos${b.tardias ? ` (antes ${b.tardias})` : ''}</small>`],
      ['Emisiones CO₂', `${fmt(k.co2)} kg`, `<small>${fmt(k.litros)} L de gasoil</small>`],
    ];
    caja.innerHTML = tiles.map(([t, v, s]) => `<div class="kpi"><span>${t}</span><b>${v}</b>${s}</div>`).join('');
  }

  /* ---------- Resultados ---------- */
  function linkRutaGoogle(v) {
    // Google Maps admite ~10 puntos por link: si hay más, se muestran por tramos.
    const pts = lineaRecta(v);
    const tramos = [];
    for (let i = 0; i < pts.length - 1; i += 9) tramos.push(pts.slice(i, i + 10));
    return tramos.map((t) => 'https://www.google.com/maps/dir/' + t.map(([la, lo]) => `${la},${lo}`).join('/'));
  }

  function renderResultados() {
    const caja = $('resultados');
    if (!solucion) {
      caja.innerHTML = '<p class="ayuda">Todavía no hay una solución calculada. Tocá <b>Optimizar rutas</b>.</p>';
      return;
    }
    const k = solucion.kpi, b = solucion.base.kpi, f = estado.flota;
    const alertas = [];
    if (k.vehiculos > f.vehiculos) {
      alertas.push(`La solución necesita <b>${k.vehiculos} vehículos</b> y la flota tiene ${f.vehiculos}. Sumá vehículos, aumentá la capacidad o extendé la jornada.`);
    }
    const largas = k.evaluaciones.filter((e) => f.jornadaHoras && e.duracion > f.jornadaHoras * 60).length;
    if (largas) alertas.push(`${largas} ${largas === 1 ? 'ruta excede' : 'rutas exceden'} la jornada de ${f.jornadaHoras} h aun con una sola parada.`);

    const maxKm = Math.max(k.km, b.km) || 1;
    const maxCosto = Math.max(k.costo, b.costo) || 1;
    const barra = (titulo, base, opt, texto) => `
      <div class="comp-fila"><span>${titulo}</span>
        <div class="barra-h"><i style="width:${(base.v / base.max) * 100}%"></i><em>Sin optimizar · ${texto(base.v)}</em></div>
        <div class="barra-h"><i class="opt" style="width:${(opt / base.max) * 100}%"></i><em>Optimizado · ${texto(opt)}</em></div>
      </div>`;

    const ids = solucion.ids;
    const paradaPorNodo = (n) => estado.paradas.find((p) => p.id === ids[n - 1]) || { nombre: '¿?' };

    const vehiculos = solucion.rutas.map((ruta, v) => {
      const ev = k.evaluaciones[v];
      const uso = f.capacidad ? ev.carga / f.capacidad : 0;
      const items = ev.paradas.map((pa, i) => {
        const p = paradaPorNodo(pa.nodo);
        const vent = p.ventanaInicio || p.ventanaFin ? `${esc(p.ventanaInicio || '…')}–${esc(p.ventanaFin || '…')}` : 'sin ventana';
        const estadoTxt = pa.atraso > 0.5 ? `<span class="tarde">+${fmt(pa.atraso)} min</span>` : (pa.espera > 0.5 ? `<span class="ok">espera ${fmt(pa.espera)} min</span>` : '');
        return `<li><span class="n">${i + 1}</span><span class="hora">${Motor.minAHhmm(pa.llegada)}</span><span>${esc(p.nombre)}<br><span class="vent">${fmt(p.demanda)} kg · ${vent}</span></span>${estadoTxt}</li>`;
      }).join('');
      const links = linkRutaGoogle(v).map((u, i, arr) => `<a href="${u}" target="_blank" rel="noopener">Abrir en Google Maps${arr.length > 1 ? ` (tramo ${i + 1})` : ''}</a>`).join('');
      return `
        <details class="vehiculo" ${v === 0 ? 'open' : ''}>
          <summary>
            <span class="color" style="background:${colorDe(v)}"></span>
            <h3>Vehículo ${v + 1}</h3>
            <span class="dato">${fmt(ev.km, 1)} km · ${fmt(ev.duracion / 60, 1)} h</span>
            <div class="uso">
              <div class="uso-barra"><i style="width:${Math.min(100, uso * 100)}%;background:${colorDe(v)}"></i></div>
              <span class="ayuda">${ruta.length} paradas · ${fmt(ev.carga)} kg${f.capacidad ? ` de ${fmt(f.capacidad)} (${pct(uso)})` : ''} · vuelve ${Motor.minAHhmm(ev.fin)}</span>
            </div>
          </summary>
          <ol class="itinerario">${items}</ol>
          <div class="links">${links}</div>
        </details>`;
    }).join('');

    caja.innerHTML = `
      ${alertas.map((a) => `<div class="alerta">${a}</div>`).join('')}
      <div class="resumen">
        <h2>${pct(b.km ? 1 - k.km / b.km : 0)} menos de recorrido</h2>
        <p class="ayuda">Comparado con despachar las paradas en el orden de la lista.</p>
        <div class="comparacion">
          ${barra('Kilómetros', { v: b.km, max: maxKm }, k.km, (x) => fmt(x) + ' km')}
          ${barra('Costo operativo', { v: b.costo, max: maxCosto }, k.costo, pesos)}
        </div>
      </div>
      ${vehiculos}
      <p class="metodo">Distancias: ${solucion.fuente === 'osrm' ? 'red vial real (OSRM sobre OpenStreetMap)' : `línea recta Haversine × ${f.factorDesvio}`}. Algoritmo: ahorros de Clarke &amp; Wright + 2-opt y Or-opt. Calculado en ${solucion.ms} ms.</p>`;
  }

  /* ---------- Lista de paradas ---------- */
  function renderLista() {
    $('cuentaParadas').textContent = `(${estado.paradas.length})`;
    const d = estado.deposito;
    const filas = estado.paradas.map((p) => `
      <div class="parada" data-id="${p.id}">
        <div class="parada-cab">
          <label class="oculto" for="n-${p.id}">Nombre</label>
          <input id="n-${p.id}" type="text" data-campo="nombre" value="${esc(p.nombre)}">
          <button class="texto" data-accion="centrar" title="Ver en el mapa">Ver</button>
          <button class="texto" data-accion="deposito" title="Usar como depósito">CD</button>
          <button class="texto" data-accion="borrar" title="Eliminar parada" aria-label="Eliminar ${esc(p.nombre)}">✕</button>
        </div>
        <div class="parada-campos">
          <label>Demanda kg<input type="number" min="0" step="10" data-campo="demanda" value="${esc(p.demanda)}"></label>
          <label>Desde<input type="time" data-campo="ventanaInicio" value="${esc(p.ventanaInicio)}"></label>
          <label>Hasta<input type="time" data-campo="ventanaFin" value="${esc(p.ventanaFin)}"></label>
        </div>
      </div>`).join('');
    $('listaParadas').innerHTML = `
      <div class="parada deposito">
        <div class="parada-cab"><span class="etiqueta">Depósito</span>
          <label class="oculto" for="n-dep">Nombre del depósito</label>
          <input id="n-dep" type="text" data-campo="depnombre" value="${esc(d.nombre)}">
        </div>
        <p class="ayuda" style="margin:6px 0 0">${d.lat.toFixed(4)}, ${d.lon.toFixed(4)} · arrastrá el cuadrado CD en el mapa para moverlo</p>
      </div>${filas || '<p class="ayuda">No hay paradas. Buscá una dirección, importá un CSV o activá “Agregar con clic en el mapa”.</p>'}`;
  }

  $('listaParadas').addEventListener('change', (e) => {
    const campo = e.target.dataset.campo;
    if (!campo) return;
    if (campo === 'depnombre') {
      estado.deposito.nombre = e.target.value.trim() || 'Depósito';
      guardar();
      dibujarParadas();
      return;
    }
    const id = +e.target.closest('.parada').dataset.id;
    const p = estado.paradas.find((x) => x.id === id);
    if (!p) return;
    p[campo] = campo === 'demanda' ? Math.max(0, Number(e.target.value) || 0) : e.target.value.trim();
    if (campo === 'nombre') { guardar(); dibujarParadas(); renderResultados(); return; }
    cambio();
  });

  $('listaParadas').addEventListener('click', (e) => {
    const accion = e.target.dataset.accion;
    if (!accion) return;
    const id = +e.target.closest('.parada').dataset.id;
    const i = estado.paradas.findIndex((x) => x.id === id);
    if (i < 0) return;
    const p = estado.paradas[i];
    if (accion === 'centrar') {
      mapa.setView([p.lat, p.lon], Math.max(mapa.getZoom(), 13));
      marcadores.get(id)?.openPopup();
      return;
    }
    if (accion === 'borrar') estado.paradas.splice(i, 1);
    if (accion === 'deposito') {
      const viejo = estado.deposito;
      estado.deposito = { nombre: p.nombre, lat: p.lat, lon: p.lon };
      estado.paradas.splice(i, 1, { id: uid++, nombre: viejo.nombre, lat: viejo.lat, lon: viejo.lon, demanda: 0, ventanaInicio: '', ventanaFin: '' });
    }
    cambio();
    if (!solucion) dibujarParadas();
  });

  function agregarParada(nombre, lat, lon) {
    estado.paradas.push({ id: uid++, nombre, lat: +lat.toFixed(6), lon: +lon.toFixed(6), demanda: 100, ventanaInicio: '', ventanaFin: '' });
    cambio();
    if (!solucion) dibujarParadas();
  }

  /* ---------- Flota ---------- */
  const CAMPOS_FLOTA = ['vehiculos', 'capacidad', 'velocidad', 'salida', 'jornadaHoras', 'servicioMin', 'consumo', 'precioLitro', 'costoHora', 'costoFijo', 'factorDesvio'];
  function renderFlota() {
    for (const c of CAMPOS_FLOTA) $('f-' + c).value = estado.flota[c] ?? '';
    $('f-regreso').checked = estado.flota.regreso !== false;
    $('f-osrm').checked = !!estado.osrm;
  }
  $('formFlota').addEventListener('change', (e) => {
    const c = e.target.id.replace('f-', '');
    if (c === 'osrm') {
      estado.osrm = e.target.checked;
      guardar();
      if (solucion) optimizar({ silencioso: true });
      return;
    }
    if (c === 'regreso') estado.flota.regreso = e.target.checked;
    else if (c === 'salida') estado.flota.salida = e.target.value || '07:00';
    else estado.flota[c] = Math.max(0, Number(e.target.value) || 0);
    if (c === 'vehiculos') estado.flota.vehiculos = Math.max(1, Math.round(estado.flota.vehiculos));
    if (c === 'velocidad' && !estado.flota.velocidad) estado.flota.velocidad = 5;
    if (c === 'factorDesvio' && estado.flota.factorDesvio < 1) estado.flota.factorDesvio = 1;
    renderFlota();
    if (solucion) {
      // Los costos no cambian el ruteo, pero sí los indicadores: se re-optimiza igual.
      cambio();
    } else guardar();
  });
  $('formFlota').addEventListener('submit', (e) => e.preventDefault());

  /* ---------- Búsqueda de direcciones (Nominatim) ---------- */
  $('formBuscar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('buscar').value.trim();
    const lista = $('resultadosBusqueda');
    if (!q) return;
    lista.innerHTML = '<li class="ayuda">Buscando…</li>';
    try {
      const b = mapa.getBounds();
      const url = `${NOMINATIM}?format=jsonv2&limit=5&accept-language=es&q=${encodeURIComponent(q)}` +
        `&viewbox=${b.getWest()},${b.getNorth()},${b.getEast()},${b.getSouth()}`;
      const datos = await pedirJSON(url, 12000);
      if (!datos.length) { lista.innerHTML = '<li class="ayuda">Sin resultados.</li>'; return; }
      lista.innerHTML = '';
      for (const r of datos) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = r.display_name;
        btn.addEventListener('click', () => {
          const nombre = (r.name || r.display_name.split(',')[0]).slice(0, 60);
          agregarParada(nombre, +r.lat, +r.lon);
          mapa.setView([+r.lat, +r.lon], Math.max(mapa.getZoom(), 13));
          lista.innerHTML = '';
          $('buscar').value = '';
        });
        li.appendChild(btn);
        lista.appendChild(li);
      }
    } catch (err) {
      lista.innerHTML = '';
      avisar('No se pudo buscar la dirección (' + err.message + ').', true);
    }
  });

  /* ---------- Agregar con clic ---------- */
  $('btnModoAgregar').addEventListener('click', () => {
    modoAgregar = !modoAgregar;
    $('btnModoAgregar').setAttribute('aria-pressed', modoAgregar);
    $('mapa').classList.toggle('agregando', modoAgregar);
    if (modoAgregar) avisar('Hacé clic en el mapa para agregar paradas.');
  });
  mapa.on('click', (e) => {
    if (!modoAgregar) return;
    agregarParada(`Parada ${estado.paradas.length + 1}`, e.latlng.lat, e.latlng.lng);
  });

  $('btnVaciar').addEventListener('click', () => {
    estado.paradas = [];
    solucion = null;
    guardar();
    renderTodo();
  });

  /* ---------- Importar CSV ---------- */
  function parsearCSV(texto) {
    const lineas = texto.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    if (!lineas.length) return [];
    const delim = (lineas[0].match(/;/g) || []).length > (lineas[0].match(/,/g) || []).length ? ';' : ',';
    const partir = (l) => {
      const out = []; let cur = ''; let q = false;
      for (let i = 0; i < l.length; i++) {
        const ch = l[i];
        if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
        else if (ch === delim && !q) { out.push(cur); cur = ''; }
        else cur += ch;
      }
      out.push(cur);
      return out.map((s) => s.trim());
    };
    const cab = partir(lineas[0]).map((h) => h.toLowerCase());
    return lineas.slice(1).map((l) => Object.fromEntries(partir(l).map((v, i) => [cab[i], v])));
  }

  $('archivoCsv').addEventListener('change', async (e) => {
    const archivo = e.target.files[0];
    e.target.value = '';
    if (!archivo) return;
    const num = (s) => Number(String(s ?? '').replace(',', '.'));
    const filas = parsearCSV(await archivo.text())
      .map((f) => ({ ...f, lat: num(f.lat ?? f.latitud), lon: num(f.lon ?? f.lng ?? f.longitud) }))
      .filter((f) => isFinite(f.lat) && isFinite(f.lon) && Math.abs(f.lat) <= 90 && Math.abs(f.lon) <= 180 && !(f.lat === 0 && f.lon === 0));
    if (filas.length < 2) {
      avisar('El CSV necesita columnas nombre, lat, lon y al menos dos filas válidas.', true, 6000);
      return;
    }
    let iDep = filas.findIndex((f) => (f.tipo || '').toLowerCase() === 'deposito');
    if (iDep < 0) iDep = 0;
    const [dep] = filas.splice(iDep, 1);
    estado.deposito = { nombre: dep.nombre || 'Depósito', lat: dep.lat, lon: dep.lon };
    estado.paradas = filas.map((f, i) => ({
      id: uid++, nombre: f.nombre || `Parada ${i + 1}`, lat: f.lat, lon: f.lon,
      demanda: num(f.demanda) || 0, ventanaInicio: f.ventana_inicio || '', ventanaFin: f.ventana_fin || '',
    }));
    estado.escenario = 'propio';
    solucion = null;
    guardar();
    renderTodo();
    encuadrar();
    avisar(`Importadas ${estado.paradas.length} paradas. Revisá la flota y tocá “Optimizar rutas”.`, false, 5000);
  });

  /* ---------- Exportar ---------- */
  function descargar(nombre, contenido, tipo) {
    const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const celda = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
  const aCSV = (filas) => filas.map((f) => f.map(celda).join(',')).join('\n') + '\n';

  function filasHoja() {
    const filas = [['vehiculo', 'orden', 'nombre', 'lat', 'lon', 'demanda_kg', 'carga_acumulada_kg', 'llegada', 'ventana', 'atraso_min', 'km_tramo', 'link_maps']];
    solucion.rutas.forEach((ruta, v) => {
      solucion.kpi.evaluaciones[v].paradas.forEach((pa, i) => {
        const p = estado.paradas.find((x) => x.id === solucion.ids[pa.nodo - 1]);
        filas.push([v + 1, i + 1, p.nombre, p.lat, p.lon, p.demanda, pa.cargaAcum, Motor.minAHhmm(pa.llegada),
          p.ventanaInicio || p.ventanaFin ? `${p.ventanaInicio}-${p.ventanaFin}` : '', Math.round(pa.atraso),
          pa.kmTramo.toFixed(1), `https://www.google.com/maps?q=${p.lat},${p.lon}`]);
      });
    });
    return filas;
  }

  function geojson() {
    const d = estado.deposito;
    const features = [{ type: 'Feature', geometry: { type: 'Point', coordinates: [d.lon, d.lat] }, properties: { tipo: 'deposito', nombre: d.nombre } }];
    solucion.rutas.forEach((ruta, v) => {
      const ev = solucion.kpi.evaluaciones[v];
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: solucion.geometrias[v].map(([la, lo]) => [lo, la]) },
        properties: { tipo: 'ruta', vehiculo: v + 1, color: colorDe(v), km: +ev.km.toFixed(1), horas: +(ev.duracion / 60).toFixed(2), carga_kg: ev.carga },
      });
      ev.paradas.forEach((pa, i) => {
        const p = estado.paradas.find((x) => x.id === solucion.ids[pa.nodo - 1]);
        features.push({
          type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
          properties: { tipo: 'parada', nombre: p.nombre, vehiculo: v + 1, orden: i + 1, demanda_kg: p.demanda, llegada: Motor.minAHhmm(pa.llegada), atraso_min: Math.round(pa.atraso) },
        });
      });
    });
    return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
  }

  function imprimir() {
    const k = solucion.kpi;
    const secciones = solucion.rutas.map((ruta, v) => {
      const ev = k.evaluaciones[v];
      const filas = ev.paradas.map((pa, i) => {
        const p = estado.paradas.find((x) => x.id === solucion.ids[pa.nodo - 1]);
        return `<tr><td>${i + 1}</td><td>${Motor.minAHhmm(pa.llegada)}</td><td>${esc(p.nombre)}</td><td>${fmt(p.demanda)} kg</td><td>${esc(p.ventanaInicio)}–${esc(p.ventanaFin)}</td><td>${pa.atraso > 0.5 ? fmt(pa.atraso) + ' min tarde' : ''}</td><td></td></tr>`;
      }).join('');
      return `<section><h2>Vehículo ${v + 1} · ${fmt(ev.km, 1)} km · ${fmt(ev.carga)} kg · sale ${estado.flota.salida} de ${esc(estado.deposito.nombre)}</h2>
        <table><thead><tr><th>#</th><th>Llegada</th><th>Cliente</th><th>Carga</th><th>Ventana</th><th>Obs.</th><th>Firma</th></tr></thead><tbody>${filas}</tbody></table></section>`;
    }).join('');
    $('impresion').innerHTML = `<h1>Hoja de ruta · ${new Date().toLocaleDateString('es-AR')}</h1>
      <p>${k.vehiculos} vehículos · ${fmt(k.km)} km · costo estimado ${pesos(k.costo)}</p>${secciones}`;
    window.print();
  }

  $('btnExportar').addEventListener('click', (e) => {
    e.stopPropagation();
    const m = $('menuExportar');
    m.hidden = !m.hidden;
    $('btnExportar').setAttribute('aria-expanded', String(!m.hidden));
  });
  document.addEventListener('click', () => { $('menuExportar').hidden = true; $('btnExportar').setAttribute('aria-expanded', 'false'); });
  $('menuExportar').addEventListener('click', (e) => {
    const tipo = e.target.dataset.exp;
    if (!tipo) return;
    if (tipo === 'paradas') {
      const d = estado.deposito;
      const filas = [['nombre', 'lat', 'lon', 'demanda', 'ventana_inicio', 'ventana_fin', 'tipo'], [d.nombre, d.lat, d.lon, 0, '', '', 'deposito'],
        ...estado.paradas.map((p) => [p.nombre, p.lat, p.lon, p.demanda, p.ventanaInicio, p.ventanaFin, ''])];
      descargar('paradas.csv', aCSV(filas), 'text/csv;charset=utf-8');
      return;
    }
    if (!solucion) { avisar('Primero optimizá las rutas.', true); return; }
    if (tipo === 'hoja') descargar('hoja_de_ruta.csv', '\uFEFF' + aCSV(filasHoja()), 'text/csv;charset=utf-8');
    if (tipo === 'geojson') descargar('rutas.geojson', geojson(), 'application/geo+json');
    if (tipo === 'imprimir') imprimir();
  });

  /* ---------- Simulación de la jornada ---------- */
  function largoPolilinea(pts) {
    const acum = [0];
    for (let i = 1; i < pts.length; i++) {
      acum.push(acum[i - 1] + Motor.haversine({ lat: pts[i - 1][0], lon: pts[i - 1][1] }, { lat: pts[i][0], lon: pts[i][1] }));
    }
    return acum;
  }

  function puntoEn(pts, acum, frac) {
    const objetivo = frac * acum[acum.length - 1];
    let i = 1;
    while (i < acum.length - 1 && acum[i] < objetivo) i++;
    const tramo = acum[i] - acum[i - 1] || 1;
    const t = Math.min(1, Math.max(0, (objetivo - acum[i - 1]) / tramo));
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
  }

  function lineaDeTiempo(v) {
    // Tramos [t0, t1, kmDesde, kmHasta] del vehículo v.
    const ctx = solucion.ctx;
    const ev = solucion.kpi.evaluaciones[v];
    const minPorKm = 60 / ctx.velocidad;
    const tramos = [];
    let t = ctx.salida, km = 0;
    ev.paradas.forEach((pa) => {
      tramos.push([t, t + pa.kmTramo * minPorKm, km, km + pa.kmTramo]);
      km += pa.kmTramo;
      t = pa.llegada + (ctx.nodos[pa.nodo].servicio || 0);
    });
    if (ev.kmRegreso) tramos.push([t, t + ev.kmRegreso * minPorKm, km, km + ev.kmRegreso]);
    return { tramos, kmTotal: ev.km, fin: ev.fin };
  }

  function posicion(v, tMin) {
    const { tramos, kmTotal } = sim.lineas[v];
    let km = 0;
    for (const [t0, t1, k0, k1] of tramos) {
      if (tMin < t0) break;
      km = tMin >= t1 ? k1 : k0 + ((tMin - t0) / (t1 - t0 || 1)) * (k1 - k0);
    }
    const { pts, acum } = sim.geo[v];
    return puntoEn(pts, acum, kmTotal ? km / kmTotal : 0);
  }

  function iniciarSimulacion() {
    if (!solucion) return;
    if (sim) { detenerSimulacion(); return; }
    const lineas = solucion.rutas.map((_, v) => lineaDeTiempo(v));
    const geo = solucion.geometrias.map((pts) => ({ pts, acum: largoPolilinea(pts) }));
    const inicio = solucion.ctx.salida;
    const fin = Math.max(...lineas.map((l) => l.fin));
    const camiones = solucion.rutas.map((_, v) => L.marker(geo[v].pts[0], {
      icon: L.divIcon({ className: '', html: `<div class="camion" style="background:${colorDe(v)}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
      interactive: false, zIndexOffset: 2000,
    }).addTo(capaSim));
    sim = { lineas, geo, inicio, fin, camiones, t0: performance.now(), raf: 0 };
    $('btnSimular').textContent = 'Detener simulación';
    $('reloj').hidden = false;
    const entregas = [];
    solucion.rutas.forEach((_, v) => solucion.kpi.evaluaciones[v].paradas.forEach((pa) => entregas.push([pa.llegada, solucion.ids[pa.nodo - 1]])));
    document.querySelectorAll('.pin').forEach((el) => el.classList.remove('entregado'));

    const paso = (ahora) => {
      const frac = Math.min(1, (ahora - sim.t0) / DURACION_SIM_MS);
      const t = inicio + frac * (fin - inicio);
      $('reloj').textContent = Motor.minAHhmm(t);
      sim.camiones.forEach((c, v) => c.setLatLng(posicion(v, t)));
      for (const [llegada, id] of entregas) {
        if (t >= llegada) marcadores.get(id)?.getElement()?.querySelector('.pin')?.classList.add('entregado');
      }
      if (frac < 1) sim.raf = requestAnimationFrame(paso);
      else setTimeout(detenerSimulacion, 1500);
    };
    sim.raf = requestAnimationFrame(paso);
  }

  function detenerSimulacion() {
    if (!sim) return;
    cancelAnimationFrame(sim.raf);
    capaSim.clearLayers();
    sim = null;
    $('reloj').hidden = true;
    $('btnSimular').textContent = 'Simular jornada';
    document.querySelectorAll('.pin').forEach((el) => el.classList.remove('entregado'));
  }
  $('btnSimular').addEventListener('click', iniciarSimulacion);

  /* ---------- Pestañas y escenarios ---------- */
  function seleccionarTab(nombre) {
    document.querySelectorAll('.pestanas button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === nombre)));
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + nombre; });
  }
  document.querySelector('.pestanas').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) seleccionarTab(b.dataset.tab);
  });

  function renderEscenarios() {
    const opciones = ESCENARIOS.map((e) => `<option value="${e.id}">${esc(e.nombre)}</option>`);
    if (estado.escenario === 'propio') opciones.push('<option value="propio">Mis paradas (importadas)</option>');
    $('escenario').innerHTML = opciones.join('');
    $('escenario').value = estado.escenario;
  }
  $('escenario').addEventListener('change', (e) => {
    const esc = ESCENARIOS.find((x) => x.id === e.target.value);
    if (!esc) return;
    const osrm = estado.osrm;
    estado = desdeEscenario(esc);
    estado.osrm = osrm;
    solucion = null;
    guardar();
    renderTodo();
    encuadrar();
    optimizar();
  });

  $('btnOptimizar').addEventListener('click', () => optimizar());

  function renderTodo() {
    renderEscenarios();
    renderKpis();
    renderResultados();
    renderLista();
    renderFlota();
    dibujarParadas();
    dibujarRutas();
    $('btnSimular').disabled = !solucion;
  }

  /* ---------- Inicio ---------- */
  estado = restaurar() || desdeEscenario(ESCENARIOS[0]);
  renderTodo();
  encuadrar();
  optimizar({ silencioso: true });
})();
