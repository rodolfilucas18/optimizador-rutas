import json
import shutil
import subprocess
from pathlib import Path

import pytest

from planificador import Flota, Parada, haversine_km, punto_medio, resolver
from planificador.archivos import a_geojson, hoja_de_ruta, leer_csv
from planificador.ruteo import hhmm_a_min, min_a_hhmm

RAIZ = Path(__file__).resolve().parent.parent
AMBA = RAIZ / "rutas" / "reparto_amba.csv"
FLOTA_AMBA = Flota(capacidad=1500, velocidad=22, salida="07:00", jornada_horas=9, servicio_min=8,
                   consumo=12, precio_litro=1600, costo_hora=9000, costo_fijo=25000, factor_desvio=1.35)


def test_haversine_buenos_aires_cordoba():
    assert haversine_km(-34.6037, -58.3816, -31.4201, -64.1888) == pytest.approx(646, abs=5)


def test_haversine_es_simetrica_y_cero_en_el_mismo_punto():
    assert haversine_km(-34.6, -58.4, -34.6, -58.4) == 0
    assert haversine_km(-34.6, -58.4, -24.8, -65.4) == pytest.approx(haversine_km(-24.8, -65.4, -34.6, -58.4))


def test_punto_medio_sobre_el_ecuador():
    assert punto_medio(0, 0, 0, 90) == (0, 45)


@pytest.mark.parametrize("texto,minutos", [("08:30", 510), ("0:05", 5), ("", None), ("25:00", None), ("abc", None)])
def test_hhmm_a_min(texto, minutos):
    assert hhmm_a_min(texto) == minutos


def test_min_a_hhmm_pasada_la_medianoche():
    assert min_a_hhmm(1440 + 70) == "+1d 01:10"


def test_lee_csv_con_deposito_marcado():
    deposito, paradas = leer_csv(AMBA)
    assert deposito.nombre == "CD Barracas"
    assert len(paradas) == 24
    assert paradas[0].ventana_inicio == "08:00"


def test_lee_el_formato_original_del_proyecto():
    deposito, paradas = leer_csv(RAIZ / "rutas" / "ejemplo.csv")
    assert deposito.nombre == "Buenos Aires"
    assert [p.nombre for p in paradas][:2] == ["Córdoba", "Mendoza"]


def test_optimizacion_respeta_restricciones_y_ahorra():
    deposito, paradas = leer_csv(AMBA)
    sol = resolver(deposito, paradas, FLOTA_AMBA)
    visitadas = sorted(i for r in sol.rutas for i in r)
    assert visitadas == list(range(1, len(paradas) + 1))
    for ev in sol.evaluaciones:
        assert ev.carga <= FLOTA_AMBA.capacidad
        assert ev.duracion <= FLOTA_AMBA.jornada_horas * 60
    assert sol.kpi["km"] < sol.base_kpi["km"]
    assert sol.kpi["tardias"] <= sol.base_kpi["tardias"]
    assert sol.ahorro_pct > 0.2


def test_ruta_unica_sin_capacidad():
    deposito, paradas = leer_csv(RAIZ / "rutas" / "ejemplo.csv")
    flota = Flota(capacidad=0, jornada_horas=0, regreso=False, factor_desvio=1.0, velocidad=70)
    sol = resolver(deposito, paradas, flota)
    assert len(sol.rutas) == 1
    assert sol.kpi["km"] < sol.base_kpi["km"]


def test_exportaciones():
    deposito, paradas = leer_csv(AMBA)
    sol = resolver(deposito, paradas, FLOTA_AMBA)
    filas = hoja_de_ruta(deposito, paradas, sol)
    assert len(filas) == len(paradas)
    gj = a_geojson(deposito, paradas, sol)
    tipos = [f["properties"]["tipo"] for f in gj["features"]]
    assert tipos.count("ruta") == len(sol.rutas)
    assert tipos.count("parada") == len(paradas)
    json.dumps(gj)


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js no instalado")
def test_python_y_la_app_web_dan_el_mismo_resultado():
    """El motor en Python y el de la app web (motor.js) tienen que coincidir."""
    deposito, paradas = leer_csv(AMBA)
    sol = resolver(deposito, paradas, FLOTA_AMBA)
    script = f"""
      global.window = {{}};
      require({json.dumps(str(RAIZ / 'docs/js/escenarios.js'))});
      const M = require({json.dumps(str(RAIZ / 'docs/js/motor.js'))});
      const e = window.ESCENARIOS.find(x => x.id === 'amba');
      const p = e.paradas.map(([nombre, lat, lon, demanda, ventanaInicio, ventanaFin]) =>
        ({{nombre, lat, lon, demanda, ventanaInicio, ventanaFin}}));
      const s = M.resolver(e.deposito, p, e.flota);
      console.log(JSON.stringify({{km: s.kpi.km, rutas: s.rutas}}));
    """
    salida = json.loads(subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True).stdout)
    assert salida["km"] == pytest.approx(sol.kpi["km"], abs=0.1)
    assert salida["rutas"] == sol.rutas
