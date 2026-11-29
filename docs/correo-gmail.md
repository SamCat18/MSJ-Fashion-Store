# Enviar boletas y facturas desde tu Gmail

Las boletas y facturas salen desde el Gmail de la tienda, a cualquier cliente, sin dominio propio. El código está en `supabase/functions/_shared/correo.ts` y lo usan `enviar-comprobante` (botón **Enviar boleta** del panel) y `mp-webhook` (pagos de Mercado Pago).

## Opción recomendada: contraseña de aplicación (sin Google Cloud)

### 1. Activar la verificación en 2 pasos
Entra a **myaccount.google.com/security** con el Gmail de la tienda. En "Cómo inicias sesión en Google", activa la **Verificación en 2 pasos** si no la tienes. Google no da contraseñas de aplicación sin ella.

### 2. Crear la contraseña de aplicación
1. Entra a **myaccount.google.com/apppasswords**.
2. Nombre de la app: `MSJ Fashion Store` → **Crear**.
3. Google muestra una contraseña de **16 letras** en 4 grupos (`abcd efgh ijkl mnop`). Cópiala: solo se muestra una vez.

Tu contraseña normal de Gmail no cambia, pero **trátala como una contraseña de verdad**: con ella un programa puede enviar **y leer** correos de tu cuenta. Nunca la pegues en un chat, en un archivo del proyecto ni en una captura. Si se filtra, bórrala en myaccount.google.com/apppasswords y crea otra.

### 3. Guardarla en Supabase
En la terminal de VS Code, no en el chat ni en `config.js`:

```
supabase secrets set GMAIL_SENDER=tucorreo@gmail.com GMAIL_APP_PASSWORD=abcdefghijklmnop --project-ref minqplrkeatulamldvvb
```

Escribe la contraseña **sin espacios**. Elige **Yes** y pulsa Enter.

### 4. Probar
En el panel, abre un pedido pagado y pulsa **Enviar boleta**. Debe llegar al cliente desde tu Gmail. También queda en tu carpeta **Enviados**.

## Problemas frecuentes

| Mensaje | Qué hacer |
|---|---|
| "Gmail no aceptó la contraseña de aplicación" | Revisa que `GMAIL_SENDER` sea el mismo Gmail donde creaste la contraseña y que la escribiste sin espacios. Si la borraste en Google, crea otra. |
| "no se pudo conectar con el servidor de Gmail" | Avísale al equipo técnico: el servidor no pudo conectarse a `smtp.gmail.com:465`. |
| Los correos llegan a spam | Pide a los primeros clientes que marquen "No es spam". |

**Límite:** una cuenta de Gmail gratuita envía hasta unos 500 correos por día.

**Para quitar el acceso:** myaccount.google.com/apppasswords → borra "MSJ Fashion Store".

## Alternativa: API de Gmail con OAuth (Google Cloud)

Sirve solo si tu proyecto de Google Cloud permite configurar OAuth. Los proyectos "de nivel inicial" no lo permiten sin activar la facturación.

1. Habilita la **Gmail API** en el proyecto.
2. Configura la **pantalla de consentimiento** (Externo) y publícala en **En producción**. Si queda en "Prueba", el permiso vence a los 7 días.
3. Crea credenciales: **ID de cliente de OAuth**, tipo **Aplicación web**, con el URI de redireccionamiento `https://developers.google.com/oauthplayground`.
4. En **developers.google.com/oauthplayground**: en el engranaje, marca "Use your own OAuth credentials". Usa el permiso `https://www.googleapis.com/auth/gmail.send` y luego "Exchange authorization code for tokens" para copiar el **Refresh token**.
5. Guarda los secretos `GMAIL_SENDER`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` y `GMAIL_REFRESH_TOKEN`.

Si están configuradas las dos opciones, se usa la contraseña de aplicación.
