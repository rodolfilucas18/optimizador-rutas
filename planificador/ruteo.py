"""Motor de ruteo: CVRP con ventanas horarias blandas.

Mismo algoritmo que la app web (docs/js/motor.js):
  1. Construcción con los ahorros de Clarke & Wright (capacidad, jornada, ventanas).
  2. Mejora local de cada ruta con 2-opt y Or-opt.
  3. Línea base "orden de carga" para medir el ahorro de la optimización.
"""

from dataclasses import dataclass, field

from .geo import matriz_distancias

CO2_KG_POR_LITRO = 2.68  # gasoil


def hhmm_a_min(texto):
    """'08:30' -> 510. Devuelve None si está vacío o es inválido."""
    if texto is None:
        return None
    partes = str(texto).strip().split(":")
    if len(partes) != 2 or not all(p.isdigit() for p in partes):
        return None
    h, m = int(partes[0]), int(partes[1])
    if h > 23 or m > 59:
        return None
    return h * 60 + m


def min_a_hhmm(minutos):
    """510 -> '08:30'. Si pasa de medianoche agrega '+1d'."""
    total = round(minutos)
    dias, resto = divmod(total, 1440)
    txt = f"{resto // 60:02d}:{resto % 60:02d}"
    return f"+{dias}d {txt}" if dias else txt


@dataclass
class Parada:
    nombre: str
    lat: float
    lon: float
    demanda: float = 0.0
    ventana_inicio: str = ""
    ventana_fin: str = ""
    servicio_min: float | None = None


@dataclass
class Flota:
    capacidad: float = 1500  # kg por vehículo (0 = sin límite)
    velocidad: float = 25  # km/h promedio
    salida: str = "07:00"
    jornada_horas: float = 9  # 0 = sin límite
    servicio_min: float = 8  # minutos por parada
    consumo: float = 12  # litros cada 100 km
    precio_litro: float = 1600
    costo_hora: float = 9000  # chofer
    costo_fijo: float = 25000  # por vehículo utilizado
    regreso: bool = True  # vuelve al depósito
    factor_desvio: float = 1.3


@dataclass
class _Nodo:
    demanda: float
    ini: int | None
    fin: int | None
    servicio: float


@dataclass
class EvaluacionRuta:
    km: float
    duracion: float
    carga: float
    atraso: float
    tardias: int
    llegadas: list = field(default_factory=list)


@dataclass
class Solucion:
    rutas: list  # listas de índices de paradas (1..n)
    evaluaciones: list
    kpi: dict
    base_rutas: list
    base_kpi: dict
    regreso: bool = True

    @property
    def ahorro_km(self):
        return self.base_kpi["km"] - self.kpi["km"]

    @property
    def ahorro_pct(self):
        return self.ahorro_km / self.base_kpi["km"] if self.base_kpi["km"] else 0.0


class _Contexto:
    def __init__(self, deposito, paradas, flota, dist=None):
        self.flota = flota
        self.nodos = [_Nodo(0, None, None, 0)] + [
            _Nodo(
                p.demanda or 0,
                hhmm_a_min(p.ventana_inicio),
                hhmm_a_min(p.ventana_fin),
                flota.servicio_min if p.servicio_min is None else p.servicio_min,
            )
            for p in paradas
        ]
        self.dist = dist or matriz_distancias([deposito, *paradas], flota.factor_desvio)
        self.salida = hhmm_a_min(flota.salida) or 480
        self.min_por_km = 60 / flota.velocidad
        self.capacidad = flota.capacidad
        self.jornada = flota.jornada_horas * 60
        self.regreso = flota.regreso
        self.penal_atraso = 2  # km equivalentes por minuto de atraso

    def evaluar(self, ruta):
        t, km, prev, carga, atraso, tardias = self.salida, 0.0, 0, 0.0, 0.0, 0
        llegadas = []
        for i in ruta:
            tramo = self.dist[prev][i]
            km += tramo
            t += tramo * self.min_por_km
            n = self.nodos[i]
            if n.ini is not None and t < n.ini:
                t = n.ini
            atraso_aqui = t - n.fin if n.fin is not None and t > n.fin else 0.0
            if atraso_aqui > 0.5:
                tardias += 1
            atraso += atraso_aqui
            carga += n.demanda
            llegadas.append((i, t, atraso_aqui))
            t += n.servicio
            prev = i
        if self.regreso and ruta:
            km += self.dist[prev][0]
            t += self.dist[prev][0] * self.min_por_km
        return EvaluacionRuta(km, t - self.salida, carga, atraso, tardias, llegadas)

    def factible(self, ev):
        if self.capacidad and ev.carga > self.capacidad + 1e-9:
            return False
        return not (self.jornada and ev.duracion > self.jornada + 1e-9)

    def costo(self, ev):
        c = ev.km + ev.atraso * self.penal_atraso
        if self.jornada and ev.duracion > self.jornada:
            c += (ev.duracion - self.jornada) * 50
        return c


