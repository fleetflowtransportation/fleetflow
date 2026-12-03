import React, { useState, useEffect, useMemo } from 'react';
import { storageService } from '../services/storage';
import { getSupabase } from '../services/supabaseClient';
import { googleCalendarService } from '../services/googleCalendar';
import { DEPARTMENTS, PICKUP_POINTS, MAX_BOOKING_STOPS, Tenant, Booking, PassengerCount } from '../types';
import { evaluateBookingAssignment, normalizeDate, normalizeTime, type AutoAssignResult } from '../services/bookingEngine';
import { isOtherPickup, getPickupLocationDisplay, createStopId, deriveDestination, normalizeStopsForSave, resolveDriver, resolveVehicle, getDriverDisplayName } from '../utils';
import { 
  ClockIcon, 
  PaperClipIcon, 
  CheckCircleIcon, 
  CalendarIcon, 
  UserCircleIcon, 
  TruckIcon, 
  XCircleIcon,
  LocationMarkerIcon,
  ArrowUpCircleIcon,
  UserGroupIcon,
  BuildingOfficeIcon,
  DocumentTextIcon,
  PlusIcon,
  TrashIcon
} from './icons/Icons';
import CalendarView from './CalendarView';

interface PublicBookingPageProps {
  tenantId: string;
  initialTab?: 'form' | 'calendar';
}

const OTHER_PICKUP = 'Other Location (Please Specify)';
const FREE_VEHICLE_CHOICE = 'Any / Free Choice';

const colorBadgeStyle: Record<string, string> = {
  blue: 'bg-blue-100 text-blue-800 border-blue-200',
  green: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  grey: 'bg-slate-100 text-slate-800 border-slate-200',
  purple: 'bg-purple-100 text-purple-800 border-purple-200',
  amber: 'bg-amber-100 text-amber-800 border-amber-200',
  teal: 'bg-teal-100 text-teal-800 border-teal-200',
};

const emptyFormData = {
  requesterName: '',
  requesterEmail: '',
  department: '',
  purpose: '',
  bookingDate: '',
  startTime: '',
  endTime: '',
  // destination removed — use stops state (multi-stop Phase 1)
  pickupPoint: '',
  address: '',
  staffCount: 1,
  parentsCount: 0,
  kidsCount: 0,
  teenagersCount: 0,
  serviceType: 'Perlu Driver' as 'Perlu Driver' | 'Self-Drive',
  vehiclePreference: FREE_VEHICLE_CHOICE,
  shouldWait: false,
  icNumber: '',
  remarks: '',
};

type StopFormRow = { id: string; name: string; address: string; notes: string };
const emptyStopRow = (): StopFormRow => ({ id: createStopId(), name: '', address: '', notes: '' });

