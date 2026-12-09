import { parseHTML } from "npm:linkedom@0.18.12";

const PORTAL = "https://netcarportillosur.com";
const CONSULTA = "/cotizacion/cotconsultanegocioventassindependencias.aspx";
const FICHA = "/cotizacion/cotShownegocio.aspx";
const asPortal = (url: string) => new URL(url, PORTAL);
const normalizar = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
const etiquetas = [/precio (?:lista|final)/, /costo vehiculo/, /bonificaciones|descuento (?:no )?recuperable/, /condiciones adicionales/, /valor negocio para margen|margen empresa/];
const sensibles = /\b(?:rut del cliente|rut cliente|correo electronico|direccion particular|telefono del cliente)\b/;
const permitidos = new Set("div section table thead tbody tfoot tr td th ul ol li p span strong b em i h1 h2 h3 h4 h5 h6 br hr dl dt dd".split(" "));
const descartar = new Set("head script style iframe input button select textarea img svg object embed template noscript summary".split(" "));
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));
const CSS = `body{margin:0;padding:10px;font:13px Arial,sans-serif;color:#151515;background:white}
main{min-width:0}h1{font-size:16px;margin:0 0 12px;background:#1978a8;color:white;padding:9px 12px}
table{max-width:100%;border-collapse:collapse;margin:2px 0 7px}td,th{padding:3px 7px;vertical-align:top}th{text-align:left}
p{margin:4px 0}h2,h3,h4{margin:10px 0 5px;font-size:1em}td{overflow-wrap:anywhere}`;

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
      return { documento:parseHTML(texto).document as Document,url:url.href };
    }
    throw new Error("redireccion");
  }
}

function formularioLogin(doc: Document) {
  return [...doc.querySelectorAll("form")].find(f=>f.querySelector('input[name="UserName"]')&&f.querySelector('input[name="Password"]')&&f.querySelector('input[name="Submit"]'));
}

