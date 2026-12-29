"""Extracción y depuración del módulo NetCar 8B, a partir del extractor existente."""
import asyncio
import json
import logging
import os
import re
import time
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin, urlparse
from zoneinfo import ZoneInfo

import pandas as pd

CHILE = ZoneInfo("America/Santiago")
BASE = "https://netcarportillosur.com/"
URL_8B = urljoin(BASE, "cotizacion/cotconsultanegocioventassindependencias.aspx")
LOGGER = logging.getLogger("netcar_8b")


PATRON_MENU_8B = re.compile(r"(?<![0-9A-Za-z])8\s*b(?=[\s.\-:])[\s\S]*consulta[\s\S]*negocio", re.I)


class ControlNoVerificable(ValueError):
    pass


def clave(valor):
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", str(valor)).casefold())


def vacio(valor):
    return valor is None or bool(pd.isna(valor)) or str(valor).strip() in {"", "-"}


def identificador(valor):
    if vacio(valor):
        return ""
    texto = str(valor).strip()
    if re.fullmatch(r"\d+\.0+", texto):
        texto = texto.split(".")[0]
    if re.fullmatch(r"\d+", texto):
        return str(int(texto))
    return texto.upper()


def tipo_dte(valor):
    c = clave(identificador(valor))
    if c in {"fe", "33", "facturaelectronica", "facturaafecta", "factura"}:
        return "FE"
    if c in {"feexe", "feex", "34", "facturaexenta", "facturaexentaelectronica",
             "facturaelectronicaexenta"}:
        return "FE EXE"
    if c in {"nc", "nce", "61", "nota de credito", "notacredito",
             "notadecredito", "notadecreditoelectronica", "ncexe"}:
        return "NC"
    return ""


def folio_documento(valor):
    texto = identificador(valor)
    if not texto or not texto.isdigit():
        raise ControlNoVerificable("Hay un folio de factura vacío o no numérico en un negocio con NC.")
    return texto


def estado(valor):
    return {"cierremes": "mes", "cierredemes": "mes", "cierredenegocio": "negocio",
            "cierrenegocio": "negocio", "cierredenegocios": "negocio"}.get(clave(valor), "otro")


ALIAS = {
    "negocio": {"nnegocio", "nonegocio", "numeronegocio", "numerodenegocio", "negocio"},
    "tipo": {"tipodte", "tipodocumento", "tipodedocumento"},
    "estado": {"estado", "estadonegocio", "estadodelnegocio"},
    "folio": {"folio", "foliodte", "nfolio", "numerofolio", "numerodte", "ndte",
              "ndocumento", "numerodocumento", "nfactura", "numerofactura", "nfacturanc", "numerofacturanc"},
    "referencia": {"folioreferencia", "folioref", "folioreferenciado", "foliodtereferencia",
                   "nfolioreferencia", "numerofolioreferencia", "nreferencia", "numeroreferencia",
                   "nfacturareferencia", "facturareferenciada", "nfacturareferenciada",
                   "numerofacturareferenciada", "documentoreferenciado", "foliodocumentoreferencia"},
    "tipo_ref": {"tipodtereferencia", "tipodocumentoreferencia", "tiporeferencia", "tipodteref",
                 "tipodtereferenciado", "tipodocumentoreferenciado"},
    "documentos": {"dtedelnegocio", "dtenegocio", "documentosdelnegocio"},
}


def localizar_columnas(columnas):
    mapa = {}
    for campo, alias in ALIAS.items():
        nombre = os.environ.get("NETCAR_8B_COLUMNA_" + campo.upper(), "").strip()
        candidatos = [c for c in columnas if str(c) == nombre] if nombre else [c for c in columnas if clave(c) in alias]
        if len(candidatos) > 1:
            raise ControlNoVerificable(f"Hay varias columnas para {campo}: {candidatos}. "
                                      f"Indica NETCAR_8B_COLUMNA_{campo.upper()} en netcar.env.")
        mapa[campo] = candidatos[0] if candidatos else None
    faltan = [c for c in ("negocio", "tipo", "estado") if mapa[c] is None]
    if faltan:
        raise ControlNoVerificable("No se identificaron columnas obligatorias: " + ", ".join(faltan))
    return mapa