def _clarke_wright(ctx):
    n = len(ctx.nodos)
    hay_ventanas = any(x.ini is not None or x.fin is not None for x in ctx.nodos)
    rutas = {i: [i] for i in range(1, n)}
    ruta_de = {i: i for i in range(1, n)}
    evals = {i: ctx.evaluar(r) for i, r in rutas.items()}
    d = ctx.dist

    ahorros = []
    for i in range(1, n):
        for j in range(1, n):
            if i != j:
                s = (d[i][0] if ctx.regreso else 0) + d[0][j] - d[i][j]
                if s > 1e-9:
                    ahorros.append((-s, i, j))
    ahorros.sort()

    for _, i, j in ahorros:
        ri, rj = ruta_de[i], ruta_de[j]
        if ri == rj:
            continue
        a, b = rutas[ri], rutas[rj]
        if a[-1] != i:
            if a[0] != i:
                continue
            a = a[::-1]
        if b[0] != j:
            if b[-1] != j:
                continue
            b = b[::-1]
        unida = a + b
        ev = ctx.evaluar(unida)
        if not ctx.factible(ev):
            continue
        if hay_ventanas and ev.atraso > evals[ri].atraso + evals[rj].atraso + 1e-6:
            continue
        rutas[ri], evals[ri] = unida, ev
        del rutas[rj], evals[rj]
        for k in b:
            ruta_de[k] = ri
    return list(rutas.values())


def _mejorar(ruta, ctx, max_iter=200):
    mejor = list(ruta)
    costo_mejor = ctx.costo(ctx.evaluar(mejor))
    n = len(mejor)
    for _ in range(max_iter):
        candidato = _primera_mejora(mejor, costo_mejor, ctx, n)
        if candidato is None:
            break
        mejor, costo_mejor = candidato
    return mejor


def _primera_mejora(ruta, costo_actual, ctx, n):
    # 2-opt: invertir un tramo
    for a in range(n - 1):
        for b in range(a + 1, n):
            cand = ruta[:a] + ruta[a : b + 1][::-1] + ruta[b + 1 :]
            c = ctx.costo(ctx.evaluar(cand))
            if c < costo_actual - 1e-7:
                return cand, c
    # Or-opt: reubicar un segmento de 1 a 3 paradas
    for largo in (1, 2, 3):
        for a in range(n - largo + 1):
            seg = ruta[a : a + largo]
            resto = ruta[:a] + ruta[a + largo :]
            for p in range(len(resto) + 1):
                if p == a:
                    continue
                cand = resto[:p] + seg + resto[p:]
                c = ctx.costo(ctx.evaluar(cand))
                if c < costo_actual - 1e-7:
                    return cand, c
    return None


def _orden_de_carga(ctx):
    rutas, actual = [], []
    for i in range(1, len(ctx.nodos)):
        cand = actual + [i]
        if actual and not ctx.factible(ctx.evaluar(cand)):
            rutas.append(actual)
            actual = [i]
        else:
            actual = cand
    if actual:
        rutas.append(actual)
    return rutas


def indicadores(evaluaciones, flota):
    """KPIs logísticos de un conjunto de rutas ya evaluadas."""
    km = sum(e.km for e in evaluaciones)
    horas = sum(e.duracion for e in evaluaciones) / 60
    litros = km * flota.consumo / 100
    costo = litros * flota.precio_litro + horas * flota.costo_hora + len(evaluaciones) * flota.costo_fijo
    entregas = sum(len(e.llegadas) for e in evaluaciones)
    tardias = sum(e.tardias for e in evaluaciones)
    cap_total = flota.capacidad * len(evaluaciones)
    return {
        "vehiculos": len(evaluaciones),
        "km": round(km, 1),
        "horas": round(horas, 2),
        "litros": round(litros, 1),
        "co2_kg": round(litros * CO2_KG_POR_LITRO, 1),
        "costo": round(costo),
        "costo_por_entrega": round(costo / entregas) if entregas else 0,
        "entregas": entregas,
        "tardias": tardias,
        "puntualidad": (entregas - tardias) / entregas if entregas else 1.0,
        "utilizacion": sum(e.carga for e in evaluaciones) / cap_total if cap_total else 0.0,
    }


def resolver(deposito, paradas, flota=None, dist=None):
    """Optimiza el reparto desde `deposito` a `paradas` con la `flota` dada."""
    flota = flota or Flota()
    ctx = _Contexto(deposito, paradas, flota, dist)
    base = _orden_de_carga(ctx)
    rutas = [_mejorar(r, ctx) for r in _clarke_wright(ctx)]
    rutas.sort(key=lambda r: -ctx.evaluar(r).carga)
    evaluaciones = [ctx.evaluar(r) for r in rutas]
    return Solucion(
        rutas=rutas,
        evaluaciones=evaluaciones,
        kpi=indicadores(evaluaciones, flota),
        base_rutas=base,
        base_kpi=indicadores([ctx.evaluar(r) for r in base], flota),
        regreso=flota.regreso,
    )
