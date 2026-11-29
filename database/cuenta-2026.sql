-- MSJ Fashion Store · Mi cuenta: cambiar el nombre y registrar el cambio de contraseña (noviembre 2026).
-- Ejecuta este archivo después de los demás. Es idempotente: puedes volver a ejecutarlo.
-- (El evento 'contrasena_cambiada' también está en schema.sql, para que volver a ejecutarlo no lo quite.)

-- El registro ya no pide nombre: se crea con la parte del correo antes de la @ y el cliente lo cambia en
-- Mi cuenta → Perfil y seguridad. Solo puede cambiar SU nombre.
create or replace function public.update_my_name(p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare v_name text := left(regexp_replace(trim(coalesce(p_name,'')),'\s+',' ','g'),120);
begin
  if auth.uid() is null then raise exception 'Inicia sesión para cambiar tu nombre.'; end if;
  if char_length(v_name) < 2 then raise exception 'Escribe tu nombre (mínimo 2 letras).'; end if;
  if v_name ~ '[<>{}`]' or v_name ~* 'javascript:' then raise exception 'El nombre no puede tener símbolos como < > ni código.'; end if;
  update public.profiles set full_name = v_name where id = auth.uid();
  return v_name;
end;
$$;
revoke all on function public.update_my_name(text) from public,anon;
grant execute on function public.update_my_name(text) to authenticated;

-- Bitácora de seguridad: el cliente deja constancia de que cambió su contraseña (el servidor añade IP y correo).
alter table public.auditoria_seguridad drop constraint if exists auditoria_seguridad_evento_check;
alter table public.auditoria_seguridad add constraint auditoria_seguridad_evento_check check (evento in (
  'login_fallido','login_exitoso','login_passkey','login_passkey_fallido','auditoria_ejecutada','correccion_aplicada','cuenta_bloqueada','cuenta_habilitada',
  'passkey_registrada','passkey_eliminada','2fa_activado','2fa_desactivado','vip_solicitado','vip_activado','vip_rechazado','vip_revocado','cupon_vip_emitido','contrasena_cambiada'));

create or replace function public.registrar_evento_cuenta(p_evento text,p_dispositivo text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  if p_evento not in ('2fa_activado','2fa_desactivado','passkey_eliminada','contrasena_cambiada') then raise exception 'Evento no permitido.'; end if;
  insert into public.auditoria_seguridad (evento,severidad,user_id,email,ip,dispositivo)
  select p_evento,case when p_evento = '2fa_desactivado' then 'media' else 'info' end,p.id,p.email,public.request_ip(),left(regexp_replace(coalesce(p_dispositivo,''),'[<>"''`]','','g'),120)
  from public.profiles p where p.id = auth.uid();
end;
$$;
revoke all on function public.registrar_evento_cuenta(text,text) from public,anon;
grant execute on function public.registrar_evento_cuenta(text,text) to authenticated;
