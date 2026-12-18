# calculos.py
"""Cálculos usados por el menú de consola. Usa la fórmula de Haversine (planificador.geo)."""

from planificador.geo import haversine_km, link_google_maps
from planificador.geo import punto_medio as _punto_medio


def distancia_km(lat1, lon1, lat2, lon2):
    """Distancia real sobre la superficie terrestre, en km (Haversine)."""
    return round(haversine_km(lat1, lon1, lat2, lon2), 1)


def punto_medio(lat1, lon1, lat2, lon2):
    """Punto medio geodésico entre dos coordenadas."""
    return _punto_medio(lat1, lon1, lat2, lon2)


def generar_link_maps(lat, lon):
    """Genera un link de Google Maps para una coordenada."""
    return link_google_maps(lat, lon)


def distancia_total_km(ruta):
    """Suma la distancia entre destinos consecutivos."""
    total = 0
    for i in range(len(ruta) - 1):
        a, b = ruta[i], ruta[i + 1]
        total += haversine_km(a["lat"], a["lon"], b["lat"], b["lon"])
    return round(total, 1)