def referencias(valor, tipo=None):
    if vacio(valor):
        raise ControlNoVerificable("Una NC no informa el folio referenciado.")
    tipo_campo = tipo_dte(tipo) if tipo is not None and not vacio(tipo) else ""
    resultado = []
    for fragmento in re.split(r"[;|\n]+", str(valor).strip()):
        fragmento = fragmento.strip()
        m = re.fullmatch(r"(?:(FE\s*EXE|FE|33|34)\s*[:/#-]?\s+)?(\d+(?:\.0+)?)", fragmento, re.I)
        if not m:
            raise ControlNoVerificable("La referencia de una NC no es un folio inequívoco. "
                                      "Se admite un folio numérico o varios separados por ;.")
        explicito = tipo_dte(m.group(1)) if m.group(1) else ""
        if explicito and tipo_campo and explicito != tipo_campo:
            raise ControlNoVerificable("El tipo de documento de la referencia NC es contradictorio.")
        if tipo is not None and not vacio(tipo) and not tipo_campo:
            raise ControlNoVerificable("El tipo DTE referenciado no está reconocido.")
        resultado.append((identificador(m.group(2)), explicito or tipo_campo))
    return resultado


def referencias_nc(registro, mapa):
    """Reconoce N° FACTURA/NC = 13396 (218235), además de columnas separadas."""
    valor = str(registro[mapa["folio"]]).strip()
    combinado = re.fullmatch(r"(\d+(?:\.0+)?)\s*(?:\(([^()]*)\))?", valor)
    if not combinado:
        raise ControlNoVerificable("N° FACTURA/NC no tiene el formato NC (factura referenciada).")
    folio_nc = folio_documento(combinado.group(1))
    tipo_ref = registro[mapa["tipo_ref"]] if mapa["tipo_ref"] else None
    dentro = referencias(combinado.group(2), tipo_ref) if combinado.group(2) else None
    separado = (referencias(registro[mapa["referencia"]], tipo_ref)
                if mapa["referencia"] and not vacio(registro[mapa["referencia"]]) else None)
    if dentro and separado and set(dentro) != set(separado):
        raise ControlNoVerificable("La referencia entre paréntesis contradice la columna de referencia.")
    refs = separado or dentro
    if not refs and mapa["documentos"] and not vacio(registro[mapa["documentos"]]):
        cadena = str(registro[mapa["documentos"]])
        coinciden = re.findall(rf"(?<!\d)0*{re.escape(folio_nc)}\s*\(([^()]*)\)", cadena)
        alternativas = {tuple(referencias(t, tipo_ref)) for t in coinciden}
        if len(alternativas) > 1:
            raise ControlNoVerificable("DTE DEL NEGOCIO contiene referencias contradictorias para la misma NC.")
        if alternativas:
            refs = list(next(iter(alternativas)))
    if not refs:
        raise ControlNoVerificable("La NC no informa qué factura referencia, ni en paréntesis ni en una columna separada.")
    if any(tipo == "NC" for _, tipo in refs):
        raise ControlNoVerificable("La NC referencia otra NC; esa excepción no está definida para este control.")
    return folio_nc, refs


@dataclass
class Resultado:
    limpio: pd.DataFrame
    duplicados: pd.DataFrame
    exentos: pd.DataFrame
    protegidos: pd.DataFrame
    negocios: list
    estadisticas: dict
    descartados: list[str]
    excluidos_por_estado: list[str]
    excluidos_por_exento: list[str]
    total_negocios: int
    encabezados: dict = field(default_factory=dict)


