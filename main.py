# main.py
import os

import calculos
import datos
import validacion
from planificador import Flota, resolver
from planificador.archivos import exportar_geojson, exportar_hoja_csv, leer_csv
from planificador.ruteo import min_a_hhmm


def mostrar_ruta(ruta):
    if not ruta:
        print("La ruta está vacía.")
        return
    for i, d in enumerate(ruta, start=1):
        print(f"{i}. {d['nombre']} ({d['lat']}, {d['lon']})")
        print(f"   {calculos.generar_link_maps(d['lat'], d['lon'])}")
    print(f"Distancia total aproximada: {calculos.distancia_total_km(ruta)} km")


def agregar_destino(ruta):
    nombre = input("Nombre: ").strip()
    if not validacion.validar_nombre(nombre):
        print("✗ El nombre no puede estar vacío.")
        return False
    lat = validacion.convertir_coordenada(input("Latitud: "))
    lon = validacion.convertir_coordenada(input("Longitud: "))
    if lat is None or lon is None or not validacion.es_coordenada_valida(lat, lon):
        print("✗ Coordenadas inválidas (lat: -90 a 90, lon: -180 a 180).")
        return False
    ruta.append({"nombre": nombre, "lat": lat, "lon": lon})
    print("✓ Destino agregado")
    return True


def eliminar_destino(ruta):
    if not ruta:
        print("No hay destinos para eliminar.")
        return False
    mostrar_ruta(ruta)
    try:
        numero = int(input("Número de destino a eliminar: "))
        if 1 <= numero <= len(ruta):
            quitado = ruta.pop(numero - 1)
            print(f"✓ '{quitado['nombre']}' eliminado")
            return True
    except ValueError:
        pass
    print("✗ Número inválido.")
    return False


def autoguardar(ruta, archivo):
    if datos.guardar_ruta(ruta, archivo):
        print("✓ Ruta guardada automáticamente")


def elegir_ruta_existente():
    archivos = datos.listar_rutas()
    if not archivos:
        print("No hay rutas guardadas.")
        return None
    print("Rutas disponibles:")
    for i, nombre in enumerate(archivos, start=1):
        print(f"{i}. {nombre}")
    try:
        numero = int(input("Elegir ruta (número): "))
        if 1 <= numero <= len(archivos):
            return archivos[numero - 1]
    except ValueError:
        pass
    print("✗ Opción inválida.")
    return None


def pedir_numero(texto, defecto):
    valor = validacion.convertir_coordenada(input(f"{texto} [{defecto}]: ") or defecto)
    return defecto if valor is None else valor


def optimizar_reparto(archivo):
    """Optimiza el reparto: la primera fila (o la de tipo=deposito) es el depósito."""
    try:
        deposito, paradas = leer_csv(os.path.join(datos.DIR_RUTAS, archivo))
    except (ValueError, FileNotFoundError) as e:
        print(f"✗ {e}")
        return None
    if not paradas:
        print("✗ Se necesita al menos un destino además del depósito.")
        return None
    print(f"Depósito: {deposito.nombre} · {len(paradas)} destinos")
    print("Parámetros de la flota (Enter = valor por defecto):")
    flota = Flota(
        capacidad=pedir_numero("Capacidad por vehículo en kg (0 = sin límite)", 1500),
        velocidad=pedir_numero("Velocidad promedio km/h", 25),
        jornada_horas=pedir_numero("Jornada máxima en horas (0 = sin límite)", 9),
    )
    sol = resolver(deposito, paradas, flota)
    print("\n=== REPARTO OPTIMIZADO ===")
    for v, (ruta, ev) in enumerate(zip(sol.rutas, sol.evaluaciones), start=1):
        print(f"\nVehículo {v}: {ev.km:.1f} km · {ev.duracion / 60:.1f} h · carga {ev.carga:g} kg")
        if flota.jornada_horas and ev.duracion > flota.jornada_horas * 60:
            print(f"  ⚠ Excede la jornada de {flota.jornada_horas:g} h aun con un solo destino")
        for orden, (i, llegada, atraso) in enumerate(ev.llegadas, start=1):
            aviso = f"  ⚠ {atraso:.0f} min tarde" if atraso > 0.5 else ""
            print(f"  {orden:>2}. {min_a_hhmm(llegada)}  {paradas[i - 1].nombre}{aviso}")
    k, b = sol.kpi, sol.base_kpi
    print("\n=== INDICADORES ===")
    print(f"Vehículos: {k['vehiculos']} · Distancia: {k['km']} km · Costo estimado: $ {k['costo']:,}".replace(",", "."))
    print(f"Puntualidad: {k['puntualidad']:.0%} · CO₂: {k['co2_kg']} kg · Uso de capacidad: {k['utilizacion']:.0%}")
    print(f"Sin optimizar (orden de la lista): {b['km']} km → ahorro de {sol.ahorro_pct:.0%}")
    return deposito, paradas, sol


