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
const isDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};

const parseVehicle = (row: Record<string, any>) => {
  let metadata: Record<string, any> = {};
  if (typeof row.specifications === "string" && row.specifications.startsWith("{")) {
    try { metadata = JSON.parse(row.specifications); } catch { metadata = {}; }
  }
  return {
    id: row.id,
    name: row.name || metadata.name || "",
    vehicleType: row.vehicle_type || metadata.vehicleType || "Van",
    vehicleStatus: row.vehicle_status || metadata.vehicleStatus || "Active",
    allowSelfDrive: row.allow_self_drive === true || (row.allow_self_drive == null && metadata.allowSelfDrive === true),
  };
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const body = await request.json();
    const tenantId = String(body?.tenantId || "").trim();
    const requestedDate = body?.bookingDate;

    if (!tenantId || tenantId.length > 120) return json({ error: "A valid organization is required." }, 400);
    if (requestedDate !== undefined && !isDate(requestedDate)) {
      return json({ error: "A valid booking date is required." }, 400);
    }

    const [tenantResult, vehicleResult, driverResult] = await Promise.all([
      supabase.from("tenants")
        .select("id,name,company_name,status,logo_url,phone,email,address,postcode,city,state,website,operating_hours,google_apps_script_url,google_calendar_id,google_drive_id")
        .eq("id", tenantId).maybeSingle(),
      supabase.from("vehicles")
        .select("id,name,vehicle_type,vehicle_status,allow_self_drive,specifications")
        .eq("tenant_id", tenantId),
      supabase.from("fleet_users")
        .select("id,name,role,status")
        .eq("tenant_id", tenantId)
        .eq("role", "driver")
        .ilike("status", "active"),
    ]);

    if (tenantResult.error || vehicleResult.error || driverResult.error) {
      console.error("[public-booking-data] directory lookup failed", {
        tenant: tenantResult.error?.message,
        vehicles: vehicleResult.error?.message,
        drivers: driverResult.error?.message,
      });
      return json({ error: "Unable to load booking information. Please try again." }, 503);
    }
    if (!tenantResult.data || String(tenantResult.data.status || "").toLowerCase() !== "active") {
      return json({ error: "This organization is not available for booking." }, 404);
    }

    const tenant = tenantResult.data;
    const payload: Record<string, unknown> = {
      tenant: {
        id: tenant.id,
        name: tenant.company_name || tenant.name || tenant.id,
        status: tenant.status || "active",
        logoUrl: tenant.logo_url || "",
        phone: tenant.phone || "",
        email: tenant.email || "",
        address: tenant.address || "",
        postcode: tenant.postcode || "",
        city: tenant.city || "",
        state: tenant.state || "",
        website: tenant.website || "",
        operatingHours: tenant.operating_hours || "",
        googleAppsScriptUrl: tenant.google_apps_script_url || "",
        googleCalendarId: tenant.google_calendar_id || "",
        googleDriveId: tenant.google_drive_id || "",
      },
      vehicles: (vehicleResult.data || []).map(parseVehicle),
      users: (driverResult.data || []).map((driver: any) => ({
        id: driver.id, name: driver.name || "", phone: driver.phone || "", role: "driver", status: "active",
      })),
      bookings: [],
      driverSchedules: [],
    };

    if (requestedDate) {
      const start = `${requestedDate}T00:00:00`;
      const end = `${requestedDate}T23:59:59`;
      const [overlapBookingResult, legacyBookingResult, scheduleResult] = await Promise.all([
        supabase.from("bookings")
          .select("id,status,date_time,finish_date_time,start_date,start_time,end_date,end_time,requester_name,driver_id,vehicle_id,service_type,calendar_event_title,calendar_color")
          .eq("tenant_id", tenantId)
          .lte("start_date", requestedDate)
          .gte("end_date", requestedDate)
          .neq("status", "Cancelled")
          .order("date_time", { ascending: true }),
        supabase.from("bookings")
          .select("id,status,date_time,finish_date_time,start_date,start_time,end_date,end_time,requester_name,driver_id,vehicle_id,service_type,calendar_event_title,calendar_color")
          .eq("tenant_id", tenantId)
          .or("start_date.is.null,end_date.is.null")
          .gte("date_time", start)
          .lte("date_time", end)
          .neq("status", "Cancelled"),
        supabase.from("driver_schedules")
          .select("id,date,shift_date,driver_id,mula,tamat,start_time,end_time,status")
          .eq("tenant_id", tenantId)
          .or(`date.eq.${requestedDate},shift_date.eq.${requestedDate}`),
      ]);

      if (overlapBookingResult.error || legacyBookingResult.error || scheduleResult.error) {
        console.error("[public-booking-data] date lookup failed", {
          overlappingBookings: overlapBookingResult.error?.message,
          legacyBookings: legacyBookingResult.error?.message,
          schedules: scheduleResult.error?.message,
        });
        return json({ error: "Unable to check availability for this date. Please try again." }, 503);
      }

      const bookingRows = new Map<string, any>();
      for (const row of [...(overlapBookingResult.data || []), ...(legacyBookingResult.data || [])]) {
        bookingRows.set(String(row.id), row);
      }

      payload.bookings = [...bookingRows.values()]
        .sort((a: any, b: any) => String(a.date_time || "").localeCompare(String(b.date_time || "")))
        .map((row: any) => ({
        id: row.id,
        status: row.status,
        dateTime: row.date_time || (row.start_date && row.start_time ? `${row.start_date}T${row.start_time}:00` : ""),
        finishDateTime: row.finish_date_time || (row.end_date && row.end_time ? `${row.end_date}T${row.end_time}:00` : undefined),
        requesterName: row.requester_name || "",
        driverId: row.driver_id || null,
        vehicleId: row.vehicle_id || null,
        serviceType: row.service_type || "Perlu Driver",
        calendarEventTitle: row.calendar_event_title || "",
        calendarColor: row.calendar_color || "",
      }));
      payload.driverSchedules = (scheduleResult.data || []).map((row: any) => ({
        id: row.id,
        Date: row.date || row.shift_date,
        DriverId: row.driver_id,
        Mula: row.mula || row.start_time || "09:00",
        Tamat: row.tamat || row.end_time || "17:00",
        status: row.status || "",
        tenantId,
      }));
    }

    return json(payload);
  } catch (error) {
    console.error("[public-booking-data] unexpected error", error);
    return json({ error: "Unexpected error while loading booking information." }, 500);
  }
});