def depurar(tabla, columnas):
    mapa = localizar_columnas(columnas)
    datos = tabla.copy().reset_index(drop=True)
    if "_fila_origen_8b" not in datos:
        datos["_fila_origen_8b"] = range(2, len(datos) + 2)
    en_cierre_mes = datos[mapa["estado"]].map(estado) == "mes"
    negocios_origen = datos[mapa["negocio"]].map(identificador)
    d = datos.loc[en_cierre_mes].copy()
    d["_negocio"] = negocios_origen.loc[en_cierre_mes]
    d["_tipo"] = d[mapa["tipo"]].map(tipo_dte)
    if (d["_negocio"] == "").any():
        raise ControlNoVerificable("Hay filas Cierre mes sin N° de negocio; no se pueden depurar automáticamente.")
    if (d["_tipo"] == "").any():
        valores = sorted({str(v) for v in d.loc[d["_tipo"] == "", mapa["tipo"]]})
        raise ControlNoVerificable("Hay tipos DTE no contemplados en Cierre mes: " + ", ".join(valores))
    if (d["_tipo"] == "NC").any() and mapa["folio"] is None:
        raise ControlNoVerificable(
            "El Excel contiene NC, pero no se identificó FOLIO o N° FACTURA/NC. "
            "No se eliminó ninguna fila ni se envió el informe. Indica los encabezados exactos "
            "en NETCAR_8B_COLUMNA_FOLIO y NETCAR_8B_COLUMNA_REFERENCIA, o aporta una "
            "fuente con la referencia real de cada NC. Columnas disponibles: " + ", ".join(columnas))
    protegidos = set(d.index[d["_tipo"] == "NC"])
    motivo_protegido = {i: "Nota de crédito: se conserva" for i in protegidos}
    for negocio, grupo in d.groupby("_negocio", sort=False):
        facturas = grupo[grupo["_tipo"].isin(["FE", "FE EXE"])]
        if (grupo["_tipo"] == "NC").any() and len(facturas):
            try:
                folios_facturas = facturas[mapa["folio"]].map(folio_documento)
            except ControlNoVerificable as error:
                raise ControlNoVerificable(f"Negocio {negocio}: {error}") from None
        for i, nc in grupo[grupo["_tipo"] == "NC"].iterrows():
            try:
                folio_nc, refs = referencias_nc(nc, mapa)
                motivo_protegido[i] = f"NC {folio_nc}; referencia: " + ", ".join(f"{t or 'Factura'} {f}" for f, t in refs)
                for folio, tipo in refs:
                    candidatas = facturas[folios_facturas == folio] if len(facturas) else facturas
                    if tipo:
                        candidatas = candidatas[candidatas["_tipo"] == tipo]
                    elif candidatas["_tipo"].nunique() > 1:
                        raise ControlNoVerificable("El mismo folio aparece como FE y FE EXE; falta el tipo referenciado.")
                    for j in candidatas.index:
                        protegidos.add(j)
                        motivo_protegido[j] = f"Factura referenciada por NC {folio_nc}, fila {int(nc['_fila_origen_8b'])}"
            except ControlNoVerificable as error:
                raise ControlNoVerificable(f"Negocio {negocio}, NC fila {int(nc['_fila_origen_8b'])}: {error}") from None
    borrar_exentos, borrar_duplicados, conservar_por = {}, {}, {}
    negocios = []
    for negocio, grupo in d.groupby("_negocio", sort=False):
        if (grupo["_tipo"] == "FE").any():
            for i in grupo.index[(grupo["_tipo"] == "FE EXE")]:
                if i not in protegidos:
                    borrar_exentos[i] = "FE EXE excluido porque el negocio tiene FE y este exento no está protegido por NC"
        candidatos = [i for i in grupo.index if i not in protegidos and i not in borrar_exentos]
        if len(candidatos) > 1:
            primero = candidatos[0]
            for i in candidatos[1:]:
                borrar_duplicados[i] = "N° de negocio duplicado sin protección por NC"
                conservar_por[i] = int(d.at[primero, "_fila_origen_8b"])
            negocios.append({"N° NEGOCIO": negocio, "Fila conservada": int(d.at[primero, "_fila_origen_8b"]),
                             "Filas duplicadas eliminadas": len(candidatos) - 1})
    def auditoria(indices, motivos, duplicados=False):
        salida = d.loc[list(indices), columnas].copy()
        salida["Fila original"] = [int(d.at[i, "_fila_origen_8b"]) for i in indices]
        salida["Motivo control"] = [motivos[i] for i in indices]
        if duplicados:
            salida["Fila conservada"] = [conservar_por[i] for i in indices]
        return salida.reset_index(drop=True)
    eliminadas = set(borrar_exentos) | set(borrar_duplicados)
    conservadas = d.loc[~d.index.isin(eliminadas)]
    limpio = conservadas[columnas].reset_index(drop=True)
    negocios_finales = set(conservadas["_negocio"])
    excluidos_por_estado = [n for n in negocios_origen.loc[~en_cierre_mes].unique() if n]
    excluidos_por_exento = d.loc[list(borrar_exentos), "_negocio"].unique().tolist()
    descartados = [n for n in negocios_origen.unique() if n and n not in negocios_finales]
    estadisticas = {"Filas de origen": len(datos), "Filas Cierre mes": len(d),
                    "Filas descartadas por estado": len(datos) - len(d),
                    "FE EXE excluidos": len(borrar_exentos), "Duplicados eliminados": len(borrar_duplicados),
                    "Negocios con duplicados eliminados": len(negocios),
                    "Filas protegidas por NC": len(protegidos), "Filas finales": len(limpio)}
    assert len(d) == len(limpio) + len(eliminadas)
    assert not (protegidos & eliminadas)
    return Resultado(limpio, auditoria(borrar_duplicados, borrar_duplicados, True),
                     auditoria(borrar_exentos, borrar_exentos),
                     auditoria(sorted(protegidos), motivo_protegido), negocios, estadisticas,
                     descartados=descartados, excluidos_por_estado=excluidos_por_estado,
                     excluidos_por_exento=excluidos_por_exento, total_negocios=len(negocios_finales),
                     encabezados=dict(tabla.attrs.get("encabezados_originales", {})))


