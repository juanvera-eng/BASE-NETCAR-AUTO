import { parseHTML } from "npm:linkedom@0.18.12";

const PORTAL = "https://netcarportillosur.com";
const CONSULTA = "/cotizacion/cotconsultanegocioventassindependencias.aspx";
const FICHA = "/cotizacion/cotShownegocio.aspx";
const asPortal = (url: string) => new URL(url, PORTAL);
type Cookie = { valor: string; ruta: string };

class Sesion {
  private readonly cookies = new Map<string, Cookie>();

  private guardarCookies(headers: Headers, url: URL) {
    const defaultPath = url.pathname.slice(0, url.pathname.lastIndexOf("/")) || "/";
    for (const cookie of headers.getSetCookie()) {
      const [valor, ...atributos] = cookie.split(";");
      const pos = valor.indexOf("=");
      if (pos <= 0) continue;
      const nombre = valor.slice(0,pos).trim();
      const params = new Map(atributos.map(a => {
        const [clave, ...v] = a.trim().split("=");
        return [clave.toLowerCase(), v.join("=")];
      }));
      const path = params.get("path") || defaultPath;
      if (params.has("domain") && params.get("domain")?.replace(/^\./,"").toLowerCase() !== url.hostname) continue;
      const clave = path + "\0" + nombre;
      if ((params.has("max-age") && Number(params.get("max-age")) <= 0) ||
          (!params.has("max-age") && params.has("expires") && Date.parse(params.get("expires")!)<=Date.now())) {
        this.cookies.delete(clave);
      } else if (this.cookies.size < 32 && valor.length < 4096) {
        this.cookies.set(clave,{ruta:path,valor:valor.trim()});
      }
    }
  }

  async pagina(direccion: string, signal: AbortSignal, formulario?: URLSearchParams, origen?: string) {
    let url = asPortal(direccion);
    let body = formulario;
    let referer = origen;
    for (let i=0;i<7;i++) {
      if (url.origin !== PORTAL || url.username || url.password) throw new Error("origen");
      const headers = new Headers({ Accept:"text/html", "User-Agent":"NetCar Portillo Sur - visor autorizado" });
      const cookies = Array.from(this.cookies.values()).filter(({ruta}) =>
        url.pathname === ruta || url.pathname.startsWith(ruta.endsWith("/") ? ruta : ruta + "/"))
        .sort((a,b)=>b.ruta.length-a.ruta.length).map(c=>c.valor);
      if(cookies.length)headers.set("Cookie",cookies.join("; "));
      if(referer)headers.set("Referer",referer);
      if(body) {
        headers.set("Content-Type","application/x-www-form-urlencoded");
        headers.set("Origin",PORTAL);
      }
      const r = await fetch(url,{method:body?"POST":"GET",headers,body,redirect:"manual",signal});
      this.guardarCookies(r.headers,url);
      const location = r.headers.get("location");
      if (r.status>=300 && r.status<400 && location) {
        await r.body?.cancel();
        referer=url.href;
        url=new URL(location,url);
        if ([301,302,303].includes(r.status)) body=undefined;
        continue;
      }
      if (!r.ok) {
        await r.body?.cancel();
        throw new Error("http_" + r.status);
      }
      const reader = r.body?.getReader();
      if(!reader)throw new Error("vacio");
      const charset = r.headers.get("Content-Type")?.match(/charset\s*=\s*["']?([^\s;"']+)/i)?.[1] ?? "utf-8";
      const decoder = new TextDecoder(["iso-8859-1","windows-1252"].includes(charset.toLowerCase()) ? "windows-1252" : "utf-8");
      let texto="", bytes=0;
      try {
        for (;;) {
          const {value,done}=await reader.read();
          if(done)break;
          bytes+=value.byteLength;
          if(bytes>2_000_000)throw new Error("tamano");
          texto+=decoder.decode(value,{stream:true});
        }
      } finally {
        await reader.cancel().catch(()=>{});
      }
      texto+=decoder.decode();
      return { documento:parseHTML(texto).document as Document,url:url.href,texto };
    }
    throw new Error("redireccion");
  }
}

function formularioLogin(doc: Document) {
  return [...doc.querySelectorAll("form")].find(f=>f.querySelector('input[name="UserName"]')&&f.querySelector('input[name="Password"]')&&f.querySelector('input[name="Submit"]'));
}


export async function cargarFicha(negocio: string, credencial: { usuario: string; clave: string }) {
  const sesion = new Sesion();
  const signal = AbortSignal.timeout(22000);
  const inicio = await sesion.pagina("/", signal);
  const login = formularioLogin(inicio.documento);
  if (!login || login.getAttribute("method")?.toLowerCase() !== "post") throw new Error("entrada");

  const campos = new URLSearchParams();
  for (const input of login.querySelectorAll("input[name]:not([disabled])")) {
    const tipo = (input.getAttribute("type") || "text").toLowerCase();
    if (!["checkbox", "radio", "button"].includes(tipo)) {
      campos.set(input.getAttribute("name")!, input.getAttribute("value") ?? "");
    }
  }
  campos.set("UserName", credencial.usuario);
  campos.set("Password", credencial.clave);
  const acceso = await sesion.pagina(new URL(login.getAttribute("action") || inicio.url, inicio.url).href, signal, campos, inicio.url);
  if (formularioLogin(acceso.documento)) throw new Error("sesion");

  const consulta = await sesion.pagina(CONSULTA, signal);
  if (formularioLogin(consulta.documento)) throw new Error("sesion");
  const params = new URLSearchParams({ k: negocio, "mt$opener": "true" });
  const ficha = await sesion.pagina(FICHA + "?" + params, signal, undefined, consulta.url);
  if (new URL(ficha.url).pathname.toLowerCase() !== FICHA.toLowerCase() ||
      formularioLogin(ficha.documento) || !ficha.documento.querySelector("table tr")) throw new Error("ficha");
  return ficha.texto;
}
