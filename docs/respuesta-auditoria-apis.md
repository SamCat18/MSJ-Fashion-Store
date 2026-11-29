# Respuesta a la auditoría técnica de APIs

Estas son las acciones que tomamos frente a cada observación del informe de auditoría de APIs de MSJ Fashion (noviembre 2026).

## 5.3 Pago con QR: el cliente escribe el importe a mano

**Situación.** Los QR de Yape y Lemon de la tienda son estáticos. La app del cliente no recibe el monto, así que el cliente lo escribe. Para generar un QR dinámico con el monto exacto se necesita una cuenta de cobro con API (Mercado Pago), y esa cuenta sigue en trámite.

**Corrección aplicada (control compensatorio).**

| Control | Dónde |
|---|---|
| En el checkout, el monto exacto aparece junto a un botón **Copiar monto** y un aviso: "El QR no trae el monto: si envías otra cantidad no podremos aprobar tu pedido". | `app.js` |
| Para aprobar un pago, el equipo debe escribir el **monto que llegó** a la app. Si no coincide con el total del pedido (tolerancia S/ 0.01), no se aprueba y el panel indica pedir la diferencia o rechazar el pago. | `admin.js` |
| La base de datos repite la misma comparación: `aprobar_pago_billetera(pedido, operación, monto)` rechaza cualquier monto distinto del total y guarda el monto recibido en `payments.amount`. | `database/auditoria-apis.sql` |
| Un trigger impide marcar como "pagado" un pedido Yape/Lemon desde el desplegable de estado de pago. La única forma de aprobarlo es **Aprobar pago**. | `database/auditoria-apis.sql` |
| Un mismo número de operación no se puede usar en dos pedidos. Este control ya existía. | `campaigns.sql` |

**Mercado Pago (Checkout Pro).** Cuando se active, el cobro se genera con el importe exacto del pedido. Además, el webhook ya rechaza un pago aprobado si el monto o la moneda no coinciden con el pedido (`mp_apply_payment` en `v2026.sql`). Con eso queda cubierta la recomendación de usar un QR dinámico.

## 5.5 APIs Perú: solo se consulta el RUC

**Decisión de privacidad (documentada).** El DNI no se consulta en RENIEC. Si se consultara, cualquier usuario con sesión podría escribir el DNI de otra persona y obtener su nombre completo. El RUC sí se consulta porque el padrón de SUNAT es público y la factura necesita la razón social y la dirección fiscal.

**Procedimiento alternativo para clientes con DNI (boleta):**

1. El checkout pide el DNI (8 dígitos) y el nombre completo. Los dos son obligatorios, en el navegador y en la base.
2. El checkout muestra: "Por tu privacidad no consultamos tu DNI: escribe tu nombre tal como figura en él".
3. La boleta se emite con esos datos cuando el equipo verifica el pago.

**Corrección aplicada.** Antes, la decisión solo se respetaba en el navegador, y el servidor todavía aceptaba consultas de DNI. Ahora la función SQL `consulta_documento` y la Edge Function `consulta-documento` también rechazan el DNI.

## 5.2 Claude (M.I.S.H.I.): riesgo de recomendar productos que no existen

Controles que ya existían:

- La IA solo recibe una lista de candidatos que sale del catálogo vivo de Supabase.
- El servidor descarta cualquier producto que no esté en esa lista o que no tenga stock.
- El navegador vuelve a comprobar que cada producto exista antes de mostrarlo.
- El precio que ve el cliente sale de la base de datos, no del texto de la IA.

**Mejora aplicada.** Los productos de relleno que se envían a la IA (novedades y ofertas) ahora son solo productos con stock. Entre los resultados de la búsqueda, los productos con stock van primero (`mishi-ai.js`).

## Nota sobre el informe

En el punto 5.8, la descripción de **Open-Meteo** corresponde a la de Nager.Date (feriados). Open-Meteo es la API del **clima**: recomienda qué ponerse según la temperatura de la ciudad del cliente (`apis-extra.js`).

## Pasos para activar las correcciones

1. En Supabase → SQL Editor, ejecutar `database/auditoria-apis.sql`.
2. Volver a desplegar la Edge Function de documentos: `supabase functions deploy consulta-documento`.