def requerir(*variables):
    faltantes = [v for v in variables if not os.environ.get(v, "").strip()]
    if faltantes:
        raise ValueError("Faltan variables en netcar.env: " + ", ".join(faltantes))


JS_LOCALIZAR_ACCION = r"""(els, nombre) => {
    const normalizar=s=>(s||'').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'');
    const visible=e=>!!e.getClientRects().length &&
        getComputedStyle(e).visibility!=='hidden' && getComputedStyle(e).display!=='none';
    for(const e of els) e.removeAttribute('data-control-8b-accion');
    let candidatos=els.filter(e=>{
        if(!visible(e)) return false;
        const texto=e.tagName==='INPUT'?e.value:(e.innerText||e.textContent||'');
        return [texto,e.getAttribute('aria-label'),e.getAttribute('title')]
            .some(t=>normalizar(t)===nombre);
    });
    const semanticos=candidatos.filter(e=>e.matches('button,a,input,[role="button"]'));
    if(semanticos.length) candidatos=semanticos;
    candidatos=candidatos.filter(e=>!candidatos.some(o=>o!==e && e.contains(o)));
    return candidatos.map((e,i)=>{
        e.setAttribute('data-control-8b-accion',nombre+':'+i);
        const deshabilitado=e.matches(':disabled') || e.hasAttribute('disabled') ||
            e.getAttribute('aria-disabled')==='true' || e.classList.contains('disabled') ||
            getComputedStyle(e).pointerEvents==='none';
        return {marca:nombre+':'+i,tag:e.tagName,id:e.id,
            texto:(e.innerText||e.value||e.textContent||'').trim(),deshabilitado};
    });
}"""


async def localizar_accion(frame, nombre, timeout_ms=60000):
    """Localiza el control por su rótulo, incluidos enlaces con estilo de botón."""
    limite = time.monotonic() + timeout_ms / 1000
    clave_nombre = clave(nombre)
    ultimo = []
    while True:
        ultimo = await frame.locator(
            "button,a,input[type=button],input[type=submit],[role=button],[onclick]"
        ).evaluate_all(JS_LOCALIZAR_ACCION, clave_nombre)
        if len(ultimo) > 1:
            raise RuntimeError(f"Hay varios controles visibles para {nombre}: "
                               + ", ".join(f"{c['tag']}#{c['id']}" for c in ultimo))
        if ultimo and not ultimo[0]["deshabilitado"]:
            marca = ultimo[0]["marca"]
            control = frame.locator(f'[data-control-8b-accion="{marca}"]')
            if await control.is_visible():
                LOGGER.info("Control %s identificado (%s).", nombre, ultimo[0]["tag"])
                return control
        if time.monotonic() >= limite:
            motivo = "sigue deshabilitado" if ultimo else "no apareció en el formulario"
            raise RuntimeError(f"El control {nombre} {motivo}. Revisa el diagnóstico de controles.")
        await asyncio.sleep(0.25)


