// Tests del motor de ruteo: `node --test tests/motor.test.js`
const test = require('node:test');
const assert = require('node:assert');
const Motor = require('../docs/js/motor.js');

global.window = {};
require('../docs/js/escenarios.js');
const ESCENARIOS = global.window.ESCENARIOS;

const aParadas = (e) => e.paradas.map(([nombre, lat, lon, demanda, ventanaInicio, ventanaFin]) =>
  ({ nombre, lat, lon, demanda, ventanaInicio, ventanaFin }));

test('Haversine: Buenos Aires–Córdoba ≈ 646 km', () => {
  const d = Motor.haversine({ lat: -34.6037, lon: -58.3816 }, { lat: -31.4201, lon: -64.1888 });
  assert.ok(Math.abs(d - 646) < 5, `distancia ${d}`);
});

test('Conversión de horarios', () => {
  assert.strictEqual(Motor.hhmmAMin('08:30'), 510);
  assert.strictEqual(Motor.hhmmAMin(''), null);
  assert.strictEqual(Motor.hhmmAMin('25:00'), null);
  assert.strictEqual(Motor.minAHhmm(510), '08:30');
  assert.strictEqual(Motor.minAHhmm(1440 + 70), '+1d 01:10');
});

for (const esc of ESCENARIOS) {
  test(`Escenario ${esc.id}: solución válida y mejor que la línea base`, () => {
    const paradas = aParadas(esc);
    const sol = Motor.resolver(esc.deposito, paradas, esc.flota);
    const visitadas = sol.rutas.flat().sort((a, b) => a - b);
    assert.deepStrictEqual(visitadas, paradas.map((_, i) => i + 1), 'cada parada se visita una sola vez');
    for (const ev of sol.kpi.evaluaciones) {
      if (esc.flota.capacidad) assert.ok(ev.carga <= esc.flota.capacidad, 'respeta la capacidad');
      if (esc.flota.jornadaHoras) assert.ok(ev.duracion <= esc.flota.jornadaHoras * 60 + 1e-6, 'respeta la jornada');
    }
    assert.ok(sol.kpi.km <= sol.base.kpi.km + 1e-6, `optimizado ${sol.kpi.km} vs base ${sol.base.kpi.km}`);
    console.log(`  ${esc.id}: ${sol.kpi.vehiculos} vehículos, ${sol.kpi.km.toFixed(1)} km (base ${sol.base.kpi.km.toFixed(1)} km), tardías ${sol.kpi.tardias} (base ${sol.base.kpi.tardias}), ${sol.ms} ms`);
  });
}

test('2-opt elimina un cruce evidente', () => {
  const pts = [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }, { lat: 1, lon: 0 }];
  const ctx = Motor.crearContexto(pts[0], pts.slice(1), { velocidad: 50, factorDesvio: 1 });
  const cruzada = [2, 1, 3];
  const mejor = Motor.mejorarRuta(cruzada, ctx);
  assert.ok(Motor.evaluarRuta(mejor, ctx).km < Motor.evaluarRuta(cruzada, ctx).km);
});
