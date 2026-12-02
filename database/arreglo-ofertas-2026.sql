-- Arreglo de ofertas 2026. Correr en el SQL Editor de Supabase DESPUÉS de promociones-informe.sql.
-- Se puede correr varias veces: solo usa update y create or replace.
--
-- 1) VERANO-MSJ deja de ser 3x2 del Top Alba (margen negativo) y pasa a «2da al 50%», igual que CYBER-MSJ.
-- 2) La «2da al 50%» ya no se aplica a los socios Privilège: su precio de socio ya trae 15 % o 25 % de descuento
--    y antes se acumulaban (la condición escrita dice que no se acumula con el precio VIP).

-- 1) Verano MSJ: 2da al 50% en el Top Alba (mismas fechas y producto).
update public.promotions
set kind = '2da50',
    discount_value = 0,
    tagline = '10% en vestidos, lentes y gorras de verano, y el 2do Top Alba al 50%.',
    conditions = 'El 50% se aplica al segundo Top Alba; tallas XS a L. Hasta agotar stock. No se acumula con el precio de socio VIP.'
where code = 'VERANO-MSJ';

-- 2) cart_promotions: igual que en promociones-informe.sql, salvo el bloque marcado «NUEVO».
create or replace function public.cart_promotions(p_units jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_n integer := coalesce(jsonb_array_length(p_units),0);
  v_used boolean[] := array_fill(false, array[greatest(coalesce(jsonb_array_length(p_units),0),1)]);
  v_pack record; v_pick integer[]; v_slug text; v_found integer; v_sum numeric; v_ok boolean; i integer;
  v_pack_amount numeric := 0; v_names text[] := '{}';
  v_promo public.promotions%rowtype; v_prices numeric[]; v_promo_amount numeric := 0;
begin
  for v_pack in
    select * from public.packs
    where is_active and (starts_at is null or now() >= starts_at) and (ends_at is null or now() < ends_at)
    order by array_length(product_slugs,1) desc, price desc
  loop
    loop
      v_pick := '{}'; v_ok := true; v_sum := 0;
      foreach v_slug in array v_pack.product_slugs loop
        v_found := null;
        for i in 1..v_n loop
          if not v_used[i] and not (i = any(v_pick)) and p_units -> (i - 1) ->> 'slug' = v_slug then v_found := i; exit; end if;
        end loop;
        if v_found is null then v_ok := false; exit; end if;
        v_pick := v_pick || v_found;
        v_sum := v_sum + (p_units -> (v_found - 1) ->> 'price')::numeric;
      end loop;
      exit when not v_ok or v_sum <= v_pack.price;
      foreach i in array v_pick loop v_used[i] := true; end loop;
      v_pack_amount := v_pack_amount + (v_sum - v_pack.price);
      v_names := v_names || v_pack.name;
    end loop;
  end loop;

  select * into v_promo from public.active_promotion();
  -- NUEVO: la «2da al 50%» no se acumula con el precio de socio VIP; los socios se quedan con su descuento de socio.
  if v_promo.kind = '2da50' and public.vip_discount_percent(auth.uid()) > 0 then
    v_promo.id := null;
  end if;
  if v_promo.id is not null then
    select coalesce(array_agg(s.u order by s.u desc),'{}') into v_prices from (
      select (t.e ->> 'price')::numeric as u
      from jsonb_array_elements(p_units) with ordinality as t(e,k)
      where not v_used[t.k::integer]
        and ((v_promo.category_slugs is null and v_promo.product_slugs is null)
          or t.e ->> 'category' = any(coalesce(v_promo.category_slugs,'{}'))
          or t.e ->> 'slug' = any(coalesce(v_promo.product_slugs,'{}')))
    ) s;
    v_promo_amount := case v_promo.kind
      when '2x1'   then (select coalesce(sum(x.p),0) from unnest(v_prices) with ordinality as x(p,n) where x.n % 2 = 0)
      when '2da50' then round((select coalesce(sum(x.p),0) from unnest(v_prices) with ordinality as x(p,n) where x.n % 2 = 0) * 0.5,2)
      when '3x2'   then (select coalesce(sum(x.p),0) from unnest(v_prices) with ordinality as x(p,n) where x.n % 3 = 0)
      when 'percent' then round((select coalesce(sum(x.p),0) from unnest(v_prices) as x(p)) * v_promo.discount_value / 100,2)
      else 0 end;
  end if;
  return jsonb_build_object('promo_amount',round(v_promo_amount,2),'pack_amount',round(v_pack_amount,2),'packs',to_jsonb(v_names),
    'promo_code',case when v_promo_amount > 0 then v_promo.code end);
end;
$$;
revoke all on function public.cart_promotions(jsonb) from public;
grant execute on function public.cart_promotions(jsonb) to authenticated;

-- Comprobación: debe mostrar VERANO-MSJ con kind = 2da50.
select code, kind, tagline, conditions from public.promotions where code = 'VERANO-MSJ';
