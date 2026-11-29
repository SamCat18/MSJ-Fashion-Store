-- MSJ Fashion Store · Tienda automática, «me gusta / no me gusta» y visitas (noviembre 2026).
-- Ejecuta este archivo DESPUÉS de v2026.sql y auditoria-apis.sql. Es idempotente: puedes volver a ejecutarlo.
--
-- 1) Solo pagos automáticos: los pedidos nuevos se pagan con Mercado Pago (tarjeta, Yape o PagoEfectivo), que se
--    confirma solo por webhook. Contra entrega y los QR propios de Yape/Lemon quedan apagados
--    (store_settings 'payments' → manual_enabled = true los vuelve a permitir).
-- 2) Los pedidos avanzan solos por tiempos estimados (no hay courier conectado):
--      pagado y confirmado → «En camino» a las N horas (automation.auto_ship_hours, 24 por defecto)
--      «En camino» → «Entregado» al cumplir los días máximos de su zona de envío (4 si no tiene zona).
--    El cliente recibe el aviso de cada paso (trigger orders_loyalty_and_notify de v2026.sql). El admin puede
--    corregir el estado a mano cuando quiera; automation.auto_orders = false apaga este avance.
-- 3) «Me gusta / no me gusta» por producto: un voto por producto y por dispositivo (código anónimo), sin cuenta.
-- 4) Visitas a la web: una visita por página y visitante cada 30 minutos; sin nombre, correo ni IP.
-- Todo corre cada 15 minutos con pg_cron (Supabase → Database → Extensions → pg_cron).

-- ---------- 1) Solo pagos automáticos ----------
insert into public.store_settings (key,value,is_public,description) values
  ('payments','{"manual_enabled":false}'::jsonb,true,'Pagos manuales (contra entrega, QR propio de Yape/Lemon). false = solo Mercado Pago.')
on conflict (key) do nothing;

create or replace function public.solo_pagos_automaticos()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.payment_method <> 'mercado_pago' and not coalesce((public.setting('payments') ->> 'manual_enabled')::boolean,false) then
    raise exception 'Por ahora solo aceptamos pagos con Mercado Pago (tarjeta, Yape o PagoEfectivo).';
  end if;
  return new;
end;
$$;
revoke all on function public.solo_pagos_automaticos() from public,anon,authenticated;
drop trigger if exists solo_pagos_automaticos on public.orders;
create trigger solo_pagos_automaticos before insert on public.orders for each row execute function public.solo_pagos_automaticos();

-- ---------- 2) Pedidos que avanzan solos ----------
alter table public.orders add column if not exists shipped_at timestamptz;
alter table public.orders add column if not exists delivered_at timestamptz;
grant select (shipped_at,delivered_at) on public.orders to authenticated;

-- Fecha de cada cambio de estado (también cuando el admin lo cambia a mano).
create or replace function public.orders_status_dates()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'shipped' and old.status is distinct from 'shipped' then new.shipped_at := coalesce(new.shipped_at,now()); end if;
  if new.status = 'delivered' and old.status is distinct from 'delivered' then
    new.delivered_at := coalesce(new.delivered_at,now());
    new.shipped_at := coalesce(new.shipped_at,now());
  end if;
  return new;
end;
$$;
revoke all on function public.orders_status_dates() from public,anon,authenticated;
drop trigger if exists orders_status_dates on public.orders;
create trigger orders_status_dates before update of status on public.orders for each row execute function public.orders_status_dates();

-- Estado de pg_cron sin fallar si la extensión no está activa.
create or replace function public.msj_cron_status()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_jobs jsonb;
begin
  if auth.uid() is not null and not public.has_role('admin') then raise exception 'Solo administración.'; end if;
  if to_regclass('cron.job') is null then return jsonb_build_object('activo',false,'tareas','[]'::jsonb); end if;
  execute 'select coalesce(jsonb_agg(jsonb_build_object(''tarea'',jobname,''cada'',schedule,''activa'',active) order by jobname),''[]''::jsonb) from cron.job where jobname like ''msj-%''' into v_jobs;
  return jsonb_build_object('activo',true,'tareas',v_jobs);
end;
$$;
revoke all on function public.msj_cron_status() from public,anon;
grant execute on function public.msj_cron_status() to authenticated;

-- ---------- 3) Me gusta / me encanta / no es de mi agrado ----------
-- value: 1 = me gusta, 2 = me encanta, -1 = no es de mi agrado. Un voto por producto y dispositivo (se puede cambiar).
create table if not exists public.product_reactions (
  product_id uuid not null references public.products(id) on delete cascade,
  visitor_id uuid not null,
  value smallint not null check (value in (-1,1,2)),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (product_id,visitor_id)
);
alter table public.product_reactions drop constraint if exists product_reactions_value_check;
alter table public.product_reactions add constraint product_reactions_value_check check (value in (-1,1,2));
create index if not exists product_reactions_visitor_idx on public.product_reactions(visitor_id,updated_at desc);
alter table public.product_reactions enable row level security;
revoke all on public.product_reactions from public,anon,authenticated;

