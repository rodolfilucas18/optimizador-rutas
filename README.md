# 🚚 Planificador de Rutas · Optimizador de reparto

[![Tests](https://github.com/rodolfilucas18/planificador-rutas/actions/workflows/tests.yml/badge.svg)](https://github.com/rodolfilucas18/planificador-rutas/actions/workflows/tests.yml)

**Mapa web interactivo para planificar y optimizar rutas de reparto.** Asigna paradas a una flota de vehículos con capacidad limitada, respeta ventanas horarias de entrega y jornada máxima, ordena cada recorrido y calcula costos, puntualidad y emisiones. Incluye un motor equivalente en **Python** con menú de consola, tests automáticos y exportación a GeoJSON.

### 👉 [Abrir la demo en vivo](https://rodolfilucas18.github.io/planificador-rutas/)

No requiere instalación: funciona en el navegador (computadora o celular).

---

## El problema que resuelve

Un centro de distribución tiene que entregar pedidos a decenas de clientes con una flota limitada. Cada cliente pide una cantidad de carga y, muchas veces, sólo recibe en cierto horario. Decidir **qué camión visita a qué cliente y en qué orden** a mano lleva tiempo y genera kilómetros de más, entregas tarde y vehículos medio vacíos.

Este es el **problema de ruteo de vehículos con capacidad y ventanas horarias** (CVRP-TW), uno de los problemas centrales de la logística de distribución y la última milla.

## Resultados con los escenarios de ejemplo

| Escenario | Paradas | Sin optimizar | Optimizado | Ahorro | Entregas tarde |
|---|---:|---:|---:|---:|---|
| Última milla en CABA y AMBA (camionetas de 1.500 kg) | 24 | 256 km · 4 vehículos | **132 km · 3 vehículos** | **−48 % km, −36 % costo** | 4 → **0** |
| Red troncal nacional (semirremolques de 28 t) | 17 | 15.360 km | **11.742 km** | **−24 % km, −23 % costo** | — |
| Ruta original del proyecto (6 ciudades) | 5 | 4.024 km | **3.032 km** | **−25 % km** | — |

"Sin optimizar" significa despachar en el orden de la lista, llenando cada vehículo hasta su capacidad. Los datos de demanda, horarios y costos son ficticios; las coordenadas son reales y aproximadas.

## ✨ Funcionalidades de la app web

- **Mapa interactivo** (Leaflet + OpenStreetMap): rutas por vehículo con colores, marcadores numerados según el orden de visita, depósito arrastrable.
- **Carga de paradas** de tres formas: buscando una dirección (geocodificación con Nominatim), haciendo clic en el mapa o importando un **CSV**.
- **Flota configurable**: cantidad de vehículos, capacidad en kg, velocidad promedio, hora de salida, jornada máxima, tiempo por entrega y regreso al depósito.
- **Optimización en milisegundos** y re-optimización automática al mover o editar una parada.
- **Recorridos por calles reales** con **OSRM** (Open Source Routing Machine sobre OpenStreetMap): la matriz de distancias y el trazado de cada ruta siguen la red vial. Si OSRM no responde, usa Haversine × factor de desvío y dibuja la ruta punteada.
- **Tablero de indicadores (KPIs)**: km totales, vehículos usados, costo operativo (combustible + chofer + costo fijo), costo por entrega, % de entregas a tiempo, uso de capacidad, litros de gasoil y kg de CO₂, todo comparado contra la versión sin optimizar.
- **Itinerario por vehículo** con hora estimada de llegada (ETA), esperas, atrasos, carga acumulada y link a Google Maps con el recorrido.
- **Simulación de la jornada**: los vehículos se mueven sobre el mapa con un reloj y las entregas se marcan a medida que se completan.
- **Alertas** cuando la flota no alcanza o una parada no se puede cumplir dentro de la jornada.
- **Exportación**: hoja de ruta en CSV (abre en Excel), rutas en **GeoJSON** (QGIS, ArcGIS, geojson.io), paradas en CSV y hoja de ruta imprimible para el chofer.
- Guarda tu trabajo en el navegador y es **responsive** (funciona en el celular).

## 🧠 Cómo funciona el algoritmo

1. **Matriz de distancias** entre el depósito y todas las paradas: fórmula de **Haversine** (distancia sobre la superficie terrestre) multiplicada por un factor de desvío vial, o la red de calles real con OSRM.
2. **Construcción con el algoritmo de ahorros de Clarke & Wright**: arranca con un viaje por cliente y va uniendo rutas según cuántos km se ahorran, siempre que no se pase la capacidad del vehículo ni la jornada máxima y no aumenten los atrasos.
3. **Mejora local** de cada ruta con **2-opt** (elimina cruces invirtiendo tramos) y **Or-opt** (reubica de a 1 a 3 paradas). La función objetivo suma km y penaliza los minutos de atraso.
4. **Simulación temporal** de cada ruta: llegada, espera si se llega antes de la ventana, atraso si se llega después, tiempo de descarga y regreso.

El mismo algoritmo está implementado en JavaScript (`docs/js/motor.js`, corre en el navegador) y en Python (`planificador/ruteo.py`). Un test verifica que **ambos den exactamente las mismas rutas**.

## 🖥️ Versión de consola (Python)

El menú original sigue disponible y ahora también optimiza repartos:

```text
1. Ver ruta actual             6. Ver análisis (Pandas)
2. Agregar destino             7. Exportar reporte
3. Eliminar destino            8. Optimizar reparto (flota, capacidad y ventanas horarias)
4. Nueva ruta                  9. Exportar reparto optimizado (hoja de ruta CSV + GeoJSON)
5. Cargar ruta existente       0. Salir
```

```bash
git clone https://github.com/rodolfilucas18/planificador-rutas.git
cd planificador-rutas
pip install -r requirements.txt
python main.py
```

También se puede usar como librería:

```python
from planificador import Flota, resolver
from planificador.archivos import leer_csv, exportar_geojson

deposito, paradas = leer_csv("rutas/reparto_amba.csv")
sol = resolver(deposito, paradas, Flota(capacidad=1500, velocidad=22, jornada_horas=9))
print(sol.kpi["km"], sol.kpi["vehiculos"], f"{sol.ahorro_pct:.0%}")
exportar_geojson("reparto.geojson", deposito, paradas, sol)
```

## 📄 Formato de los archivos CSV

```csv
nombre,lat,lon,demanda,ventana_inicio,ventana_fin,tipo
CD Barracas,-34.6455,-58.381,0,,,deposito
Almacén Palermo,-34.5889,-58.4304,180,08:00,11:00,
Kiosco Recoleta,-34.5875,-58.3974,40,,,
```

Sólo `nombre`, `lat` y `lon` son obligatorias, así que también funcionan los archivos del formato original (`rutas/ejemplo.csv`). Si no hay una fila con `tipo=deposito`, la primera fila es el depósito. Acepta `,` o `;` como separador.

## 🛠️ Tecnologías

- **JavaScript** (sin frameworks ni build), **Leaflet**, OpenStreetMap, **OSRM**, Nominatim
- **Python 3**: dataclasses, **Pandas**, **pytest**
- **GitHub Actions**: tests automáticos en cada cambio y publicación en **GitHub Pages**
- Formatos: CSV, GeoJSON

## 📁 Estructura del proyecto

```text
planificador-rutas/
├── docs/                    # App web (se publica en GitHub Pages)
│   ├── index.html
│   ├── css/app.css
│   └── js/
│       ├── motor.js         # Motor de ruteo: Haversine, Clarke & Wright, 2-opt, Or-opt, KPIs
│       ├── escenarios.js    # Escenarios de ejemplo
│       └── app.js           # Mapa, paneles, OSRM, importar/exportar, simulación
├── planificador/            # Paquete Python con el mismo motor
│   ├── geo.py               # Haversine, punto medio geodésico, links de Google Maps
│   ├── ruteo.py             # CVRP con ventanas horarias e indicadores
│   └── archivos.py          # CSV, hoja de ruta y GeoJSON
├── main.py                  # Menú de consola
├── datos.py · calculos.py · validacion.py
├── rutas/                   # Rutas de ejemplo (ejemplo.csv, reparto_amba.csv)
├── tests/                   # pytest + node:test
└── .github/workflows/       # CI y publicación
```

## 🚀 Próximas mejoras

- Ventanas horarias como restricción dura y flota heterogénea (vehículos de distinta capacidad).
- Mejora entre rutas (intercambio de paradas entre vehículos) con búsqueda tabú o recocido simulado.
- Tiempos de viaje según el horario (hora pico) y restricciones de circulación de camiones.

---

## 👤 Autor

**Lucas Rodolfi**
Licenciado en Geografía · Análisis territorial · Sistemas de Información Geográfica (SIG) · Python · Logística y ruteo

GitHub: [rodolfilucas18](https://github.com/rodolfilucas18)
