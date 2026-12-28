"use client";

import { createClient, type Session } from "@supabase/supabase-js";
import { ArrowDownToLine, CalendarClock, CircleCheck, Database, History, LoaderCircle, LogOut, RefreshCw, Timer, UserRound, Workflow } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { BuscarNegocio, VistaVentas } from "./ventas";
import { DescargarExcel } from "./descargar-excel";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const db = url && key ? createClient(url, key) : null;

type Job = {
  id: string;
  run_id: string | null;
  fuente: string;
  origen: string;
  estado: string;
  solicitada: string;
  actualizada: string;
  terminada: string | null;
  periodo: string | null;
  filas: number | null;
  detalle: string | null;
};

const active = new Set(["En cola", "Descargando", "Validando", "Cargando"]);
const fmt = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });
const date = (value?: string | null) => value ? fmt.format(new Date(value)) : "—";
const relative = new Intl.RelativeTimeFormat("es-CL");
function lastSync(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return "recién";
  if (minutes < 60) return relative.format(-minutes, "minute");
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), "hour");
  return relative.format(-Math.floor(minutes / 1440), "day");
}
const isActive = (job: Job) => active.has(job.estado) && Date.now() - Date.parse(job.actualizada) < 30 * 60 * 1000;

export default function Panel() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!db);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [success, setSuccess] = useState<Job | null>(null);
  const [message, setMessage] = useState("");
  const [statusError, setStatusError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pendingJob, setPendingJob] = useState<Job | null>(null);
  const [revision, setRevision] = useState(0);
  const [seccion, setSeccion] = useState<"ventas" | "actualizaciones">("ventas");
  const userId = session?.user.id;
  const role = session?.user.app_metadata.netcar_rol;
  const tokenFicha = role === "operador" && session?.user.id === "26c61345-fb91-4811-b6ab-f3027037528b" ? session.access_token : undefined;
  const canRead = role === "operador" || role === "lector";

  useEffect(() => {
    if (!db) return;
    const { data: { subscription } } = db.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setReady(true);
      if (!next) {
        setJobs([]);
        setPendingJob(null);
        setSuccess(null);
        setStatusError("");
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!db || !userId || !canRead) return;
    const client = db;
    let closed = false;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const [recent, last] = await Promise.all([
          client.from("netcar_ejecuciones").select("*").order("solicitada", { ascending: false }).limit(20),
          client.from("netcar_ejecuciones").select("*").eq("estado", "Completada")
            .order("terminada", { ascending: false }).limit(1).maybeSingle(),
        ]);
        if (closed) return;
        if (recent.error || last.error) {
          setStatusError("No se pudo consultar el historial.");
          return;
        }
        setStatusError("");
        setJobs(recent.data);
        setPendingJob((job) => job && recent.data.some((row) => row.id === job.id) ? null : job);
        setSuccess(last.data);
      } finally { loading = false; }
    }
    void load();
    const poll = setInterval(() => void load(), 8000);
    return () => { closed = true; clearInterval(poll); };
  }, [userId, canRead, revision]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setMessage("");
    try {
      const { error } = await db!.auth.signInWithPassword({
        email: String(values.get("email") ?? "").trim(), password: String(values.get("password") ?? ""),
      });
      if (error) setMessage("No se pudo iniciar sesión. Verifica el correo y la contraseña.");
    } finally { setBusy(false); }
  }

  async function update() {
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await db!.functions.invoke("netcar", { method: "POST", body: {} });
      if (error) {
        const response = error.context;
        const payload = response instanceof Response ? await response.json().catch(() => null) : null;
        setMessage(payload?.error || "No se pudo enviar la solicitud.");
      } else {
        if (data.ejecucion && isActive(data.ejecucion)) setPendingJob(data.ejecucion);
        setMessage(data.advertencia || (data.creada ? "Solicitud enviada a GitHub Actions." : "Ya hay una extracción activa."));
        setRevision((n) => n + 1);
      }
    } finally { setBusy(false); }
  }

  const last = jobs[0];
  const running = jobs.find(isActive) ?? (pendingJob && isActive(pendingJob) ? pendingJob : null);
  const updating = busy || Boolean(running);
  const state = (job?: Job) => !job ? "Sin ejecuciones" :
    active.has(job.estado) && !isActive(job) ? "Tiempo de espera agotado" : job.estado;

  const source = state(running ?? last);
  const sync = running ? state(running) : statusError ? "Estado no disponible" :
    source === "Error" || source === "Tiempo de espera agotado" ? "Último intento con error" :
      success?.terminada ? `Sincronizado · ${lastSync(success.terminada)}` : "Sin cargas publicadas";
  const syncTone = running ? "pending" : statusError || source === "Error" || source === "Tiempo de espera agotado" ? "error" :
    success?.terminada ? "success" : "neutral";

  return <>
    <header className="top"><div className="top-content">
      <div className="brand"><span className="brand-icon"><Database size={21}/></span><div><strong>Base NetCar Auto</strong><small>Portillo Sur</small></div></div>
      {session && <div className="account">
        <div className="account-brand"><span aria-hidden="true">PS</span> Portillo Sur</div>
        <button className="quiet" onClick={() => { setMessage(""); void db!.auth.signOut(); }}><LogOut size={17} aria-hidden="true"/> Salir</button>
      </div>}
    </div></header>
    <main>
      <section className="heading">
        <div><h1>Ventas NetCar</h1>
          <ul className="report-criteria"><li>NetCar 8B</li><li>Fecha de negocio autorizado</li><li>Cierre mes</li></ul>
        </div>
        {session && canRead && <div className="heading-actions">
          <p className="sync-status" data-tone={syncTone} title={success?.terminada ? date(success.terminada) : undefined}>{sync}</p>
          {role === "operador" && <button className="primary" disabled={updating} aria-busy={updating} onClick={() => void update()}>
            <span className="refresh-wheel" aria-hidden="true">{updating ? <LoaderCircle size={19}/> : <RefreshCw size={19}/>}</span>
            {updating ? "Actualizando…" : "Actualizar"}
          </button>}
        </div>}
      </section>
      {message && <p className="notice" role="status">{message}</p>}
      {!db ? <div className="panel">Falta configurar la conexión pública del panel a Supabase.</div>
        : !ready ? <div className="panel">Comprobando sesión…</div>
        : !session ? <section className="panel login"><h2>Iniciar sesión</h2><form onSubmit={login}>
            <label>Correo electrónico<input autoComplete="username" type="email" name="email" required/></label>
            <label>Contraseña<input autoComplete="current-password" type="password" name="password" required/></label>
            <button className="primary" disabled={busy}>{busy ? "Ingresando…" : "Ingresar"}</button>
          </form></section>
        : !canRead ? <div className="panel">Tu usuario aún no tiene acceso a NetCar.</div>
        : <>
          <nav className="panel-nav" aria-label="Secciones de NetCar">
            <button type="button" aria-pressed={seccion === "ventas"} onClick={() => setSeccion("ventas")}>Ventas</button>
            <button type="button" aria-pressed={seccion === "actualizaciones"} onClick={() => setSeccion("actualizaciones")}>Actualizaciones</button>
          </nav>
          <BuscarNegocio key={userId} token={tokenFicha}/>
          {running && <p className="progress" role="status"><span className="progress-dot" aria-hidden="true"/>{running.estado === "En cola" ? "Esperando ejecutor de GitHub" : running.estado === "Descargando" ? "Descargando el reporte de NetCar" : running.estado === "Validando" ? "Validando el reporte" : "Calculando y guardando en Supabase"}{running.run_id && <a href={`https://github.com/juanvera-eng/BASE-NETCAR-AUTO/actions/runs/${running.run_id}`} target="_blank" rel="noreferrer">Ver ejecución</a>}</p>}
          {seccion === "ventas" && <>
            {role === "operador" && <DescargarExcel key={userId} db={db}/>}
            <VistaVentas key={userId} db={db} ultimaCarga={success?.id ?? null} token={tokenFicha}/>
          </>}
          <div hidden={seccion !== "actualizaciones"}>
          <div className="metrics">
            <article className="panel metric" data-accent="blue">
              <span className="metric-icon"><Workflow size={23} aria-hidden="true"/></span>
              <h2>Estado de la fuente</h2><strong>{source}</strong><p>NetCar 8B · Reporte de ventas</p>
            </article>
            <article className="panel metric" data-accent="purple">
              <span className="metric-icon"><CalendarClock size={23} aria-hidden="true"/></span>
              <h2>Último intento</h2><strong>{date(last?.solicitada)}</strong><p>{last ? `Origen · ${last.origen}` : "Sin solicitudes"}</p>
            </article>
            <article className="panel metric" data-accent="green">
              <span className="metric-icon"><CircleCheck size={23} aria-hidden="true"/></span>
              <h2>Última carga exitosa</h2><strong>{date(success?.terminada)}</strong>
              <p>{success ? `Mes ${success.periodo ?? "—"} · ${success.filas ?? 0} documentos` : "Sin cargas publicadas"}</p>
            </article>
          </div>
          {statusError && <p className="notice" role="status">{statusError}</p>}
          <section className="panel history"><div className="history-title">
              <h2><History size={21} aria-hidden="true"/> Historial de actualizaciones</h2>
              {jobs.length > 0 && <p>{jobs.length === 1 ? "Última solicitud" : `Últimas ${jobs.length} solicitudes`}</p>}
            </div>
            {jobs.length ? <div className="table-wrap"><table><thead><tr><th>Solicitud</th><th>Origen</th><th>Estado</th><th>Mes</th><th>Filas</th><th>Detalle</th></tr></thead>
              <tbody>{jobs.map((job) => <tr key={job.id}><td>{date(job.solicitada)}</td><td><span className="job-origin">
                <span className="job-origin-icon" aria-hidden="true">{job.origen === "Manual" ? <UserRound size={15}/> : <Timer size={15}/>}</span>
                {job.origen}
              </span></td><td><span className="badge" data-state={job.estado}>{state(job)}</span></td><td>{job.periodo ?? "—"}</td><td>{job.filas ?? "—"}</td><td>{job.detalle ?? "—"}</td></tr>)}</tbody>
            </table></div> : <p className="empty"><ArrowDownToLine size={18}/> Aún no hay ejecuciones registradas.</p>}
          </section>
          </div>
        </>}
    </main>
  </>;
}



