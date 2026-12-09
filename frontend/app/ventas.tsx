"use client";

import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, FileSearch, LoaderCircle, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Venta = {
  negocio: string; nota: string | null; folio: string; fecha: string | null;
  dte: string; sucursal: string | null; marca: string | null; modelo: string | null;
  tipo_vehiculo: string | null; venta: number | null; mg1: number | null; mg2: number | null; mg3: number | null;
};
type Consulta = {
  resumen: { documentos: number; unidades: number; venta: number; margen: number };
  filas: Venta[];
  por_marca: { marca: string; margen: number | null }[];
  opciones: { sucursales: string[]; marcas: string[]; dtes: string[] } | null;
};

const limpia = { desde: "", hasta: "", sucursal: "", marca: "", dte: "", signo: "", busqueda: "" };
const moneda = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP" });
const entero = new Intl.NumberFormat("es-CL");
const monto = (valor: number | null) => valor === null ? "—" : moneda.format(valor);
const fecha = (valor: string | null) => valor ? valor.split("-").reverse().join("/") : "—";
type Seleccion = { numero: string };
type VistaFicha = "negocio" | "completa";
type PanelNegocio = { negocio: string; vista: VistaFicha; html: string };

export function BuscarNegocio({ db, seleccion }: { db: SupabaseClient; seleccion: Seleccion | null }) {
  const disparador = useRef<HTMLButtonElement>(null);
  const solicitud = useRef<AbortController | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [numero, setNumero] = useState("");
  const [vista, setVista] = useState<VistaFicha>("completa");
  const [panel, setPanel] = useState<PanelNegocio | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => solicitud.current?.abort(), []);

  const consultar = useCallback(async (valor: string, modo: VistaFicha) => {
    const negocio = valor.trim().replace(/^0+/, "");
    if (!/^[1-9]\d{0,17}$/.test(negocio)) {
      setError("Ingresa un número de negocio válido.");
      return;
    }
    solicitud.current?.abort();
    const control = new AbortController();
    solicitud.current = control;
    setVista(modo);
    setPanel(null);
    setError("");
    setBuscando(true);
    try {
      const { data, error } = await db.functions.invoke("netcar-visor", { body: { negocio, vista: modo }, signal: control.signal });
      if (control.signal.aborted) return;
      if (error || typeof data?.html !== "string" || data.negocio !== negocio || data.vista !== modo) {
        const detalles = error?.context instanceof Response ? await error.context.json().catch(() => null) : null;
        if (!control.signal.aborted) setError(detalles?.error || "No se pudo abrir la ficha.");
        return;
      }
      setPanel(data as PanelNegocio);
    } catch {
      if (!control.signal.aborted) setError("No se pudo conectar con el visor. Intenta nuevamente.");
    } finally {
      if (!control.signal.aborted) setBuscando(false);
    }
  }, [db]);

  useEffect(() => {
    if (!seleccion) return;
    setNumero(seleccion.numero);
    setAbierto(true);
    void consultar(seleccion.numero, "completa");
  }, [seleccion, consultar]);

  function cerrar() {
    solicitud.current?.abort();
    setBuscando(false);
    setAbierto(false);
    disparador.current?.focus();
  }

  return <>
    <button ref={disparador} className="buscar-flotante" type="button" aria-label="Buscar negocio en NetCar"
      aria-controls="nota-panel" aria-expanded={abierto} title="Buscar negocio en NetCar"
      onClick={() => abierto ? cerrar() : setAbierto(true)}><Search size={25} aria-hidden="true"/></button>
    {abierto && <section id="nota-panel" className={`nota-panel${panel || buscando ? " visor-ampliado" : ""}${(panel || buscando) && vista === "completa" ? " visor-completo" : ""}`} aria-labelledby="nota-titulo"
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); cerrar(); } }}>
      <div className="nota-encabezado"><h2 id="nota-titulo"><FileSearch size={22} aria-hidden="true"/> Buscar negocio en NetCar</h2>
        <button type="button" className="icono-boton" aria-label="Cerrar" onClick={cerrar}><X size={20}/></button></div>
      <form className="nota-form" onSubmit={event => { event.preventDefault(); void consultar(numero, vista); }}>
        <label>Número de negocio<input autoFocus inputMode="numeric" pattern="0*[1-9][0-9]*" maxLength={18} placeholder="Ej. 112098"
          value={numero} onChange={event => setNumero(event.target.value)} required/></label>
        <button className="primary" disabled={buscando}>{buscando && <span className="visor-giro"><LoaderCircle size={16} aria-hidden="true"/></span>}{buscando ? "Consultando…" : "Ver negocio"}</button>
      </form>
      <div className="visor-modos" aria-label="Vista de la ficha">
        {(["completa", "negocio"] as const).map(modo =>
          <button key={modo} type="button" className="quiet" aria-pressed={vista === modo} disabled={buscando}
            onClick={() => {
              if (panel && modo !== vista) void consultar(panel.negocio, modo);
              else setVista(modo);
            }}>{modo === "completa" ? "Ficha completa" : "Solo Negocio"}</button>
        )}
      </div>
      {vista === "completa" && <p className="visor-aviso">Modo lectura · Se ocultan campos de identificación y contacto.</p>}
      {buscando && <p className="visor-aviso" role="status">Consultando en NetCar…</p>}
      {error && <p className="ventas-error visor-aviso" role="alert">{error}</p>}
      {panel && <div className="visor-ficha">
        <h3>{panel.vista === "completa" ? "Ficha completa" : "Negocio"} · {panel.negocio}</h3>
        <iframe title={`${panel.vista === "completa" ? "Ficha completa" : "Sección Negocio"} de NetCar para ${panel.negocio}`} srcDoc={panel.html} sandbox="" referrerPolicy="no-referrer"/>
      </div>}
      <p className="nota-credito"><span>® Marca registrada</span><span>Pablo Martínez · Jefe de Control de Negocios</span></p>
    </section>}
  </>;
}