export const PublicBookingPage: React.FC<PublicBookingPageProps> = ({ tenantId, initialTab = 'form' }) => {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [bookings, setBookings] = useState<any[]>([]);
  const [driverSchedules, setDriverSchedules] = useState<any[]>([]);
  
  const [activeTab, setActiveTab] = useState<'form' | 'calendar'>(initialTab);
  const [formData, setFormData] = useState(emptyFormData);
  const [stops, setStops] = useState<StopFormRow[]>([emptyStopRow()]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<AutoAssignResult | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showPolicyModal, setShowPolicyModal] = useState(false);

  const resolvedTenantId = (!tenantId || tenantId === 'yayasan-chow-kit-demo' || tenantId === 'yayasan-chow-kit') ? 'yck' : tenantId;

  // Public pages load only the allowlisted fields returned by the public Edge Function.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    storageService.setTenantId(resolvedTenantId);

    getSupabase().functions.invoke('public-booking-data', {
      body: { tenantId: resolvedTenantId },
    }).then(({ data, error }) => {
      if (cancelled) return;
      if (error || data?.error || !data?.tenant) {
        throw new Error(data?.error || error?.message || 'Unable to load public booking information.');
      }

      const tenantData = data.tenant;
      setTenant({
        id: tenantData.id,
        name: tenantData.name,
        companyName: tenantData.name,
        status: tenantData.status === 'inactive' ? 'inactive' : 'active',
        logoUrl: tenantData.logoUrl || '',
        phone: tenantData.phone || '',
        email: tenantData.email || '',
        address: tenantData.address || '',
        postcode: tenantData.postcode || '',
        city: tenantData.city || '',
        state: tenantData.state || '',
        website: tenantData.website || '',
        operatingHours: tenantData.operatingHours || '',
        googleAppsScriptUrl: tenantData.googleAppsScriptUrl || '',
        googleCalendarId: tenantData.googleCalendarId || '',
      });
      setVehicles(Array.isArray(data.vehicles) ? data.vehicles : []);
      setUsers(Array.isArray(data.users) ? data.users : []);
      setBookings([]);
      setDriverSchedules([]);
      setLoading(false);
    }).catch(err => {
      if (cancelled) return;
      console.error('[PublicBooking] Failed to load public booking data:', err);
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [resolvedTenantId]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const handleServiceTypeChange = (serviceType: 'Perlu Driver' | 'Self-Drive') => {
    setFormData(prev => ({ ...prev, serviceType, shouldWait: serviceType === 'Self-Drive' ? false : prev.shouldWait, vehiclePreference: serviceType === 'Perlu Driver' ? FREE_VEHICLE_CHOICE : '' }));
  };

  const selfDriveVehicles = vehicles.filter(v => v.allowSelfDrive === true && (!v.vehicleStatus || v.vehicleStatus === 'Active'));

  const handleStopChange = (id: string, field: 'name' | 'address' | 'notes', value: string) => {
    setStops(prev => prev.map(s => (s.id === id ? { ...s, [field]: value } : s)));
  };

  const addStop = () => {
    setStops(prev => (prev.length >= MAX_BOOKING_STOPS ? prev : [...prev, emptyStopRow()]));
  };

  const removeStop = (id: string) => {
    setStops(prev => (prev.length <= 1 ? prev : prev.filter(s => s.id !== id)));
  };

  const routePreview = (() => {
    const filled = stops.map(s => s.name.trim()).filter(Boolean);
    if (filled.length === 0) return '';
    if (filled.length === 1) return filled[0];
    return filled.join(' → ');
  })();

  const updatePassengerCount = (field: 'staffCount' | 'parentsCount' | 'kidsCount' | 'teenagersCount', delta: number) => {
    setFormData(prev => {
      const current = Number(prev[field]) || 0;
      const updated = Math.max(0, current + delta);
      return { ...prev, [field]: updated };
    });
  };

  const totalPassengers = useMemo(() => {
    return (Number(formData.staffCount) || 0) + (Number(formData.parentsCount) || 0) + (Number(formData.kidsCount) || 0) + (Number(formData.teenagersCount) || 0);
  }, [formData.staffCount, formData.parentsCount, formData.kidsCount, formData.teenagersCount]);

  // Check if start time falls into driver break hours
  const breakTimeWarning = useMemo(() => {
    if (!formData.bookingDate || !formData.startTime) return null;
    try {
      const dayOfWeek = new Date(`${formData.bookingDate}T00:00:00`).getDay();
      const isFriday = dayOfWeek === 5;
      const start = normalizeTime(formData.startTime);

      if (isFriday) {
        if (start >= '12:30' && start < '14:30') {
          return 'Friday prayer & lunch break (12:30 PM - 2:30 PM). Bookings during this period may clash with driver availability.';
        }
      } else {
        if (start >= '12:00' && start < '13:00') {
          return 'Official lunch break (12:00 PM - 1:00 PM). System will prioritize driver welfare or flag for review.';
        }
      }
    } catch {
      return null;
    }
    return null;
  }, [formData.bookingDate, formData.startTime]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const passengers: PassengerCount[] = [];
    if (Number(formData.staffCount) > 0) passengers.push({ category: 'Staff', count: Number(formData.staffCount) });
    if (Number(formData.parentsCount) > 0) passengers.push({ category: 'Parents', count: Number(formData.parentsCount) });
    if (Number(formData.kidsCount) > 0) passengers.push({ category: 'Kids', count: Number(formData.kidsCount) });
    if (Number(formData.teenagersCount) > 0) passengers.push({ category: 'Teenagers', count: Number(formData.teenagersCount) });
    
    if (passengers.length === 0) {
      alert('Please enter at least 1 passenger (Staff, Parents, Kids, or Teenagers).');
      return;
    }

    if (!formData.serviceType) {
      alert('Please select the required Service Type (Driver Assigned or Self-Drive).');
      return;
    }

    if (isOtherPickup(formData.pickupPoint) && !formData.address.trim()) {
      alert('Please specify the detailed pickup address.');
      return;
    }

    const hasIncompleteStop = stops.some(s => (s.name.trim() || s.address.trim()) && !(s.name.trim() && s.address.trim()));
    if (hasIncompleteStop) {
      alert('Please enter both a place name and full address for every destination stop.');
      setIsSubmitting(false);
      return;
    }
    const filledStops = stops.filter(s => s.name.trim() && s.address.trim());
    if (filledStops.length === 0) {
      alert('Please enter at least one destination place name and full address.');
      return;
    }

    if (formData.serviceType === 'Self-Drive' && !formData.vehiclePreference) {
      alert('Please select a self-drive vehicle.');
      return;
    }

    if (formData.serviceType === 'Self-Drive' && !formData.icNumber.trim()) {
      alert('Please enter IC / Driving License ID Number for self-drive authorization.');
      return;
    }

    setIsSubmitting(true);

    // Refresh only the selected date's approved availability data through the public Edge Function.
    let freshBookings: any[] = [];
    let freshSchedules: any[] = [];
    const freshUsers = users;
    const freshVehicles = vehicles;
    try {
      const { data, error } = await getSupabase().functions.invoke('public-booking-data', {
        body: { tenantId: resolvedTenantId, bookingDate: formData.bookingDate },
      });
      if (error || data?.error || !Array.isArray(data?.bookings) || !Array.isArray(data?.driverSchedules)) {
        throw new Error(data?.error || error?.message || 'Live booking data could not be verified.');
      }
      freshBookings = data.bookings.map((row: any) => ({
        id: row.id,
        status: row.status,
        dateTime: row.dateTime,
        finishDateTime: row.finishDateTime,
        requesterName: row.requesterName || '',
        driverId: row.driverId || null,
        vehicleId: row.vehicleId || null,
        serviceType: row.serviceType || 'Perlu Driver',
        calendarEventTitle: row.calendarEventTitle || '',
        calendarColor: row.calendarColor || '',
        tenantId: resolvedTenantId,
      }));
      freshSchedules = data.driverSchedules.map((row: any) => ({
        id: row.id,
        Date: row.Date,
        DriverId: row.DriverId,
        Mula: row.Mula,
        Tamat: row.Tamat,
        status: row.status || '',
        tenantId: resolvedTenantId,
      }));
      setBookings(freshBookings);
      setDriverSchedules(freshSchedules);
    } catch (e) {
      console.error('[PublicBookingPage] Live schedule verification failed; submission blocked:', e);
      setIsSubmitting(false);
      alert('Unable to verify the latest booking and driver roster for this date. Your booking was not submitted. Please refresh the page or contact Admin.');
      return;
    }

    // Fail closed: never let the booking engine silently use demo/sample drivers.
    if (formData.serviceType === 'Perlu Driver' && !freshUsers.some((u: any) =>
      ['driver', 'pemandu'].includes(String(u.role || '').toLowerCase()) &&
      String(u.status || 'active').toLowerCase() === 'active'
    )) {
      setIsSubmitting(false);
      alert('No active drivers could be verified for this organization. Your booking was not submitted. Please contact Admin.');
      return;
    }

    const normalizedStops = normalizeStopsForSave(stops);
    const destinationDerived = deriveDestination(normalizedStops);

    const baseInput = {
      requesterName: formData.requesterName.trim(),
      requesterEmail: formData.requesterEmail.trim(),
      department: formData.department,
      bookingDate: formData.bookingDate,
      startTime: formData.startTime,
      endTime: formData.endTime,
      purpose: formData.purpose.trim(),
      destination: destinationDerived,
      pickupPoint: formData.pickupPoint,
      address: isOtherPickup(formData.pickupPoint) ? formData.address.trim() : '',
      staffCount: Number(formData.staffCount) || 0,
      kidsCount: Number(formData.kidsCount) || 0,
      teenagersCount: Number(formData.teenagersCount) || 0,
      serviceType: formData.serviceType,
      vehiclePreference: formData.vehiclePreference,
      shouldWait: formData.serviceType === 'Self-Drive' ? false : formData.shouldWait,
      remarks: formData.remarks.trim(),
      icNumber: formData.icNumber.trim(),
    };

    // Evaluate auto assignment engine against real-time bookings
    const result = evaluateBookingAssignment({
      booking: baseInput,
      existingBookings: freshBookings,
      driverSchedules: freshSchedules,
      users: freshUsers,
      vehicles: freshVehicles,
      lastDriverAssignedId: null,
    });
    let confirmedResult = result;

    if (result.status === 'Conflict') {
      setSubmitResult(confirmedResult);
      setIsSubmitting(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    let calculatedEndTime = formData.endTime;
    if (!calculatedEndTime || calculatedEndTime <= formData.startTime) {
      const [h, m] = formData.startTime.split(':').map(Number);
      calculatedEndTime = `${String(Math.min(h + 2, 23)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    const dateTime = `${formData.bookingDate}T${formData.startTime}:00`;
    const finishDateTime = `${formData.bookingDate}T${calculatedEndTime}:00`;

    const resolvedDriver = resolveDriver(freshUsers, result.driverId, result.calendarEventTitle);
    const resolvedVehicle = resolveVehicle(freshVehicles, result.vehicleId, formData.vehiclePreference);
    const finalDriverId = resolvedDriver?.id || result.driverId;
    const finalVehicleId = resolvedVehicle?.id || result.vehicleId;

    const newBooking: Booking = {
      id: `booking-${Date.now()}`,
      createdAt: new Date().toISOString(),
      requesterName: formData.requesterName.trim(),
      requesterEmail: formData.requesterEmail.trim(),
      department: formData.department,
      purpose: formData.purpose.trim(),
      dateTime,
      finishDateTime,
      destination: destinationDerived,
      stops: normalizedStops,
      pickupPoint: formData.pickupPoint,
      address: isOtherPickup(formData.pickupPoint) ? formData.address.trim() : '',
      passengers,
      serviceType: formData.serviceType,
      vehiclePreference: formData.serviceType === 'Perlu Driver' ? formData.vehiclePreference : undefined,
      icNumber: formData.serviceType === 'Self-Drive' ? formData.icNumber.trim() : undefined,
      shouldWait: formData.shouldWait,
      remarks: formData.remarks.trim() ? formData.remarks.trim() : undefined,
      status: result.status,
      driverId: finalDriverId,
      vehicleId: finalVehicleId,
      calendarEventTitle: result.calendarEventTitle,
      calendarColor: result.calendarColor,
      calendarEventId: result.calendarEventId,
      adminNotes: result.adminNotes,
      conflictReason: result.conflictReason,
      isPreWorkingHour: result.isPreWorkingHour,
      warningNotes: result.warningNotes,
      tenantId: resolvedTenantId,
    };

    // Save the booking first so the secure management endpoint can verify it exists.
    try {
      const { data: linkData, error: linkError } = await getSupabase().functions.invoke('manage-booking', {
        body: { action: 'create', tenantId: resolvedTenantId, booking: newBooking },
      });

      if (linkError || !linkData?.token) {
        console.error('[PublicBooking] Could not save booking and issue management link:', linkError || linkData);
        throw new Error(linkData?.error || linkError?.message || 'Unable to save the booking and create its secure management link.');
      }

      // Use the server-confirmed assignment, never the browser's advisory driver choice.
      const serverBooking = linkData.booking;
      if (serverBooking) {
        newBooking.driverId = serverBooking.driverId || undefined;
        newBooking.vehicleId = serverBooking.vehicleId || undefined;
        newBooking.status = serverBooking.status || newBooking.status;
        newBooking.calendarEventTitle = serverBooking.calendarEventTitle || newBooking.calendarEventTitle;
        newBooking.calendarColor = serverBooking.calendarColor || newBooking.calendarColor;
        newBooking.adminNotes = serverBooking.adminNotes || newBooking.adminNotes;
        newBooking.warningNotes = serverBooking.warningNotes || newBooking.warningNotes;
        newBooking.isPreWorkingHour = serverBooking.isPreWorkingHour === true;
        confirmedResult = {
          ...result,
          status: serverBooking.status || result.status,
          driverId: serverBooking.driverId || null,
          vehicleId: serverBooking.vehicleId || null,
          calendarEventTitle: serverBooking.calendarEventTitle || result.calendarEventTitle,
          calendarColor: serverBooking.calendarColor || result.calendarColor,
        };
      }

      // Use the public custom domain, not a Vercel preview URL protected by Vercel SSO.
      const publicAppUrl = (import.meta.env.VITE_PUBLIC_APP_URL || 'https://armadaflow.vercel.app').replace(/\/$/, '');
      const manageBookingUrl = new URL(publicAppUrl);
      manageBookingUrl.search = '';
      manageBookingUrl.searchParams.set('action', 'manage-booking');
      manageBookingUrl.searchParams.set('tenant_id', resolvedTenantId);
      manageBookingUrl.searchParams.set('token', linkData.token);

      // Only create the calendar event and send confirmation email after the management link exists.
      if (tenant) {
        try {
          const calEventId = await googleCalendarService.createEvent(
            tenant,
            newBooking,
            freshVehicles,
            freshUsers,
            manageBookingUrl.toString()
          );
          if (calEventId) {
            newBooking.calendarEventId = calEventId;
            const { error: calendarLinkError, data: calendarLinkData } = await getSupabase().functions.invoke('manage-booking', {
              body: {
                action: 'attach_calendar_event',
                tenantId: resolvedTenantId,
                token: linkData.token,
                calendarEventId: calEventId,
              },
            });
            if (calendarLinkError || calendarLinkData?.error) {
              console.warn('[PublicBooking] Calendar event was created but its ID could not be attached securely:', calendarLinkError || calendarLinkData);
            }
          }
        } catch (err) {
          console.warn('[Google Calendar] Failed to create event:', err);
        }
      }

      setBookings(prev => [newBooking, ...prev]);
      setIsSuccess(true);
      setSubmitResult(result);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      alert('Error saving booking: ' + err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center p-6">
          <div className="animate-spin h-10 w-10 border-4 border-indigo-200 border-t-indigo-600 rounded-full mx-auto mb-4"></div>
          <h3 className="text-base font-bold text-slate-800">Loading Reservation Portal...</h3>
          <p className="text-xs text-slate-500 mt-1">Connecting to fleet database & schedule engine</p>
        </div>
      </div>
    );
  }

  if (!tenant) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="bg-white p-8 rounded-2xl shadow-xl text-center max-w-md border border-slate-200">
          <div className="p-3 bg-rose-50 text-rose-600 rounded-2xl inline-block mb-3">
            <XCircleIcon className="w-10 h-10" />
          </div>
          <h2 className="text-xl font-black text-slate-900 mb-2">Organization Not Found</h2>
          <p className="text-slate-600 text-xs sm:text-sm mb-6 leading-relaxed">
            This reservation link is invalid or the organization ID parameter (<code className="bg-slate-100 px-1 py-0.5 rounded font-mono text-indigo-600">{tenantId}</code>) is missing from the system.
          </p>
          <a 
            href="/" 
            className="inline-block px-5 py-2.5 bg-indigo-600 text-white font-bold rounded-xl text-xs hover:bg-indigo-700 transition shadow-xs"
          >
            Back to Armada Flow
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-100 via-slate-50 to-slate-100 flex flex-col items-center py-6 sm:py-10 px-3 sm:px-6">
      <div className={`w-full transition-all duration-300 ${activeTab === 'calendar' ? 'max-w-6xl' : 'max-w-3xl'}`}>
        
        {/* ========================================================================= */}
        {/* TOP BRANDING & TAB BAR                                                    */}
        {/* ========================================================================= */}
        <div className="bg-slate-900 rounded-3xl shadow-xl border border-slate-800 p-5 sm:p-7 text-white mb-6 relative overflow-hidden">
          <div className="absolute right-0 top-0 translate-x-8 -translate-y-8 opacity-5 pointer-events-none">
            <TruckIcon className="w-64 h-64 text-white" />
          </div>

          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-indigo-300 text-xs font-semibold tracking-wide uppercase">
                <BuildingOfficeIcon className="w-4 h-4 text-indigo-400" />
                <span>{tenant.companyName || tenant.name}</span>
                <span className="text-slate-500">•</span>
                <span className="text-slate-300">Transportation Portal</span>
              </div>
              
              <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                {activeTab === 'calendar' ? 'Live Fleet Schedule & Availability' : 'Official Vehicle Booking Request'}
              </h1>
              
              <p className="text-xs sm:text-sm text-slate-300 max-w-xl font-normal leading-relaxed">
                {activeTab === 'calendar'
                  ? `Real-time availability schedule for ${tenant.name}. Check confirmed trips and driver allocations.`
                  : `Submit your vehicle reservation request. Our smart schedule engine handles driver and fleet assignment automatically.`}
              </p>
            </div>

            {/* Interactive View Switcher Tabs */}
            <div className="flex items-center bg-slate-800/90 p-1.5 rounded-2xl border border-slate-700/80 shadow-inner self-start md:self-center shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('form');
                  setIsSuccess(false);
                }}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  activeTab === 'form'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <DocumentTextIcon className="w-4 h-4" />
                <span>Booking Form</span>
              </button>
              
              <button
                type="button"
                onClick={() => setActiveTab('calendar')}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  activeTab === 'calendar'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <CalendarIcon className="w-4 h-4" />
                <span>Live Calendar</span>
              </button>
            </div>
          </div>

          {/* Quick policy bar */}
          <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="flex items-center gap-2">
              <ClockIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Driver Rest Hours: 12:00 PM – 1:00 PM (Mon-Thu) • 12:30 PM – 2:30 PM (Fri)</span>
            </div>
            <button
              type="button"
              onClick={() => setShowPolicyModal(true)}
              className="text-indigo-300 hover:text-indigo-200 underline font-semibold cursor-pointer"
            >
              View Rest Policy Details
            </button>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* TAB 1: CALENDAR VIEW                                                      */}
        {/* ========================================================================= */}
        {activeTab === 'calendar' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Fleet Vehicle & Driver Schedule
                </h2>
                <p className="text-xs text-slate-500">
                  Showing all active bookings for {tenant.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsSuccess(false);
                  setActiveTab('form');
                }}
                className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs py-2.5 px-4 rounded-xl shadow-xs transition active:scale-95 cursor-pointer"
              >
                <span>+ Make a Reservation</span>
              </button>
            </div>

            <CalendarView
              isPublic={true}
              customBookings={bookings}
              customUsers={users}
              customVehicles={vehicles}
              onRequestBooking={() => {
                setIsSuccess(false);
                setActiveTab('form');
              }}
            />
          </div>
        ) : isSuccess && submitResult ? (
          /* ========================================================================= */
          /* SUCCESS CONFIRMATION RECEIPT SCREEN                                       */
          /* ========================================================================= */
          <div className="bg-white rounded-3xl shadow-xl border border-slate-200 overflow-hidden max-w-3xl mx-auto animate-fadeIn">
            {/* Header banner */}
            <div className={`p-6 sm:p-8 flex items-start gap-4 border-b ${
              submitResult.status === 'Confirmed' 
                ? 'bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border-emerald-100' 
                : 'bg-gradient-to-r from-rose-50 via-amber-50 to-rose-50 border-rose-100'
            }`}>
              <div className={`p-3 rounded-2xl shrink-0 ${
                submitResult.status === 'Confirmed' 
                  ? 'bg-emerald-600 text-white shadow-sm' 
                  : 'bg-rose-600 text-white shadow-sm'
              }`}>
                {submitResult.status === 'Confirmed' ? (
                  <CheckCircleIcon className="h-7 w-7 text-white" />
                ) : (
                  <XCircleIcon className="h-7 w-7 text-white" />
                )}
              </div>
              <div className="space-y-1">
                <span className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-extrabold uppercase tracking-wider ${
                  submitResult.status === 'Confirmed' 
                    ? 'bg-emerald-200/80 text-emerald-900' 
                    : 'bg-rose-200/80 text-rose-900'
                }`}>
                  {submitResult.status === 'Confirmed' ? '✓ Booking Confirmed & Scheduled' : '⚠️ Action Required / Conflict'}
                </span>
                <h2 className="text-xl sm:text-2xl font-black text-slate-900">
                  {submitResult.status === 'Confirmed' 
                    ? 'Reservation Successfully Confirmed!' 
                    : 'Booking Request Flagged'}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600">
                  {submitResult.status === 'Confirmed'
                    ? 'Your trip has been registered and synced with Google Calendar.'
                    : submitResult.conflictReason || 'Please review the schedule conflict details below.'}
                </p>
                {submitResult.status !== 'Confirmed' && submitResult.calendarEventTitle.includes('Roster Not Set') && (
                  <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <strong>Contact Admin for assistance.</strong> Please submit your booking again after the driver roster for this date has been published.
                  </div>
                )}
              </div>
            </div>

            {/* Body */}
            <div className="p-6 sm:p-8 space-y-6 text-xs sm:text-sm text-slate-700">
              {/* Event Title pill */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-1">
                <span className="text-[10px] font-extrabold uppercase text-slate-400 tracking-wider block">
                  Calendar Event Entry
                </span>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-sm font-bold text-slate-900 break-all">
                    {submitResult.calendarEventTitle}
                  </p>
                  {submitResult.calendarColor && (
                    <span className={`px-2.5 py-0.5 text-xs font-bold rounded-lg border ${colorBadgeStyle[submitResult.calendarColor] || 'bg-slate-100'}`}>
                      {submitResult.calendarColor.toUpperCase()}
                    </span>
                  )}
                </div>
              </div>

              {/* Assignment Grid */}
              {submitResult.status === 'Confirmed' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="p-4 bg-indigo-50/70 border border-indigo-100 rounded-2xl space-y-1">
                    <div className="flex items-center gap-1.5 text-indigo-900 font-bold text-xs">
                      <UserCircleIcon className="h-4 w-4 text-indigo-600" />
                      <span>Assigned Driver</span>
                    </div>
                    <p className="text-slate-900 font-extrabold text-base">
                      {submitResult.assignedDriverName || (formData.serviceType === 'Self-Drive' ? '🚗 Self-Drive' : 'Unassigned')}
                    </p>
                    <p className="text-[11px] text-indigo-700 font-medium">
                      {submitResult.assignedDriverName ? 'Auto-allocated by duty schedule' : 'Self-Drive (Staff Drive)'}
                    </p>
                  </div>

                  <div className="p-4 bg-teal-50/70 border border-teal-100 rounded-2xl space-y-1">
                    <div className="flex items-center gap-1.5 text-teal-900 font-bold text-xs">
                      <TruckIcon className="h-4 w-4 text-teal-600" />
                      <span>Allocated Vehicle</span>
                    </div>
                    <p className="text-slate-900 font-extrabold text-base">
                      {submitResult.assignedVehicleName || 'Any / Driver Selection'}
                    </p>
                    <p className="text-[11px] text-teal-700 font-medium">
                      {submitResult.assignedVehicleName ? 'Vehicle slot reserved' : 'Driver selects vehicle upon departure'}
                    </p>
                  </div>
                </div>
              )}

              {/* Pre-working warning */}
              {submitResult.isPreWorkingHour && (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl space-y-1">
                  <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                    <ClockIcon className="h-4 w-4 text-amber-600" />
                    <span>Advisory: Pre-Working Hour Departure</span>
                  </div>
                  <p className="text-xs text-amber-800 leading-relaxed font-medium">
                    This trip starts before standard working hours. Please confirm directly with driver ({submitResult.assignedDriverName}) and admin office prior to departure.
                  </p>
                </div>
              )}

              {/* Trip Summary Card */}
              <div className="p-4 sm:p-5 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <span className="text-[11px] font-extrabold uppercase text-slate-500 tracking-wider block">
                  Trip Summary Details
                </span>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-400 font-medium block">Requester PIC:</span>
                    <p className="font-bold text-slate-900">{formData.requesterName} {formData.department ? `(${formData.department})` : ''}</p>
                  </div>
                  <div>
                    <span className="text-slate-400 font-medium block">Date & Timing:</span>
                    <p className="font-bold text-slate-900">{formData.bookingDate} • {formData.startTime} {formData.endTime ? `– ${formData.endTime}` : ''}</p>
                  </div>
                  <div>
                    <span className="text-slate-400 font-medium block">Pickup Point:</span>
                    <p className="font-bold text-slate-900">{getPickupLocationDisplay(formData.pickupPoint, formData.address)}</p>
                  </div>
                  <div>
                    <span className="text-slate-400 font-medium block">Route:</span>
                    <p className="font-bold text-slate-900">{routePreview || '—'}</p>
                  </div>
                  <div>
                    <span className="text-slate-400 font-medium block">Passengers:</span>
                    <p className="font-bold text-slate-900">{totalPassengers} Pax ({[
                      formData.staffCount ? `${formData.staffCount} Staff` : '',
                      formData.kidsCount ? `${formData.kidsCount} Children` : '',
                      formData.teenagersCount ? `${formData.teenagersCount} Teens` : '',
                    ].filter(Boolean).join(', ')})</p>
                  </div>
                  <div>
                    {formData.serviceType === 'Perlu Driver' && <><span className="text-slate-400 font-medium block">Driver Standby:</span><p className="font-bold text-slate-900">{formData.shouldWait ? '⏳ Standby On-Site' : '🚗 Drop-Off Only'}</p></>}
                  </div>
                </div>

                {formData.remarks && (
                  <div className="pt-2 border-t border-slate-200">
                    <span className="text-slate-400 font-medium block text-[11px]">Special Instructions:</span>
                    <p className="text-slate-700 italic text-xs mt-0.5">{formData.remarks}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Footer Buttons */}
            <div className="p-5 sm:p-6 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500 font-medium">
                Confirmation email includes your private Manage Your Booking link.
              </p>
              
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsSuccess(false);
                    setActiveTab('calendar');
                  }}
                  className="px-4 py-2.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold rounded-xl text-xs shadow-2xs transition cursor-pointer flex items-center gap-1.5"
                >
                  <CalendarIcon className="w-4 h-4 text-indigo-600" />
                  <span>View Fleet Calendar</span>
                </button>
                
                <button
                  type="button"
                  onClick={() => {
                    setFormData(emptyFormData);
                    setStops([emptyStopRow()]);
                    setIsSuccess(false);
                    setSubmitResult(null);
                  }}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-xs transition text-xs cursor-pointer"
                >
                  + Make Another Booking
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* ========================================================================= */
          /* MAIN FORM VIEW (4 SECTIONED CARDS)                                       */
          /* ========================================================================= */
          <div className="space-y-6">
            
            {/* Conflict Alert Banner */}
            {submitResult && submitResult.status === 'Conflict' && (
              <div className="p-5 bg-rose-50 border border-rose-200 rounded-2xl text-rose-950 space-y-2 animate-fadeIn">
                <div className="flex items-center gap-2 text-rose-800 font-extrabold text-sm sm:text-base">
                  <XCircleIcon className="w-5 h-5 text-rose-600 shrink-0" />
                  <span>Schedule Conflict Detected</span>
                </div>
                <p className="text-xs sm:text-sm leading-relaxed text-rose-900 font-medium">
                  {submitResult.conflictReason || 'No drivers or vehicles are available during the requested time window.'}
                </p>
                <p className="text-xs font-bold text-rose-700 pt-1">
                  💡 Please adjust your date, start time, or choose Self-Drive option to avoid conflicts.
                </p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              
              {/* ------------------------------------------------------------- */}
              {/* CARD 1: REQUESTER PROFILE                                     */}
              {/* ------------------------------------------------------------- */}
              <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-5 sm:p-7 space-y-4">
                <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
                  <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl font-black text-xs">
                    01
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                      Requester Profile
                    </h2>
                    <p className="text-xs text-slate-500">
                      Enter your official contact details for schedule invites & updates
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Full Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      name="requesterName"
                      value={formData.requesterName}
                      onChange={handleChange}
                      required
                      placeholder="e.g. Nur Ain / Ahmad Farhan"
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Department <span className="text-rose-500">*</span>
                    </label>
                    <select
                      name="department"
                      value={formData.department}
                      onChange={handleChange}
                      required
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-semibold bg-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition text-slate-800"
                    >
                      <option value="" disabled>Select Department</option>
                      {DEPARTMENTS.map(dep => (
                        <option key={dep} value={dep}>{dep}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Official Email Address <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="email"
                    name="requesterEmail"
                    value={formData.requesterEmail}
                    onChange={handleChange}
                    required
                    placeholder="e.g. ain@yck.org.my"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-mono text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Google Calendar invitations and booking confirmation will be dispatched here.
                  </p>
                </div>
              </div>

              {/* ------------------------------------------------------------- */}
              {/* CARD 2: TRIP SCHEDULE & TIMING                                */}
              {/* ------------------------------------------------------------- */}
              <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-5 sm:p-7 space-y-4">
                <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
                  <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl font-black text-xs">
                    02
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                      Date & Schedule
                    </h2>
                    <p className="text-xs text-slate-500">
                      Define your departure date and estimated trip duration
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Date of Use <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      name="bookingDate"
                      value={formData.bookingDate}
                      onChange={handleChange}
                      required
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-semibold focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Start Time <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="time"
                      name="startTime"
                      value={formData.startTime}
                      onChange={handleChange}
                      required
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-semibold focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Estimated End Time
                    </label>
                    <input
                      type="time"
                      name="endTime"
                      value={formData.endTime}
                      onChange={handleChange}
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-semibold focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition"
                    />
                  </div>
                </div>

                {/* Realtime Break Time Warning Notice */}
                {breakTimeWarning && (
                  <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-2.5 text-amber-900 animate-fadeIn">
                    <ClockIcon className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                    <div className="text-xs space-y-0.5">
                      <span className="font-extrabold uppercase tracking-wide text-[10px] text-amber-800 block">
                        Driver Break Time Warning
                      </span>
                      <p className="font-medium leading-relaxed">{breakTimeWarning}</p>
                    </div>
                  </div>
                )}
              </div>

              {/* ------------------------------------------------------------- */}
              {/* CARD 3: ROUTE & LOCATIONS                                     */}
              {/* ------------------------------------------------------------- */}
              <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-5 sm:p-7 space-y-4">
                <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
                  <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl font-black text-xs">
                    03
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                      Destination & Route
                    </h2>
                    <p className="text-xs text-slate-500">
                      Specify pickup point and one or more stops (max 5)
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Trip Purpose <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="purpose"
                    value={formData.purpose}
                    onChange={handleChange}
                    required
                    placeholder="e.g. Community Outreach, Relief Delivery, Official Meeting"
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Pickup Point <span className="text-rose-500">*</span>
                    </label>
                    <select
                      name="pickupPoint"
                      value={formData.pickupPoint}
                      onChange={handleChange}
                      required
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-semibold bg-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition text-slate-800"
                    >
                      <option value="" disabled>Select Pickup Point</option>
                      {PICKUP_POINTS.map(p => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                  </div>

                  {isOtherPickup(formData.pickupPoint) ? (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Specific Pickup Address <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        name="address"
                        value={formData.address}
                        onChange={handleChange}
                        required
                        placeholder="Enter full pickup address"
                        className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition"
                      />
                    </div>
                  ) : (
                    <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80 flex items-center gap-2 text-slate-600 text-xs font-medium">
                      <ArrowUpCircleIcon className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{formData.pickupPoint ? `Pickup: ${formData.pickupPoint}` : 'Select a pickup point on the left'}</span>
                    </div>
                  )}
                </div>

                {/* Multi-stop Route (Phase 1) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 gap-2">
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Route / Stops <span className="text-rose-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={addStop}
                      disabled={stops.length >= MAX_BOOKING_STOPS}
                      className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <PlusIcon className="w-3.5 h-3.5" />
                      Add Stop
                      <span className="text-slate-400 font-medium">({stops.length}/{MAX_BOOKING_STOPS})</span>
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {stops.map((stop, index) => (
                      <div
                        key={stop.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2"
                      >
                        <div className="flex items-start gap-2">
                          <span className="mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-black text-white">
                            {index + 1}
                          </span>
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <input
                              type="text"
                              value={stop.name}
                              onChange={(e) => handleStopChange(stop.id, 'name', e.target.value)}
                              required={index === 0}
                              placeholder={`Stop ${index + 1} — place / venue name`}
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs sm:text-sm font-medium focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition bg-white"
                            />
                            <input
                              type="text"
                              value={stop.address}
                              onChange={(e) => handleStopChange(stop.id, 'address', e.target.value)}
                              required={index === 0}
                              placeholder="Full address — street, area, postcode, city"
                              className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs sm:text-sm font-medium focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition bg-white"
                            />
                            <input
                              type="text"
                              value={stop.notes}
                              onChange={(e) => handleStopChange(stop.id, 'notes', e.target.value)}
                              placeholder="Notes (optional) — gate, contact person, etc."
                              className="w-full px-3 py-1.5 border border-slate-100 rounded-lg text-xs text-slate-600 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition bg-white"
                            />
                          </div>
                          {stops.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeStop(stop.id)}
                              className="mt-2 p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                              aria-label={`Remove stop ${index + 1}`}
                            >
                              <TrashIcon className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                  {routePreview ? (
                    <p className="mt-2 text-xs text-slate-500">
                      <span className="font-bold text-slate-600">Preview:</span> {routePreview}
                    </p>
                  ) : null}
                </div>
              </div>

              {/* ------------------------------------------------------------- */}
              {/* CARD 4: SERVICE TYPE, CAPACITY & PASSENGERS                   */}
              {/* ------------------------------------------------------------- */}
              <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-5 sm:p-7 space-y-5">
                <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
                  <div className="p-2 bg-indigo-50 text-indigo-600 rounded-xl font-black text-xs">
                    04
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                      Service Type & Passengers
                    </h2>
                    <p className="text-xs text-slate-500">
                      Choose driver allocation mode and passenger numbers
                    </p>
                  </div>
                </div>

                {/* Interactive Service Type Cards */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                    Service Option <span className="text-rose-500">*</span>
                  </label>
                  
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Option 1: Driver Assigned */}
                    <button
                      type="button"
                      onClick={() => handleServiceTypeChange('Perlu Driver')}
                      className={`p-4 rounded-2xl border text-left transition cursor-pointer flex items-start gap-3.5 ${
                        formData.serviceType === 'Perlu Driver'
                          ? 'bg-indigo-50/80 border-indigo-500 ring-2 ring-indigo-500/20 shadow-xs'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className={`p-2.5 rounded-xl shrink-0 ${
                        formData.serviceType === 'Perlu Driver' 
                          ? 'bg-indigo-600 text-white' 
                          : 'bg-slate-100 text-slate-600'
                      }`}>
                        <UserCircleIcon className="w-5 h-5" />
                      </div>
                      <div>
                        <span className="font-extrabold text-xs sm:text-sm text-slate-900 block">
                          Driver Assigned
                        </span>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                          Official fleet driver will be allocated based on the duty roster.
                        </p>
                      </div>
                    </button>

                    {/* Option 2: Self Drive */}
                    <button
                      type="button"
                      onClick={() => handleServiceTypeChange('Self-Drive')}
                      className={`p-4 rounded-2xl border text-left transition cursor-pointer flex items-start gap-3.5 ${
                        formData.serviceType === 'Self-Drive'
                          ? 'bg-teal-50/80 border-teal-500 ring-2 ring-teal-500/20 shadow-xs'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className={`p-2.5 rounded-xl shrink-0 ${
                        formData.serviceType === 'Self-Drive' 
                          ? 'bg-teal-600 text-white' 
                          : 'bg-slate-100 text-slate-600'
                      }`}>
                        <TruckIcon className="w-5 h-5" />
                      </div>
                      <div>
                        <span className="font-extrabold text-xs sm:text-sm text-slate-900 block">
                          Self-Drive (Staff Drive)
                        </span>
                        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                          Staff drives the fleet vehicle directly.
                        </p>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Sub-option depending on Service Type */}
                {formData.serviceType === 'Perlu Driver' ? (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                      Vehicle Preference
                    </label>
                    <select
                      name="vehiclePreference"
                      value={formData.vehiclePreference}
                      onChange={handleChange}
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-semibold bg-white focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition text-slate-800"
                    >
                      <option value={FREE_VEHICLE_CHOICE}>
                        🚗 Any / Free Choice (Driver selects suitable vehicle upon departure)
                      </option>
                      <optgroup label="Dedicated Fleet">
                        {vehicles.map(v => (
                          <option key={v.id} value={v.name}>
                            🚐 {v.name} ({v.plateNumber}) • {v.seatingCapacity || 10} Seater {v.vehicleType ? `- ${v.vehicleType}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>
                ) : (
                  <div className="space-y-3 animate-fadeIn">
                    <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 space-y-2">
                      <label className="block text-xs font-bold text-teal-950 uppercase tracking-wider">Self-Drive Vehicle <span className="text-rose-500">*</span></label>
                      <select name="vehiclePreference" value={formData.vehiclePreference} onChange={handleChange} required className="w-full rounded-xl border border-teal-200 bg-white px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 focus:ring-2 focus:ring-teal-500 outline-none">
                        <option value="">Select a self-drive vehicle</option>
                        {selfDriveVehicles.map(v => <option key={v.id} value={v.name}>{v.name} ({v.plateNumber}) · {v.seatingCapacity || 10} Seater</option>)}
                      </select>
                      {selfDriveVehicles.length === 0 && <p className="text-xs font-medium text-rose-700">No self-drive vehicles are currently enabled. Please contact the administrator.</p>}
                    </div>
                    <div className="p-4 bg-teal-50/70 border border-teal-200 rounded-2xl space-y-2">
                    <label className="block text-xs font-bold text-teal-950 uppercase tracking-wider">
                      Staff Driver IC / ID Number <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="text"
                      name="icNumber"
                      value={formData.icNumber}
                      onChange={handleChange}
                      required
                      placeholder="e.g. 920815-10-5432"
                      className="w-full px-3.5 py-2.5 border border-teal-200 rounded-xl text-xs sm:text-sm font-mono bg-white text-slate-900 focus:ring-2 focus:ring-teal-500 outline-none"
                    />
                    <p className="text-[11px] text-teal-800 font-medium">
                      ⚠️ Required for driving license verification and vehicle key handover.
                    </p>
                    </div>
                  </div>
                )}

                {/* Passenger Steppers */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Passenger Breakdown
                    </label>
                    <span className="text-xs font-extrabold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200">
                      Total: {totalPassengers} Pax
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {/* Staff Stepper */}
                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
                      <span className="text-xs font-extrabold text-slate-700 block">Staff</span>
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('staffCount', -1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min="0"
                          name="staffCount"
                          value={formData.staffCount}
                          onChange={handleChange}
                          className="w-14 text-center font-bold text-sm bg-white border border-slate-300 rounded-lg py-1 text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('staffCount', 1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Parents Stepper */}
                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
                      <span className="text-xs font-extrabold text-slate-700 block">Parents</span>
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('parentsCount', -1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min="0"
                          name="parentsCount"
                          value={formData.parentsCount}
                          onChange={handleChange}
                          className="w-14 text-center font-bold text-sm bg-white border border-slate-300 rounded-lg py-1 text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('parentsCount', 1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Kids Stepper */}
                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
                      <span className="text-xs font-extrabold text-slate-700 block">Kids</span>
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('kidsCount', -1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min="0"
                          name="kidsCount"
                          value={formData.kidsCount}
                          onChange={handleChange}
                          className="w-14 text-center font-bold text-sm bg-white border border-slate-300 rounded-lg py-1 text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('kidsCount', 1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Teens Stepper */}
                    <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-2">
                      <span className="text-xs font-extrabold text-slate-700 block">Teenagers</span>
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('teenagersCount', -1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          min="0"
                          name="teenagersCount"
                          value={formData.teenagersCount}
                          onChange={handleChange}
                          className="w-14 text-center font-bold text-sm bg-white border border-slate-300 rounded-lg py-1 text-slate-900"
                        />
                        <button
                          type="button"
                          onClick={() => updatePassengerCount('teenagersCount', 1)}
                          className="w-8 h-8 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 font-bold flex items-center justify-center cursor-pointer active:scale-95 transition"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Driver Standby is only relevant when a registered driver is assigned */}
                {formData.serviceType === 'Perlu Driver' && <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl">
                  <label className="flex items-start gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      name="shouldWait"
                      checked={formData.shouldWait}
                      onChange={(e) => setFormData(prev => ({ ...prev, shouldWait: e.target.checked }))}
                      className="h-5 w-5 rounded text-amber-600 border-slate-300 focus:ring-amber-500 mt-0.5 cursor-pointer"
                    />
                    <div>
                      <span className="text-xs sm:text-sm font-extrabold text-amber-950 block">
                        ⏳ Driver Standby On-Site
                      </span>
                      <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                        Check if the driver needs to wait on-site for the return trip. Otherwise, driver will only drop off passengers (Drop-off only).
                      </p>
                    </div>
                  </label>
                </div>}

                {/* Additional Notes / Remarks */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Special Instructions / Notes (Optional)
                  </label>
                  <textarea
                    name="remarks"
                    value={formData.remarks}
                    onChange={handleChange}
                    rows={2}
                    placeholder="e.g. Carrying program equipment, wheelchair passenger, etc."
                    className="w-full px-3.5 py-2.5 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none transition resize-y"
                  ></textarea>
                </div>
              </div>

              {/* ------------------------------------------------------------- */}
              {/* SUBMIT BUTTON                                                 */}
              {/* ------------------------------------------------------------- */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white font-black py-4 px-6 rounded-2xl shadow-lg hover:shadow-xl transition-all duration-200 disabled:bg-slate-400 flex items-center justify-center gap-2 cursor-pointer active:scale-98 text-sm sm:text-base"
                >
                  {isSubmitting ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                      <span>Processing & Auto-Assigning Schedule...</span>
                    </>
                  ) : (
                    <>
                      <span>Submit Vehicle Reservation Request</span>
                      <span className="text-indigo-400">→</span>
                    </>
                  )}
                </button>
              </div>

            </form>
          </div>
        )}

        {/* Footer */}
        <div className="text-center mt-8 text-xs text-slate-400 font-medium">
          Armada Flow Smart Fleet Platform • {tenant.companyName || tenant.name} &copy; 2026
        </div>
      </div>

      {/* Policy Modal */}
      {showPolicyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 text-slate-900 font-extrabold text-sm">
                <ClockIcon className="w-5 h-5 text-amber-500" />
                <span>Driver Rest & Welfare Policy</span>
              </div>
              <button
                type="button"
                onClick={() => setShowPolicyModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
              <p>
                To ensure driver road safety and welfare, the following break times are observed:
              </p>
              
              <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200 font-medium space-y-1.5 text-amber-950">
                <p>• <b>Monday – Thursday:</b> 12:00 PM – 1:00 PM (Lunch Break)</p>
                <p>• <b>Friday:</b> 12:30 PM – 2:30 PM (Friday Prayer & Rest)</p>
              </div>

              <p className="text-slate-500 text-[11px]">
                Bookings starting during these slots may require special manual admin clearance. Please schedule departures outside rest periods whenever possible.
              </p>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setShowPolicyModal(false)}
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
