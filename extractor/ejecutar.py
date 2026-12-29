"""Ejecuta una extracción por instancia del workflow y reporta su estado."""
import asyncio
import os
from tempfile import TemporaryDirectory
from pathlib import Path

from control import operacion
from formulas import calcular_lote
from reporte import FormatoReporte, filas_publicables, netcar, periodo_actual




def ejecutar():
    netcar.requerir("NETCAR_USUARIO", "NETCAR_CLAVE")
    intervalo = periodo_actual()
    periodo = intervalo[0][:7]
    solicitud = os.getenv("SOLICITUD_ID", "").strip()
    if not solicitud and os.getenv("GITHUB_EVENT_NAME") == "workflow_dispatch":
        solicitud = operacion("pendiente").get("id") or ""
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
            archivos = asyncio.run(asyncio.wait_for(
                netcar.descargar_reportes_8b(Path(directorio), intervalo, ("autorizado", "factura")),
                timeout=900,
            ))
            for criterio, archivo in archivos.items():
                print(f"Descarga por {criterio}: {archivo.suffix}, {archivo.stat().st_size} bytes.", flush=True)
            fase = "validación"
            if not operacion("validar", id=solicitud)["ok"]:
                raise RuntimeError("Venció la ejecución.")
            filas = filas_publicables(
                archivos["autorizado"], permitir_nds_faltante=True, intervalo_dte=intervalo,
                archivo_factura=archivos["factura"],
            )
        if not filas:
            resultado = operacion("sin_datos", id=solicitud)
        elif not publicar:
            calcular_lote(filas)
            resultado = operacion("prueba", id=solicitud, filas=len(filas))
        else:
            fase = "publicación"
            negocios = sorted({fila["n_negocio"] for fila in filas})
            preparacion = operacion("preparar", id=solicitud, negocios=negocios)
            if not preparacion["ok"]:
                raise RuntimeError("Venció la ejecución.")
            calcular_lote(filas, preparacion["historico"])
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
