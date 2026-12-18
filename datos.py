# datos.py
import csv
import os
from datetime import date

import pandas as pd

import calculos
import validacion

BASE = os.path.dirname(os.path.abspath(__file__))
DIR_RUTAS = os.path.join(BASE, "rutas")
DIR_REPORTES = os.path.join(BASE, "reportes")
# Columnas opcionales para ruteo logístico (se conservan al guardar)
COLUMNAS_EXTRA = ["demanda", "ventana_inicio", "ventana_fin", "servicio_min", "tipo"]

RUTA_EJEMPLO = [
    {"nombre": "Buenos Aires", "lat": -34.6, "lon": -58.4},
    {"nombre": "Córdoba", "lat": -31.4, "lon": -64.2},
    {"nombre": "Mendoza", "lat": -32.9, "lon": -68.8},
    {"nombre": "Salta", "lat": -24.8, "lon": -65.4},
    {"nombre": "Rosario", "lat": -32.9, "lon": -60.7},
]


def _ruta_archivo(nombre_archivo):
    return os.path.join(DIR_RUTAS, nombre_archivo)


# ---------- Paso 4: guardar ----------
def guardar_ruta(ruta, nombre_archivo):
    """Guarda una lista de destinos a un archivo CSV."""
    try:
        os.makedirs(DIR_RUTAS, exist_ok=True)
        with open(_ruta_archivo(nombre_archivo), "w", newline="", encoding="utf-8") as f:
            extras = [c for c in COLUMNAS_EXTRA if any(d.get(c) not in (None, "") for d in ruta)]
            writer = csv.DictWriter(f, fieldnames=["nombre", "lat", "lon", *extras], extrasaction="ignore")
            writer.writeheader()
            writer.writerows(ruta)
        return True
    except IOError as e:
        print(f"Error al guardar: {e}")
        return False


# ---------- Paso 5: cargar ----------
def cargar_ruta(nombre_archivo):
    """Carga una ruta desde CSV. Retorna lista vacía si hay error."""
    try:
        with open(_ruta_archivo(nombre_archivo), "r", encoding="utf-8") as f:
            reader = csv.DictReader(f)
            ruta = []
            for fila in reader:
                lat = validacion.convertir_coordenada(fila["lat"])
                lon = validacion.convertir_coordenada(fila["lon"])
                if lat is None or lon is None or not validacion.es_coordenada_valida(lat, lon):
                    print(f"Fila ignorada (coordenadas inválidas): {fila['nombre']}")
                    continue
                destino = {"nombre": fila["nombre"], "lat": lat, "lon": lon}
                destino.update({c: fila[c] for c in COLUMNAS_EXTRA if fila.get(c)})
                ruta.append(destino)
            return ruta
    except FileNotFoundError:
        print(f"Archivo '{nombre_archivo}' no encontrado. Creando ruta nueva.")
        return []
    except (ValueError, KeyError) as e:
        print(f"Error en formato del archivo: {e}")
        return []


# ---------- Paso 6: listar ----------
def listar_rutas(directorio=DIR_RUTAS):
    """Lista los archivos .csv del directorio de rutas."""
    try:
        return sorted(f for f in os.listdir(directorio) if f.endswith(".csv"))
    except FileNotFoundError:
        os.makedirs(directorio, exist_ok=True)
        return []


def crear_ruta_ejemplo_si_no_hay():
    """Si no hay rutas guardadas, crea 'ejemplo.csv' para poder probar."""
    if not listar_rutas():
        guardar_ruta(RUTA_EJEMPLO, "ejemplo.csv")


