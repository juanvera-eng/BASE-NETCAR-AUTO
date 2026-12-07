"""Ejecuta una extracción por instancia del workflow y reporta su estado."""
import asyncio
import json
import os
from tempfile import TemporaryDirectory
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from reporte import FormatoReporte, filas_publicables, netcar, periodo_actual


def identidad_github(audiencia):
    uri = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"]
    credencial = os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]
    separador = "&" if "?" in uri else "?"
    solicitud = Request(uri + separador + urlencode({"audience": audiencia}),
                        headers={"Authorization": f"Bearer {credencial}", "Accept": "application/json"})
    try:
        with urlopen(solicitud, timeout=15) as respuesta:
            token = json.load(respuesta).get("value")
    except (OSError, ValueError):
        raise RuntimeError("GitHub Actions no emitió la identidad OIDC.") from None
    if not token:
        raise RuntimeError("GitHub Actions devolvió una identidad OIDC vacía.")
    return token


def operacion(accion, **campos):
    url = os.environ["NETCAR_CONTROL_URL"]
    token = identidad_github(url)
    data = {"accion": accion, "run_id": os.environ["GITHUB_RUN_ID"], **campos}
    request = Request(url, data=json.dumps(data, allow_nan=False).encode(), method="POST",
                      headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=90) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"El control respondió HTTP {error.code}.") from None


def ejecutar():
    netcar.requerir("NETCAR_USUARIO", "NETCAR_CLAVE")
    intervalo = periodo_actual()
    periodo = intervalo[0][:7]
    solicitud = os.getenv("SOLICITUD_ID", "").strip()
    if solicitud:
        if not operacion("iniciar", id=solicitud, periodo=periodo)["ok"]:
            raise RuntimeError("La solicitud ya expiró, fue tomada o no existe.")
    else:
        control = operacion("programar", periodo=periodo)
        if not control["creada"]:
            print("Ya existe una ejecución activa. Se omitió esta extracción.")
            return
        solicitud = control["ejecucion"]["id"]

    publicar = os.getenv("NETCAR_PUBLISH_ENABLED") == "true"
    fase = "descarga"
    try:
        with TemporaryDirectory(prefix="netcar-8b-") as directorio:
            archivo = asyncio.run(asyncio.wait_for(netcar.descargar_8b(Path(directorio), intervalo), timeout=720))
            print(f"Descarga completada: {archivo.suffix}, {archivo.stat().st_size} bytes.", flush=True)
            fase = "validación"
            if not operacion("validar", id=solicitud)["ok"]:
                raise RuntimeError("Venció la ejecución.")
            filas = filas_publicables(archivo, validar_sin_nds_factura=not publicar)
        if not filas:
            resultado = operacion("sin_datos", id=solicitud)
        elif not publicar:
            resultado = operacion("prueba", id=solicitud, filas=len(filas))
        else:
            fase = "publicación"
            if not operacion("preparar", id=solicitud)["ok"]:
                raise RuntimeError("Venció la ejecución.")
            resultado = operacion("publicar", id=solicitud, filas=filas)
        if not resultado["ok"]:
            raise RuntimeError("La ejecución dejó de estar activa.")
        print(f"Período {periodo}. Filas validadas: {len(filas)}.")
    except Exception as error:
        if isinstance(error, FormatoReporte):
            print(str(error), flush=True)
        elif isinstance(error, netcar.ControlNoVerificable):
            mensaje = str(error).lower()
            if "folio" in mensaje or "referencia" in mensaje:
                print("Control de documentos: folio, duplicado o referencia NC inválida.", flush=True)
            elif "importe inválido" in mensaje:
                print("Control de montos: la exportación contiene un importe que no se pudo interpretar.", flush=True)
            else:
                print("Control de negocios o documentos no verificable.", flush=True)
        else:
            print(f"Tipo de error: {type(error).__name__}.", flush=True)
        try:
            operacion("error", id=solicitud, fase=fase)
        except Exception:
            pass
        raise SystemExit(f"Falló la fase de {fase}. Revisa el estado en el panel.") from None


if __name__ == "__main__":
    try:
        ejecutar()
    except (KeyError, RuntimeError, OSError) as error:
        raise SystemExit(str(error)) from None
