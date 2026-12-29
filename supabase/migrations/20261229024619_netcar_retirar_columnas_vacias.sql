DO $$
BEGIN
  LOCK TABLE public.netcar_8b_consulta_completa IN ACCESS EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1 FROM public.netcar_8b_consulta_completa
    WHERE num_nonnulls(nds_factura, pre_dim, dim_1, dim_2, dim_3) > 0
  ) THEN
    RAISE EXCEPTION 'Las columnas seleccionadas contienen datos';
  END IF;
END
$$;

ALTER TABLE public.netcar_8b_consulta_completa
  DROP COLUMN nds_factura,
  DROP COLUMN pre_dim,
  DROP COLUMN dim_1,
  DROP COLUMN dim_2,
  DROP COLUMN dim_3;
