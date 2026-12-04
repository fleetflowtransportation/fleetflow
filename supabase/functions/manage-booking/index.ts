import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

const hashToken = async (token: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const randomToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

const malaysiaNowString = () =>
  new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19);

const bookingStart = (booking: Record<string, any>) => {
  const raw = booking.date_time || (
    booking.start_date && booking.start_time ? `${booking.start_date}T${booking.start_time}:00` : ""
  );
  if (!raw) return null;
  const hasZone = /(?:Z|[+-]\d\d:\d\d)$/.test(raw);
  const parsed = new Date(hasZone ? raw : `${raw}+08:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const parseMalaysiaDate = (rawValue: unknown) => {
  const raw = String(rawValue || "").trim();
  if (!raw) return null;
  const hasZone = /(?:Z|[+-]\d\d:\d\d)$/.test(raw);
  const parsed = new Date(hasZone ? raw : `${raw}+08:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const bookingEnd = (booking: Record<string, any>) => {
  const raw = booking.finish_date_time || (
    booking.end_date && booking.end_time ? `${booking.end_date}T${booking.end_time}:00` : ""
  );
  const parsed = parseMalaysiaDate(raw);
  if (parsed) return parsed;
  const start = bookingStart(booking);
  return start ? new Date(start.getTime() + 2 * 60 * 60 * 1000) : null;
};

const isPastStart = (booking: Record<string, any>) => {
  const start = bookingStart(booking);
  return !start || Date.now() >= start.getTime();
};

type BookingAccessMode = "full_access" | "read_only" | "expired";

const getBookingAccessMode = (booking: Record<string, any>): BookingAccessMode => {
  if (String(booking.status || "").toLowerCase() === "cancelled") return "expired";
  const start = bookingStart(booking);
  const end = bookingEnd(booking);
  if (!start || !end || Date.now() >= end.getTime()) return "expired";
  // Completing a trip early must not end requester visibility before scheduled return.
  if (String(booking.status || "").toLowerCase() === "completed" || Date.now() >= start.getTime()) return "read_only";
  return "full_access";
};

const toPublicBooking = (row: Record<string, any>) => ({
  id: row.id,
  tenantId: row.tenant_id,
  status: row.status,
  dateTime: row.date_time || (
    row.start_date && row.start_time ? `${row.start_date}T${row.start_time}:00` : ""
  ),
  finishDateTime: row.finish_date_time || (
    row.end_date && row.end_time ? `${row.end_date}T${row.end_time}:00` : undefined
  ),
  destination: row.destination || "",
  stops: Array.isArray(row.stops) && row.stops.length
    ? row.stops
    : (row.destination ? [{ id: "legacy-stop", sequence: 1, name: row.destination, address: row.destination }] : []),
  purpose: row.purpose || "",
  requesterName: row.requester_name || "",
  requesterEmail: row.requester_email || "",
  department: row.department || "",
  pickupPoint: row.pickup_point || "",
  address: row.address || "",
  serviceType: row.service_type || "Perlu Driver",
  driverId: row.driver_id || null,
  vehicleId: row.vehicle_id || null,
  calendarEventId: row.calendar_event_id || row.google_calendar_event_id || undefined,
  calendarEventTitle: row.calendar_event_title || undefined,
  calendarColor: row.calendar_color || undefined,
  passengers: row.passengers || [],
  shouldWait: row.should_wait === true,
  remarks: row.remarks || "",
});

const getBookingForToken = async (token: string, tenantId: string) => {
  if (!token || token.length < 32 || !tenantId) return { error: "Invalid management link.", status: 404 };
  const tokenHash = await hashToken(token);
  const { data: tokenRow, error: tokenError } = await supabase
    .from("booking_manage_tokens")
    .select("booking_id, tenant_id, revoked_at")
    .eq("token_hash", tokenHash)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (tokenError || !tokenRow || tokenRow.revoked_at) {
    return { error: "This management link is invalid or no longer available.", status: 404 };
  }

  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .select("*")
    .eq("id", tokenRow.booking_id)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (bookingError || !booking) return { error: "Booking not found.", status: 404 };
  await supabase.from("booking_manage_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("token_hash", tokenHash);

  const accessMode = getBookingAccessMode(booking);
  if (accessMode === "expired") {
    return { error: "This booking link has expired or is no longer available.", status: 410 };
  }

  return { booking, tokenHash, accessMode };
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const body = await request.json();
    const action = String(body?.action || "");
    const tenantId = String(body?.tenantId || "").trim();

    if (!tenantId) return json({ error: "Missing tenant." }, 400);

    if (action === "create") {
      // Create the booking and its secret management token together on the server.
      // This prevents anonymous callers from minting a management token for someone else's known Booking ID.
      const input = body?.booking;
      if (!input || typeof input !== "object") return json({ error: "Missing booking details." }, 400);
      const bookingId = String(input.id || "").trim();
      const requesterName = String(input.requesterName || "").trim().slice(0, 200);
      const requesterEmail = String(input.requesterEmail || "").trim().slice(0, 320);
      const dateTime = String(input.dateTime || "").trim();
      const finishDateTime = String(input.finishDateTime || "").trim();
      const destination = String(input.destination || "").trim().slice(0, 3000);
      if (!bookingId || !requesterName || !requesterEmail.includes("@") || !dateTime || !destination) {
        return json({ error: "Required booking details are missing or invalid." }, 400);
      }
      const proposed = { date_time: dateTime, start_date: dateTime.slice(0, 10), start_time: dateTime.includes("T") ? dateTime.split("T")[1].slice(0, 5) : "" };
      if (isPastStart(proposed)) return json({ error: "Booking start time must be in the future." }, 400);

      const status = ["Pending", "Assigned", "Confirmed"].includes(String(input.status)) ? String(input.status) : "Pending";
      const stops = Array.isArray(input.stops) ? input.stops.slice(0, 5).map((stop: Record<string, any>, index: number) => ({
        id: String(stop.id || crypto.randomUUID()).slice(0, 100),
        sequence: index + 1,
        name: String(stop.name || "").trim().slice(0, 160),
        address: String(stop.address || "").trim().slice(0, 1000),
        notes: String(stop.notes || "").trim().slice(0, 500) || undefined,
      })) : [];

      const dbRow: Record<string, any> = {
        id: bookingId,
        tenant_id: tenantId,
        requester_name: requesterName,
        requester_email: requesterEmail,
        department: String(input.department || "").slice(0, 160),
        purpose: String(input.purpose || "").slice(0, 1000),
        destination,
        stops,
        date_time: dateTime,
        finish_date_time: finishDateTime || null,
        start_date: dateTime.slice(0, 10),
        start_time: dateTime.includes("T") ? dateTime.split("T")[1].slice(0, 5) : "",
        end_date: finishDateTime ? finishDateTime.slice(0, 10) : dateTime.slice(0, 10),
        end_time: finishDateTime && finishDateTime.includes("T") ? finishDateTime.split("T")[1].slice(0, 5) : "",
        pickup_point: String(input.pickupPoint || "").slice(0, 300),
        address: String(input.address || "").slice(0, 1000),
        passengers: Array.isArray(input.passengers) ? input.passengers : [],
        should_wait: input.shouldWait === true,
        status,
        driver_id: input.driverId || null,
        vehicle_id: input.vehicleId || null,
        service_type: input.serviceType === "Self-Drive" ? "Self-Drive" : "Perlu Driver",
        vehicle_preference: input.vehiclePreference || null,
        ic_number: input.icNumber || null,
        remarks: String(input.remarks || "").slice(0, 2000),
        calendar_event_title: input.calendarEventTitle || null,
        calendar_color: input.calendarColor || null,
        admin_notes: input.adminNotes || null,
        conflict_reason: input.conflictReason || null,
        is_pre_working_hour: input.isPreWorkingHour === true,
        warning_notes: input.warningNotes || null,
      };

      // The browser's assignment result is advisory only. Re-validate tenant, driver,
      // vehicle, roster and conflicts here before accepting any anonymous submission.
      const proposedStart = bookingStart(dbRow);
      const proposedEnd = bookingEnd(dbRow);
      if (!proposedStart || !proposedEnd || proposedEnd <= proposedStart ||
          !/^\d{4}-\d{2}-\d{2}$/.test(String(dbRow.start_date || "")) ||
          !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(dbRow.start_time || ""))) {
        return json({ error: "The booking date or time is invalid." }, 400);
      }

      const { data: tenantRow, error: tenantError } = await supabase
        .from("tenants").select("id,status").eq("id", tenantId).maybeSingle();
      if (tenantError) return json({ error: "Unable to verify the organization." }, 500);
      if (!tenantRow || String(tenantRow.status || "").toLowerCase() !== "active") {
        return json({ error: "This organization is not currently accepting bookings." }, 403);
      }

      let proposedDriverId = dbRow.driver_id ? String(dbRow.driver_id) : "";
      const proposedVehicleId = dbRow.vehicle_id ? String(dbRow.vehicle_id) : "";
      const bookingDate = String(dbRow.start_date || dateTime.slice(0, 10));

      if (dbRow.service_type === "Perlu Driver") {
        // The server, not the anonymous browser, selects the final driver from the published roster.
        const { data: rosterRows, error: rosterError } = await supabase
          .from("driver_schedules")
          .select("driver_id,shift_date,date,start_time,end_time,mula,tamat,status")
          .eq("tenant_id", tenantId)
          .or(`shift_date.eq.${bookingDate},date.eq.${bookingDate}`);
        if (rosterError) {
          console.error("[manage-booking] roster verification failed", rosterError);
          return json({ error: "Unable to verify the driver roster. Please contact Admin for assistance." }, 500);
        }

        const workingRows = (rosterRows || []).filter((r: Record<string, any>) =>
          r.driver_id && !["off", "day off", "leave", "inactive"].includes(String(r.status || "").toLowerCase())
        );
        const rosteredDriverIds = [...new Set(workingRows.map((r: Record<string, any>) => String(r.driver_id).trim()).filter(Boolean))];
        if (rosteredDriverIds.length === 0) {
          return json({ error: "Booking cannot be accepted because the driver roster for this date has not been set. Please contact Admin for assistance and submit your booking again after the roster is available." }, 409);
        }

        const { data: driverRows, error: driverError } = await supabase
          .from("fleet_users")
          .select("id,name,role,status")
          .eq("tenant_id", tenantId)
          .eq("role", "driver")
          .ilike("status", "active")
          .in("id", rosteredDriverIds);
        if (driverError) {
          console.error("[manage-booking] active driver lookup failed", driverError);
          return json({ error: "Unable to verify the active driver roster." }, 500);
        }

        const { data: existingBookings, error: existingError } = await supabase
          .from("bookings")
          .select("id,status,date_time,finish_date_time,start_date,start_time,end_date,end_time,driver_id,vehicle_id")
          .eq("tenant_id", tenantId);
        if (existingError) return json({ error: "Unable to verify the driver and vehicle schedule." }, 500);

        const toMinutes = (value: unknown, fallback: string) => {
          const raw = String(value || fallback).slice(0, 5);
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) return Number(fallback.slice(0, 2)) * 60 + Number(fallback.slice(3, 5));
          const [hours, minutes] = raw.split(":").map(Number);
          return hours * 60 + minutes;
        };
        const dayOffset = (date: string) => {
          const [year, month, day] = date.split("-").map(Number);
          const target = Date.UTC(year, month - 1, day);
          const baseParts = bookingDate.split("-").map(Number);
          return Math.round((target - Date.UTC(baseParts[0], baseParts[1] - 1, baseParts[2])) / 86400000);
        };
        const startMinute = toMinutes(dbRow.start_time, "09:00");
        const endMinute = dayOffset(String(dbRow.end_date || bookingDate)) * 1440 + toMinutes(dbRow.end_time, "17:00");
        const activeBookings = (existingBookings || []).filter((existing: Record<string, any>) =>
          !["Cancelled", "Completed", "Conflict"].includes(String(existing.status || ""))
          && existing.id !== bookingId
        );

        const candidates = (driverRows || []).flatMap((driver: Record<string, any>) => {
          const shifts = workingRows.filter((r: Record<string, any>) => String(r.driver_id) === String(driver.id));
          const viableShifts = shifts.map((shift: Record<string, any>) => {
            const shiftStart = toMinutes(shift.start_time || shift.mula, "09:00");
            let shiftEnd = toMinutes(shift.end_time || shift.tamat, "17:00");
            if (shiftEnd <= shiftStart) shiftEnd += 1440;
            const overtimeMinutes = Math.max(0, shiftStart - startMinute) + Math.max(0, endMinute - shiftEnd);
            const hasConflict = activeBookings.some((existing: Record<string, any>) => {
              if (String(existing.driver_id || "") !== String(driver.id)) return false;
              const existingStart = bookingStart(existing);
              const existingEnd = bookingEnd(existing);
              return Boolean(existingStart && existingEnd && proposedStart < existingEnd && existingStart < proposedEnd);
            });
            const dayBookingCount = activeBookings.filter((existing: Record<string, any>) => {
              if (String(existing.driver_id || "") !== String(driver.id)) return false;
              const existingStart = bookingStart(existing);
              if (!existingStart) return false;
              const localDate = new Date(existingStart.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
              return localDate === bookingDate;
            }).length;
            return { shift, overtimeMinutes, hasConflict, dayBookingCount };
          }).filter((item: Record<string, any>) => !item.hasConflict);
          if (!viableShifts.length) return [];
          viableShifts.sort((a: Record<string, any>, b: Record<string, any>) =>
            a.overtimeMinutes - b.overtimeMinutes || a.dayBookingCount - b.dayBookingCount
          );
          return [{ driver, ...viableShifts[0] }];
        });

        if (candidates.length === 0) {
          return json({ error: "All active drivers rostered for this date have conflicting bookings during the requested time. Please contact Admin for assistance." }, 409);
        }

        candidates.sort((a: Record<string, any>, b: Record<string, any>) =>
          a.overtimeMinutes - b.overtimeMinutes ||
          a.dayBookingCount - b.dayBookingCount ||
          String(a.driver.name || "").localeCompare(String(b.driver.name || ""))
        );
        // Keep the currently deployed public form's selected driver when it is still
        // valid. The production frontend is not yet updated to consume server reassignment,
        // so never silently save a different driver than the one it will display.
        const requestedCandidate = proposedDriverId
          ? candidates.find((candidate: Record<string, any>) => String(candidate.driver.id) === proposedDriverId)
          : null;
        if (proposedDriverId && !requestedCandidate) {
          return json({ error: "The selected driver is no longer available for this time. Please refresh the booking form and try again." }, 409);
        }
        const chosen = requestedCandidate || candidates[0];
        proposedDriverId = String(chosen.driver.id);
        dbRow.driver_id = proposedDriverId;
        dbRow.status = "Confirmed";
        const departmentLabel = dbRow.department ? ` (${dbRow.department})` : "";
        dbRow.calendar_event_title = `(${chosen.driver.name}) ${requesterName}${departmentLabel} → ${destination}`;
        dbRow.is_pre_working_hour = startMinute < toMinutes(chosen.shift.start_time || chosen.shift.mula, "09:00");
        if (chosen.overtimeMinutes > 0) {
          dbRow.warning_notes = `Overtime assignment: approximately ${chosen.overtimeMinutes} minutes outside the rostered shift.`;
          dbRow.admin_notes = `CONFIRMED (OVERTIME): Server-assigned to ${chosen.driver.name} by minimum overtime, then daily booking count.`;
        } else {
          dbRow.warning_notes = null;
          dbRow.admin_notes = `CONFIRMED: Server-assigned to ${chosen.driver.name} by minimum overtime, then daily booking count.`;
        }
      }
      if (dbRow.service_type === "Self-Drive" && !proposedVehicleId) {
        return json({ error: "Please select an eligible self-drive vehicle." }, 400);
      }
      if (proposedVehicleId) {
        const { data: vehicleRow, error: vehicleError } = await supabase
          .from("vehicles")
          .select("id,vehicle_status,status,allow_self_drive,specifications")
          .eq("id", proposedVehicleId).eq("tenant_id", tenantId).maybeSingle();
        if (vehicleError) return json({ error: "Unable to verify the selected vehicle." }, 500);
        if (!vehicleRow) return json({ error: "The selected vehicle is not available in this organization." }, 409);

        const vehicleStatus = String(vehicleRow.vehicle_status || vehicleRow.status || "active").toLowerCase();
        if (!["active", "available"].includes(vehicleStatus)) {
          return json({ error: "The selected vehicle is not currently available for booking." }, 409);
        }
        if (dbRow.service_type === "Self-Drive") {
          let metadata: Record<string, any> = {};
          if (typeof vehicleRow.specifications === "string" && vehicleRow.specifications.startsWith("{")) {
            try { metadata = JSON.parse(vehicleRow.specifications); } catch { metadata = {}; }
          }
          const selfDriveAllowed = vehicleRow.allow_self_drive === true ||
            (vehicleRow.allow_self_drive == null && metadata.allowSelfDrive === true);
          if (!selfDriveAllowed) return json({ error: "The selected vehicle is not enabled for self-drive." }, 409);
        }
      }

      const { data: existingBookings, error: existingError } = await supabase
        .from("bookings")
        .select("id,status,date_time,finish_date_time,start_date,start_time,end_date,end_time,driver_id,vehicle_id")
        .eq("tenant_id", tenantId);
      if (existingError) return json({ error: "Unable to verify the driver and vehicle schedule." }, 500);

      const overlap = (existingBookings || []).some((existing: Record<string, any>) => {
        if (["Cancelled", "Completed", "Conflict"].includes(String(existing.status || ""))) return false;
        if (existing.id === bookingId) return false;
        const existingStart = bookingStart(existing);
        const existingEnd = bookingEnd(existing);
        if (!existingStart || !existingEnd) return false;
        const timeOverlaps = proposedStart < existingEnd && existingStart < proposedEnd;
        if (!timeOverlaps) return false;
        const sameDriver = proposedDriverId && String(existing.driver_id || "") === proposedDriverId;
        const sameVehicle = proposedVehicleId && String(existing.vehicle_id || "") === proposedVehicleId;
        return Boolean(sameDriver || sameVehicle);
      });
      if (overlap) {
        return json({ error: "The selected driver or vehicle is no longer available for that time. Please refresh the booking form and try another slot." }, 409);
      }

      const token = randomToken();
      const tokenHash = await hashToken(token);
      const { data: atomicResult, error: atomicError } = await supabase.rpc(
        "create_public_booking_atomic",
        { p_booking: dbRow, p_token_hash: tokenHash }
      );
      if (atomicError) {
        console.error("[manage-booking] atomic booking transaction failed", atomicError);
        return json({ error: "Unable to securely save the booking. Please try again." }, 500);
      }
      if (!atomicResult?.ok) {
        return json({
          error: atomicResult?.error || "The booking could not be accepted. Please refresh and try again."
        }, Number(atomicResult?.status) || 409);
      }

      return json({ token, booking: toPublicBooking(atomicResult.booking) });
    }

    // There is deliberately no public "issue token for existing booking" action.
    const token = String(body?.token || "");
    const resolved = await getBookingForToken(token, tenantId);
    if ("error" in resolved) return json({ error: resolved.error }, resolved.status);

    const booking = resolved.booking as Record<string, any>;
    const tokenHash = resolved.tokenHash as string;
    const accessMode = resolved.accessMode as BookingAccessMode;

    if (action === "attach_calendar_event") {
      const calendarEventId = String(body?.calendarEventId || "").trim().slice(0, 255);
      if (!calendarEventId) return json({ error: "A valid calendar event ID is required." }, 400);
      const { data: updated, error } = await supabase
        .from("bookings")
        .update({ calendar_event_id: calendarEventId })
        .eq("id", booking.id)
        .eq("tenant_id", tenantId)
        .in("status", ["Pending", "Assigned", "Confirmed"])
        .select("id")
        .maybeSingle();
      if (error || !updated) {
        console.error("[manage-booking] secure calendar event attachment failed", error);
        return json({ error: "Unable to attach the calendar event to this booking." }, 409);
      }
      return json({ success: true });
    }

    if (action === "get") {
      return json({ booking: toPublicBooking(booking), canManage: accessMode === "full_access", accessMode });
    }

    // Enforce read-only access on the server for every mutation action.
    if (accessMode !== "full_access") {
      return json({ error: "This booking has started. The link is now read-only until the scheduled return time." }, 403);
    }

    if (booking.status === "Cancelled") {
      return json({ error: "This booking has already been cancelled." }, 409);
    }

    if (action === "update_times") {
      const pickupTime = String(body?.pickupTime || "").trim();
      const returnTime = String(body?.returnTime || "").trim();
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(pickupTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(returnTime)) {
        return json({ error: "Please enter valid pickup and return times." }, 400);
      }
      const { data: result, error } = await supabase.rpc("manage_booking_update_times", {
        p_tenant_id: tenantId,
        p_token_hash: tokenHash,
        p_pickup_time: pickupTime,
        p_return_time: returnTime,
      });
      if (error) {
        console.error("[manage-booking] time update RPC failed", error);
        return json({ error: "Unable to validate and save the new booking time. Please try again." }, 500);
      }
      if (!result?.ok) return json({ error: result?.error || "The requested time is unavailable." }, Number(result?.status) || 409);
      const updatedRow = result.booking as Record<string, any>;
      return json({ booking: toPublicBooking(updatedRow), canManage: true });
    }

    if (action === "update") {
      const incoming = body?.stops;
      if (!Array.isArray(incoming) || incoming.length < 1 || incoming.length > 5) {
        return json({ error: "A route must contain between 1 and 5 stops." }, 400);
      }

      const stops = incoming.map((stop: Record<string, any>, index: number) => ({
        id: typeof stop.id === "string" && stop.id ? stop.id.slice(0, 100) : crypto.randomUUID(),
        sequence: index + 1,
        name: String(stop.name || "").trim().slice(0, 160),
        address: String(stop.address || "").trim().slice(0, 1000),
        notes: String(stop.notes || "").trim().slice(0, 500) || undefined,
      }));

      if (stops.some((stop: { address: string }) => !stop.address)) {
        return json({ error: "Every stop must have a full address." }, 400);
      }

      const destination = stops.map((stop: { name: string; address: string }) => stop.name || stop.address).join(" → ");
      const nowLocal = malaysiaNowString();
      const { data: updated, error } = await supabase
        .from("bookings")
        .update({ stops, destination })
        .eq("id", booking.id)
        .eq("tenant_id", tenantId)
        .eq("status", booking.status)
        .gt("date_time", nowLocal)
        .select("*")
        .maybeSingle();

      if (error || !updated) return json({ error: "The booking may have started or changed. Refresh and try again." }, 409);

      await supabase.from("booking_manage_activity_logs").insert({
        booking_id: booking.id,
        tenant_id: tenantId,
        action: "updated_route",
        changes: { before: { destination: booking.destination, stops: booking.stops }, after: { destination, stops } },
      });

      return json({ booking: toPublicBooking(updated), canManage: true });
    }

    if (action === "cancel") {
      const reason = String(body?.reason || "").trim().slice(0, 500);
      if (!reason) return json({ error: "Please provide a cancellation reason." }, 400);

      const nowLocal = malaysiaNowString();
      const { data: updated, error } = await supabase
        .from("bookings")
        .update({ status: "Cancelled", cancellation_reason: reason })
        .eq("id", booking.id)
        .eq("tenant_id", tenantId)
        .eq("status", booking.status)
        .gt("date_time", nowLocal)
        .select("*")
        .maybeSingle();

      if (error || !updated) return json({ error: "The booking may have started or changed and could not be cancelled." }, 409);

      await supabase.from("booking_manage_activity_logs").insert({
        booking_id: booking.id,
        tenant_id: tenantId,
        action: "cancelled",
        reason,
        changes: { beforeStatus: booking.status, afterStatus: "Cancelled" },
      });

      return json({ booking: toPublicBooking(updated), cancelled: true });
    }

    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("[manage-booking] unexpected error", error);
    return json({ error: "Unexpected error while managing this booking." }, 500);
  }
});
