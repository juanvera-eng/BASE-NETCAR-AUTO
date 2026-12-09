"""Lee partidas comerciales de una ficha con la cuenta de integración."""
import asyncio
import os
import re
from urllib.parse import urlencode, urljoin, urlsplit

from playwright.async_api import async_playwright

from control import operacion
from extractor_8b import BASE, abrir_programa_8b, clave, requerir

CAMPOS = {
    "precio_final": ("preciofinalvehusadociva", "preciofinalvehusadoexento", "preciofinalvehciva", "preciofinalvehiculociva", "preciofinalvehiculonuevociva", "preciofinalvehseguiva", "preciofinalvehiculo", "precioventaciva"),
    "total_cliente": ("montototalapagar", "montototalapagarciva"),
    "base_neta": ("valornegocioparamargensiva", "valorbaseparacalculosiva", "valornegocioparamargenexento", "valornegocioparamargen"),
    "costo_neto": ("totalcostossiva",),
    "margen_vehiculo": ("margenventavehiculosiva",),
    "comision": ("comisionexenta",),
    "margen_empresa": ("totalmargenempresasiva", "totalmargenempresaexento", "margenempresasiva"),
    "otros": ("totalotros",),
}
IMPORTE = re.compile(r"^[\s$]*(-?\s*\$?\s*(?:\d{1,3}(?:\.\d{3})+|\d+))(?:\s|$)")


def partidas(filas):
    valores = {}
    for fila in filas:
        for i, campo in enumerate(fila):
            etiqueta = clave(campo)
            for destino, candidatos in CAMPOS.items():
                if destino in valores:
                    continue
                directo = re.search(r"(?<![a-zA-Z])[-$]?[ \t]*[0-9]", campo)
                es_etiqueta = etiqueta in candidatos
                if directo and clave(campo[:directo.start()]) in candidatos:
                    texto = campo[directo.start():]
                elif es_etiqueta and i + 1 < len(fila):
                    texto = fila[i + 1]
                else:
                    continue
                valor = IMPORTE.match(texto)
                if valor:
                    monto = int(re.sub(r"[^\d-]", "", valor[1]))
                    if abs(monto) <= 999_999_999_999_999:
                        valores[destino] = monto
    return valores


async def consultar(negocio):
    if not re.fullmatch(r"[1-9]\d{0,11}", negocio):
        raise ValueError("Número de negocio inválido")
    requerir("NETCAR_USUARIO", "NETCAR_CLAVE")
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--disable-dev-shm-usage"])
        try:
            context = await browser.new_context(viewport={"width": 1600, "height": 1000})
            page = await context.new_page()
            await page.goto(BASE, wait_until="domcontentloaded", timeout=25000)
            await page.locator("#UserName").fill(os.environ["NETCAR_USUARIO"], timeout=10000)
            await page.locator("#Password").fill(os.environ["NETCAR_CLAVE"], timeout=10000)
            await page.locator("#btn_login").click(timeout=10000)
            await page.locator("#Password").wait_for(state="hidden", timeout=30000)
            print("Sesión NetCar iniciada.", flush=True)
            page, formulario = await abrir_programa_8b(context, page, timeout_ms=35000)
            print("Consulta 8B habilitada.", flush=True)
            if os.getenv("GITHUB_EVENT_NAME") == "push":
                controles = await formulario.locator("input").evaluate_all(
                    """els => els.filter(e=>e.getClientRects().length && e.type==='text')
                    .map(e=>[e.id,e.name,e.getAttribute('aria-label')]).slice(0,30)"""
                )
                print(f"Identificadores de campos 8B: {controles}", flush=True)
            uri = urljoin(BASE, "cotizacion/cotShownegocio.aspx") + "?" + urlencode({"k": negocio, "mt$opener": "true"})
            response = await page.goto(uri, wait_until="domcontentloaded", timeout=25000)
            print(f"Respuesta de la ficha: HTTP {response.status if response else 0}.", flush=True)
            if response is None or response.status >= 400 or urlsplit(page.url).path.lower() != "/cotizacion/cotshownegocio.aspx":
                raise RuntimeError("La ficha de NetCar no respondió correctamente")
            resultado = {}
            for intento in range(4):
                for frame in page.frames:
                    if urlsplit(frame.url).netloc != urlsplit(BASE).netloc:
                        continue
                    filas = await frame.locator("tr").evaluate_all(
                        """rows=>rows.map(row=>Array.from(row.cells, cell=>cell.innerText.trim()))
                         .filter(row=>row.length>1)"""
                    )
                    texto = await frame.locator("body").inner_text(timeout=2500)
                    resultado.update(partidas(filas + [texto.splitlines()]))
                if {"base_neta", "margen_empresa"} <= resultado.keys() or intento == 3:
                    break
                await asyncio.sleep(0.7)
            print(f"Partidas identificadas: {sorted(resultado)}.", flush=True)
            if not ({"precio_final", "base_neta", "margen_empresa"} & resultado.keys()):
                raise RuntimeError("No se identificó el resumen comercial de la ficha")
            return resultado
        finally:
            await browser.close()


def main():
    if os.getenv("GITHUB_EVENT_NAME") == "push":
        # El diagnóstico comprueba la lectura real sin registrar montos ni datos personales.
        resultado = asyncio.run(asyncio.wait_for(consultar("169637"), timeout=105))
        print(f"Ficha autenticada verificada ({len(resultado)} partidas).")
        try:
            historica = asyncio.run(asyncio.wait_for(consultar("112098"), timeout=105))
            print(f"Ficha histórica verificada ({len(historica)} partidas).")
        except (RuntimeError, TimeoutError):
            print("El número histórico de prueba no devolvió una ficha comercial reconocida.")
        return
    identificador = os.environ["SOLICITUD_ID"]
    respuesta = operacion("ficha_iniciar", id=identificador)
    if not respuesta.get("ok"):
        raise RuntimeError("La consulta ya venció o fue tomada")
    try:
        resultado = asyncio.run(asyncio.wait_for(consultar(respuesta["negocio"]), timeout=105))
        if not operacion("ficha_terminar", id=identificador, ficha=resultado).get("ok"):
            raise RuntimeError("La ficha ya no está activa")
    except Exception:
        operacion("ficha_error", id=identificador)
        raise RuntimeError("NetCar no entregó una ficha comercial utilizable") from None


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        raise SystemExit(f"No se pudo leer la ficha autenticada de NetCar ({type(error).__name__}).") from None
