-- MSJ Fashion Store · Calendario de Adviento 2026 (1 al 24 de diciembre, hora de Lima).
-- Ejecuta este archivo después de los demás. Es idempotente: puedes volver a ejecutarlo.
--
-- Cada día se abre una puerta. Al abrirla, el cliente (con sesión) recibe SU cupón personal para usar en los productos
-- que elija: solo él puede usarlo (coupons.owner_id), una vez, hoy y mañana. Los socios Privilège reciben un descuento
-- mayor. Solo se abre la puerta del día; las pasadas que no se abrieron quedan cerradas.
-- Para cambiar descuentos o textos: edita la tabla advent_days (los cupones ya entregados no cambian).

create table if not exists public.advent_days (
  day smallint primary key check (day between 1 and 24),
  emoji text not null default '🎁',
  title text not null check (char_length(title) <= 60),
  detail text not null default '' check (char_length(detail) <= 160),
  discount_type text not null default 'percent' check (discount_type in ('percent','amount')),
  value_regular numeric(10,2) not null check (value_regular > 0),
  value_vip numeric(10,2) not null check (value_vip > 0),
  min_subtotal numeric(10,2) not null default 0 check (min_subtotal >= 0),
  check (discount_type <> 'percent' or (value_regular <= 50 and value_vip <= 50))
);
alter table public.advent_days enable row level security;
revoke all on public.advent_days from public,anon,authenticated;

insert into public.advent_days (day,emoji,title,detail,discount_type,value_regular,value_vip,min_subtotal) values
  (1,'🎄','¡Empieza la Navidad!','Estrena diciembre con lo que más te guste.','percent',10,20,50),
  (2,'🧣','Día de abrigarse','Casacas, chompas y bufandas para el frío.','percent',12,22,80),
  (3,'👟','Paso navideño','Descuento directo en tu compra.','amount',10,20,100),
  (4,'💍','Brilla en diciembre','Accesorios y joyas para las fiestas.','percent',10,20,60),
  (5,'🎁','Regalo sorpresa','Elige el regalo perfecto.','percent',15,25,120),
  (6,'🌟','Sábado estrella','Tu look de fin de semana.','percent',12,22,80),
  (7,'🧦','Detallitos','Para los regalos pequeños que alegran.','amount',8,15,60),
  (8,'❄️','Frío con estilo','Abrígate sin perder el estilo.','percent',10,20,50),
  (9,'👜','Martes de accesorios','Bolsos, mochilas y más.','percent',12,22,80),
  (10,'🎅','¡Mitad de camino!','Ya vamos por la mitad del Adviento.','percent',15,25,120),
  (11,'🕯️','Noche cálida','Algo especial para ti.','percent',10,20,50),
  (12,'🍪','Dulce viernes','Descuento directo en tu compra.','amount',10,20,90),
  (13,'💃','Look de fiesta','Prepárate para las reuniones de fin de año.','percent',12,22,80),
  (14,'🎀','Envuelto con cariño','Regala algo bonito.','percent',10,20,60),
  (15,'🔔','Quincena feliz','Celebra la quincena con MSJ.','percent',15,25,120),
  (16,'🦌','Aventura navideña','Elige tu próximo favorito.','percent',10,20,50),
  (17,'🌲','Bosque de regalos','Descuento directo en tu compra.','amount',12,25,110),
  (18,'✨','Destellos','Perfumes, relojes y detalles que brillan.','percent',12,22,80),
  (19,'🎶','Villancico de ofertas','Para la lista de regalos.','percent',10,20,60),
  (20,'🧥','Domingo de abrigos','Lo último para el frío.','percent',15,25,120),
  (21,'⛄','Solsticio de verano','Empieza el verano con algo nuevo.','percent',12,22,80),
  (22,'🎉','Cuenta regresiva','Descuento directo en tu compra.','amount',15,30,130),
  (23,'🌠','Antevíspera','Último empujón para tus regalos.','percent',15,25,100),
  (24,'🎄','¡Nochebuena!','El regalo más grande del calendario.','percent',20,30,100)
on conflict (day) do nothing;

create table if not exists public.advent_opens (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day smallint not null references public.advent_days(day) on delete cascade,
  coupon_code text not null,
  vip boolean not null default false,
  opened_at timestamptz not null default now(),
  primary key (user_id,day)
);
alter table public.advent_opens enable row level security;
revoke all on public.advent_opens from public,anon,authenticated;

-- Día de Adviento en Lima: 1-24 en diciembre; null fuera de esas fechas.
create or replace function public.advent_today()
returns integer language sql stable set search_path = '' as $$
  select case when extract(month from now() at time zone 'America/Lima') = 12 and extract(day from now() at time zone 'America/Lima') <= 24
    then extract(day from now() at time zone 'America/Lima')::integer end;
$$;
revoke all on function public.advent_today() from public,anon,authenticated;

-- Calendario para la tienda: solo muestra el contenido de las puertas de hoy y de días pasados (sin spoilers),
-- y los cupones que este cliente ya abrió.
create or replace function public.advent_calendar()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today integer := public.advent_today();
  v_year integer := extract(year from now() at time zone 'America/Lima')::integer;
  v_after boolean := (now() at time zone 'America/Lima') > make_timestamp(v_year,12,24,23,59,59);
  v_vip boolean := public.is_vip_member();
