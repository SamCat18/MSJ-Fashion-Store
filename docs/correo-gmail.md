# Enviar boletas y facturas con la API de Gmail

Las boletas y facturas se envían desde tu cuenta de Gmail a cualquier cliente, sin dominio propio. La función `supabase/functions/_shared/correo.ts` usa Gmail cuando están sus 4 secretos. Si faltan, usa Resend.

Necesitas una sola vez: la CLI de Supabase instalada y enlazada (ver `docs/integraciones-mercado-pago-libre.md`, paso 0).

## 1. Proyecto en Google Cloud

1. Entra a **console.cloud.google.com** con el Gmail de la tienda y crea un proyecto, por ejemplo "MSJ Correo".
2. Ve a **APIs y servicios → Biblioteca**, busca **Gmail API** y pulsa **Habilitar**.

## 2. Pantalla de consentimiento

1. Ve a **APIs y servicios → Pantalla de consentimiento de OAuth** (o **Google Auth Platform**).
2. Tipo de usuario: **Externo**. Pon el nombre "MSJ Fashion Store" y tu correo como contacto.
3. En **Público**, pulsa **Publicar app** para pasarla a **En producción**.

> Este paso es importante. Si la app se queda en modo "Prueba", Google anula el permiso a los 7 días y los correos dejan de salir. Como solo tú vas a autorizar la app, no necesitas que Google la verifique.

## 3. Credenciales OAuth

1. Ve a **Credenciales → Crear credenciales → ID de cliente de OAuth**.
2. Tipo: **Aplicación web**.
3. En **URI de redireccionamiento autorizados**, agrega: `https://developers.google.com/oauthplayground`
4. Guarda el **ID de cliente** y el **Secreto del cliente**.

## 4. Sacar el token de actualización (refresh token)

1. Abre **developers.google.com/oauthplayground**.
2. Pulsa el engranaje (arriba a la derecha), marca **Use your own OAuth credentials** y pega el ID y el secreto del paso 3.
3. A la izquierda, en "Input your own scopes", escribe `https://www.googleapis.com/auth/gmail.send` y pulsa **Authorize APIs**.
4. Entra con el Gmail de la tienda. Google mostrará "Google no verificó esta app": pulsa **Configuración avanzada → Ir a MSJ Fashion Store** y acepta.
5. Pulsa **Exchange authorization code for tokens** y copia el **Refresh token** (empieza con `1//`).

El permiso `gmail.send` solo deja **enviar** correos. No permite leer tu bandeja.

## 5. Guardar los secretos y desplegar

En tu computadora, no en el chat ni en `config.js`:

```bash
supabase secrets set GMAIL_CLIENT_ID=xxxx.apps.googleusercontent.com GMAIL_CLIENT_SECRET=xxxx GMAIL_REFRESH_TOKEN=1//xxxx GMAIL_SENDER=tucorreo@gmail.com
supabase functions deploy enviar-comprobante
supabase functions deploy mp-webhook --no-verify-jwt
```

`GMAIL_SENDER` tiene que ser el mismo Gmail con el que autorizaste en el paso 4.

## 6. Probar

En el panel, abre un pedido pagado y pulsa **Enviar boleta**. Debe llegar al correo del cliente desde tu Gmail.

## Problemas frecuentes

| Mensaje | Qué hacer |
|---|---|
| "el permiso de Gmail venció o se revocó" | La app quedó en modo Prueba o cambiaste la contraseña. Publica la app (paso 2) y repite el paso 4. |
| "Gmail rechazó el envío" | Revisa que `GMAIL_SENDER` sea la cuenta que autorizaste. |
| Los correos llegan a spam | Pide a los primeros clientes que marquen "No es spam". Con un dominio propio y Resend se entrega mejor. |

**Límite:** una cuenta de Gmail gratuita envía hasta unos 500 correos por día. Alcanza de sobra para la tienda.

**Para quitar el permiso:** myaccount.google.com/permissions → MSJ Fashion Store → Quitar acceso.