def exportar_reparto(archivo):
    resultado = optimizar_reparto(archivo)
    if not resultado:
        return
    os.makedirs(datos.DIR_REPORTES, exist_ok=True)
    base = os.path.join(datos.DIR_REPORTES, archivo.removesuffix(".csv"))
    print(f"✓ Hoja de ruta: {exportar_hoja_csv(base + '_hoja_de_ruta.csv', *resultado)}")
    print(f"✓ GeoJSON (abrilo en geojson.io o QGIS): {exportar_geojson(base + '.geojson', *resultado)}")


def mostrar_menu(archivo, ruta):
    print("\n╔════════════════════════════════════════╗")
    print("║     GESTOR DE RUTAS GEOGRÁFICAS        ║")
    print("╚════════════════════════════════════════╝")
    if archivo:
        print(f"\nRuta actual: {archivo} ({len(ruta)} destinos)\n")
    else:
        print("\nRuta actual: ninguna\n")
    print("1. Ver ruta actual")
    print("2. Agregar destino")
    print("3. Eliminar destino")
    print("4. Nueva ruta")
    print("5. Cargar ruta existente")
    print("6. Ver análisis (Pandas)")
    print("7. Exportar reporte")
    print("8. Optimizar reparto (flota, capacidad y ventanas horarias)")
    print("9. Exportar reparto optimizado (hoja de ruta CSV + GeoJSON)")
    print("0. Salir")


def main():
    datos.crear_ruta_ejemplo_si_no_hay()
    archivo_actual = "ejemplo.csv"
    ruta_actual = datos.cargar_ruta(archivo_actual)
    primera_vez = True

    while True:
        if not primera_vez:
            input("\nPresioná Enter para volver al menú...")
        primera_vez = False
        mostrar_menu(archivo_actual, ruta_actual)
        opcion = input("\nOpción: ").strip()

        if opcion in ("1", "2", "3", "6", "7", "8", "9") and not archivo_actual:
            print("✗ Primero creá una ruta nueva (4) o cargá una existente (5).")
            continue

        if opcion == "1":
            mostrar_ruta(ruta_actual)

        elif opcion == "2":
            if agregar_destino(ruta_actual):
                autoguardar(ruta_actual, archivo_actual)

        elif opcion == "3":
            if eliminar_destino(ruta_actual):
                autoguardar(ruta_actual, archivo_actual)

        elif opcion == "4":
            nombre = input("Nombre de la nueva ruta: ").strip().replace(" ", "_")
            if not validacion.validar_nombre(nombre):
                print("✗ El nombre no puede estar vacío.")
                continue
            if not nombre.endswith(".csv"):
                nombre += ".csv"
            archivo_actual = nombre
            ruta_actual = []
            autoguardar(ruta_actual, archivo_actual)

        elif opcion == "5":
            elegido = elegir_ruta_existente()
            if elegido:
                archivo_actual = elegido
                ruta_actual = datos.cargar_ruta(archivo_actual)
                print(f"✓ Ruta '{archivo_actual}' cargada ({len(ruta_actual)} destinos)")

        elif opcion == "6":
            datos.analizar_ruta(archivo_actual)

        elif opcion == "7":
            formato = input("Formato (1=TXT, 2=CSV): ").strip()
            nombre = input("Nombre del archivo: ").strip()
            if not validacion.validar_nombre(nombre):
                print("✗ El nombre no puede estar vacío.")
            elif formato == "1":
                datos.exportar_reporte_txt(ruta_actual, nombre)
            elif formato == "2":
                datos.exportar_reporte_csv(ruta_actual, nombre)
            else:
                print("✗ Formato inválido.")

        elif opcion == "8":
            optimizar_reparto(archivo_actual)

        elif opcion == "9":
            exportar_reparto(archivo_actual)

        elif opcion in ("0", "10"):
            if archivo_actual:
                datos.guardar_ruta(ruta_actual, archivo_actual)
            print("¡Hasta luego! Ruta guardada automáticamente.")
            break

        else:
            print("✗ Opción inválida.")


if __name__ == "__main__":
    main()