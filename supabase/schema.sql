-- Base de ventas NetCar 8B. Ejecutar en un proyecto Supabase dedicado y vacío.

CREATE SCHEMA netcar_calculo;

REVOKE ALL ON SCHEMA netcar_calculo FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.netcar_8b_consulta_completa (
  "n_negocio" text,
  "tipo_dte" text,
  "n_ficha" text,
  "fecha_dte" text,
  "n_factura_nc" text,
  "dte_del_negocio" text,
  "fecha_ingreso" text,
  "usuario" text,
  "nombre_completo" text,
  "estado" text,
  "rut_cliente" text,
  "cliente" text,
  "origen_cliente" text,
  "telefono" text,
  "celular" text,
  "email" text,
  "sucursal" text,
  "marca" text,
  "modelo" text,
  "version" text,
  "producto_pcv" text,
  "cod_tecnico" text,
  "catalogo" text,
  "color" text,
  "ano_fabricacion" numeric,
  "tipo_vehiculo" text,
  "patente" text,
  "tipo_traccion" text,
  "diseno" text,
  "tipo_vehiculo_clasif" text,
  "n_cajon" text,
  "vin" text,
  "tipo_ingreso" text,
  "patente_toma" text,
  "marca_toma" text,
  "modelo_toma" text,
  "version_toma" text,
  "ano_toma" numeric,
  "vin_toma" text,
  "precio_toma_vpp" numeric,
  "precio_estimado_vpp" numeric,
  "vpp_usado_c_iva" text,
  "para_traspasar" text,
  "precio_lista_c_iva" numeric,
  "dcto_c_iva" numeric,
  "financiera" text,
  "bono_marca_con_iva" numeric,
  "bono_credito_importador_c_c" numeric,
  "bono_flota_recuperable" numeric,
  "bono_credito_financiera_con_iva" numeric,
  "aporte_dealer_bono_marca" numeric,
  "descuento_bono_dealer" numeric,
  "bono_especial_marca" numeric,
  "aporte_dealer_bono_financiera" numeric,
  "bono_especial_marca_con_iva" numeric,
  "aporte_dealer_bono_flota" numeric,
  "bono_credito_importador_c_i" numeric,
  "bonif_no_recup_c_iva" numeric,
  "bonif_recup_c_iva" numeric,
  "precio_venta_c_iva" numeric,
  "monto_total_a_pagar_c_iva" numeric,
  "grabado_de_patente" numeric,
  "quien_paga_grabado_de_patente" text,
  "mantenciones_prepagadas" numeric,
  "quien_paga_mantenciones_prepagadas" text,
  "gestion_de_tramite" numeric,
  "quien_paga_gestion_de_tramite" text,
  "traslado" numeric,
  "quien_paga_traslado" text,
  "revision_precompra" numeric,
  "quien_paga_revision_precompra" text,
  "impuesto_de_transferencia" numeric,
  "quien_paga_impuesto_de_transferencia" text,
  "accesorios" numeric,
  "quien_paga_accesorios" text,
  "seguro_obligatorio_soap" numeric,
  "quien_paga_seguro_obligatorio_soap" text,
  "permiso_circulacion" numeric,
  "quien_paga_permiso_circulacion" text,
  "registro_civil" numeric,
  "quien_paga_registro_civil" text,
  "disponible" numeric,
  "quien_paga_disponible" text,
  "inscripcion" numeric,
  "quien_paga_inscripcion" text,
  "plan_de_fidelizacion" numeric,
  "quien_paga_plan_de_fidelizacion" text,
  "garantia_plus" numeric,
  "quien_paga_garantia_plus" text,
  "impuesto_verde" numeric,
  "quien_paga_impuesto_verde" text,
  "mantencion_10k" numeric,
  "quien_paga_mantencion_10k" text,
  "gestion_de_tramite_toyota" numeric,
  "quien_paga_gestion_de_tramite_toyota" text,
  "disponible_cr" numeric,
  "quien_paga_disponible_cs" text,
  "intereses" numeric,
  "quien_paga_intereses" text,
  "costo_neto" numeric,
  "gasto_con_iva" numeric,
  "total_costos_c_iva" numeric,
  "total_costos_s_iva" numeric,
  "valor_base_para_calculo_c_iva" numeric,
  "valor_base_para_calculo_s_iva" numeric,
  "margen_venta_veh_c_iva" numeric,
  "margen_venta_veh_s_iva" numeric,
  "com_financiera_c_iva" numeric,
  "com_financiera_s_iva" numeric,
  "incentivo_marca_c_iva" numeric,
  "incentivo_marca_s_iva" numeric,
  "margen_empresa_c_iva" numeric,
  "margen_empresa_s_iva" numeric,
  "fecha_nota_venta" text,
  "fecha_asignacion" text,
  "fecha_guia" text,
  "fecha_factura" text,
  "nds" text,
  "nds_factura" text,
  "ndv" text,
  "precio_de_venta_neto" numeric,
  "costo_neto_dr" numeric,
  "br_neto" numeric,
  "ixv_neto" numeric,
  "otros_neto" numeric,
  "gastos_neto" numeric,
  "margen_gastos" numeric,
  "gastos_legales" numeric,
  "incentivos_netos" numeric,
  "com_cred_neto" numeric,
  "mg1" numeric,
  "mg2" numeric,
  "mg3" numeric,
  "dif_netcar" numeric,
  "ventas" numeric,
  "creditos" numeric,
  "vpp" numeric,
  "estado_eh" text,
  "prov" text,
  "nv" text,
  "pre_dim" text,
  "dim_1" text,
  "dim_2" text,
  "dim_3" text
);

