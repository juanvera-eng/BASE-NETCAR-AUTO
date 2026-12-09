import { createClient } from "npm:@supabase/supabase-js@2.106.2";
import { cargarFicha } from "./portal.ts";

const operador = "26c61345-fb91-4811-b6ab-f3027037528b";
const casos = new Set(["169620", "112098"]);
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const responder = (mensaje: string, status: number) => new Response(mensaje, { status, headers });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async request => {
  if (request.method !== "POST") return responder("Método inválido.", 405);
  const token = request.headers.get("Authorization")?.match(/^Bearer ([a-zA-Z0-9_.-]{1,8192})$/)?.[1];
  if (!token) return responder("Sesión de Base NetCar Auto requerida.", 401);
  const negocio = request.headers.get("X-Negocio");
  if (!negocio || !casos.has(negocio)) return responder("Negocio fuera de la prueba.", 404);
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return responder("Sesión vencida.", 401);
    if (data.user.id !== operador ||
        data.user.app_metadata.netcar_rol !== "operador" ||
        !data.user.email_confirmed_at) return responder("Acceso restringido.", 403);

    const estado = await admin.rpc("netcar_visor_acceso", { p_usuario: data.user.id });
    if (estado.data?.limite) return responder("Demasiadas consultas. Intenta nuevamente en un minuto.", 429);
    if (estado.error || !estado.data?.disponible) return responder("Conexión con NetCar no disponible.", 503);
    const html = await cargarFicha(negocio, estado.data.credencial);
    // El Worker sirve HTML. La respuesta directa de la función es inerte en el navegador.
    return new Response(html, { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
  } catch {
    return responder("NetCar no pudo cargar el negocio para la prueba.", 502);
  }
});
