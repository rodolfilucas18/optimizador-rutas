# 🗺️ Planificador de Rutas Geográficas

Aplicación de consola en **Python** para armar, guardar y analizar rutas de viaje a partir de coordenadas geográficas. Permite cargar destinos (nombre, latitud y longitud), calcular la distancia aproximada del recorrido, generar links de Google Maps para cada punto, analizar la ruta con **Pandas** y exportar reportes en TXT o CSV.

Proyecto realizado como práctica de programación aplicada a la geografía: manejo de archivos, validación de datos, modularización del código y análisis de datos tabulares.

---

## ✨ Funcionalidades

- **Gestión de rutas:** crear rutas nuevas, cargar rutas guardadas y agregar o eliminar destinos desde un menú interactivo.
- **Guardado automático:** cada cambio se guarda en un archivo CSV dentro de la carpeta `rutas/`.
- **Validación de datos:** se controla que los nombres no estén vacíos y que las coordenadas estén en rango (latitud de -90 a 90, longitud de -180 a 180). También acepta coma decimal (`-34,6`).
- **Cálculos geográficos:** distancia entre destinos consecutivos, distancia total de la ruta y punto medio entre coordenadas.
- **Links de Google Maps:** genera un enlace para ver cada destino en el mapa.
- **Análisis con Pandas:** cantidad de destinos, punto más al norte y más al sur, centro aproximado de la ruta y distancia total.
- **Exportación de reportes:**
  - **TXT:** reporte legible con la lista de destinos, links y estadísticas.
  - **CSV:** tabla con orden, coordenadas, km desde el destino anterior y link de Maps.

---

## 🖥️ Vista previa

```text
╔════════════════════════════════════════╗
║     GESTOR DE RUTAS GEOGRÁFICAS        ║
╚════════════════════════════════════════╝

Ruta actual: ejemplo.csv (6 destinos)

1. Ver ruta actual
2. Agregar destino
3. Eliminar destino
4. Nueva ruta
5. Cargar ruta existente
6. Ver análisis (Pandas)
7. Exportar reporte
8. Salir
```

Ejemplo del análisis de la ruta de ejemplo (Buenos Aires, Córdoba, Mendoza, Salta, Rosario y Neuquén):

```text
=== ANÁLISIS DE RUTA ===
Total de destinos: 6
Más al norte: Salta (-24.8)
Más al sur: Neuquén (-38.95)
Centro aproximado: (-32.59, -64.26)
Distancia total (en orden de la ruta): ~4344.5 km
```

---

## 🛠️ Tecnologías

- **Python 3**
- **Pandas** (análisis de datos)
- Módulos estándar: `csv`, `os`, `datetime`
- Git y GitHub
- Visual Studio Code

---

## 📁 Estructura del proyecto

```text
planificador-rutas/
├── main.py          # Menú interactivo y flujo principal del programa
├── datos.py         # Guardar, cargar y listar rutas; análisis con Pandas; exportar reportes
├── calculos.py      # Distancias, punto medio y links de Google Maps
├── validacion.py    # Validación de nombres y coordenadas
├── rutas/           # Rutas guardadas en CSV (incluye ejemplo.csv)
└── reportes/        # Reportes exportados (TXT y CSV)
```

Formato de los archivos de ruta (`rutas/*.csv`):

```csv
nombre,lat,lon
Buenos Aires,-34.6,-58.4
Córdoba,-31.4,-64.2
```

---

## 🚀 Instalación y uso

1. Clonar el repositorio:

   ```bash
   git clone https://github.com/rodolfilucas18/planificador-rutas.git
   cd planificador-rutas
   ```

2. Instalar la dependencia:

   ```bash
   pip install pandas
   ```

3. Ejecutar el programa:

   ```bash
   python main.py
   ```

4. Usar el menú con los números del 1 al 8. Al iniciar se carga `ejemplo.csv` para poder probarlo enseguida.

---

## 📌 Notas y próximas mejoras

- La distancia se calcula de forma **aproximada** (distancia en grados × 111 km). Una mejora prevista es usar la **fórmula de Haversine** para obtener la distancia real sobre la superficie terrestre.
- Agregar tests automáticos con `pytest`.
- Visualizar la ruta en un mapa (por ejemplo con `folium`).

---

## 👤 Autor

**Lucas Rodolfi**
Licenciado en Geografía · Análisis territorial · Sistemas de Información Geográfica (SIG) · Python

GitHub: [rodolfilucas18](https://github.com/rodolfilucas18)
