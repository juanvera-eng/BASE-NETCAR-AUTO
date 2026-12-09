import { createClient } from "npm:@supabase/supabase-js@2.106.2";
import { createRemoteJWKSet, decodeJwt, importPKCS8, jwtVerify, SignJWT } from "npm:jose@6.1.3";

const github = "https://api.github.com";
const repo = "juanvera-eng/BASE-NETCAR-AUTO";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const env = (key: string) => Deno.env.get(key) ?? "";
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const uid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const runId = /^[0-9]+$/;
const period = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
const actions = new Set(["pendiente", "programar", "iniciar", "validar", "preparar", "publicar", "prueba", "sin_datos", "error"]);

const issuer = "https://token.actions.githubusercontent.com";
const audience = "https://omgcjfloowvgakwhiknx.supabase.co/functions/v1/netcar";
const keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks`));

function fromGithub(token: string) {
  try { return decodeJwt(token).iss === issuer; }
  catch { return false; }
}

async function identifyRunner(token: string) {
  const { payload: p } = await jwtVerify(token, keys, {
    issuer, audience, algorithms: ["RS256"], requiredClaims: ["exp", "iat", "run_id"],
  });
  if (p.repository_id !== "1486325251" || p.repository_owner_id !== "349854161" ||
      p.ref !== "refs/heads/main" ||
      p.workflow_ref !== `${repo}/.github/workflows/netcar-8b.yml@refs/heads/main` ||
      (p.event_name !== "schedule" && p.event_name !== "workflow_dispatch" && p.event_name !== "push") ||
      typeof p.run_id !== "string" || !runId.test(p.run_id)) return null;
  return { runId: p.run_id, evento: p.event_name, origen: p.event_name === "workflow_dispatch" ? "Manual" : "Programada", diagnostico: p.event_name === "push" };
}

async function githubAppToken() {
  const app = env("NETCAR_GITHUB_APP_ID");
  const installation = env("NETCAR_GITHUB_INSTALLATION_ID");
  const pem = env("NETCAR_GITHUB_PRIVATE_KEY").replaceAll("\\n", "\n");
  if (!app || !runId.test(installation) || !pem) throw new Error("Configuración de GitHub incompleta");
  const key = await importPKCS8(pem, "RS256");
  const token = await new SignJWT({}).setProtectedHeader({ alg: "RS256" }).setIssuer(app)
    .setIssuedAt(Math.floor(Date.now() / 1000) - 30).setExpirationTime("8m").sign(key);
  const res = await fetch(`${github}/app/installations/${installation}/access_tokens`, {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2026-03-10", "Content-Type": "application/json" },
    body: JSON.stringify({ repositories: ["BASE-NETCAR-AUTO"], permissions: { actions: "write" } }),
  });
  if (!res.ok) throw new Error("GitHub rechazó la credencial de instalación");
  return (await res.json()).token as string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Método inválido." }, 405);
  const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return json({ error: "Sesión requerida." }, 401);
  const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const rpc = async (accion: string, id: string | null, info: Record<string, unknown> = {}, filas: unknown = null) => {
    const { data, error } = await admin.rpc("netcar_control", { p_accion: accion, p_id: id, p_info: info, p_filas: filas });
    if (error) throw new Error("Operación de base de datos fallida");
    return data;
  };

  try {
    if (fromGithub(token)) {
      const runner = await identifyRunner(token).catch(() => null);
      if (!runner) return json({ error: "Identidad de workflow no autorizada." }, 401);
      const body = await req.json();
      const { accion, id, run_id, periodo, fase, filas, negocios } = body;
      if (accion === "revisar_programacion") {
        if (runner.evento !== "schedule" || run_id !== runner.runId) return json({ error: "Revisión no autorizada." }, 403);
        const { data, error } = await admin.rpc("netcar_revisar_programacion", { p_run_id: runner.runId });
        if (error) throw new Error("No se pudo revisar la programación");
        return json(data);
      }
      if (!actions.has(accion) || run_id !== runner.runId ||
          (!["programar", "pendiente"].includes(accion) && (typeof id !== "string" || !uid.test(id))) ||
          (["programar", "iniciar"].includes(accion) && (typeof periodo !== "string" || !period.test(periodo)))) {
        return json({ error: "Solicitud de ejecución inválida." }, 400);
      }
      if (runner.diagnostico && (accion === "preparar" || accion === "publicar")) return json({ error: "El diagnóstico no puede publicar ventas." }, 403);
      if (accion === "preparar" && negocios !== undefined &&
          (!Array.isArray(negocios) || negocios.length > 15000 ||
            negocios.some((numero) => typeof numero !== "string" || !/^\d+$/.test(numero)))) {
        return json({ error: "Lista de negocios inválida." }, 400);
      }
      if (accion === "publicar") {
        if (env("NETCAR_ALLOW_PUBLISH") === "false") return json({ error: "Publicación deshabilitada." }, 403);
        if (!Array.isArray(filas)) return json({ error: "Lote inválido." }, 400);
      }
      if (accion === "prueba" && (!Number.isSafeInteger(filas) || filas < 0)) return json({ error: "Conteo inválido." }, 400);
      return json(await rpc(accion, id ?? null, { run_id, periodo, fase, origen: runner.origen, negocios, filas: accion === "prueba" ? filas : null }, accion === "publicar" ? filas : null));
    }

    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return json({ error: "Sesión inválida." }, 401);
    const body = await req.json().catch(() => ({}));
    if (body?.accion !== undefined && body.accion !== "actualizar") {
      return json({ error: "Esta acción no está disponible." }, 400);
    }
    if (data.user.app_metadata.netcar_rol !== "operador") return json({ error: "Permiso de operador requerido." }, 403);
    if (env("NETCAR_RUN_ENABLED") === "false") return json({ error: "El workflow está pausado." }, 503);
    const job = await rpc("solicitar", null);
    if (!job.creada) return json(job, 202);
    const directToken = env("NETCAR_GITHUB_ACTIONS_TOKEN").trim();
    if (!directToken && !env("NETCAR_GITHUB_APP_ID")) {
      return json({ ...job, advertencia: "Solicitud en cola. GitHub Actions busca solicitudes cada cinco minutos." }, 202);
    }
    let dispatchToken: string;
    try { dispatchToken = directToken || await githubAppToken(); }
    catch { return json({ ...job, advertencia: "Solicitud en cola para la próxima revisión de GitHub Actions." }, 202); }

    const id = job.ejecucion.id as string;
    let response: Response;
    try {
      response = await fetch(`${github}/repos/${repo}/actions/workflows/netcar-8b.yml/dispatches`, {
        method: "POST", signal: AbortSignal.timeout(8000),
        headers: { Authorization: `Bearer ${dispatchToken}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2026-03-10" },
        body: JSON.stringify({ ref: "main", inputs: { solicitud_id: id } }),
      });
    } catch {
      return json({ ...job, advertencia: "GitHub todavía no confirmó el despacho. Revisa el estado." }, 202);
    }
    if (!response.ok) {
      return json({ ...job, advertencia: "Solicitud en cola para la próxima revisión de GitHub Actions." }, 202);
    }
    if (response.status === 200) {
      const output = await response.json();
      if (output.workflow_run_id) await rpc("despachada", id, { run_id: String(output.workflow_run_id) });
    }
    return json(job, 202);
  } catch {
    return json({ error: "La operación no se pudo completar." }, 500);
  }
});
