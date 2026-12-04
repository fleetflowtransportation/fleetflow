import React, { useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import {
  FuelIcon,
  GaugeIcon,
  TruckIcon,
  CheckCircleIcon,
  ClockIcon,
  UserGroupIcon,
  ExclamationIcon,
  RouteIcon,
  ChartBarIcon,
  WrenchScrewdriverIcon,
  CalendarIcon,
} from './icons/Icons';

type AlertItem = {
  id: string;
  severity: 'high' | 'medium';
  title: string;
  detail: string;
  href: string;
};

const AdminDashboard: React.FC = () => {
  const {
    bookings,
    users,
    vehicles,
    fuelLogs,
    odometerLogs,
    issueLogs,
    maintenanceIntervals,
    maintenanceLogs,
    driverSchedules,
    vehicleRenewals,
    activeTenant,
  } = useAppContext();

  const now = new Date();
  const todayKey = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  const monthKey = todayKey.slice(0, 7);
  const activeDrivers = users.filter(user => user.role === 'driver' && user.status === 'active');

  const dateKeyFromDateTime = (value?: string) => {
    if (!value) return '';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value.slice(0, 10);
    return [parsed.getFullYear(), String(parsed.getMonth() + 1).padStart(2, '0'), String(parsed.getDate()).padStart(2, '0')].join('-');
  };

  const dateOnlyKey = (value?: string) => value ? value.slice(0, 10) : '';
  const dateFromKey = (value: string) => {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
  };
  const daysUntil = (value?: string) => {
    if (!value) return null;
    const due = dateFromKey(dateOnlyKey(value));
    const today = dateFromKey(todayKey);
    return Math.round((due.getTime() - today.getTime()) / 86400000);
  };
  const formatDate = (value?: string) => {
    if (!value) return 'Date not set';
    const parsed = new Date(value.length === 10 ? value + 'T00:00:00' : value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const formatTime = (value?: string) => {
    if (!value) return '';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit' });
  };
  const money = (value: number) => `RM ${value.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const isOperationalBooking = (status: string) => ['Pending', 'Assigned', 'Confirmed'].includes(status);

  const todayBookings = useMemo(() => bookings
    .filter(booking => dateKeyFromDateTime(booking.dateTime) === todayKey && booking.status !== 'Cancelled' && booking.status !== 'Completed')
    .sort((a, b) => new Date(a.dateTime).getTime() - new Date(b.dateTime).getTime()), [bookings, todayKey]);

  const upcomingBookings = useMemo(() => bookings
    .filter(booking => dateKeyFromDateTime(booking.dateTime) >= todayKey && isOperationalBooking(booking.status))
    .sort((a, b) => new Date(a.dateTime).getTime() - new Date(b.dateTime).getTime()), [bookings, todayKey]);

  const onDutyDriverIds = new Set(driverSchedules
    .filter(shift => dateOnlyKey(shift.Date) === todayKey)
    .map(shift => shift.DriverId)
    .filter(id => activeDrivers.some(driver => driver.id === id)));

  const currentlyUsedVehicleIds = new Set(bookings.filter(booking => {
    if (!booking.vehicleId || !isOperationalBooking(booking.status)) return false;
    const start = new Date(booking.dateTime);
    const end = booking.finishDateTime ? new Date(booking.finishDateTime) : new Date(start.getTime() + 2 * 60 * 60 * 1000);
    return !Number.isNaN(start.getTime()) && start <= now && end >= now;
  }).map(booking => booking.vehicleId));

  const availableVehicles = vehicles.filter(vehicle =>
    (!vehicle.vehicleStatus || vehicle.vehicleStatus === 'Active') &&
    !issueLogs.some(issue => issue.vehicleId === vehicle.id && issue.isVehicleOutOfService && issue.status !== 'Resolved') &&
    !currentlyUsedVehicleIds.has(vehicle.id)
  );

  const alerts = useMemo<AlertItem[]>(() => {
    const items: AlertItem[] = [];

    bookings.filter(booking => booking.status === 'Conflict').slice(0, 5).forEach(booking => {
      items.push({
        id: `conflict-${booking.id}`,
        severity: 'high',
        title: 'Booking conflict needs resolution',
        detail: `${formatDate(booking.dateTime)} · ${booking.requesterName} · ${booking.destination || booking.purpose}`,
        href: '/bookings',
      });
    });

    bookings.filter(booking => booking.status === 'Confirmed' && booking.serviceType === 'Perlu Driver' && !booking.driverId && dateKeyFromDateTime(booking.dateTime) >= todayKey).slice(0, 5).forEach(booking => {
      items.push({
        id: `driver-${booking.id}`,
        severity: 'high',
        title: 'Confirmed booking has no driver',
        detail: `${formatDate(booking.dateTime)} · ${formatTime(booking.dateTime)} · ${booking.requesterName}`,
        href: '/bookings',
      });
    });

    bookings.filter(booking => booking.status === 'Confirmed' && !booking.vehicleId && dateKeyFromDateTime(booking.dateTime) >= todayKey).slice(0, 5).forEach(booking => {
      items.push({
        id: `vehicle-${booking.id}`,
        severity: 'medium',
        title: 'Confirmed booking has no vehicle',
        detail: `${formatDate(booking.dateTime)} · ${formatTime(booking.dateTime)} · ${booking.destination || booking.purpose}`,
        href: '/bookings',
      });
    });

    bookings.filter(booking => booking.status === 'Confirmed' && booking.serviceType === 'Perlu Driver' && booking.driverId && dateKeyFromDateTime(booking.dateTime) >= todayKey).forEach(booking => {
      const bookingDay = dateKeyFromDateTime(booking.dateTime);
      const hasMatchingShift = driverSchedules.some(shift => dateOnlyKey(shift.Date) === bookingDay && shift.DriverId === booking.driverId);
      if (!hasMatchingShift) {
        items.push({
          id: `roster-${booking.id}`,
          severity: 'high',
          title: 'Assigned driver has no matching duty roster',
          detail: `${formatDate(booking.dateTime)} · ${booking.requesterName} · Check driver shift coverage`,
          href: '/schedule',
        });
      }
    });

    issueLogs.filter(issue => issue.status !== 'Resolved').slice(0, 5).forEach(issue => {
      const vehicle = vehicles.find(item => item.id === issue.vehicleId);
      items.push({
        id: `issue-${issue.id}`,
        severity: issue.isVehicleOutOfService || issue.priority === 'High' ? 'high' : 'medium',
        title: issue.isVehicleOutOfService ? `${vehicle?.name || 'Vehicle'} is out of service` : issue.issueTitle,
        detail: `${issue.priority} priority · ${issue.status} · ${vehicle?.plateNumber || 'Vehicle'}`,
        href: '/maintenance',
      });
    });

    maintenanceIntervals.forEach(interval => {
      const vehicle = vehicles.find(item => item.id === interval.vehicleId);
      const days = daysUntil(interval.nextDueDate);
      const dueByDate = days !== null && days <= 30;
      const dueByOdometer = !!interval.nextDueOdometer && !!vehicle?.currentOdometer &&
        interval.nextDueOdometer - vehicle.currentOdometer <= 500;
      if (dueByDate || dueByOdometer) {
        const overdue = (days !== null && days < 0) ||
          (!!interval.nextDueOdometer && !!vehicle?.currentOdometer && vehicle.currentOdometer >= interval.nextDueOdometer);
        items.push({
          id: `maintenance-${interval.id}`,
          severity: overdue ? 'high' : 'medium',
          title: `${interval.serviceName} · ${vehicle?.name || 'Vehicle'}${overdue ? ' (Overdue)' : ''}`,
          detail: [
            days !== null ? `Due ${formatDate(interval.nextDueDate)}` : '',
            interval.nextDueOdometer ? `Target ${interval.nextDueOdometer.toLocaleString()} km` : '',
            vehicle?.currentOdometer ? `Current ${vehicle.currentOdometer.toLocaleString()} km` : '',
          ].filter(Boolean).join(' · '),
          href: '/maintenance',
        });
      }
    });

    vehicles.forEach(vehicle => {
      const missing: string[] = [];
      if (!vehicle.roadTaxExpiry) missing.push('Road tax');
      if (!vehicle.insuranceExpiry) missing.push('Insurance');
      if (!vehicle.puspakomExpiry) missing.push('PUSPAKOM');
      if (!vehicle.permitExpiry) missing.push('Permit');
      if (missing.length) {
        items.push({
          id: `documents-${vehicle.id}`,
          severity: 'medium',
          title: `Missing vehicle document dates · ${vehicle.name}`,
          detail: `Please update: ${missing.join(', ')}`,
          href: '/vehicles',
        });
      }
      [
        { label: 'Road tax', date: vehicle.roadTaxExpiry },
        { label: 'Insurance', date: vehicle.insuranceExpiry },
        { label: 'PUSPAKOM', date: vehicle.puspakomExpiry },
        { label: 'Permit', date: vehicle.permitExpiry },
      ].forEach(document => {
        const days = daysUntil(document.date);
        if (days !== null && days <= 30 && days >= 0) {
          items.push({
            id: `expiry-${vehicle.id}-${document.label}`,
            severity: days <= 7 ? 'high' : 'medium',
            title: `${document.label} expiring · ${vehicle.name}`,
            detail: `Expires ${formatDate(document.date)} · ${days} day(s) remaining`,
            href: '/vehicles',
          });
        } else if (days !== null && days < 0) {
          items.push({
            id: `expired-${vehicle.id}-${document.label}`,
            severity: 'high',
            title: `${document.label} expired · ${vehicle.name}`,
            detail: `Expired ${formatDate(document.date)}`,
            href: '/vehicles',
          });
        }
      });
    });

    return items.sort((a, b) => (a.severity === b.severity ? a.title.localeCompare(b.title) : a.severity === 'high' ? -1 : 1)).slice(0, 10);
  }, [bookings, driverSchedules, issueLogs, maintenanceIntervals, vehicles, todayKey]);

  const latestParking = useMemo(() => vehicles.map(vehicle => {
    const log = odometerLogs
      .filter(item => item.vehicleId === vehicle.id && item.parkingLocation?.trim())
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
    return log ? { vehicle, location: log.parkingLocation!, date: log.date } : null;
  }).filter((item): item is { vehicle: typeof vehicles[number]; location: string; date: string } => !!item), [vehicles, odometerLogs]);

  const currentMonthFuel = fuelLogs.filter(log => dateOnlyKey(log.date).startsWith(monthKey));
  const currentMonthMaintenance = maintenanceLogs.filter(log => dateOnlyKey(log.serviceDate).startsWith(monthKey));
  const currentMonthFuelCost = currentMonthFuel.reduce((sum, log) => sum + (log.cost || 0), 0);
  const currentMonthMaintenanceCost = currentMonthMaintenance.reduce((sum, log) => sum + (log.totalCost || 0), 0);

  const activity = useMemo(() => [
    ...odometerLogs.map(log => ({
      id: `odo-${log.id}`,
      title: `${users.find(user => user.id === log.driverId)?.name || log.staffName || 'Staff'} · ${vehicles.find(vehicle => vehicle.id === log.vehicleId)?.name || 'Vehicle'}`,
      detail: `${log.fromLocation || 'Trip log'} → ${log.toLocation || '—'} · ${(log.distance || 0).toLocaleString()} km`,
      date: log.date,
      kind: 'Trip',
    })),
    ...fuelLogs.map(log => ({
      id: `fuel-${log.id}`,
      title: `${users.find(user => user.id === log.driverId)?.name || 'Driver'} · ${vehicles.find(vehicle => vehicle.id === log.vehicleId)?.name || 'Vehicle'}`,
      detail: `${log.liters.toLocaleString()} L · ${money(log.cost || 0)}`,
      date: log.date,
      kind: 'Fuel',
    })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 6), [odometerLogs, fuelLogs, users, vehicles]);

  const tenantName = activeTenant?.companyName || activeTenant?.name || 'Fleet Operations';
  const pendingCount = bookings.filter(booking => ['Pending', 'Conflict'].includes(booking.status)).length;
  const completedToday = bookings.filter(booking => booking.status === 'Completed' && dateKeyFromDateTime(booking.dateTime) === todayKey).length;

  const SectionHeading: React.FC<{ title: string; subtitle?: string; href?: string; linkLabel?: string }> = ({ title, subtitle, href, linkLabel = 'View all' }) => (
    <div className="flex items-start justify-between gap-3 mb-4">
      <div>
        <h3 className="text-sm sm:text-base font-extrabold text-slate-900">{title}</h3>
        {subtitle && <p className="text-xs text-slate-500 mt-1">{subtitle}</p>}
      </div>
      {href && <a href={href} className="text-xs font-bold text-indigo-700 hover:text-indigo-900 whitespace-nowrap">{linkLabel} <span aria-hidden="true">→</span></a>}
    </div>
  );

  return (
    <div className="w-full space-y-5 pb-8">
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-indigo-600">{tenantName} · Admin Overview</p>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 mt-1">Operations Control Centre</h2>
            <p className="text-sm text-slate-500 mt-1">{now.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · Your fleet at a glance</p>
          </div>
          <a href={`/?action=book&tenant_id=${encodeURIComponent(activeTenant?.id || 'yck')}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center justify-center gap-2 bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-sm px-4 py-3 rounded-xl shadow-sm">
            <span className="text-lg leading-none">+</span> New Booking
          </a>
        </div>
      </section>

      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {[
          { label: "Today's bookings", value: todayBookings.length, note: `${completedToday} completed today`, icon: <CalendarIcon className="h-5 w-5" />, color: 'indigo' },
          { label: 'Pending actions', value: alerts.length, note: pendingCount ? `${pendingCount} pending / conflict bookings` : 'No pending or conflict bookings', icon: <ExclamationIcon className="h-5 w-5" />, color: alerts.some(item => item.severity === 'high') ? 'rose' : 'emerald' },
          { label: 'Vehicles available now', value: availableVehicles.length, note: `${vehicles.length} vehicles in fleet`, icon: <TruckIcon className="h-5 w-5" />, color: 'blue' },
          { label: 'Drivers on duty', value: onDutyDriverIds.size, note: `${activeDrivers.length} active drivers registered`, icon: <UserGroupIcon className="h-5 w-5" />, color: 'violet' },
        ].map((metric, index) => (
          <div key={metric.label} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm min-w-0">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${metric.color === 'rose' ? 'bg-rose-50 text-rose-600' : metric.color === 'emerald' ? 'bg-emerald-50 text-emerald-600' : metric.color === 'blue' ? 'bg-blue-50 text-blue-600' : metric.color === 'violet' ? 'bg-violet-50 text-violet-600' : 'bg-indigo-50 text-indigo-600'}`}>{metric.icon}</div>
            <p className="text-[11px] sm:text-xs font-bold text-slate-500">{metric.label}</p>
            <p className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 mt-1 tabular-nums">{metric.value}</p>
            <p className="text-[10px] sm:text-[11px] text-slate-500 mt-1">{metric.note}</p>
          </div>
        ))}
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100">
          <SectionHeading title="Action required" subtitle="Items that need an administrator's attention, prioritised by urgency." href="/bookings" linkLabel="Open operations" />
        </div>
        <div className="p-3 sm:p-4">
          {alerts.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl bg-emerald-50 border border-emerald-100 p-4">
              <CheckCircleIcon className="h-6 w-6 text-emerald-600 shrink-0" />
              <div><p className="text-sm font-bold text-emerald-900">No urgent items detected</p><p className="text-xs text-emerald-700 mt-0.5">Keep an eye on new bookings, roster changes and vehicle records.</p></div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {alerts.map(alert => (
                <a key={alert.id} href={alert.href} className={`flex items-start gap-3 rounded-xl border p-3.5 transition hover:shadow-sm ${alert.severity === 'high' ? 'border-rose-200 bg-rose-50/70 hover:bg-rose-50' : 'border-amber-200 bg-amber-50/70 hover:bg-amber-50'}`}>
                  <ExclamationIcon className={`h-5 w-5 shrink-0 mt-0.5 ${alert.severity === 'high' ? 'text-rose-600' : 'text-amber-600'}`} />
                  <span className="min-w-0 flex-1"><span className="block text-xs font-extrabold text-slate-900">{alert.title}</span><span className="block text-[11px] text-slate-600 mt-1 leading-relaxed">{alert.detail}</span></span>
                  <span className="text-slate-400 text-sm">↗</span>
                </a>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        <section className="xl:col-span-3 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100">
            <SectionHeading title="Today's operations" subtitle="Upcoming trips and their current assignment status." href="/calendar" linkLabel="Open calendar" />
          </div>
          <div className="divide-y divide-slate-100">
            {todayBookings.length === 0 ? (
              <div className="p-8 text-center"><CalendarIcon className="h-8 w-8 text-slate-300 mx-auto mb-2" /><p className="text-sm font-bold text-slate-700">No outstanding trips today</p><p className="text-xs text-slate-500 mt-1">Completed bookings are kept out of this live operations list.</p></div>
            ) : todayBookings.map(booking => {
              const driver = users.find(user => user.id === booking.driverId);
              const vehicle = vehicles.find(item => item.id === booking.vehicleId);
              const statusClass = booking.status === 'Conflict' ? 'bg-rose-100 text-rose-700' : booking.status === 'Pending' ? 'bg-amber-100 text-amber-800' : 'bg-indigo-50 text-indigo-700';
              return (
                <a key={booking.id} href="/bookings" className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 p-4 hover:bg-slate-50 transition">
                  <div className="sm:w-20 shrink-0"><p className="text-sm font-extrabold text-slate-900">{formatTime(booking.dateTime)}</p><p className="text-[10px] text-slate-400">{booking.finishDateTime ? formatTime(booking.finishDateTime) : 'End time —'}</p></div>
                  <div className="min-w-0 flex-1"><p className="text-xs font-extrabold text-slate-900 truncate">{booking.destination || booking.purpose || 'Trip booking'}</p><p className="text-[11px] text-slate-500 mt-1 truncate">{booking.requesterName} · {booking.serviceType}</p></div>
                  <div className="sm:w-36"><p className="text-[11px] font-semibold text-slate-700 truncate">{driver?.name || (booking.serviceType === 'Self-Drive' ? 'Self-drive' : 'Driver not assigned')}</p><p className="text-[10px] text-slate-500 truncate">{vehicle?.name || 'Vehicle not assigned'}</p></div>
                  <span className={`self-start sm:self-center text-[10px] font-extrabold px-2.5 py-1 rounded-full ${statusClass}`}>{booking.status}</span>
                </a>
              );
            })}
          </div>
        </section>

        <section className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100"><SectionHeading title="Upcoming bookings" subtitle="Next 7 days of confirmed and pending demand." href="/bookings" /></div>
          <div className="p-4 space-y-3">
            {upcomingBookings.slice(0, 6).length === 0 ? <p className="text-xs text-slate-500 text-center py-8">No upcoming bookings.</p> : upcomingBookings.slice(0, 6).map(booking => (
              <a key={booking.id} href="/bookings" className="flex items-start gap-3 group">
                <div className="w-11 shrink-0 rounded-lg bg-indigo-50 text-indigo-700 text-center py-1.5"><p className="text-[9px] font-bold uppercase">{new Date(booking.dateTime).toLocaleDateString('en-MY', { month: 'short' })}</p><p className="text-sm font-extrabold">{new Date(booking.dateTime).getDate()}</p></div>
                <div className="min-w-0 flex-1"><p className="text-xs font-bold text-slate-800 truncate group-hover:text-indigo-700">{booking.destination || booking.purpose}</p><p className="text-[10px] text-slate-500 mt-0.5">{formatTime(booking.dateTime)} · {booking.requesterName}</p></div>
                <span className="text-[9px] font-bold text-slate-500">{booking.status}</span>
              </a>
            ))}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100"><SectionHeading title="Fleet availability" subtitle="Operational vehicles, excluding vehicles currently assigned or grounded." href="/vehicles" /></div>
          <div className="p-4 space-y-3">
            {vehicles.map(vehicle => {
              const grounded = issueLogs.some(issue => issue.vehicleId === vehicle.id && issue.isVehicleOutOfService && issue.status !== 'Resolved');
              const inUse = currentlyUsedVehicleIds.has(vehicle.id);
              const status = grounded ? 'Out of service' : vehicle.vehicleStatus === 'Under Maintenance' ? 'Maintenance' : vehicle.vehicleStatus === 'Inactive' || vehicle.vehicleStatus === 'Sold' ? vehicle.vehicleStatus : inUse ? 'In use' : 'Available';
              const statusClass = status === 'Available' ? 'bg-emerald-50 text-emerald-700' : status === 'Out of service' || status === 'Inactive' || status === 'Sold' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800';
              return <div key={vehicle.id} className="flex items-center justify-between gap-3 border-b border-slate-100 last:border-0 pb-3 last:pb-0"><div className="min-w-0"><p className="text-xs font-extrabold text-slate-900">{vehicle.name} <span className="font-medium text-slate-400">· {vehicle.plateNumber}</span></p><p className="text-[10px] text-slate-500 mt-0.5">{vehicle.currentOdometer ? `${vehicle.currentOdometer.toLocaleString()} km` : 'Odometer not recorded'}</p></div><span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full whitespace-nowrap ${statusClass}`}>{status}</span></div>;
            })}
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100"><SectionHeading title="Last known parking" subtitle="Most recent parking location reported in an odometer log." href="/reports" linkLabel="View logs" /></div>
          <div className="p-4 space-y-3">
            {latestParking.length === 0 ? <p className="text-xs text-slate-500 text-center py-8">No parking locations have been reported yet.</p> : latestParking.map(item => (
              <div key={item.vehicle.id} className="flex items-start gap-3 border-b border-slate-100 last:border-0 pb-3 last:pb-0">
                <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600"><TruckIcon className="h-4 w-4" /></div>
                <div className="min-w-0 flex-1"><p className="text-xs font-extrabold text-slate-900">{item.vehicle.name}</p><p className="text-xs font-semibold text-indigo-700 mt-0.5">{item.location}</p><p className="text-[10px] text-slate-400 mt-0.5">Updated {formatDate(item.date)}</p></div>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <section className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100"><SectionHeading title="Recent activity" subtitle="Latest trip and fuel records submitted by the team." href="/reports" /></div>
          <div className="divide-y divide-slate-100">
            {activity.length === 0 ? <p className="text-xs text-slate-500 text-center py-8">No recent activity recorded.</p> : activity.map(item => (
              <div key={item.id} className="flex items-center gap-3 p-3.5">
                <div className={`p-2 rounded-lg ${item.kind === 'Fuel' ? 'bg-amber-50 text-amber-600' : 'bg-indigo-50 text-indigo-600'}`}>{item.kind === 'Fuel' ? <FuelIcon className="h-4 w-4" /> : <RouteIcon className="h-4 w-4" />}</div>
                <div className="min-w-0 flex-1"><p className="text-xs font-bold text-slate-800 truncate">{item.title}</p><p className="text-[10px] text-slate-500 mt-0.5 truncate">{item.detail}</p></div>
                <span className="text-[10px] text-slate-400 whitespace-nowrap">{formatDate(item.date)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100"><SectionHeading title="This month's operating cost" subtitle={now.toLocaleDateString('en-MY', { month: 'long', year: 'numeric' })} href="/reports" linkLabel="View reports" /></div>
          <div className="p-4 space-y-4">
            <div className="flex items-center gap-3"><div className="p-2 rounded-xl bg-amber-50 text-amber-600"><FuelIcon className="h-5 w-5" /></div><div className="min-w-0 flex-1"><p className="text-[11px] text-slate-500 font-semibold">Fuel</p><p className="text-lg font-extrabold text-slate-900">{money(currentMonthFuelCost)}</p><p className="text-[10px] text-slate-400">{currentMonthFuel.length} fuel entries</p></div></div>
            <div className="flex items-center gap-3"><div className="p-2 rounded-xl bg-indigo-50 text-indigo-600"><WrenchScrewdriverIcon className="h-5 w-5" /></div><div className="min-w-0 flex-1"><p className="text-[11px] text-slate-500 font-semibold">Maintenance</p><p className="text-lg font-extrabold text-slate-900">{money(currentMonthMaintenanceCost)}</p><p className="text-[10px] text-slate-400">{currentMonthMaintenance.length} service records</p></div></div>
            <div className="border-t border-slate-100 pt-3 flex items-center justify-between"><span className="text-xs font-bold text-slate-600">Total recorded</span><span className="text-base font-extrabold text-slate-900">{money(currentMonthFuelCost + currentMonthMaintenanceCost)}</span></div>
          </div>
        </section>
      </div>
    </div>
  );
};

export default AdminDashboard;
