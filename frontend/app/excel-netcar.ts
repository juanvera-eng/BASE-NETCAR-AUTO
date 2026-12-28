import type { Cell, CellObject } from "write-excel-file/browser";
import formato from "./formato-netcar.json";

type Valor = string | number | boolean | null;
type Fila = Record<string, Valor>;

export type BaseVentas = { columnas: string[]; filas: Fila[] };

const base = formato.base.map(([campo, titulo, ancho, formato]) => ({
  campo: String(campo),
  titulo: String(titulo),
  ancho: Number(ancho),
  formato: formato ? String(formato) : undefined,
}));

const titulosAdicionales: Record<string, string> = {
  nds_factura: "NDS FACTURA",
  mg1: "MG1",
  mg2: "MG2",
  mg3: "MG3",
  prov: "PROVISIÓN",
};

function titulo(value: string): CellObject {
  return {
    type: String, value, fontWeight: "bold", fontSize: 12, textColor: "#FFFFFF",
    backgroundColor: "#1F4E78", borderStyle: "thin", borderColor: "#C9C9C9",
    align: "center", alignVertical: "center", wrap: true,
  };
}

function celda(valor: Valor | undefined, indice: number, formato?: string): Cell {
  const estilo = {
    backgroundColor: indice % 2 === 0 ? "#FFFFFF" : "#EFEFEF",
    borderStyle: "thin" as const,
    borderColor: "#D9D9D9",
    align: "left" as const,
    alignVertical: "center" as const,
  };
  if (valor === null || valor === undefined) return { ...estilo, type: String, value: "" };
  if (typeof valor === "number") return { ...estilo, value: valor, type: Number, format: formato ?? "#,##0.##" };
  if (typeof valor === "boolean") return { ...estilo, value: valor, type: Boolean };
  return { ...estilo, value: valor, type: String };
}

function hojaRevision(sheet: string) {
  const encabezado = formato.revision.map(([nombre]) => titulo(String(nombre)));
  return {
    sheet,
    data: [encabezado, [null, { type: String, value: "Requiere el reporte 8B antes de depurar." }]],
    columns: formato.revision.map(([, ancho]) => ({ width: Number(ancho) })),
    stickyRowsCount: 1,
    stickyColumnsCount: 2,
  };
}

export function hojasNetCar({ columnas, filas }: BaseVentas) {
  const camposReferencia = new Set(base.map(({ campo }) => campo));
  const adicionales = columnas.filter(campo => !camposReferencia.has(campo)).map(campo => ({
    campo,
    titulo: titulosAdicionales[campo] ?? campo.replaceAll("_", " ").toUpperCase(),
    ancho: Math.min(36, Math.max(15, campo.length + 2)),
    formato: undefined,
  }));
  const campos = [...base, ...adicionales];
  const encabezado = campos.map(({ titulo: nombre }) => titulo(nombre));

  function hoja(sheet: string, filas: Fila[]) {
    return {
      sheet,
      data: [
        encabezado,
        ...filas.map((fila, i) => campos.map(({ campo, formato }) => celda(fila[campo], i, formato))),
      ],
      columns: campos.map(({ ancho }) => ({ width: ancho })),
      stickyRowsCount: 1,
      stickyColumnsCount: 4,
    };
  }

  return [
    hoja("Consulta Completa", filas),
    hoja("Cierre negocio", filas.filter(fila => String(fila.estado ?? "").trim().toLowerCase() === "cierre negocio")),
    hoja("Cierre mes", filas.filter(fila => String(fila.estado ?? "").trim().toLowerCase() === "cierre mes")),
    hojaRevision("Falta Refacturar"),
    hojaRevision("Falta emitir NC"),
  ];
}
