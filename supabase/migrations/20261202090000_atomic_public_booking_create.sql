-- Atomically persist public bookings and their management token.
-- The tenant-scoped transaction lock serializes competing public submissions;
-- the conflict check and both inserts commit or roll back together.

create or replace function public.create_public_booking_atomic(
  p_booking jsonb,
  p_token_hash text
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_booking public.bookings%rowtype;
  v_tenant_id text;
  v_booking_id text;
  v_start timestamptz;
  v_end timestamptz;
begin
  v_tenant_id := nullif(btrim(p_booking ->> 'tenant_id'), '');
  v_booking_id := nullif(btrim(p_booking ->> 'id'), '');

  if v_tenant_id is null or v_booking_id is null then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking identity is missing.');
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Management token hash is invalid.');
  end if;

  v_start := case
    when coalesce(p_booking ->> 'date_time', '') ~ '(Z|[+-][0-9]{2}:[0-9]{2})

  if v_start is null or v_end is null or v_end <= v_start then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking date or time is invalid.');
  end if;

  -- All public creates for this tenant enter the same transaction lock.
  -- A second request waits, then sees the first committed booking below.
  perform pg_advisory_xact_lock(hashtextextended('public-booking:' || v_tenant_id, 0));

  if exists (
    select 1
    from public.bookings b
    where b.tenant_id = v_tenant_id
      and b.id <> v_booking_id
      and lower(coalesce(b.status, '')) not in ('cancelled', 'completed', 'conflict')
      and (
        (nullif(p_booking ->> 'driver_id', '') is not null
          and b.driver_id = p_booking ->> 'driver_id')
        or
        (nullif(p_booking ->> 'vehicle_id', '') is not null
          and b.vehicle_id = p_booking ->> 'vehicle_id')
      )
      and (case
        when coalesce(b.date_time, '') ~ '(Z|[+-][0-9]{2}:[0-9]{2})
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;

      then (p_booking ->> 'date_time')::timestamptz
    when nullif(p_booking ->> 'date_time', '') is not null
      then substring(p_booking ->> 'date_time' from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
    else ((p_booking ->> 'start_date') || ' ' || (p_booking ->> 'start_time'))::timestamp
      at time zone 'Asia/Kuala_Lumpur'
  end;
  v_end := case
    when coalesce(p_booking ->> 'finish_date_time', '') ~ '(Z|[+-][0-9]{2}:[0-9]{2})

  if v_start is null or v_end is null or v_end <= v_start then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking date or time is invalid.');
  end if;

  -- All public creates for this tenant enter the same transaction lock.
  -- A second request waits, then sees the first committed booking below.
  perform pg_advisory_xact_lock(hashtextextended('public-booking:' || v_tenant_id, 0));

  if exists (
    select 1
    from public.bookings b
    where b.tenant_id = v_tenant_id
      and b.id <> v_booking_id
      and lower(coalesce(b.status, '')) not in ('cancelled', 'completed', 'conflict')
      and (
        (nullif(p_booking ->> 'driver_id', '') is not null
          and b.driver_id = p_booking ->> 'driver_id')
        or
        (nullif(p_booking ->> 'vehicle_id', '') is not null
          and b.vehicle_id = p_booking ->> 'vehicle_id')
      )
      and coalesce(
        nullif(b.date_time, '')::timestamptz,
        ((b.start_date || ' ' || b.start_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) < v_end
      and coalesce(
        nullif(b.finish_date_time, '')::timestamptz,
        ((b.end_date || ' ' || b.end_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) > v_start
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;

      then (p_booking ->> 'finish_date_time')::timestamptz
    when nullif(p_booking ->> 'finish_date_time', '') is not null
      then substring(p_booking ->> 'finish_date_time' from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
    else ((p_booking ->> 'end_date') || ' ' || (p_booking ->> 'end_time'))::timestamp
      at time zone 'Asia/Kuala_Lumpur'
  end;

  if v_start is null or v_end is null or v_end <= v_start then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking date or time is invalid.');
  end if;

  -- All public creates for this tenant enter the same transaction lock.
  -- A second request waits, then sees the first committed booking below.
  perform pg_advisory_xact_lock(hashtextextended('public-booking:' || v_tenant_id, 0));

  if exists (
    select 1
    from public.bookings b
    where b.tenant_id = v_tenant_id
      and b.id <> v_booking_id
      and lower(coalesce(b.status, '')) not in ('cancelled', 'completed', 'conflict')
      and (
        (nullif(p_booking ->> 'driver_id', '') is not null
          and b.driver_id = p_booking ->> 'driver_id')
        or
        (nullif(p_booking ->> 'vehicle_id', '') is not null
          and b.vehicle_id = p_booking ->> 'vehicle_id')
      )
      and coalesce(
        nullif(b.date_time, '')::timestamptz,
        ((b.start_date || ' ' || b.start_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) < v_end
      and coalesce(
        nullif(b.finish_date_time, '')::timestamptz,
        ((b.end_date || ' ' || b.end_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) > v_start
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;
 then b.date_time::timestamptz
        when nullif(b.date_time, '') is not null then substring(b.date_time from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
        else (b.start_date || ' ' || b.start_time)::timestamp at time zone 'Asia/Kuala_Lumpur'
      end) < v_end
      and (case
        when coalesce(b.finish_date_time, '') ~ '(Z|[+-][0-9]{2}:[0-9]{2})
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;

      then (p_booking ->> 'date_time')::timestamptz
    when nullif(p_booking ->> 'date_time', '') is not null
      then substring(p_booking ->> 'date_time' from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
    else ((p_booking ->> 'start_date') || ' ' || (p_booking ->> 'start_time'))::timestamp
      at time zone 'Asia/Kuala_Lumpur'
  end;
  v_end := case
    when coalesce(p_booking ->> 'finish_date_time', '') ~ '(Z|[+-][0-9]{2}:[0-9]{2})

  if v_start is null or v_end is null or v_end <= v_start then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking date or time is invalid.');
  end if;

  -- All public creates for this tenant enter the same transaction lock.
  -- A second request waits, then sees the first committed booking below.
  perform pg_advisory_xact_lock(hashtextextended('public-booking:' || v_tenant_id, 0));

  if exists (
    select 1
    from public.bookings b
    where b.tenant_id = v_tenant_id
      and b.id <> v_booking_id
      and lower(coalesce(b.status, '')) not in ('cancelled', 'completed', 'conflict')
      and (
        (nullif(p_booking ->> 'driver_id', '') is not null
          and b.driver_id = p_booking ->> 'driver_id')
        or
        (nullif(p_booking ->> 'vehicle_id', '') is not null
          and b.vehicle_id = p_booking ->> 'vehicle_id')
      )
      and coalesce(
        nullif(b.date_time, '')::timestamptz,
        ((b.start_date || ' ' || b.start_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) < v_end
      and coalesce(
        nullif(b.finish_date_time, '')::timestamptz,
        ((b.end_date || ' ' || b.end_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) > v_start
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;

      then (p_booking ->> 'finish_date_time')::timestamptz
    when nullif(p_booking ->> 'finish_date_time', '') is not null
      then substring(p_booking ->> 'finish_date_time' from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
    else ((p_booking ->> 'end_date') || ' ' || (p_booking ->> 'end_time'))::timestamp
      at time zone 'Asia/Kuala_Lumpur'
  end;

  if v_start is null or v_end is null or v_end <= v_start then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking date or time is invalid.');
  end if;

  -- All public creates for this tenant enter the same transaction lock.
  -- A second request waits, then sees the first committed booking below.
  perform pg_advisory_xact_lock(hashtextextended('public-booking:' || v_tenant_id, 0));

  if exists (
    select 1
    from public.bookings b
    where b.tenant_id = v_tenant_id
      and b.id <> v_booking_id
      and lower(coalesce(b.status, '')) not in ('cancelled', 'completed', 'conflict')
      and (
        (nullif(p_booking ->> 'driver_id', '') is not null
          and b.driver_id = p_booking ->> 'driver_id')
        or
        (nullif(p_booking ->> 'vehicle_id', '') is not null
          and b.vehicle_id = p_booking ->> 'vehicle_id')
      )
      and coalesce(
        nullif(b.date_time, '')::timestamptz,
        ((b.start_date || ' ' || b.start_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) < v_end
      and coalesce(
        nullif(b.finish_date_time, '')::timestamptz,
        ((b.end_date || ' ' || b.end_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) > v_start
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;
 then b.finish_date_time::timestamptz
        when nullif(b.finish_date_time, '') is not null then substring(b.finish_date_time from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
        else (b.end_date || ' ' || b.end_time)::timestamp at time zone 'Asia/Kuala_Lumpur'
      end) > v_start
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;

      then (p_booking ->> 'date_time')::timestamptz
    when nullif(p_booking ->> 'date_time', '') is not null
      then substring(p_booking ->> 'date_time' from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
    else ((p_booking ->> 'start_date') || ' ' || (p_booking ->> 'start_time'))::timestamp
      at time zone 'Asia/Kuala_Lumpur'
  end;
  v_end := case
    when coalesce(p_booking ->> 'finish_date_time', '') ~ '(Z|[+-][0-9]{2}:[0-9]{2})

  if v_start is null or v_end is null or v_end <= v_start then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking date or time is invalid.');
  end if;

  -- All public creates for this tenant enter the same transaction lock.
  -- A second request waits, then sees the first committed booking below.
  perform pg_advisory_xact_lock(hashtextextended('public-booking:' || v_tenant_id, 0));

  if exists (
    select 1
    from public.bookings b
    where b.tenant_id = v_tenant_id
      and b.id <> v_booking_id
      and lower(coalesce(b.status, '')) not in ('cancelled', 'completed', 'conflict')
      and (
        (nullif(p_booking ->> 'driver_id', '') is not null
          and b.driver_id = p_booking ->> 'driver_id')
        or
        (nullif(p_booking ->> 'vehicle_id', '') is not null
          and b.vehicle_id = p_booking ->> 'vehicle_id')
      )
      and coalesce(
        nullif(b.date_time, '')::timestamptz,
        ((b.start_date || ' ' || b.start_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) < v_end
      and coalesce(
        nullif(b.finish_date_time, '')::timestamptz,
        ((b.end_date || ' ' || b.end_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) > v_start
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;

      then (p_booking ->> 'finish_date_time')::timestamptz
    when nullif(p_booking ->> 'finish_date_time', '') is not null
      then substring(p_booking ->> 'finish_date_time' from 1 for 19)::timestamp at time zone 'Asia/Kuala_Lumpur'
    else ((p_booking ->> 'end_date') || ' ' || (p_booking ->> 'end_time'))::timestamp
      at time zone 'Asia/Kuala_Lumpur'
  end;

  if v_start is null or v_end is null or v_end <= v_start then
    return jsonb_build_object('ok', false, 'status', 400, 'error', 'Booking date or time is invalid.');
  end if;

  -- All public creates for this tenant enter the same transaction lock.
  -- A second request waits, then sees the first committed booking below.
  perform pg_advisory_xact_lock(hashtextextended('public-booking:' || v_tenant_id, 0));

  if exists (
    select 1
    from public.bookings b
    where b.tenant_id = v_tenant_id
      and b.id <> v_booking_id
      and lower(coalesce(b.status, '')) not in ('cancelled', 'completed', 'conflict')
      and (
        (nullif(p_booking ->> 'driver_id', '') is not null
          and b.driver_id = p_booking ->> 'driver_id')
        or
        (nullif(p_booking ->> 'vehicle_id', '') is not null
          and b.vehicle_id = p_booking ->> 'vehicle_id')
      )
      and coalesce(
        nullif(b.date_time, '')::timestamptz,
        ((b.start_date || ' ' || b.start_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) < v_end
      and coalesce(
        nullif(b.finish_date_time, '')::timestamptz,
        ((b.end_date || ' ' || b.end_time)::timestamp at time zone 'Asia/Kuala_Lumpur')
      ) > v_start
  ) then
    return jsonb_build_object(
      'ok', false,
      'status', 409,
      'error', 'The selected driver or vehicle has just been booked for an overlapping time. Please refresh and submit again.'
    );
  end if;

  if exists (select 1 from public.bookings where id = v_booking_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', 'This booking request has already been processed.');
  end if;

  v_booking := jsonb_populate_record(null::public.bookings, p_booking);
  v_booking.created_at := coalesce(v_booking.created_at, now());

  insert into public.bookings (
    id, tenant_id, requester_name, requester_email, department, purpose,
    destination, stops, date_time, finish_date_time, start_date, start_time,
    end_date, end_time, pickup_point, address, passengers, should_wait,
    status, driver_id, vehicle_id, service_type, vehicle_preference, ic_number,
    remarks, calendar_event_title, calendar_color, admin_notes, conflict_reason,
    is_pre_working_hour, warning_notes, created_at
  ) values (
    v_booking.id, v_booking.tenant_id, v_booking.requester_name, v_booking.requester_email,
    v_booking.department, v_booking.purpose, v_booking.destination, v_booking.stops,
    v_booking.date_time, v_booking.finish_date_time, v_booking.start_date, v_booking.start_time,
    v_booking.end_date, v_booking.end_time, v_booking.pickup_point, v_booking.address,
    v_booking.passengers, v_booking.should_wait, v_booking.status, v_booking.driver_id,
    v_booking.vehicle_id, v_booking.service_type, v_booking.vehicle_preference, v_booking.ic_number,
    v_booking.remarks, v_booking.calendar_event_title, v_booking.calendar_color,
    v_booking.admin_notes, v_booking.conflict_reason, v_booking.is_pre_working_hour,
    v_booking.warning_notes, v_booking.created_at
  ) returning * into v_booking;

  insert into public.booking_manage_tokens (booking_id, tenant_id, token_hash)
  values (v_booking.id, v_booking.tenant_id, p_token_hash);

  return jsonb_build_object('ok', true, 'booking', to_jsonb(v_booking));
end;
$function$;

revoke all on function public.create_public_booking_atomic(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_public_booking_atomic(jsonb, text) to service_role;