def url_programa_8b(href, onclick, base):
    valores = [href or ""]
    for texto in (href or "", onclick or ""):
        valores.extend(re.findall(r'''['"]([^'"\s]+\.aspx[^'"]*)['"]''', texto, re.I))
    for valor in valores:
        if valor.lower().startswith("javascript:"):
            continue
        url = urljoin(base, valor)
        partes = urlparse(url)
        if (partes.scheme == "https" and partes.netloc == urlparse(BASE).netloc
                and "cotconsultanegocioventas" in partes.path.lower()
                and "sindepen" in partes.path.lower()):
            return url
    return None


async def abrir_programa_8b(contexto, pagina, timeout_ms=90000):
    """Espera la aplicación y busca en todas las pestañas y marcos existentes."""
    from playwright.async_api import Error as ErrorNavegador
    url_configurada = os.environ.get("NETCAR_8B_URL", URL_8B).strip()
    if url_configurada:
        url = urljoin(BASE, url_configurada)
        if urlparse(url).scheme != "https" or urlparse(url).netloc != urlparse(BASE).netloc:
            raise ValueError("NETCAR_8B_URL debe pertenecer a https://netcarportillosur.com/.")
        await pagina.goto(url, wait_until="domcontentloaded")
    limite = time.monotonic() + timeout_ms / 1000
    aperturas = set()
    buscadores_escritos = set()
    while time.monotonic() < limite:
        for actual in list(contexto.pages):
            if actual.is_closed():
                continue
            for f in list(actual.frames):
                try:
                    if f.is_detached():
                        continue
                    selectores = await opciones_select(f)
                    if any(any(clave(o["texto"]) in {"fechanegocioautorizado", "fechadenegocioautorizado"}
                               for o in s["opciones"]) for s in selectores):
                        return actual, f

                    # Las etiquetas del menú pueden tardar en aparecer después del login.
                    enlaces = await f.locator("a").filter(has_text=PATRON_MENU_8B).all()
                    visibles = [e for e in enlaces if await e.is_visible()]
                    if len(visibles) > 1:
                        raise RuntimeError("Hay varios programas 8B visibles. Configura NETCAR_8B_URL con la dirección exacta.")
                    if visibles:
                        clave_apertura = (id(f), await visibles[0].inner_text())
                        if clave_apertura not in aperturas:
                            LOGGER.info("Resultado 8B encontrado; abriendo el programa.")
                            await visibles[0].click(timeout=10000)
                            aperturas.add(clave_apertura)
                        continue

                    cantidad = await f.locator("input,textarea").evaluate_all("""els => {
                        let n=0;
                        for(const e of els){
                            e.removeAttribute('data-control-8b-buscador');
                            if(['password','hidden','submit','button','checkbox','radio'].includes(e.type)) continue;
                            const s=[e.id,e.name,e.placeholder,e.title,e.getAttribute('aria-label'),
                                ...[...(e.labels||[])].map(l=>l.textContent)].filter(Boolean).join(' ')
                                .normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase();
                            const k=s.replace(/[^a-z0-9]/g,'');
                            const lateral=e.closest('aside,nav,[role=navigation],.sidebar,.side-menu,.left_col');
                            if(e.id==='txtSearchfx' || k.includes('buscarprogram') || k.includes('searchprogram') ||
                               (lateral && /buscar|search/.test(s)) || /^buscar programas?$/i.test(e.value||'')){
                                e.setAttribute('data-control-8b-buscador',String(n++));
                            }
                        }return n;
                    }""")
                    buscadores = []
                    for i in range(cantidad):
                        campo = f.locator(f'[data-control-8b-buscador="{i}"]')
                        if await campo.is_visible():
                            buscadores.append(campo)
                    if len(buscadores) == 1:
                        clave_buscador = id(f)
                        if clave_buscador not in buscadores_escritos:
                            await buscadores[0].fill("")
                            await buscadores[0].press_sequentially("8b", delay=120)
                            buscadores_escritos.add(clave_buscador)
                            LOGGER.info("Buscador de programas encontrado; 8B escrito con eventos de teclado.")
                        continue
                    if len(buscadores) > 1:
                        raise RuntimeError("Se encontraron varios buscadores de programas visibles.")

                    # Si el enlace existe en el DOM pero el menú está plegado,
                    # se utiliza únicamente su URL real observada en la página.
                    for enlace in enlaces:
                        destino = url_programa_8b(await enlace.get_attribute("href"),
                                                  await enlace.get_attribute("onclick"), f.url)
                        if destino and destino not in aperturas:
                            aperturas.add(destino)
                            await actual.goto(destino, wait_until="domcontentloaded")
                            break
                except ErrorNavegador:
                    # Una navegación puede sustituir o quitar un marco durante el sondeo.
                    continue
        await asyncio.sleep(0.3)
    raise RuntimeError(
        ("El buscador recibió 8B, pero no se reconoció el enlace del programa o su formulario. "
         if buscadores_escritos else "Netcar inició sesión, pero no se encontró el buscador ni el formulario 8B. ") +
        "Revisa diagnostico_controles_8b.json. También puedes indicar NETCAR_8B_URL "
        "en netcar.env con la dirección exacta del programa abierto manualmente."
    )