# ---------- Paso 8: análisis con Pandas ----------
def analizar_ruta(nombre_archivo):
    """Analiza una ruta usando Pandas."""
    try:
        df = pd.read_csv(_ruta_archivo(nombre_archivo))
    except FileNotFoundError:
        print("Archivo no encontrado.")
        return

    print("\n=== ANÁLISIS DE RUTA ===")
    if df.empty:
        print("La ruta no tiene destinos todavía.")
        return

    print(f"Total de destinos: {len(df)}")

    idx_norte = df["lat"].idxmax()
    print(f"Más al norte: {df.loc[idx_norte, 'nombre']} ({df.loc[idx_norte, 'lat']})")

    idx_sur = df["lat"].idxmin()
    print(f"Más al sur: {df.loc[idx_sur, 'nombre']} ({df.loc[idx_sur, 'lat']})")

    print(f"Centro aproximado: ({df['lat'].mean():.2f}, {df['lon'].mean():.2f})")

    total = calculos.distancia_total_km(df.to_dict("records"))
    print(f"Distancia total (en orden de la ruta): ~{total} km")


# ---------- Paso 9: exportar reportes ----------
def exportar_reporte_txt(ruta, nombre_archivo):
    """Genera un reporte de texto con links de Google Maps."""
    if not ruta:
        print("No hay destinos para exportar.")
        return False
    if not nombre_archivo.endswith(".txt"):
        nombre_archivo += ".txt"
    try:
        os.makedirs(DIR_REPORTES, exist_ok=True)
        destino = os.path.join(DIR_REPORTES, nombre_archivo)
        norte = max(ruta, key=lambda d: d["lat"])
        sur = min(ruta, key=lambda d: d["lat"])
        with open(destino, "w", encoding="utf-8") as f:
            f.write("╔════════════════════════════════════════╗\n")
            f.write("║         REPORTE DE RUTA                ║\n")
            f.write("╚════════════════════════════════════════╝\n\n")
            f.write(f"Fecha: {date.today()}\n")
            f.write(f"Total de destinos: {len(ruta)}\n\n")
            f.write("DESTINOS:\n")
            f.write("─" * 41 + "\n")
            for i, d in enumerate(ruta, start=1):
                f.write(f"{i}. {d['nombre']}\n")
                f.write(f"   Coordenadas: {d['lat']}, {d['lon']}\n")
                f.write(f"   Maps: {calculos.generar_link_maps(d['lat'], d['lon'])}\n\n")
            f.write("ESTADÍSTICAS:\n")
            f.write("─" * 41 + "\n")
            f.write(f"Distancia total: ~{calculos.distancia_total_km(ruta)} km\n")
            f.write(f"Ciudad más al norte: {norte['nombre']}\n")
            f.write(f"Ciudad más al sur: {sur['nombre']}\n")
        print(f"✓ Reporte guardado en '{destino}'")
        return True
    except IOError as e:
        print(f"Error al exportar: {e}")
        return False


def exportar_reporte_csv(ruta, nombre_archivo):
    """Genera un CSV con columnas extra: distancia al destino anterior y link de Maps."""
    if not ruta:
        print("No hay destinos para exportar.")
        return False
    if not nombre_archivo.endswith(".csv"):
        nombre_archivo += ".csv"
    try:
        os.makedirs(DIR_REPORTES, exist_ok=True)
        destino = os.path.join(DIR_REPORTES, nombre_archivo)
        campos = ["orden", "nombre", "lat", "lon", "km_desde_anterior", "link_maps"]
        with open(destino, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=campos)
            writer.writeheader()
            for i, d in enumerate(ruta):
                if i == 0:
                    km = 0
                else:
                    p = ruta[i - 1]
                    km = calculos.distancia_km(p["lat"], p["lon"], d["lat"], d["lon"])
                writer.writerow({
                    "orden": i + 1,
                    "nombre": d["nombre"],
                    "lat": d["lat"],
                    "lon": d["lon"],
                    "km_desde_anterior": km,
                    "link_maps": calculos.generar_link_maps(d["lat"], d["lon"]),
                })
        print(f"✓ Reporte guardado en '{destino}'")
        return True
    except IOError as e:
        print(f"Error al exportar: {e}")
        return False