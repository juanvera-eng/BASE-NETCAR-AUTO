"""Fórmulas editables de Consulta Completa. Los importes viajan como Decimal."""
from decimal import Decimal, ROUND_HALF_UP

CERO = Decimal(0)
IVA = Decimal("1.19")
LEGALES = (
    "gestion_de_tramite", "impuesto_de_transferencia", "seguro_obligatorio_soap",
    "permiso_circulacion", "registro_civil", "inscripcion", "impuesto_verde",
)


def monto(fila, campo):
    return Decimal(fila.get(campo) or 0)


def sumar(fila, campos):
    return sum((monto(fila, campo) for campo in campos), CERO)


def pesos(valor):
    return str(valor.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def costo_neto_corregido(fila):
    # CV ya viene como costo neto en la exportación de NetCar.
    return monto(fila, "costo_neto")


def provision(fila):
    return CERO


def tramites_postventa(fila):
    # GH no viene en la exportación A–DP.
    return CERO


def comision_neta(fila):
    # DE ya distingue la parte exenta o afecta que informa NetCar.
    if fila.get("com_financiera_s_iva") is not None:
        return monto(fila, "com_financiera_s_iva")
    financiera = str(fila.get("financiera") or "").upper()
    exenta = any(nombre in financiera for nombre in ("FORUM", "GLOBAL", "EXENTO"))
    return monto(fila, "com_financiera_c_iva") / (1 if exenta else IVA)


def calcular_fila(fila):
    divisor_vehiculo = 1 if fila["tipo_dte"] == "FE EXE" else IVA
    precio_neto = monto(fila, "precio_venta_c_iva") / divisor_vehiculo  # BH
    recuperables = monto(fila, "bonif_recup_c_iva") / divisor_vehiculo  # BG
    incentivo = monto(fila, "incentivo_marca_s_iva")  # DG
    if fila["tipo_dte"] == "NC":
        incentivo = -abs(incentivo)
    base_vehiculo = precio_neto + recuperables
    ingreso = base_vehiculo + incentivo
    costo_cv = monto(fila, "costo_neto")  # CV
    costo = costo_neto_corregido(fila)
    provision_neta = provision(fila)
    for campo in ("valor_base_para_calculo_s_iva", "total_costos_s_iva"):
        if fila.get(campo) is None:
            raise ValueError(f"El reporte no informa {campo}.")
    base_netcar = monto(fila, "valor_base_para_calculo_s_iva")  # DA
    costo_total = monto(fila, "total_costos_s_iva")  # CY
    otros = base_netcar - base_vehiculo
    gastos = costo_total - costo_cv
    margen_vehiculo = base_netcar - costo_total
    # DC conserva el redondeo del documento de NetCar. DI queda para auditoría.
    if fila.get("margen_venta_veh_s_iva") is not None:
        margen_vehiculo = monto(fila, "margen_venta_veh_s_iva")  # DC
    anexos = margen_vehiculo - (base_vehiculo - costo_cv)
    comision = comision_neta(fila)
    mg1 = ingreso - costo
    mg2 = mg1 + anexos + tramites_postventa(fila) + provision_neta
    mg3 = mg2 + comision
    signo = -1 if fila["tipo_dte"] == "NC" else 1
    fila.update({
        "precio_de_venta_neto": pesos(precio_neto),
        "costo_neto_dr": pesos(costo),
        "br_neto": pesos(recuperables),
        "ixv_neto": pesos(ingreso),
        "otros_neto": pesos(otros),
        "gastos_neto": pesos(gastos),
        "margen_gastos": pesos(anexos),
        "gastos_legales": pesos(sumar(fila, LEGALES)),
        "incentivos_netos": pesos(incentivo),
        "com_cred_neto": pesos(comision),
        "mg1": pesos(mg1),
        "mg2": pesos(mg2),
        "mg3": pesos(mg3),
        "dif_netcar": pesos(monto(fila, "margen_empresa_s_iva") - mg3)
        if fila.get("margen_empresa_s_iva") is not None else "0",
        "ventas": signo if signo < 0 or fila["estado"].lower() == "cierre mes" else 0,
        "creditos": 0 if fila["n_negocio"] == "-" else signo,
        "vpp": signo if monto(fila, "precio_toma_vpp") else 0,
        "prov": pesos(provision_neta),
        "nv": fila["n_negocio"] or "0",
    })


def clave_documento(fila):
    negocio = fila["n_negocio"]
    return negocio, fila["tipo_dte"], fila["n_factura_nc"].split(" ", 1)[0]


def calcular_lote(filas, historico=()):
    documentos = {clave_documento(fila): fila for fila in historico}
    for fila in filas:
        calcular_fila(fila)
        documentos[clave_documento(fila)] = fila
    saldos = {}
    for documento in documentos.values():
        negocio = documento["n_negocio"].lstrip("0") or "0"
        saldos[negocio] = saldos.get(negocio, 0) + int(documento["ventas"] or 0)
    for fila in filas:
        negocio = fila["n_negocio"].lstrip("0") or "0"
        fila["estado_eh"] = "Facturado" if saldos[negocio] == 1 else "Pendiente de facturar"