async def diagnostico_navegacion(contexto, actividad=None):
    informe = []
    for pagina in list(contexto.pages):
        if pagina.is_closed():
            continue
        for frame in list(pagina.frames):
            try:
                entradas = await frame.locator("input,textarea").evaluate_all("""els => els.map(e=>({
                    tipo:e.type,id:e.id,nombre:e.name,placeholder:e.placeholder,
                    titulo:e.title,aria_label:e.getAttribute('aria-label'),
                    visible:!!(e.getClientRects().length)}))""")
                enlaces_8b = await frame.locator("a").evaluate_all("""els => els.filter(e=>
                    /8\\s*b|cotConsultaNegocioVentas/i.test([e.textContent,e.getAttribute('href'),
                    e.getAttribute('onclick')].join(' '))).map(e=>({
                    texto:(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,500),
                    visible:!!e.getClientRects().length,
                    href:(e.getAttribute('href')||'').replace(/\\?[^'\"\\s)]*/g,'?[parámetros omitidos]'),
                    onclick:(e.getAttribute('onclick')||'').replace(/\\?[^'\"\\s)]*/g,'?[parámetros omitidos]')
                }))""")
                informe.append({"marco": urlparse(frame.url)._replace(query="", fragment="").geturl(),
                                "entradas_sin_valores": entradas,
                                "enlaces_8b": enlaces_8b,
                                "filtros_select": await opciones_select(frame),
                                "botones": await frame.locator("button,a.btn").all_text_contents(),
                                "acciones_buscar": await frame.locator(
                                    "button,a,input[type=button],input[type=submit],[role=button],[onclick]"
                                ).evaluate_all(JS_LOCALIZAR_ACCION, clave("Buscar")),
                                "acciones_excel_folio": await frame.locator(
                                    "button,a,input[type=button],input[type=submit],[role=button],[onclick]"
                                ).evaluate_all(JS_LOCALIZAR_ACCION, clave("Excel por Folio"))})
            except Exception:
                continue
    return {"marcos": informe, "actividad_carga": actividad or {}}


async def opciones_select(frame):
    return await frame.locator("select").evaluate_all("""els => els.map((e, i) => ({
        indice:i, id:e.id, nombre:e.name, multiple:e.multiple,
        deshabilitado:e.matches(':disabled'),
        etiqueta:[...(e.labels||[])].map(l=>l.textContent.trim()).join(' | '),
        opciones:[...e.options].map(o => ({texto:o.text, valor:o.value,
        seleccionado:o.selected}))}))""")


