-- MSJ Fashion Store · Correcciones de la auditoría de APIs (noviembre 2026).
-- Ejecuta este archivo DESPUÉS de database/campaigns.sql (y de los demás). Es idempotente: puedes volver a ejecutarlo.
-- Es la única definición de aprobar_pago_billetera y consulta_documento (antes estaban en campaigns.sql).
--
-- 1) Yape / Lemon: el QR es estático y el cliente escribe el monto a mano. Para aprobar, el equipo escribe el monto
--    que llegó a la app y la base lo compara con el total del pedido. Si no coincide, no se aprueba.
-- 2) Un pedido Yape / Lemon ya no se puede marcar como «paid» desde el desplegable del panel: solo con «Verificar pago».
-- 3) Consulta de documentos: solo RUC (SUNAT). No se consultan DNI en RENIEC para no exponer datos personales;
--    para la boleta el cliente escribe su nombre tal como figura en su DNI.

-- ---------- 1) Aprobar pago de billetera validando el monto recibido ----------
drop function if exists public.aprobar_pago_billetera(uuid,text);
create or replace function public.aprobar_pago_billetera(p_order uuid,p_operacion text,p_monto numeric)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype; v_op text := nullif(regexp_replace(coalesce(p_operacion,''),'\D','','g'),'');
begin
  if not (public.has_role('admin') or public.has_role('staff')) then raise exception 'Solo el equipo de MSJ puede verificar pagos.'; end if;
  select * into v_order from public.orders where id = p_order for update;
  if not found then raise exception 'Pedido no encontrado.'; end if;
  if v_order.payment_method not in ('yape','lemon') or v_order.payment_status <> 'pending' or v_order.status = 'cancelled' then
    raise exception 'Este pedido no tiene un pago por verificar.';
  end if;
  if p_monto is null or p_monto <= 0 then raise exception 'Escribe el monto que llegó a la app.'; end if;
  if abs(p_monto - v_order.total) > 0.01 then
    raise exception 'El monto recibido (S/ %) no coincide con el total del pedido (S/ %). Pide la diferencia al cliente o rechaza el pago.',
      to_char(p_monto,'FM999990.00'),to_char(v_order.total,'FM999990.00');
  end if;
  if v_op is not null and v_op is distinct from v_order.yape_operation then
    if char_length(v_op) not between 4 and 12 then raise exception 'El número de operación debe tener de 4 a 12 dígitos.'; end if;
    if exists (select 1 from public.payments where provider = v_order.payment_method and provider_reference = v_op and status <> 'failed' and order_id <> p_order) then
      raise exception 'Ese número de operación ya está registrado en otro pedido.';
    end if;
    update public.payments set provider_reference = v_op where order_id = p_order and status = 'pending';
  end if;
  update public.payments set amount = p_monto where order_id = p_order and status = 'pending';
  perform set_config('msj.pago_billetera_verificado','on',true);
  update public.orders set payment_status = 'paid',yape_operation = coalesce(v_op,yape_operation),
    status = case when status = 'pending' then 'confirmed' else status end
  where id = p_order returning * into v_order;
  perform set_config('msj.pago_billetera_verificado','',true);
  return jsonb_build_object('serie',v_order.comprobante_serie,'numero',v_order.comprobante_numero,
    'codigo',v_order.comprobante_serie || '-' || lpad(v_order.comprobante_numero::text,8,'0'));
end;
$$;
revoke all on function public.aprobar_pago_billetera(uuid,text,numeric) from public,anon;
grant execute on function public.aprobar_pago_billetera(uuid,text,numeric) to authenticated;

-- ---------- 2) Nadie marca «paid» un pedido Yape / Lemon sin pasar por la verificación del monto ----------
create or replace function public.exigir_verificacion_billetera()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.payment_status = 'paid' and old.payment_status is distinct from 'paid' and new.payment_method in ('yape','lemon')
     and coalesce(current_setting('msj.pago_billetera_verificado',true),'') <> 'on' then
    raise exception 'Los pagos con Yape o Lemon se aprueban con «Verificar pago», escribiendo el monto que llegó.';
  end if;
  return new;
end;
$$;
revoke all on function public.exigir_verificacion_billetera() from public,anon,authenticated;
drop trigger if exists exigir_verificacion_billetera on public.orders;
create trigger exigir_verificacion_billetera before update of payment_status on public.orders
  for each row execute function public.exigir_verificacion_billetera();

-- ---------- 3) Consulta de RUC (SUNAT); el DNI no se consulta ----------
-- Usa la extensión http y el servicio público apis.net.pe v1. Solo clientes con sesión, máximo 20 consultas por hora.
-- La tabla document_lookups y la extensión http se crean en campaigns.sql.
create or replace function public.consulta_documento(p_tipo text,p_numero text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_numero text := regexp_replace(coalesce(p_numero,''),'\D','','g');
  v_tipo text := lower(coalesce(p_tipo,'')); v_response extensions.http_response; v_data jsonb; v_nombre text;
begin
  if auth.uid() is null then raise exception 'Inicia sesión para consultar.'; end if;
  if v_tipo = 'dni' then raise exception 'Por privacidad no consultamos DNI: escribe tu nombre tal como figura en tu documento.'; end if;
  if v_tipo <> 'ruc' then raise exception 'Tipo de documento no válido.'; end if;
  if v_numero !~ '^(10|20)[0-9]{9}$' then raise exception 'El RUC debe tener 11 dígitos y empezar con 10 o 20.'; end if;
  if (select count(*) from public.document_lookups where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Llegaste al límite de consultas por hora. Escribe los datos a mano.';
  end if;
  insert into public.document_lookups (user_id,tipo) values (auth.uid(),v_tipo);
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','6000');
  select * into v_response from extensions.http_get('https://api.apis.net.pe/v1/ruc?numero=' || v_numero);
  if v_response.status <> 200 then return jsonb_build_object('encontrado',false); end if;
  begin v_data := v_response.content::jsonb; exception when others then return jsonb_build_object('encontrado',false); end;
  v_nombre := nullif(trim(coalesce(v_data ->> 'nombre',v_data ->> 'razonSocial','')),'');
  if v_nombre is null then return jsonb_build_object('encontrado',false); end if;
  return jsonb_build_object('encontrado',true,'tipo',v_tipo,'numero',v_numero,'nombre',v_nombre,
    'estado',coalesce(v_data ->> 'estado',''),'condicion',coalesce(v_data ->> 'condicion',''),
    'direccion',trim(coalesce(v_data ->> 'direccion','')),'fuente','SUNAT');
end;
$$;
revoke all on function public.consulta_documento(text,text) from public,anon;
grant execute on function public.consulta_documento(text,text) to authenticated;