-- p_value: 1 = me gusta, 2 = me encanta, -1 = no es de mi agrado, 0 = quitar el voto. Devuelve los totales del producto.
create or replace function public.react_product(p_product uuid,p_visitor uuid,p_value integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_product is null or p_visitor is null or p_value is null or p_value not in (-1,0,1,2) then raise exception 'Voto no válido.'; end if;
  if not exists (select 1 from public.products where id = p_product and is_active) then raise exception 'Producto no encontrado.'; end if;
  if (select count(*) from public.product_reactions where visitor_id = p_visitor and updated_at > now() - interval '1 hour') >= 120 then
    raise exception 'Demasiados votos seguidos. Inténtalo en un rato.';
  end if;
  if p_value = 0 then
    delete from public.product_reactions where product_id = p_product and visitor_id = p_visitor;
  else
    insert into public.product_reactions (product_id,visitor_id,value) values (p_product,p_visitor,p_value)
    on conflict (product_id,visitor_id) do update set value = excluded.value,updated_at = now();
  end if;
  return (select jsonb_build_object('likes',count(*) filter (where value = 1),'loves',count(*) filter (where value = 2),'dislikes',count(*) filter (where value = -1))
          from public.product_reactions where product_id = p_product);
end;
$$;
revoke all on function public.react_product(uuid,uuid,integer) from public;
grant execute on function public.react_product(uuid,uuid,integer) to anon,authenticated;

-- Totales de todos los productos y los votos de este dispositivo, en una sola llamada.
create or replace function public.product_reactions_summary(p_visitor uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'totales',coalesce((select jsonb_object_agg(product_id,jsonb_build_object('likes',likes,'loves',loves,'dislikes',dislikes))
      from (select product_id,count(*) filter (where value = 1) as likes,count(*) filter (where value = 2) as loves,count(*) filter (where value = -1) as dislikes
            from public.product_reactions group by product_id) t),'{}'::jsonb),
    'mios',coalesce((select jsonb_object_agg(product_id,value) from public.product_reactions where p_visitor is not null and visitor_id = p_visitor),'{}'::jsonb));
$$;
revoke all on function public.product_reactions_summary(uuid) from public;
grant execute on function public.product_reactions_summary(uuid) to anon,authenticated;

-- ---------- 4) Visitas ----------
create table if not exists public.site_visits (
  id bigserial primary key, visitor_id uuid not null, page text not null, referrer text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists site_visits_created_idx on public.site_visits(created_at desc);
create index if not exists site_visits_visitor_idx on public.site_visits(visitor_id,page,created_at desc);
alter table public.site_visits enable row level security;
revoke all on public.site_visits from public,anon,authenticated;

create or replace function public.log_visit(p_visitor uuid,p_page text,p_referrer text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_page text := left(regexp_replace(coalesce(p_page,''),'[?#].*$',''),120);
  v_from text := left(regexp_replace(coalesce(p_referrer,''),'^https?://([^/:]+).*$','\1'),120);
begin
  if p_visitor is null or v_page = '' then return; end if;
  -- Recargar la misma página no suma: cuenta una vez cada 30 minutos por visitante.
  if exists (select 1 from public.site_visits where visitor_id = p_visitor and page = v_page and created_at > now() - interval '30 minutes') then return; end if;
  insert into public.site_visits (visitor_id,page,referrer) values (p_visitor,v_page,case when v_from ~ '^[a-z0-9.-]+$' then v_from else '' end);
end;
$$;
revoke all on function public.log_visit(uuid,text,text) from public;
grant execute on function public.log_visit(uuid,text,text) to anon,authenticated;

-- Panel: visitas, votos y conversión del periodo (zona horaria de Lima).
create or replace function public.admin_site_metrics(p_days integer default 30)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_days integer := least(greatest(coalesce(p_days,30),1),365);
  v_from timestamptz := now() - make_interval(days => v_days);
  v_today timestamptz := date_trunc('day',now() at time zone 'America/Lima') at time zone 'America/Lima';
  v_visitors bigint; v_orders bigint;
begin
  if not public.has_role('admin') then raise exception 'Solo administración.'; end if;
  select count(distinct visitor_id) into v_visitors from public.site_visits where created_at >= v_from;
  select count(*) into v_orders from public.orders where created_at >= v_from and payment_status = 'paid';
  return jsonb_build_object(
    'dias',v_days,
    'hoy',(select jsonb_build_object('visitas',count(*),'visitantes',count(distinct visitor_id)) from public.site_visits where created_at >= v_today),
    'periodo',(select jsonb_build_object('visitas',count(*),'visitantes',count(distinct visitor_id)) from public.site_visits where created_at >= v_from),
    'total',(select jsonb_build_object('visitas',count(*),'visitantes',count(distinct visitor_id)) from public.site_visits),
    'pedidos_pagados',v_orders,
    'conversion',case when v_visitors > 0 then round(v_orders * 100.0 / v_visitors,2) else 0 end,
    'por_dia',coalesce((select jsonb_agg(jsonb_build_object('dia',dia,'visitas',visitas,'visitantes',visitantes) order by dia)
      from (select (created_at at time zone 'America/Lima')::date as dia,count(*) as visitas,count(distinct visitor_id) as visitantes
            from public.site_visits where created_at >= v_from group by 1) d),'[]'::jsonb),
    'paginas',coalesce((select jsonb_agg(jsonb_build_object('pagina',page,'visitas',visitas) order by visitas desc)
      from (select page,count(*) as visitas from public.site_visits where created_at >= v_from group by page order by count(*) desc limit 8) p),'[]'::jsonb),
    'origenes',coalesce((select jsonb_agg(jsonb_build_object('origen',referrer,'visitas',visitas) order by visitas desc)
      from (select referrer,count(*) as visitas from public.site_visits where created_at >= v_from and referrer <> '' group by referrer order by count(*) desc limit 6) r),'[]'::jsonb),
    'votos',(select jsonb_build_object('likes',count(*) filter (where value = 1),'loves',count(*) filter (where value = 2),'dislikes',count(*) filter (where value = -1)) from public.product_reactions),
    'mas_gustados',coalesce((select jsonb_agg(row_to_json(t) order by t.likes + t.loves desc,t.loves desc,t.dislikes)
      from (select p.name as producto,count(*) filter (where r.value = 1) as likes,count(*) filter (where r.value = 2) as loves,count(*) filter (where r.value = -1) as dislikes
            from public.product_reactions r join public.products p on p.id = r.product_id group by p.name
            having count(*) filter (where r.value > 0) > 0 order by count(*) filter (where r.value > 0) desc,3 desc limit 8) t),'[]'::jsonb),
    'menos_gustados',coalesce((select jsonb_agg(row_to_json(t) order by t.dislikes desc)
      from (select p.name as producto,count(*) filter (where r.value = 1) as likes,count(*) filter (where r.value = 2) as loves,count(*) filter (where r.value = -1) as dislikes
            from public.product_reactions r join public.products p on p.id = r.product_id group by p.name
            having count(*) filter (where r.value = -1) > 0 order by 4 desc limit 5) t),'[]'::jsonb),
    'automatizacion',public.msj_cron_status()
  );
end;
$$;
revoke all on function public.admin_site_metrics(integer) from public,anon;
grant execute on function public.admin_site_metrics(integer) to authenticated;

-- ---------- Motor de pedidos (cada 15 minutos) ----------
create or replace function public.run_order_automations()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_cfg jsonb := public.setting('automation');
  v_on boolean := coalesce((v_cfg ->> 'auto_orders')::boolean,true);
  v_hours integer := greatest(1,coalesce((v_cfg ->> 'auto_ship_hours')::integer,24));
  v_shipped integer := 0; v_delivered integer := 0; v_cleaned integer := 0;
begin
  if auth.uid() is not null and not public.has_role('admin') then raise exception 'Solo administración.'; end if;
  if v_on then
    update public.orders set status = 'shipped'
    where status = 'confirmed' and payment_status = 'paid'
      and coalesce(comprobante_emitido_at,created_at) < now() - make_interval(hours => v_hours);
    get diagnostics v_shipped = row_count;

    update public.orders o set status = 'delivered'
    where o.status = 'shipped' and o.payment_status = 'paid'
      and coalesce(o.shipped_at,o.comprobante_emitido_at,o.created_at)
          + make_interval(days => coalesce((select z.days_max from public.shipping_zones z where z.id = o.shipping_zone_id),4)) < now();
    get diagnostics v_delivered = row_count;
  end if;
  delete from public.site_visits where created_at < now() - interval '400 days';
  get diagnostics v_cleaned = row_count;
  if v_shipped + v_delivered + v_cleaned > 0 then
    insert into public.automation_runs (job,affected,details,trigger_source) values ('run_order_automations',v_shipped + v_delivered,
      jsonb_build_object('en_camino',v_shipped,'entregados',v_delivered,'visitas_borradas',v_cleaned),case when auth.uid() is null then 'cron' else 'panel' end);
  end if;
  return jsonb_build_object('en_camino',v_shipped,'entregados',v_delivered,'visitas_borradas',v_cleaned);
end;
$$;
revoke all on function public.run_order_automations() from public,anon;
grant execute on function public.run_order_automations() to authenticated;

-- Programa los dos motores cada 15 minutos (el de v2026.sql y este).
do $$
begin
  execute 'create extension if not exists pg_cron';
  perform cron.unschedule(jobid) from cron.job where jobname in ('msj-automations','msj-pedidos');
  perform cron.schedule('msj-automations','*/15 * * * *','select public.run_automations()');
  perform cron.schedule('msj-pedidos','*/15 * * * *','select public.run_order_automations()');
exception when others then
  raise notice 'pg_cron no está disponible (%). Actívalo en Database → Extensions y vuelve a ejecutar este archivo.',sqlerrm;
end $$;

-- Verificación: debe decir activo = true con las tareas msj-automations y msj-pedidos.
select public.msj_cron_status() as automatizacion;