begin
  return jsonb_build_object(
    'hoy',v_today,
    'empieza',make_timestamptz(v_year,12,1,0,0,0,'America/Lima'),
    'termino',v_after,
    'vip',v_vip,
    'sesion',auth.uid() is not null,
    'dias',coalesce((select jsonb_agg(jsonb_build_object(
        'dia',d.day,
        'estado',case when o.day is not null then 'abierto' when v_today = d.day then 'hoy' when (v_today is not null and d.day < v_today) or v_after then 'pasado' else 'cerrado' end,
        'emoji',case when o.day is not null or (v_today is not null and d.day <= v_today) or v_after then d.emoji end,
        'titulo',case when o.day is not null or (v_today is not null and d.day <= v_today) or v_after then d.title end,
        'detalle',case when o.day is not null or v_today = d.day then d.detail end,
        'tipo',case when o.day is not null or v_today = d.day then d.discount_type end,
        'valor',case when o.day is not null or v_today = d.day then case when coalesce(o.vip,v_vip) then d.value_vip else d.value_regular end end,
        'valor_vip',case when v_today = d.day then d.value_vip end,
        'minimo',case when o.day is not null or v_today = d.day then d.min_subtotal end,
        'cupon',o.coupon_code,
        'cupon_vip',o.vip,
        'vence',case when o.day is not null then c.ends_at end,
        'usado',case when o.day is not null then exists (select 1 from public.orders x where x.user_id = auth.uid() and x.coupon_code = o.coupon_code and x.status <> 'cancelled') end
      ) order by d.day)
      from public.advent_days d
      left join public.advent_opens o on o.day = d.day and o.user_id = auth.uid()
      left join public.coupons c on c.code = o.coupon_code),'[]'::jsonb)
  );
end;
$$;
revoke all on function public.advent_calendar() from public;
grant execute on function public.advent_calendar() to anon,authenticated;

-- Abrir la puerta de HOY: crea el cupón personal (una vez por cliente y día). Si ya la abrió, devuelve el mismo cupón.
create or replace function public.advent_open(p_day integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_today integer := public.advent_today();
  v_day public.advent_days%rowtype;
  v_open public.advent_opens%rowtype;
  v_vip boolean := public.is_vip_member();
  v_code text; v_value numeric; v_ends timestamptz;
begin
  if v_user is null then raise exception 'Inicia sesión para abrir tu regalo del día.'; end if;
  select * into v_open from public.advent_opens where user_id = v_user and day = p_day;
  if found then
    select ends_at into v_ends from public.coupons where code = v_open.coupon_code;
    select * into v_day from public.advent_days where day = p_day;
    return jsonb_build_object('dia',p_day,'cupon',v_open.coupon_code,'vip',v_open.vip,'tipo',v_day.discount_type,
      'valor',case when v_open.vip then v_day.value_vip else v_day.value_regular end,'minimo',v_day.min_subtotal,'vence',v_ends,
      'titulo',v_day.title,'emoji',v_day.emoji,'nuevo',false);
  end if;
  if v_today is null then raise exception 'El calendario de Adviento va del 1 al 24 de diciembre.'; end if;
  if p_day is distinct from v_today then
    raise exception '%', case when p_day > v_today then 'Esa puerta aún no se puede abrir. ¡Vuelve ese día!' else 'Esa puerta ya se cerró. Abre la de hoy.' end;
  end if;
  select * into v_day from public.advent_days where day = p_day;
  if not found then raise exception 'Día no válido.'; end if;
  v_value := case when v_vip then v_day.value_vip else v_day.value_regular end;
  -- Vale hoy y mañana (hasta las 23:59 de Lima del día siguiente).
  v_ends := (date_trunc('day',now() at time zone 'America/Lima') + interval '2 days' - interval '1 second') at time zone 'America/Lima';
  v_code := 'ADV' || lpad(p_day::text,2,'0') || '-' || upper(substr(md5(v_user::text || clock_timestamp()::text || random()::text),1,6));
  insert into public.coupons (code,description,discount_type,discount_value,min_subtotal,starts_at,ends_at,max_uses,once_per_customer,is_active,owner_id)
  values (v_code,left('Adviento día ' || p_day || ': ' || v_day.title || case when v_vip then ' (Privilège)' else '' end,200),
    v_day.discount_type,v_value,v_day.min_subtotal,now(),v_ends,1,true,true,v_user);
  insert into public.advent_opens (user_id,day,coupon_code,vip) values (v_user,p_day,v_code,v_vip);
  return jsonb_build_object('dia',p_day,'cupon',v_code,'vip',v_vip,'tipo',v_day.discount_type,'valor',v_value,'minimo',v_day.min_subtotal,
    'vence',v_ends,'titulo',v_day.title,'emoji',v_day.emoji,'nuevo',true);
end;
$$;
revoke all on function public.advent_open(integer) from public,anon;
grant execute on function public.advent_open(integer) to authenticated;

-- Verificación: 24 días cargados.
select count(*) as dias_de_adviento from public.advent_days;
