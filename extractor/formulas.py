"""Fórmulas editables de Consulta Completa. Los importes viajan como Decimal."""
from decimal import Decimal, ROUND_HALF_UP

CERO = Decimal(0)
IVA = Decimal("1.19")
BONOS_RECUPERABLES = (
    "bono_marca_con_iva", "bono_credito_financiera_con_iva",
    "bono_especial_marca", "bono_especial_marca_con_iva",
    "bono_flota_recuperable", "bono_credito_importador_c_c", "bono_credito_importador_c_i",
)
BONOS_DEALER = (
    "aporte_dealer_bono_marca", "descuento_bono_dealer",
    "aporte_dealer_bono_financiera", "aporte_dealer_bono_flota",
)
ANEXOS = (
    "grabado_de_patente", "mantenciones_prepagadas", "traslado", "revision_precompra",
    "accesorios", "disponible", "plan_de_fidelizacion", "garantia_plus",
    "mantencion_10k", "disponible_cr", "intereses",
)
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
    recuperables = sumar(fila, BONOS_RECUPERABLES) / divisor_vehiculo
    descuentos = sumar(fila, BONOS_DEALER) / divisor_vehiculo
    precio_neto = monto(fila, "precio_lista_c_iva") / divisor_vehiculo - recuperables - descuentos
    incentivo = monto(fila, "incentivo_marca_s_iva")
    ingreso = precio_neto + recuperables + incentivo
    costo = costo_neto_corregido(fila)
    provision_neta = provision(fila)
    otros = sumar(fila, ANEXOS) / IVA
    gastos = monto(fila, "gasto_con_iva") / IVA
    anexos = otros - gastos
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
