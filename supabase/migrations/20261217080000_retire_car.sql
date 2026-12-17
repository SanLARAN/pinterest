-- Retain historical receipts. Only sets still in the catalogue can be purchased.
create or replace function public.hush_buy(p_owner uuid,p_product text) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=public.hush_actor(p_owner);cost integer;bal bigint;begin
 cost:=case p_product when 'leshy' then 40 when 'plague' then 60 when 'cosmos' then 80 else null end;
 if cost is null then raise exception 'bad_product';end if;
 select shards into bal from public.hush_wallets where user_id=u for update;
 if not exists(select 1 from public.hush_saves where user_id=u and initialized) then raise exception 'profile_not_ready';end if;
 if exists(select 1 from public.hush_purchases where user_id=u and product_id=p_product) then return public.hush_snapshot();end if;
 if bal<cost then raise exception 'insufficient_funds';end if;
 insert into public.hush_purchases(user_id,product_id,price,source) values(u,p_product,cost,'purchase');
 update public.hush_wallets set shards=shards-cost,version=version+1 where user_id=u;
 perform public.hush_notify(u,'save');return public.hush_snapshot();
end $$;
