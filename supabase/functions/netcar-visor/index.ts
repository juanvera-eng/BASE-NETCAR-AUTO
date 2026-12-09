import { createClient } from "npm:@supabase/supabase-js@2.106.2";
import { consultar } from "./panel.ts";

const ORIGEN = "https://base-netcar-auto.pages.dev";
const cabeceras = {
  "Access-Control-Allow-Origin": ORIGEN,
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (body: unknown, status = 200) => Response.json(body,{status,headers:cabeceras});
const env = (nombre: string) => Deno.env.get(nombre) ?? "";

Deno.serve(async req => {
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cabeceras});
  if(req.method!=="POST")return json({error:"Método inválido."},405);
  const token=req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if(!token)return json({error:"Sesión requerida."},401);
  try{
    const admin=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),{
      auth:{persistSession:false,autoRefreshToken:false}
    });
    const {data,error}=await admin.auth.getUser(token);
    if(error||!data.user)return json({error:"Sesión inválida."},401);
    const rol=data.user.app_metadata.netcar_rol;
    if(rol!=="operador"&&rol!=="lector")return json({error:"Sin permiso de lectura."},403);

    const raw=await req.text();
    if(raw.length>1000)return json({error:"Solicitud inválida."},400);
    let body;
    try{body=JSON.parse(raw);}catch{return json({error:"Solicitud inválida."},400);}
    const negocio=body?.negocio;
    const vista=body?.vista ?? "negocio";
    if(vista!=="negocio"&&vista!=="completa")return json({error:"Vista inválida."},400);
    if(typeof negocio!=="string"||!/^([1-9]\d{0,17})$/.test(negocio))return json({error:"Número de negocio inválido."},400);

    const estado=await admin.rpc("netcar_visor_acceso",{p_usuario:data.user.id});
    if(estado.error)return json({error:"No se pudo autorizar la consulta."},503);
    if(estado.data?.limite)return json({error:"Hay demasiadas consultas en este momento. Intenta en un minuto."},429);
    if(!estado.data?.disponible)return json({error:"El visor de NetCar no está configurado."},503);
    const credencial=estado.data.credencial;
    const resultado=await consultar(negocio,credencial,vista);
    if(!resultado.panel){
      return json({error:["ficha","sección Negocio","ficha completa"].includes(resultado.fase??"")
        ? "NetCar no devolvió la vista solicitada para ese número."
        : "NetCar no está disponible en este momento. Intenta nuevamente."}, ["sección Negocio","ficha completa"].includes(resultado.fase??"")?404:502);
    }
    return json({negocio,vista,html:resultado.panel.html});
  }catch{
    return json({error:"No se pudo completar la consulta."},500);
  }
});
