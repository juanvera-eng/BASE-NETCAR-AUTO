"""Proyecta el Excel sobre las 120 columnas de entrada de Consulta Completa."""
import io
import json
import re
from calendar import monthrange
from collections import Counter, defaultdict, deque
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path

import pandas as pd

import extractor_8b as netcar

ROOT = Path(__file__).resolve().parent
COLUMNAS = json.loads((ROOT / "columnas.json").read_text(encoding="utf-8"))
BLOQUE_CALCULADO = tuple(map(netcar.clave, (
    "PRECIO DE VENTA NETO", "COSTO NETO", "BR NETO", "IXV NETO", "OTROS NETO",
    "GASTOS NETO", "MARGEN GASTOS", "GASTOS LEGALES", "INCENTIVOS NETOS",
    "COM CRED NETO", "MG1", "MG2", "MG3", "DIF NETCAR", "VENTAS", "CREDITOS",
    "VPP", "ESTADO", "PROV", "NV", "PRE DIM", "DIM 1", "DIM 2", "DIM 3",
)))


def periodo_actual():
    hoy = datetime.now(netcar.CHILE).date()
    return hoy.replace(day=1).isoformat(), hoy.replace(day=monthrange(hoy.year, hoy.month)[1]).isoformat()


class FormatoReporte(netcar.ControlNoVerificable):
    """Contiene exclusivamente metadatos del informe aptos para un log público."""


def leer_tablas(contenido):
    cabecera = contenido.removeprefix(b"\xef\xbb\xbf").lstrip().lower()
    if contenido.startswith((b"\xff\xfe", b"\xfe\xff")):
        html = io.StringIO(contenido.decode("utf-16"))
        es_html = "<table" in html.getvalue().lower()
    else:
        html = io.BytesIO(contenido)
        es_html = cabecera.startswith((b"<html", b"<!doctype", b"<table")) or (
            cabecera.startswith(b"<") and b"<table" in cabecera
        )
    if not es_html:
        return pd.read_excel(io.BytesIO(contenido), sheet_name=None, header=None, dtype=object)
    tablas = {}
    for i, frame in enumerate(pd.read_html(html, header=None)):
        if not isinstance(frame.columns, pd.RangeIndex):
            encabezados = [re.sub(r"\.\d+$", "", str(c)) for c in frame.columns]
            frame = pd.concat([pd.DataFrame([encabezados]), pd.DataFrame(frame.to_numpy())], ignore_index=True)
        tablas[str(i)] = frame
    return tablas


def leer_formato(archivo, hoja=None, *, permitir_nds_faltante=False):
    contenido = Path(archivo).read_bytes()
    try:
        tablas = leer_tablas(contenido)
    except (ValueError, ImportError, OSError) as error:
        raise FormatoReporte(f"No se pudo abrir el Excel exportado ({type(error).__name__}).") from None
    esperadas = [netcar.clave(col["heading"]) for col in COLUMNAS]
    requeridas = Counter(esperadas)
    nds_factura = netcar.clave("NDS FACTURA")
    candidatas = []
    mejor = Counter()
    for nombre, valores in tablas.items():
        if hoja is not None and nombre != hoja:
            continue
        for i in range(min(30, len(valores))):
            encabezados = tuple(map(netcar.clave, valores.iloc[i]))
            largo = len(BLOQUE_CALCULADO)
            bloque = next((j for j in range(len(encabezados))
                           if encabezados[j:j + largo] == BLOQUE_CALCULADO), None)
            posiciones = defaultdict(deque)
            for j, clave in enumerate(encabezados):
                if bloque is not None and bloque <= j < bloque + largo:
                    continue
                if clave in requeridas:
                    posiciones[clave].append(j)
            encontradas = Counter({k: len(v) for k, v in posiciones.items()})
            if sum((encontradas & requeridas).values()) > sum((mejor & requeridas).values()):
                mejor = encontradas
            sin_nds = encontradas == requeridas - Counter({nds_factura: 1})
            if encontradas != requeridas and not (permitir_nds_faltante and sin_nds):
                continue
            if sin_nds:
                conocidos = set(encabezados).difference(requeridas)
                opciones = sorted(k for k in conocidos if re.fullmatch(r"nds[a-z]{0,24}|factura[a-z]{0,24}nds", k))
                print("NDS FACTURA no está en el reporte. Se conservará su valor previo si existe.", flush=True)
                if opciones:
                    print("Posibles etiquetas NDS: " + ", ".join(opciones[:5]) + ".", flush=True)
            orden = [posiciones[clave].popleft() for clave in esperadas if posiciones[clave]]
            columnas, usados = [], Counter()
            for col in COLUMNAS:
                base = col["heading"].strip()
                usados[base] += 1
                columnas.append(base if usados[base] == 1 else f"{base} [{usados[base]}]")
            datos = valores.iloc[i + 1:, orden].copy().dropna(how="all")
            if sin_nds:
                datos.insert(esperadas.index(nds_factura), "NDS FACTURA", None)
            datos.columns = columnas
            candidatas.append((nombre, datos.reset_index(drop=True), columnas))
            break
    if hoja is None and len(candidatas) > 1:
        original = [c for c in candidatas if netcar.clave(c[0]) in {"consultacompleta", "consultanegocioventascompleta"}]
        if len(original) == 1:
            return original[0]
    if len(candidatas) != 1:
        if len(candidatas) > 1:
            raise FormatoReporte(f"El Excel tiene {len(candidatas)} hojas o tablas compatibles y no se pudo elegir una.")
        reconocidos = sum((mejor & requeridas).values())
        faltantes = requeridas - mejor
        repetidos = mejor - requeridas
        etiquetas = {netcar.clave(c["heading"]): c["heading"] for c in COLUMNAS}
        partes = [f"Encabezados requeridos reconocidos: {reconocidos}/{len(esperadas)}."]
        if faltantes:
            partes.append("Faltantes: " + ", ".join(etiquetas[k] for k in list(faltantes)[:12]) + ".")
        if repetidos:
            partes.append("Ambiguos: " + ", ".join(etiquetas[k] for k in list(repetidos)[:12]) + ".")
        raise FormatoReporte(" ".join(partes))
    return candidatas[0]


