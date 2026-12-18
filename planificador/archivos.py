"""Lectura y escritura de rutas: CSV de entrada, hoja de ruta CSV y GeoJSON."""

import csv
import json

from .geo import link_google_maps, link_google_maps_ruta
from .ruteo import Parada, min_a_hhmm

COLUMNAS = ["nombre", "lat", "lon", "demanda", "ventana_inicio", "ventana_fin", "servicio_min"]


def _numero(texto, defecto=None):
    if texto is None or str(texto).strip() == "":
        return defecto
    return float(str(texto).strip().replace(",", "."))


def leer_csv(ruta_archivo):
    """Lee un CSV de destinos. La primera fila (o la de tipo=deposito) es el depósito.

    Acepta el formato mínimo `nombre,lat,lon` y las columnas opcionales
    `demanda`, `ventana_inicio`, `ventana_fin`, `servicio_min` y `tipo`.
    """
    with open(ruta_archivo, encoding="utf-8-sig", newline="") as f:
        muestra = f.read(2048)
        f.seek(0)
        delimitador = ";" if muestra.count(";") > muestra.count(",") else ","
        filas = list(csv.DictReader(f, delimiter=delimitador))
    paradas = []
    for fila in filas:
        lat, lon = _numero(fila.get("lat")), _numero(fila.get("lon"))
        if lat is None or lon is None or not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError(f"Coordenadas inválidas en '{fila.get('nombre')}'")
        paradas.append(
            Parada(
                nombre=(fila.get("nombre") or "").strip() or "Sin nombre",
                lat=lat,
                lon=lon,
                demanda=_numero(fila.get("demanda"), 0.0),
                ventana_inicio=(fila.get("ventana_inicio") or "").strip(),
                ventana_fin=(fila.get("ventana_fin") or "").strip(),
                servicio_min=_numero(fila.get("servicio_min")),
            )
        )
    if not paradas:
        raise ValueError("El archivo no tiene destinos")
    idx = next((i for i, f in enumerate(filas) if (f.get("tipo") or "").lower() == "deposito"), 0)
    deposito = paradas.pop(idx)
    return deposito, paradas


def hoja_de_ruta(deposito, paradas, solucion):
    """Filas de la hoja de ruta: una por parada, con ETA, atraso y carga acumulada."""
    filas = []
    for v, (ruta, ev) in enumerate(zip(solucion.rutas, solucion.evaluaciones), start=1):
        carga = 0.0
        for orden, (i, llegada, atraso) in enumerate(ev.llegadas, start=1):
            p = paradas[i - 1]
            carga += p.demanda
            filas.append(
                {
                    "vehiculo": v,
                    "orden": orden,
                    "nombre": p.nombre,
                    "lat": p.lat,
                    "lon": p.lon,
                    "demanda": p.demanda,
                    "carga_acumulada": carga,
                    "llegada": min_a_hhmm(llegada),
                    "ventana": f"{p.ventana_inicio}-{p.ventana_fin}".strip("-"),
                    "atraso_min": round(atraso),
                    "link_maps": link_google_maps(p.lat, p.lon),
                }
            )
    return filas


def exportar_hoja_csv(destino, deposito, paradas, solucion):
    filas = hoja_de_ruta(deposito, paradas, solucion)
    with open(destino, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(filas[0].keys()) if filas else ["vehiculo"])
        writer.writeheader()
        writer.writerows(filas)
    return destino


def a_geojson(deposito, paradas, solucion):
    """FeatureCollection con el depósito, las paradas y una línea por vehículo."""
    features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [deposito.lon, deposito.lat]},
            "properties": {"tipo": "deposito", "nombre": deposito.nombre},
        }
    ]
    for v, (ruta, ev) in enumerate(zip(solucion.rutas, solucion.evaluaciones), start=1):
        puntos = [deposito] + [paradas[i - 1] for i in ruta]
        if solucion.regreso:
            puntos.append(deposito)
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": [[p.lon, p.lat] for p in puntos]},
                "properties": {
                    "tipo": "ruta",
                    "vehiculo": v,
                    "km": round(ev.km, 1),
                    "carga": ev.carga,
                    "link_maps": link_google_maps_ruta(puntos),
                },
            }
        )
        for orden, (i, llegada, atraso) in enumerate(ev.llegadas, start=1):
            p = paradas[i - 1]
            features.append(
                {
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [p.lon, p.lat]},
                    "properties": {
                        "tipo": "parada",
                        "nombre": p.nombre,
                        "vehiculo": v,
                        "orden": orden,
                        "demanda": p.demanda,
                        "llegada": min_a_hhmm(llegada),
                        "atraso_min": round(atraso),
                    },
                }
            )
    return {"type": "FeatureCollection", "features": features}


def exportar_geojson(destino, deposito, paradas, solucion):
    with open(destino, "w", encoding="utf-8") as f:
        json.dump(a_geojson(deposito, paradas, solucion), f, ensure_ascii=False, indent=2)
    return destino