async def seleccionar(frame, campo, patrones, timeout_ms=120000):
    limite = time.monotonic() + timeout_ms / 1000
    avisado = False
    while True:
        candidatos = []
        selectores = await opciones_select(frame)
        for item in selectores:
            opciones = []
            for alternativas in patrones:
                halladas = [o for o in item["opciones"] if clave(o["texto"]) in alternativas]
                if len(halladas) != 1:
                    break
                opciones.append(halladas[0]["valor"])
            else:
                candidatos.append((item, opciones))
        if len(candidatos) > 1:
            raise RuntimeError(f"Hay varios selectores posibles para {campo}. Revisa el diagnóstico.")
        if candidatos and not candidatos[0][0].get("deshabilitado", False):
            break
        if time.monotonic() >= limite:
            vacios = sum(1 for s in selectores if s["multiple"] and not s["opciones"])
            raise RuntimeError(
                f"La lista {campo} no terminó de cargar o no contiene las opciones requeridas. "
                f"Hay {vacios} listas múltiples vacías. Revisa actividad_carga y filtros_select "
                "en diagnostico_controles_8b.json para distinguir carga pendiente de un error de Netcar."
            )
        if not avisado:
            LOGGER.info("Esperando que Netcar cargue las opciones de %s...", campo)
            avisado = True
        await asyncio.sleep(0.3)
    item, valores = candidatos[0]
    if len(valores) > 1 and not item["multiple"]:
        raise RuntimeError("El campo Estado no admite seleccionar los dos estados requeridos.")
    select = frame.locator("select").nth(item["indice"])
    seleccionados = [o["valor"] for o in item["opciones"] if o.get("seleccionado")]
    if set(seleccionados) != set(valores):
        await select.select_option(valores, force=True)
        await select.evaluate("""e => {
            if(!window.jQuery) return;
            const jq=window.jQuery(e);
            if(jq.data('selectpicker')) jq.selectpicker('refresh');
            if(jq.data('multiselect')) jq.multiselect('refresh');
            if(jq.data('select2')) jq.trigger('change.select2');
        }""")
    reales = await select.locator("option:checked").evaluate_all("els=>els.map(e=>e.value)")
    if set(reales) != set(valores):
        raise RuntimeError(f"No se confirmaron los valores del filtro {campo}.")
    LOGGER.info("Filtro %s confirmado.", campo)
    return select, valores


async def fijar_mes(frame, inicio, fin):
    # Se usa la instancia real de daterangepicker de la página; no una ID supuesta.
    instancias = await frame.evaluate("""() => {
        if(!window.jQuery) return 0;
        let n=0;
        document.querySelectorAll('input,div,span,button').forEach(e=>{
            const p=window.jQuery(e).data('daterangepicker');
            if(p && p.setStartDate && p.setEndDate){e.setAttribute('data-control-8b-rango',String(n++));}
        }); return n;
    }""")
    if instancias != 1:
        raise RuntimeError("No se identificó un único calendario de rango. No se ejecutará una búsqueda con fechas supuestas.")
    rango = frame.locator('[data-control-8b-rango="0"]')
    await rango.click()
    mes = frame.locator(".daterangepicker:visible li").filter(has_text=re.compile(r"^\s*(Mes actual|Este mes)\s*$", re.I))
    if inicio[:7] == datetime.now(CHILE).strftime("%Y-%m") and await mes.count() == 1:
        await mes.click()
    else:
        await rango.evaluate("""(e, x) => {
            const p=window.jQuery(e).data('daterangepicker');
            p.setStartDate(window.moment(x[0], 'YYYY-MM-DD', true));
            p.setEndDate(window.moment(x[1], 'YYYY-MM-DD', true));
            p.clickApply();
        }""", [inicio, fin])
    reales = await rango.evaluate("""e => {const p=window.jQuery(e).data('daterangepicker');
        return [p.startDate.format('YYYY-MM-DD'), p.endDate.format('YYYY-MM-DD')];}""")
    if reales != [inicio, fin]:
        raise RuntimeError(f"El calendario no quedó en el mes actual: {reales}.")
    return rango


TIPOS_FECHA_8B = {
    "autorizado": ("Fecha de negocio autorizado", {"fechanegocioautorizado", "fechadenegocioautorizado"}),
    "factura": ("Fecha factura", {"fechafactura", "fechadefactura"}),
}


async def descargar_8b(carpeta, periodo, visible=False):
    reportes = await descargar_reportes_8b(carpeta, periodo, ("autorizado",), visible=visible)
    return reportes["autorizado"]


