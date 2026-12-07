# BASE-NETCAR-AUTO

Panel de Portillo Sur para extraer Excel por Folio de NetCar 8B y actualizar Consulta Completa.

- `frontend/` contiene Next.js App Router con exportación estática a `frontend/out`. Cloudflare Pages publica esos archivos. Configurar Node 24 y el comando `npm --prefix frontend ci && npm --prefix frontend run build`.
- `supabase/schema.sql` crea la tabla de ventas en una base vacía. En la instancia de NetCar existente ya está aplicada. `supabase/recalculo.sql` instala el recálculo de las fórmulas guardadas.
- `supabase/operacion.sql` agrega el historial, el control de concurrencia y la carga protegida. `supabase/functions/netcar/index.ts` autentica el botón, despacha GitHub Actions y recibe el resultado privado del runner.
- `extractor/` contiene Python y Playwright. `.github/workflows/netcar-8b.yml` ejecuta el mismo proceso en modo programado y manual.

## Preparar los servicios

1. En Cloudflare configura las dos variables públicas de `frontend/.env.example`. La URL y la clave publicable corresponden al proyecto NetCar. El panel recupera los datos en Supabase bajo RLS.
2. Crea los usuarios en Supabase Auth. Asigna `app_metadata.netcar_rol` a `operador` o `lector` mediante la administración de Auth. Solo los operadores pueden iniciar un proceso. El correo confirmado de Juan se crea con rol de operador. Se requiere una sesión nueva después de un cambio de rol.
3. El botón **Actualizar** crea una solicitud. Para despacharla en el momento, configura `NETCAR_GITHUB_ACTIONS_TOKEN` en los secretos de la Edge Function con un token de acceso específico limitado a BASE-NETCAR-AUTO y permiso **Actions: Read and write**. La alternativa es una GitHub App con el mismo alcance y los secretos `NETCAR_GITHUB_APP_ID`, `NETCAR_GITHUB_INSTALLATION_ID` y `NETCAR_GITHUB_PRIVATE_KEY` (PKCS#8). Si el despacho no está disponible, GitHub Actions revisa la cola cada cinco minutos.
4. Guarda `NETCAR_USUARIO` y `NETCAR_CLAVE` únicamente como secretos de Actions. La función acepta la identidad OIDC del workflow de NetCar en la rama `main`. `NETCAR_8B_URL` es opcional si se conoce la URL exacta del módulo.
5. Entra al panel y pulsa **Actualizar**. La fila en cola se actualiza cuando GitHub Actions toma la solicitud. La misma operación está disponible en **NetCar 8B · Actualizar ventas** desde Actions en `main`.
6. Las ejecuciones manuales y programadas publican las filas validadas. Si falta NDS FACTURA, se mantiene el dato previo en una actualización y el valor queda nulo para un documento nuevo. Las ejecuciones por cambios de código son de diagnóstico. Para pausar la escritura usa `NETCAR_PUBLISH_ENABLED=false` en GitHub o `NETCAR_ALLOW_PUBLISH=false` en Supabase.

El cron está definido a los 17 minutos de cada hora. Las solicitudes expiran luego de 30 minutos sin avance. Las filas que desaparecen del Excel se conservan en la base. La carga actual agrega o actualiza documentos por negocio, tipo de DTE y folio. El historial distingue una validación de una escritura real.

## Verificación local

Desde `frontend/`, ejecuta `npm ci`, `npm run build` y `npm run typecheck`. Los archivos publicables estarán en `frontend/out/`. Para probar la proyección de columnas sobre un Excel, ejecuta `PYTHONPATH=extractor python -c 'import sys; from reporte import leer_formato; s, t, c = leer_formato(sys.argv[1]); print(s, t.shape)' reporte.xlsx` desde la raíz.
