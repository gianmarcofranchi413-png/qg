import { getEvents, overlaps, CalError } from './calendar.js';
import { googleConnected, googleEvents } from './google.js';
import { getSettings } from './planner.js';
import { addDays, dayRange, localParts } from './time.js';

// Da dove arrivano gli eventi: 'google' (OAuth, anche scrittura) · 'ical' (sola lettura) · null
export function calendarSource(userId) {
  if (googleConnected(userId)) return 'google';
  return getSettings(userId).icalUrl ? 'ical' : null;
}

// Occorrenze che toccano [from, to) in ms, dalla fonte configurata. Lancia CalError se non si leggono.
export async function userEvents(userId, from, to) {
  const source = calendarSource(userId);
  if (source === 'google') return googleEvents(userId, from, to);
  if (source === 'ical') return getEvents(getSettings(userId).icalUrl, from, to);
  return [];
}

const fmtLocal = (ms, allDay) => (allDay ? localParts(ms).date : `${localParts(ms).date}T${localParts(ms).time}`);

// Eventi di n giorni a partire da fromDate, raggruppati per giorno locale.
// → { configured, source, canEdit, error?, days: [{ date, events: [{ title, location, allDay, time, endTime, ... }] }] }
// Gli eventi modificabili (solo Google) portano anche id, start e end nel formato dei moduli ('YYYY-MM-DD[THH:MM]').
export async function agendaDays(userId, fromDate, n) {
  const source = calendarSource(userId);
  if (!source) return { configured: false, source: null, canEdit: false, days: [] };
  const canEdit = source === 'google';

  let events;
  try {
    events = await userEvents(userId, dayRange(fromDate)[0], dayRange(addDays(fromDate, n - 1))[1]);
  } catch (e) {
    return {
      configured: true, source, canEdit: false, needsReconnect: !!e.needsReconnect,
      error: e instanceof CalError ? e.message : 'Calendario non raggiungibile', days: [],
    };
  }

  const days = Array.from({ length: n }, (_, i) => {
    const date = addDays(fromDate, i);
    const [s, e] = dayRange(date);
    return {
      date,
      events: events
        .filter((ev) => overlaps(ev.start, ev.end, s, e))
        .map((ev) => ({
          title: ev.title,
          location: ev.location,
          allDay: ev.allDay,
          time: !ev.allDay && ev.start >= s ? localParts(ev.start).time : null,
          endTime: !ev.allDay && ev.end > ev.start && ev.end <= e ? localParts(ev.end).time : null,
          ...(canEdit && ev.id ? {
            id: ev.id, editable: ev.editable, recurring: ev.recurring,
            start: fmtLocal(ev.start, ev.allDay),
            end: fmtLocal(ev.allDay ? ev.end - 1 : ev.end, ev.allDay), // tutto il giorno: ultimo giorno incluso
          } : {}),
        })),
    };
  });
  return { configured: true, source, canEdit, days };
}