def convertir(valor, columna):
    if valor is None or pd.isna(valor):
        return None
    if columna["type"] == "numeric":
        if isinstance(valor, str) and valor.strip() in {"", "-"}:
            return None
        try:
            n = Decimal(str(valor))
            if n.is_finite():
                return str(n)
        except InvalidOperation:
            pass
        raise netcar.ControlNoVerificable(f"Importe inválido en {columna['heading']}. La base se conserva.")
    if isinstance(valor, datetime):
        return valor.isoformat(sep=" ")
    if isinstance(valor, date):
        return valor.isoformat()
    if isinstance(valor, float) and valor.is_integer():
        return str(int(valor))
    return str(valor)


def fecha_documento(valor, campo="Fecha DTE"):
    if isinstance(valor, datetime):
        return valor.date()
    if isinstance(valor, date):
        return valor
    texto = str(valor).strip()[:10]
    for formato in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(texto, formato).date()
        except ValueError:
            continue
    raise FormatoReporte(f"Hay documentos de Cierre mes sin una {campo} válida.")


def leer_documentos(archivo, hoja, depurar, permitir_nds_faltante, intervalo_dte):
    _, datos, columnas = leer_formato(archivo, hoja, permitir_nds_faltante=permitir_nds_faltante)
    if intervalo_dte is not None:
        desde, hasta = map(date.fromisoformat, intervalo_dte)
        if depurar:
            columna_estado = netcar.localizar_columnas(columnas)["estado"]
            datos = datos.loc[datos[columna_estado].map(netcar.estado) == "mes"]
        fechas = datos["FECHA DTE"].map(fecha_documento)
        en_mes = fechas.between(desde, hasta)
        datos = datos.loc[en_mes].copy()
        datos["FECHA DTE"] = fechas.loc[en_mes].map(date.isoformat)
    return datos, columnas


def clave_documento(negocio, tipo, folio):
    patron = r"(\d+)(?:\s*\([^()]+\))?" if tipo == "NC" else r"(\d+)"
    coincidencia = re.fullmatch(patron, folio)
    return negocio, tipo, netcar.identificador(coincidencia.group(1)) if coincidencia else ""


def claves_cruce(datos):
    campos = datos[["N° NEGOCIO", "TIPO DTE", "N° FACTURA/NC"]]
    return [
        clave_documento(netcar.identificador(negocio), netcar.tipo_dte(tipo), netcar.identificador(folio))
        for negocio, tipo, folio in campos.itertuples(index=False, name=None)
    ]


def filas_publicables(archivo, hoja=None, *, depurar=True, permitir_nds_faltante=False,
                      intervalo_dte=None, archivo_factura=None):
    datos, columnas = leer_documentos(archivo, hoja, depurar, permitir_nds_faltante, intervalo_dte)
    # Registrar los folios de Autorizado antes del filtro para evitar que regresen por Factura.
    autorizados = {clave for clave in claves_cruce(datos) if all(clave)} if archivo_factura is not None else set()
    if intervalo_dte is not None:
        desde, hasta = map(date.fromisoformat, intervalo_dte)
        fechas_factura = datos["FECHA FACTURA"].map(
            lambda valor: None if netcar.vacio(valor) else fecha_documento(valor, "Fecha Factura")
        )
        factura_en_mes = fechas_factura.between(desde, hasta)
        print(f"Fecha Factura en Autorizado: {int((~factura_en_mes).sum())} filas excluidas.", flush=True)
        datos = datos.loc[factura_en_mes]
    if archivo_factura is not None:
        facturas, _ = leer_documentos(archivo_factura, hoja, depurar, permitir_nds_faltante, intervalo_dte)
        adicionales = facturas.loc[[clave not in autorizados for clave in claves_cruce(facturas)]]
        print(f"Cruce por Fecha DTE: {len(datos)} filas de autorizado, {len(facturas)} de factura, "
              f"{len(adicionales)} adicionales antes de depurar.", flush=True)
        datos = pd.concat([datos, adicionales], ignore_index=True)
    limpio = netcar.depurar(datos, columnas).limpio if depurar else datos
    if limpio.empty:
        return []
    filas = []
    claves = set()
    for fila in limpio.itertuples(index=False, name=None):
        registro = {col["field"]: convertir(valor, col) for col, valor in zip(COLUMNAS, fila, strict=True)}
        registro["n_negocio"] = netcar.identificador(registro["n_negocio"])
        registro["tipo_dte"] = netcar.tipo_dte(registro["tipo_dte"])
        registro["n_factura_nc"] = netcar.identificador(registro["n_factura_nc"])
        # La columna estado se utiliza literalmente para la fórmula de Excel.
        if netcar.estado(registro["estado"]) == "mes":
            registro["estado"] = "Cierre mes"
        clave = clave_documento(registro["n_negocio"], registro["tipo_dte"], registro["n_factura_nc"])
        if not clave[0].isdigit() or not clave[1] or not clave[2] or clave in claves:
            raise netcar.ControlNoVerificable("Falta un folio válido o el mismo documento está repetido. La base se conserva.")
        claves.add(clave)
        filas.append(registro)
    return filas
