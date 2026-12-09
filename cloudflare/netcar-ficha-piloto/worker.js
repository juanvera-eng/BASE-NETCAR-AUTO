const app = "https://base-netcar-auto.pages.dev";
const portal = "https://netcarportillosur.com";
const baseFicha = portal + "/cotizacion/cotShownegocio.aspx";
const backend = "https://omgcjfloowvgakwhiknx.supabase.co/functions/v1/netcar-piloto-original";
const casos = new Set(["169620", "112098"]);

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Type": "text/plain; charset=utf-8",
  "Cross-Origin-Opener-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
const error = (mensaje, status) => new Response(`<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Base NetCar Auto</title>
<style>
body{margin:0;padding:32px 16px;background:#f1f5fa;color:#17263c;font:16px system-ui,sans-serif}
main{box-sizing:border-box;max-width:520px;margin:8vh auto;padding:24px;background:#fff;border:1px solid #d4deeb;border-radius:12px}
h1{font-size:1.35rem;margin:0 0 10px}p{line-height:1.5;margin:0 0 20px}
a{display:inline-block;background:#146999;color:#fff;padding:10px 14px;border-radius:7px;text-decoration:none;font-weight:650}
</style></head><body><main><h1>No se pudo abrir la ficha</h1>
<p>${mensaje}</p><a href="${app}/?piloto=1">Volver a Base NetCar Auto</a></main></body></html>`, {
  status, headers: {
    ...headers,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  },
});

export default {
  async fetch(request) {
    if (new URL(request.url).pathname !== "/ficha") return error("Ruta no disponible.", 404);
    if (request.method === "GET") return new Response(null, {
      status: 303, headers: { ...headers, Location: app + "/?piloto=1" },
    });
    if (request.method !== "POST") return error("Método inválido.", 405);
    const origen = request.headers.get("Origin");
    // El formulario de Pages usa no-referrer. La sesión y el usuario se verifican en Supabase.
    if (origen !== app && origen !== "null") return error("Origen de la solicitud no admitido.", 403);
    if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) {
      return error("Solicitud inválida.", 415);
    }
    const size = Number(request.headers.get("Content-Length"));
    if (!Number.isSafeInteger(size) || size < 1 || size > 10000) return error("Solicitud inválida.", 400);
    const form = new URLSearchParams(await request.text());
    const negocio = form.get("negocio");
    const token = form.get("token");
    if (!casos.has(negocio)) return error("Negocio fuera de la prueba.", 404);
    if (!token || !/^[a-zA-Z0-9_.-]{1,8192}$/.test(token)) return error("Sesión requerida.", 401);

    let respuesta;
    try {
      respuesta = await fetch(backend, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "X-Negocio": negocio },
        redirect: "manual",
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      return error("No se pudo conectar con NetCar.", 502);
    }

    if (respuesta.status >= 300 && respuesta.status < 400) {
      await respuesta.body?.cancel();
      return error("Respuesta inesperada del servicio de acceso.", 502);
    }
    if (!respuesta.ok) {
      const mensajes = {
        401: "Tu sesión venció. Vuelve a abrir la prueba desde Base NetCar Auto.",
        403: "La prueba está restringida al operador autorizado.",
        429: "Demasiadas consultas. Intenta nuevamente en un minuto.",
      };
      return error(mensajes[respuesta.status] || "NetCar no pudo abrir esta ficha en la prueba.", respuesta.status);
    }

    const destino = new URL(baseFicha);
    destino.searchParams.set("k", negocio);
    const documento = new Response(respuesta.body, {
      headers: {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": [
          "sandbox",
          "default-src 'none'",
          "style-src 'unsafe-inline' " + portal,
          "img-src data: " + portal,
          "font-src data: " + portal,
          "base-uri " + portal,
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join("; "),
      },
    });
    return new HTMLRewriter()
      .on("head", { element: el => el.prepend('<base href="' + destino + '">', { html: true }) })
      .on("base", { element: el => el.remove() })
      .on("meta[http-equiv]", { element: el => el.remove() })
      .transform(documento);
  },
};
