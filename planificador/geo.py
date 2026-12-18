"""Cálculos geográficos: distancias sobre la esfera terrestre y utilidades."""

from math import asin, atan2, cos, degrees, radians, sin, sqrt

R_TIERRA_KM = 6371.0088  # radio medio de la Tierra (IUGG)


def haversine_km(lat1, lon1, lat2, lon2):
    """Distancia ortodrómica (la más corta sobre la esfera) en km."""
    d_lat = radians(lat2 - lat1)
    d_lon = radians(lon2 - lon1)
    h = sin(d_lat / 2) ** 2 + cos(radians(lat1)) * cos(radians(lat2)) * sin(d_lon / 2) ** 2
    return 2 * R_TIERRA_KM * asin(min(1.0, sqrt(h)))


def punto_medio(lat1, lon1, lat2, lon2):
    """Punto medio geodésico entre dos coordenadas (no el promedio simple)."""
    p1, p2 = radians(lat1), radians(lat2)
    l1, d_lon = radians(lon1), radians(lon2 - lon1)
    bx = cos(p2) * cos(d_lon)
    by = cos(p2) * sin(d_lon)
    lat = atan2(sin(p1) + sin(p2), sqrt((cos(p1) + bx) ** 2 + by**2))
    lon = l1 + atan2(by, cos(p1) + bx)
    return round(degrees(lat), 6), round((degrees(lon) + 540) % 360 - 180, 6)


def matriz_distancias(puntos, factor_desvio=1.3):
    """Matriz n×n de km: línea recta × factor de desvío (las rutas no son rectas).

    `puntos` es una lista de objetos o dicts con `lat` y `lon`.
    """
    coords = [(_lat(p), _lon(p)) for p in puntos]
    return [[haversine_km(a[0], a[1], b[0], b[1]) * factor_desvio for b in coords] for a in coords]


def link_google_maps(lat, lon):
    """Link de Google Maps para una coordenada."""
    return f"https://www.google.com/maps?q={lat},{lon}"


def link_google_maps_ruta(puntos):
    """Link de Google Maps con indicaciones que recorre los puntos en orden."""
    return "https://www.google.com/maps/dir/" + "/".join(f"{_lat(p)},{_lon(p)}" for p in puntos)


def _lat(p):
    return p["lat"] if isinstance(p, dict) else p.lat


def _lon(p):
    return p["lon"] if isinstance(p, dict) else p.lon