ALTER TABLE public.netcar_8b_consulta_completa ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.netcar_8b_consulta_completa FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION netcar_calculo.clave_negocio(numero text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT CASE WHEN numero IS NULL THEN '0'
      WHEN btrim(numero) ~ '^[0-9]+$' THEN coalesce(nullif(ltrim(btrim(numero),'0'),''),'0')
      ELSE lower(numero) END;
$function$;

CREATE OR REPLACE FUNCTION netcar_calculo.serializar_carga()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(1982608208,144);
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION netcar_calculo.calcular_fila()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  factor_iva constant numeric := 1.19;
  divisor numeric := CASE WHEN lower(NEW.tipo_dte)='fe exe' THEN 1 ELSE factor_iva END;
  signo integer := CASE WHEN lower(NEW.tipo_dte)='nc' THEN -1 ELSE 1 END;
BEGIN
  NEW.precio_de_venta_neto := coalesce(NEW.precio_venta_c_iva,0)/divisor;
  NEW.costo_neto_dr := coalesce(NEW.costo_neto,0);
  NEW.br_neto := coalesce(NEW.bonif_recup_c_iva,0)/divisor;
  NEW.ixv_neto := NEW.precio_de_venta_neto+NEW.br_neto;
  NEW.otros_neto := (
    coalesce(NEW.grabado_de_patente,0)+coalesce(NEW.mantenciones_prepagadas,0)
    +coalesce(NEW.traslado,0)+coalesce(NEW.revision_precompra,0)+coalesce(NEW.accesorios,0)
    +coalesce(NEW.disponible,0)+coalesce(NEW.plan_de_fidelizacion,0)+coalesce(NEW.garantia_plus,0)
    +coalesce(NEW.mantencion_10k,0)+coalesce(NEW.disponible_cr,0)+coalesce(NEW.intereses,0)
  )/factor_iva;
  NEW.gastos_neto := coalesce(NEW.gasto_con_iva,0)/factor_iva;
  NEW.margen_gastos := NEW.otros_neto-NEW.gastos_neto;
  NEW.gastos_legales := coalesce(NEW.gestion_de_tramite,0)+coalesce(NEW.impuesto_de_transferencia,0)
    +coalesce(NEW.seguro_obligatorio_soap,0)+coalesce(NEW.permiso_circulacion,0)+coalesce(NEW.registro_civil,0)
    +coalesce(NEW.inscripcion,0)+coalesce(NEW.impuesto_verde,0);
  NEW.incentivos_netos := coalesce(NEW.incentivo_marca_s_iva,0);
  NEW.com_cred_neto := coalesce(NEW.com_financiera_s_iva,0);
  NEW.mg1 := NEW.ixv_neto-NEW.costo_neto_dr+NEW.incentivos_netos;
  NEW.mg2 := NEW.mg1+NEW.margen_gastos;
  NEW.mg3 := NEW.mg2+NEW.com_cred_neto;
  NEW.dif_netcar := coalesce(NEW.margen_empresa_s_iva,0)-NEW.mg3;
  NEW.ventas := CASE WHEN signo=-1 THEN -1 WHEN lower(NEW.estado)='cierre mes' THEN 1 ELSE 0 END;
  NEW.creditos := CASE WHEN NEW.n_negocio='-' THEN 0 ELSE signo END;
  NEW.vpp := CASE WHEN coalesce(NEW.precio_toma_vpp,0)=0 THEN 0 ELSE signo END;
  NEW.nv := coalesce(NEW.n_negocio,'0');
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION netcar_calculo.calcular_estado_negocios()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE negocios text[];
BEGIN
  IF pg_trigger_depth()>1 THEN RETURN NULL; END IF;
  IF TG_OP='INSERT' THEN
    SELECT array_agg(DISTINCT netcar_calculo.clave_negocio(n_negocio)) INTO negocios FROM nuevas;
  ELSIF TG_OP='DELETE' THEN
    SELECT array_agg(DISTINCT netcar_calculo.clave_negocio(n_negocio)) INTO negocios FROM anteriores;
  ELSE
    SELECT array_agg(DISTINCT netcar_calculo.clave_negocio(n_negocio)) INTO negocios
    FROM (SELECT n_negocio FROM nuevas UNION SELECT n_negocio FROM anteriores) x;
  END IF;
  IF negocios IS NULL THEN RETURN NULL; END IF;
  WITH saldos AS (
    SELECT netcar_calculo.clave_negocio(n_negocio) AS negocio,
      CASE WHEN sum(ventas)=1 THEN 'Facturado' ELSE 'Pendiente de facturar' END AS resultado
    FROM public.netcar_8b_consulta_completa
    WHERE netcar_calculo.clave_negocio(n_negocio)=ANY(negocios)
    GROUP BY 1
  )
  UPDATE public.netcar_8b_consulta_completa t
  SET estado_eh=s.resultado
  FROM saldos s
  WHERE netcar_calculo.clave_negocio(t.n_negocio)=s.negocio AND t.estado_eh IS DISTINCT FROM s.resultado;
  RETURN NULL;
END;
$function$;

CREATE INDEX netcar_8b_consulta_completa_negocio_idx ON public.netcar_8b_consulta_completa USING btree (netcar_calculo.clave_negocio(n_negocio));

CREATE TRIGGER netcar_calculos_fila BEFORE INSERT OR UPDATE ON public.netcar_8b_consulta_completa FOR EACH ROW EXECUTE FUNCTION netcar_calculo.calcular_fila();

CREATE TRIGGER netcar_control_carga BEFORE INSERT OR DELETE OR UPDATE ON public.netcar_8b_consulta_completa FOR EACH STATEMENT EXECUTE FUNCTION netcar_calculo.serializar_carga();

CREATE TRIGGER netcar_estado_editar AFTER UPDATE ON public.netcar_8b_consulta_completa REFERENCING OLD TABLE AS anteriores NEW TABLE AS nuevas FOR EACH STATEMENT EXECUTE FUNCTION netcar_calculo.calcular_estado_negocios();

CREATE TRIGGER netcar_estado_eliminar AFTER DELETE ON public.netcar_8b_consulta_completa REFERENCING OLD TABLE AS anteriores FOR EACH STATEMENT EXECUTE FUNCTION netcar_calculo.calcular_estado_negocios();

CREATE TRIGGER netcar_estado_insertar AFTER INSERT ON public.netcar_8b_consulta_completa REFERENCING NEW TABLE AS nuevas FOR EACH STATEMENT EXECUTE FUNCTION netcar_calculo.calcular_estado_negocios();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA netcar_calculo FROM PUBLIC, anon, authenticated, service_role;