async def descargar_reportes_8b(carpeta, periodo, tipos_fecha, *, visible=False):
    from playwright.async_api import async_playwright
    requerir("NETCAR_USUARIO", "NETCAR_CLAVE")
    carpeta = Path(carpeta)
    carpeta.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        args = ["--disable-dev-shm-usage"]
        navegador = await p.chromium.launch(headless=not visible, args=args)
        contexto = await navegador.new_context(accept_downloads=True, viewport={"width": 1600, "height": 1000})
        actividad = {"pendientes": {}, "fallos_http": [], "fallos_red": []}
        def direccion_publica(url):
            return urlparse(url)._replace(query="", fragment="").geturl()
        def peticion(request):
            if request.resource_type in {"xhr", "fetch", "script"}:
                actividad["pendientes"][str(id(request))] = direccion_publica(request.url)
        def terminada(request):
            actividad["pendientes"].pop(str(id(request)), None)
        def fallida(request):
            terminada(request)
            if request.resource_type in {"xhr", "fetch", "script"}:
                actividad["fallos_red"].append({"url": direccion_publica(request.url), "tipo": request.resource_type})
                del actividad["fallos_red"][:-50]
        def respuesta(response):
            if response.status >= 400 and response.request.resource_type in {"xhr", "fetch", "script"}:
                actividad["fallos_http"].append({"url": direccion_publica(response.url), "http": response.status})
                del actividad["fallos_http"][:-50]
        contexto.on("request", peticion)
        contexto.on("requestfinished", terminada)
        contexto.on("requestfailed", fallida)
        contexto.on("response", respuesta)
        pagina = await contexto.new_page()
        pagina.set_default_timeout(60000)
        pagina.set_default_navigation_timeout(180000)
        frame = pagina.main_frame
        try:
            await pagina.goto(BASE, wait_until="domcontentloaded")
            await pagina.locator("#UserName").fill(os.environ["NETCAR_USUARIO"])
            await pagina.locator("#Password").fill(os.environ["NETCAR_CLAVE"])
            await pagina.locator("#btn_login").click()
            await pagina.locator("#Password").wait_for(state="hidden", timeout=45000)
            LOGGER.info("Sesión iniciada en Netcar.")
            pagina, frame = await abrir_programa_8b(contexto, pagina)
            LOGGER.info("Formulario 8B identificado.")
            reportes = {}
            for criterio in tipos_fecha:
                etiqueta, alternativas = TIPOS_FECHA_8B[criterio]
                tipo, valores_tipo = await seleccionar(frame, etiqueta, [alternativas])
                est, valores_estado = await seleccionar(frame, "Estado", [{"cierremes", "cierredemes"}])
                await fijar_mes(frame, *periodo)
                buscar = await localizar_accion(frame, "Buscar")
                await buscar.click()
                LOGGER.info("Búsqueda 8B iniciada por %s.", etiqueta)
                await pagina.wait_for_timeout(400)
                await frame.wait_for_function("() => !window.jQuery || window.jQuery.active === 0", timeout=180000)
                exportar = await localizar_accion(frame, "Excel por Folio", timeout_ms=180000)
                # Los filtros se vuelven a verificar después de la búsqueda.
                for control, esperado in ((tipo, valores_tipo), (est, valores_estado)):
                    actual = await control.locator("option:checked").evaluate_all("els=>els.map(e=>e.value)")
                    if set(actual) != set(esperado):
                        raise RuntimeError("Un filtro cambió después de buscar; no se descargará el informe.")
                async with pagina.expect_download(timeout=180000) as pendiente:
                    await exportar.click()
                descarga = await pendiente.value
                extension = Path(descarga.suggested_filename).suffix.lower()
                if extension not in {".xlsx", ".xls"}:
                    raise RuntimeError("La descarga de Netcar no tiene extensión Excel reconocida.")
                original = carpeta / f"Original_8B_{datetime.now(CHILE):%Y%m%d_%H%M%S_%f}{extension}"
                await descarga.save_as(str(original))
                if await descarga.failure():
                    raise RuntimeError("No se completó la descarga de Excel por Folio.")
                LOGGER.info("Excel original guardado en %s", original)
                reportes[criterio] = original
            return reportes
        except Exception:
            try:
                diagnostico = await diagnostico_navegacion(contexto, actividad)
                (carpeta / "diagnostico_controles_8b.json").write_text(
                    json.dumps(diagnostico, ensure_ascii=False, indent=2), encoding="utf-8")
            except Exception:
                pass
            raise
        finally:
            await navegador.close()