export function VistaVentas({ db, ultimaCarga, verNegocio }: { db: SupabaseClient; ultimaCarga: string | null; verNegocio: (numero: string) => void }) {
  const [filtros, setFiltros] = useState(limpia);
  const [texto, setTexto] = useState("");
  const [pagina, setPagina] = useState(0);
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setCargando(true);
    setError(false);
    void (async () => {
      const { data, error: fallo } = await db.rpc("netcar_panel_ventas", {
        p_busqueda: filtros.busqueda || null,
        p_desde: filtros.desde || null, p_hasta: filtros.hasta || null, p_sucursal: filtros.sucursal || null,
        p_marca: filtros.marca || null, p_dte: filtros.dte || null, p_signo: filtros.signo || null,
        p_pagina: pagina,
      }).abortSignal(ctrl.signal);
      if (ctrl.signal.aborted) return;
      setCargando(false);
      if (fallo) {
        setError(true);
        return;
      }
      const resultado = data as Consulta;
      if (pagina && pagina * 20 >= resultado.resumen.documentos) {
        setPagina(Math.max(0, Math.ceil(resultado.resumen.documentos / 20) - 1));
        return;
      }
      setConsulta(resultado);
    })();
    return () => ctrl.abort();
  }, [db, filtros, pagina, ultimaCarga]);

  function filtrar(campo: keyof typeof limpia, valor: string) {
    setFiltros({ ...filtros, [campo]: valor });
    setPagina(0);
  }

  const opciones = consulta?.opciones;
  const resumen = consulta?.resumen;
  const marcas = consulta?.por_marca ?? [];
  const escala = Math.max(1, ...marcas.map((m) => Math.abs(m.margen ?? 0)));
  const columnas = [
    { key: "sucursal", etiqueta: "Sucursal", valores: opciones?.sucursales ?? [] },
    { key: "marca", etiqueta: "Marca", valores: opciones?.marcas ?? [] },
    { key: "dte", etiqueta: "Tipo DTE", valores: opciones?.dtes ?? [] },
  ] as const;

  return <section className="ventas-vista" aria-label="Datos de ventas">
    <div className="panel filtros-ventas">
      <div className="filtros-titulo"><h2>Filtros</h2><button type="button" className="quiet" onClick={() => { setFiltros(limpia); setTexto(""); setPagina(0); }}>Limpiar</button></div>
      <form className="buscar-base" onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        filtrar("busqueda", texto.trim());
      }}>
        <label>Buscar en la base<input type="search" name="busqueda" maxLength={100} value={texto}
          placeholder="Negocio, NDV, folio, marca o modelo" onChange={event => {
            const valor = event.target.value;
            setTexto(valor);
            if (!valor && filtros.busqueda) filtrar("busqueda", "");
          }}/></label>
        <button type="submit" className="primary"><Search size={16} aria-hidden="true"/> Buscar</button>
      </form>
      <div className="filtros-grid">
        <label>Desde<input type="date" max={filtros.hasta || undefined} value={filtros.desde} onChange={e => filtrar("desde", e.target.value)}/></label>
        <label>Hasta<input type="date" min={filtros.desde || undefined} value={filtros.hasta} onChange={e => filtrar("hasta", e.target.value)}/></label>
        {columnas.map(({ key, etiqueta, valores }) => <label key={key}>{etiqueta}<select value={filtros[key]} onChange={e => filtrar(key, e.target.value)}>
          <option value="">Todos</option>{valores.map(v => <option key={v}>{v}</option>)}</select></label>)}
        <label>Margen 3<select value={filtros.signo} onChange={e => filtrar("signo", e.target.value)}>
          <option value="">Todos</option><option value="positivo">Positivo</option><option value="negativo">Negativo</option><option value="cero">En cero</option>
        </select></label>
      </div>
    </div>
    {error && <p role="alert" className="notice ventas-error">No se pudieron consultar las ventas.</p>}
    {cargando && <p className="ventas-cargando" role="status">Consultando ventas…</p>}
    {resumen && !error && <div aria-busy={cargando}>
      <div className="ventas-kpis">
        <article className="panel"><p>Documentos</p><strong>{entero.format(resumen.documentos)}</strong></article>
        <article className="panel"><p>Unidades netas</p><strong>{entero.format(resumen.unidades)}</strong></article>
        <article className="panel"><p>Venta neta</p><strong>{monto(resumen.venta)}</strong></article>
        <article className="panel"><p>Margen 3</p><strong className={resumen.margen < 0 ? "margen-negativo" : ""}>{monto(resumen.margen)}</strong></article>
      </div>
      {marcas.length > 0 && <div className="panel ventas-grafico"><h2>Margen 3 por marca</h2>
        <ul aria-label="Marcas con mayor margen absoluto">{marcas.map(m => <li key={m.marca}>
          <span>{m.marca}</span><span className="ventas-barra" aria-hidden="true">
            <i className={(m.margen ?? 0) < 0 ? "negativa" : ""} style={{ width: `${Math.abs(m.margen ?? 0) / escala * 100}%` }}/>
          </span><strong className={(m.margen ?? 0) < 0 ? "margen-negativo" : ""}>{(m.margen ?? 0) < 0 ? <ArrowDownRight size={14} aria-hidden="true"/> : <ArrowUpRight size={14} aria-hidden="true"/>}{monto(m.margen)}</strong>
        </li>)}</ul>
      </div>}
      <div className="panel ventas-tabla"><h2>Detalle de ventas</h2>
        {resumen.documentos ? <>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Detalle de ventas con desplazamiento horizontal">
            <table><thead><tr><th>Fecha DTE</th><th>Negocio / NDV</th><th>Documento</th><th>Vehículo</th><th>Sucursal</th><th>Venta neta</th><th>MG1</th><th>MG2</th><th>MG3</th></tr></thead>
              <tbody>{(consulta?.filas ?? []).map(f => <tr key={`${f.negocio}:${f.dte}:${f.folio}`}>
                <td>{fecha(f.fecha)}</td><td><button type="button" className="netcar-negocio negocio-consulta" onClick={() => verNegocio(f.negocio)} aria-label={`Ver negocio ${f.negocio}`}>{f.negocio}</button><small>{f.nota ? `NDV ${f.nota}` : "Sin NDV"}</small></td>
                <td>{f.dte}<small>{f.folio}</small></td><td>{f.marca ?? "—"}<small>{f.modelo}</small></td><td>{f.sucursal ?? "—"}</td>
                {[f.venta, f.mg1, f.mg2, f.mg3].map((v, i) => <td key={i} className={`numero ${(v ?? 0) < 0 ? "margen-negativo" : ""}`}>{monto(v)}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
          <div className="ventas-paginacion">
            <span>{pagina * 20 + 1}–{Math.min(pagina * 20 + 20, resumen.documentos)} de {entero.format(resumen.documentos)}</span>
            <div><button type="button" className="icono-boton" aria-label="Página anterior" disabled={pagina === 0 || cargando} onClick={() => setPagina(pagina - 1)}><ChevronLeft size={18}/></button>
              <button type="button" className="icono-boton" aria-label="Página siguiente" disabled={(pagina + 1) * 20 >= resumen.documentos || cargando} onClick={() => setPagina(pagina + 1)}><ChevronRight size={18}/></button></div>
          </div>
        </> : <p className="empty">No hay documentos para los filtros seleccionados.</p>}
      </div>
    </div>}
  </section>;
}
