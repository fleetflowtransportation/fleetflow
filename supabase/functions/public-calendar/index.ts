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

const isDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

const safeDestination = (row: Record<string, any>) => {
  // Only publish stop names. Stop addresses, notes and legacy free-text destination
  // fields are deliberately not returned to anonymous calendar clients.
  if (Array.isArray(row.stops)) {
    const names = row.stops
      .map((stop: Record<string, unknown>) => String(stop?.name || "").trim())
      .filter(Boolean)
      .slice(0, 5);
    if (names.length) return names.join(" → ").slice(0, 500);
  }
  return "Destination details available on request";
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const body = await request.json();
    const tenantId = String(body?.tenantId || "").trim();
    const startDate = body?.startDate;
    const endDate = body?.endDate;

    if (!tenantId || tenantId.length > 120) return json({ error: "A valid tenant is required." }, 400);
    if (!isDate(startDate) || !isDate(endDate) || startDate > endDate) {
      return json({ error: "A valid calendar date range is required." }, 400);
    }

    // The tenant identifier is a selector, not an authorization secret. This
    // endpoint intentionally exposes only the approved public calendar allowlist.
    const [bookingResult, vehicleResult] = await Promise.all([
      supabase
        .from("bookings")
        .select("id,status,date_time,finish_date_time,start_date,start_time,end_date,end_time,requester_name,driver_id,vehicle_id,service_type,calendar_color,stops")
        .eq("tenant_id", tenantId)
        .lte("start_date", endDate)
        .gte("end_date", startDate)
        .neq("status", "Cancelled")
        .order("date_time", { ascending: true }),
      supabase
        .from("vehicles")
        .select("id,name")
        .eq("tenant_id", tenantId),
    ]);

    if (bookingResult.error || vehicleResult.error) {
      console.error("[public-calendar] data lookup failed", {
        bookings: bookingResult.error?.message,
        vehicles: vehicleResult.error?.message,
      });
      return json({ error: "Unable to load the public calendar. Please try again." }, 503);
    }

    const driverIds = [...new Set((bookingResult.data || []).map((row: any) => row.driver_id).filter(Boolean).map(String))];
    const userResult = driverIds.length
      ? await supabase.from("fleet_users").select("id,name").eq("tenant_id", tenantId).in("id", driverIds)
      : { data: [], error: null };
    if (userResult.error) {
      console.error("[public-calendar] driver lookup failed", userResult.error.message);
      return json({ error: "Unable to load the public calendar. Please try again." }, 503);
    }

    const usersById = new Map((userResult.data || []).map((user: any) => [String(user.id), String(user.name || "")]));
    const vehiclesById = new Map((vehicleResult.data || []).map((vehicle: any) => [String(vehicle.id), String(vehicle.name || "")]));

    const bookings = (bookingResult.data || []).map((row: Record<string, any>) => ({
      id: row.id,
      status: row.status,
      dateTime: row.date_time || (row.start_date && row.start_time ? `${row.start_date}T${row.start_time}:00` : ""),
      finishDateTime: row.finish_date_time || (row.end_date && row.end_time ? `${row.end_date}T${row.end_time}:00` : undefined),
      requesterName: row.requester_name || "",
      driverId: row.driver_id || null,
      vehicleId: row.vehicle_id || null,
      destination: safeDestination(row),
      serviceType: row.service_type || "Perlu Driver",
      calendarColor: row.calendar_color || undefined,
    }));

    return json({
      bookings,
      users: (userResult.data || []).map((user: any) => ({ id: user.id, name: user.name || "", role: "driver" })),
      vehicles: (vehicleResult.data || []).map((vehicle: any) => ({ id: vehicle.id, name: vehicle.name || "" })),
    });
  } catch (error) {
    console.error("[public-calendar] unexpected error", error);
    return json({ error: "Unexpected error while loading the public calendar." }, 500);
  }
});
