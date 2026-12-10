-- rollback of 015 (indexes only; run each statement on its own, outside a transaction)
drop index concurrently if exists public.coin_grants_user_id_id;
drop index concurrently if exists public.myket_purchases_user_verified;
drop index concurrently if exists public.gift_redemptions_user_created;
drop index concurrently if exists public.ad_rewards_user_created;