// Suprime campos personales de la ficha amplia; los formularios se descartan en ambos modos.
const etiquetaPrivada = /^(?:rut(?: (?:del? )?(?:cliente|comprador|titular|contacto))?|(?:nombre|razon social|direccion|domicilio|telefono|fono|celular|movil|e-?mail|correo(?: electronico)?)(?: (?:del? )?(?:cliente|comprador|titular|contacto|particular))?|cliente|comprador|titular|contacto)(?:\s*[:#]|$)/;
function filaPrivada(fila: Element) {
  const celdas=[...fila.children].filter(e=>e.localName==="td" || e.localName==="th");
  return celdas.some(c=>{
    if (c.querySelector("table")) return false;
    const texto=normalizar(c.textContent??"");
    return texto.length>0 && texto.length<250 && etiquetaPrivada.test(texto);
  });
}
function enmascarar(t: string) {
  return t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,"[correo omitido]")
    .replace(/\b(?:\d{1,2}(?:\.\d{3}){2}|\d{7,8})-[0-9kK](?![\w])/g,"[RUT omitido]")
    .replace(/\+56(?:[ -]?\d){9}(?!\d)/g,"[teléfono omitido]");
}

function envolver(fragmento: string,titulo: string,marcas: number) {
  if(!fragmento || fragmento.length>430000)return null;
  return {html:`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><style>${CSS}</style></head><body><main>${titulo === "Negocio" ? "<h1>Negocio</h1>" : ""}${fragmento}</main></body></html>`,
    filas:(fragmento.match(/<tr(?: |>)/g)??[]).length,
    tablas:(fragmento.match(/<table(?: |>)/g)??[]).length,
    marcas};
}
function htmlSeguro(n: Node, ficha: boolean): string {
    if(n.nodeType===3)return escape(ficha ? enmascarar(n.nodeValue??"") : n.nodeValue??"");
    if(n.nodeType!==1)return "";
    const e=n as Element;
    const tag=e.localName;
    if (/^(button|menuitem|tab)$/i.test(e.getAttribute("role") ?? "") || e.getAttribute("aria-hidden") === "true") return "";
    if(descartar.has(tag)||e.hasAttribute("hidden")||/display\s*:\s*none/i.test(e.getAttribute("style")??""))return "";
    if (ficha && tag === "tr" && filaPrivada(e)) return "";
    const contenido=[...e.childNodes].map(hijo=>htmlSeguro(hijo,ficha)).join("");
    if(!permitidos.has(tag))return contenido;
    if(tag==="br"||tag==="hr")return "<"+tag+">";
    const atributos=["rowspan","colspan"].flatMap(k=>{
      const v=e.getAttribute(k)||"";
      return /^[1-9]\d?$/.test(v)?[k+'="'+v+'"']:[];
    });
    const estilos: string[]=[];
    const permitido={
      "text-align": /^(left|right|center|justify)$/,
      "vertical-align": /^(top|middle|bottom|baseline)$/,
      "font-weight": /^(bold|normal|[1-9]00)$/,
      "color": /^(?:#[a-f0-9]{3,8}|black|red|white|blue|green|gray|grey)$/i,
      "background-color": /^(?:#[a-f0-9]{3,8}|white|transparent|gray|grey)$/i,
      "width": /^(?:\d{1,3}%|\d{1,3}px|auto)$/,
    };
    for(const item of (e.getAttribute("style")??"").split(";")) {
      const [p,...v]=item.split(":");
      const k=p.trim().toLowerCase() as keyof typeof permitido;
      const valor=v.join(":").trim();
      if(Object.hasOwn(permitido,k) && permitido[k].test(valor))estilos.push(k+":"+valor);
    }
    const align=e.getAttribute("align")??"";
    if (permitido["text-align"].test(align))estilos.push("text-align:"+align);
    const width=e.getAttribute("width")??"";
    if (permitido.width.test(width))estilos.push("width:"+width);
    if (estilos.length)atributos.push('style="'+estilos.join(";")+'"');
    return "<"+tag+(atributos.length?" "+atributos.join(" "):"")+">"+contenido+"</"+tag+">";
  }


export function extraerPanel(doc: Document) {
  const candidatos=new Set<Element>();
  const cabeceras = [...doc.querySelectorAll("h1,h2,h3,h4,h5,h6,legend,th,strong,b,div,span,a,td")]
    .filter(el => normalizar(el.textContent??"")==="negocio");
  for (const h of cabeceras) {
    for(let el: Element|null=h,n=0;el && !["body","html","form"].includes(el.localName) && n<9;el=el.parentElement,n++){
      candidatos.add(el);
      if(el.nextElementSibling)candidatos.add(el.nextElementSibling);
    }
  }
  const validos=[...candidatos].flatMap(el=>{
    const texto=normalizar(el.textContent??"");
    const marcas=etiquetas.map(r=>r.test(texto));
    const puntaje=marcas.filter(Boolean).length;
    return puntaje>=3 && marcas[0] && !sensibles.test(texto) && texto.length<40000 && el.querySelector("tr")
      ? [{el,puntaje,tamano:texto.length}] : [];
  }).sort((a,b)=>b.puntaje-a.puntaje||a.tamano-b.tamano);
  const elegido=validos[0];
  if(!elegido)return null;

  const frag=htmlSeguro(elegido.el,false);
  return frag.length>150000 ? null : envolver(frag,"Negocio",elegido.puntaje);
}

export function extraerFicha(doc: Document) {
  const negocio=extraerPanel(doc);
  if(!negocio)return null;
  // Algunos documentos antiguos sirven el contenido directamente dentro de <html>.
  // Incluye ambas estructuras sin depender de que el parser cree un <body>.
  const fragmento=[...doc.childNodes].map(n=>htmlSeguro(n,true)).join("");
  const ficha=envolver(fragmento,"Ficha de NetCar",negocio.marcas);
  return ficha && ficha.filas>=negocio.filas ? ficha : null;
}

export async function consultar(negocio: string, credencial: {usuario:string;clave:string}, vista: "negocio"|"completa" = "negocio") {
  const sesion=new Sesion();
  const signal=AbortSignal.timeout(22000);
  let fase="entrada";
  try {
    const inicial=await sesion.pagina("/",signal);
    const form=formularioLogin(inicial.documento);
    if(!form || form.getAttribute("method")?.toLowerCase()!=="post")return {fase,error:"formulario"};
    const params=new URLSearchParams();
    for(const input of form.querySelectorAll("input[name]:not([disabled])")){
      const tipo=(input.getAttribute("type")||"text").toLowerCase();
      if(!["checkbox","radio","button"].includes(tipo))params.set(input.getAttribute("name")!,input.getAttribute("value")??"");
    }
    params.set("UserName",credencial.usuario);
    params.set("Password",credencial.clave);
    fase="inicio de sesión";
    const login=await sesion.pagina(new URL(form.getAttribute("action")||inicial.url,inicial.url).href,signal,params,inicial.url);
    if(formularioLogin(login.documento))return {fase,error:"sesión"};
    fase="Consulta 8B";
    const consulta=await sesion.pagina(CONSULTA,signal);
    if(formularioLogin(consulta.documento))return {fase,error:"sesión"};
    fase="ficha";
    const ficha=await sesion.pagina(FICHA+"?"+new URLSearchParams({k:negocio,"mt$opener":"true"}),signal,undefined,consulta.url);
    if(new URL(ficha.url).pathname.toLowerCase()!==FICHA.toLowerCase()||formularioLogin(ficha.documento))
      return {fase,error:"sin ficha"};
    fase=vista==="completa" ? "ficha completa" : "sección Negocio";
    const panel=vista==="completa" ? extraerFicha(ficha.documento) : extraerPanel(ficha.documento);
    if(!panel)return {fase,error:"sección no identificada",diagnostico:{
      encabezados:[...ficha.documento.querySelectorAll("h1,h2,h3,h4,h5,h6,legend,th,strong,b,div,span,a,td")].filter(e=>normalizar(e.textContent??"")==="negocio").length,
      filas:ficha.documento.querySelectorAll("tr").length,
    }};
    return {panel};
  } catch (e) {
    return {fase,error:e instanceof Error && /^(http_\d{3}|origen|redireccion|tamano|vacio)$/.test(e.message)?e.message:"conexión"};
  }
}
