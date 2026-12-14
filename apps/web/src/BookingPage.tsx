import { useEffect, useState, type FormEvent } from "react";
import {
  createBooking,
  listEventTypes,
  listEventTypeSlots,
  type AvailableSlot,
  type Booking,
  type EventType,
  type EventTypeAvailability,
} from "./api/generated/index.js";
import { CalendarMonth, type CalendarDateState } from "./CalendarMonth.js";
import { SiteHeader } from "./SiteHeader.js";

type Catalog =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; eventTypes: EventType[] };

type Calendar =
  | { eventType: EventType; status: "error" }
  | { eventType: EventType; status: "ready"; availability: EventTypeAvailability };

type Submission =
  | { status: "idle" | "saving" }
  | { status: "error" | "refreshing" | "refresh-error"; message: string }
  | { status: "confirmed"; booking: Booking };

const DAY = 24 * 60 * 60 * 1000;
const dateLabel = new Intl.DateTimeFormat("ru-RU", {
  weekday: "short",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

function formatCalendarDate(date: string) {
  return dateLabel.format(Date.parse(`${date}T00:00:00Z`));
}

function BookingCalendar({
  eventType,
  initialAvailability,
  onConfirmingChange,
}: {
  eventType: EventType;
  initialAvailability: EventTypeAvailability;
  onConfirmingChange: (confirming: boolean) => void;
}) {
  const [availability, setAvailability] = useState(initialAvailability);
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot>();
  const [showForm, setShowForm] = useState(false);
  const [submission, setSubmission] = useState<Submission>({ status: "idle" });
  const [displayMonth, setDisplayMonth] = useState(initialAvailability.dateFrom.slice(0, 7));
  const { dateFrom, dateTo, slots, timeZone } = availability;
  const moscowDate = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone });
  const timeLabel = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone });
  const dates = new Map<string, AvailableSlot[]>();
  const firstDay = Date.parse(`${dateFrom}T00:00:00Z`);
  const lastDay = Date.parse(`${dateTo}T00:00:00Z`);

  for (let day = firstDay; day <= lastDay; day += DAY) {
    dates.set(new Date(day).toISOString().slice(0, 10), []);
  }
  for (const slot of slots) {
    dates.get(moscowDate.format(Date.parse(slot.startsAt)))?.push(slot);
  }

  const calendarDateStates = new Map<string, CalendarDateState>();
  const firstDayOfMonth = Date.parse(`${displayMonth}-01T00:00:00Z`);
  const daysInMonth = new Date(Date.UTC(
    Number(displayMonth.slice(0, 4)),
    Number(displayMonth.slice(5, 7)),
    0,
  )).getUTCDate();
  for (let offset = 0; offset < daysInMonth; offset += 1) {
    const date = new Date(firstDayOfMonth + offset * DAY).toISOString().slice(0, 10);
    if (date < dateFrom || date > dateTo) {
      continue;
    }

    const availableCount = dates.get(date)?.length ?? 0;
    calendarDateStates.set(date, {
      disabled: availableCount === 0,
      description: availableCount === 0 ? "нет свободного времени" : "доступно",
      available: availableCount > 0,
    });
  }

  const slotsOnSelectedDate = dates.get(selectedDate) ?? [];
  const formatTime = ({ startsAt, endsAt }: AvailableSlot) =>
    `${timeLabel.format(Date.parse(startsAt))}–${timeLabel.format(Date.parse(endsAt))}`;
  const formatSelection = (slot: AvailableSlot) => {
    const date = formatCalendarDate(moscowDate.format(Date.parse(slot.startsAt)));
    return `${eventType.title} · ${date} · ${formatTime(slot)} МСК`;
  };
  const isPending = submission.status === "saving" || submission.status === "refreshing";

  async function refreshSlots(message: string) {
    setSelectedSlot(undefined);
    setSubmission({ status: "refreshing", message });
    try {
      const { data } = await listEventTypeSlots({
        path: { eventTypeId: eventType.id },
        throwOnError: true,
      });
      setAvailability(data);
      if (!data.slots.some((slot) => moscowDate.format(Date.parse(slot.startsAt)) === selectedDate)) {
        setSelectedDate("");
      }
      if (displayMonth < data.dateFrom.slice(0, 7) || displayMonth > data.dateTo.slice(0, 7)) {
        setDisplayMonth(data.dateFrom.slice(0, 7));
      }
      setSubmission({ status: "error", message });
    } catch {
      setSubmission({ status: "refresh-error", message });
    }
  }

  async function submitBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSlot || isPending) {
      return;
    }

    const fields = new FormData(event.currentTarget);
    const comment = String(fields.get("comment") ?? "");
    setSubmission({ status: "saving" });
    onConfirmingChange(true);

    try {
      const { data, error } = await createBooking({
        body: {
          eventTypeId: eventType.id,
          startsAt: selectedSlot.startsAt,
          guestName: String(fields.get("guestName") ?? ""),
          guestEmail: String(fields.get("guestEmail") ?? ""),
          comment: comment || undefined,
        },
      });
      if (data) {
        setSubmission({ status: "confirmed", booking: data });
      } else if (error?.code === "SLOT_TAKEN" || error?.code === "INVALID_SLOT") {
        await refreshSlots(error.message);
      } else {
        const fieldMessages = Object.values(error?.fieldErrors ?? {}).join(" ");
        setSubmission({
          status: "error",
          message: fieldMessages || error?.message || "Не удалось подтвердить запись. Попробуйте позже.",
        });
      }
    } catch {
      setSubmission({ status: "error", message: "Не удалось подтвердить запись. Попробуйте позже." });
    } finally {
      onConfirmingChange(false);
    }
  }

  if (submission.status === "confirmed") {
    return (
      <div role="status">
        <h3>Запись подтверждена</h3>
        <p>{formatSelection(submission.booking)}</p>
      </div>
    );
  }

  return (
    <>
      <p>Часовой пояс владельца: Москва (МСК, {timeZone}).</p>
      {submission.status === "refresh-error" ? (
        <>
          <p>Не удалось обновить свободное время.</p>
          <button className="button-secondary" type="button" onClick={() => void refreshSlots(submission.message)}>
            Обновить свободное время
          </button>
        </>
      ) : (
        <>
          <CalendarMonth
            ariaLabel="Календарь доступных дат"
            month={displayMonth}
            selectedDate={selectedDate}
            dateStates={calendarDateStates}
            canGoToPreviousMonth={displayMonth > dateFrom.slice(0, 7)}
            canGoToNextMonth={displayMonth < dateTo.slice(0, 7)}
            onSelectDate={(date) => {
              setSelectedDate(date);
              setSelectedSlot(undefined);
              setSubmission({ status: "idle" });
            }}
            onChangeMonth={(month) => {
              setDisplayMonth(month);
              setSelectedDate("");
              setSelectedSlot(undefined);
              setSubmission({ status: "idle" });
            }}
          />
          {slots.length === 0 && (
            <p className="empty-state">На ближайшие 14 дней свободного времени нет.</p>
          )}
          {slots.length > 0 && !selectedDate && (
            <p className="calendar-prompt">Выберите доступную дату, чтобы увидеть свободное время.</p>
          )}
        </>
      )}
      {submission.status !== "refresh-error" && slotsOnSelectedDate.length > 0 && (
        <fieldset className="booking-times" disabled={isPending}>
          <legend>Свободное время</legend>
          {slotsOnSelectedDate.map((slot) => (
            <label key={slot.startsAt}>
              <input
                type="radio"
                name="booking-slot"
                value={slot.startsAt}
                checked={selectedSlot?.startsAt === slot.startsAt}
                onChange={() => {
                  setSelectedSlot(slot);
                  setShowForm(true);
                  setSubmission({ status: "idle" });
                }}
              />
              {formatTime(slot)}
            </label>
          ))}
        </fieldset>
      )}
      {showForm && (
        <form aria-label="Подтверждение записи" onSubmit={(event) => void submitBooking(event)}>
          <fieldset className="booking-fields" disabled={isPending}>
            <label>
              Имя
              <input name="guestName" autoComplete="name" required />
            </label>
            <label>
              Email
              <input name="guestEmail" type="email" autoComplete="email" required />
            </label>
            <label>
              Комментарий (необязательно)
              <textarea name="comment" rows={3} />
            </label>
            <p role="status">
              {selectedSlot ? `Выбрано: ${formatSelection(selectedSlot)}` : "Выберите свободное время."}
            </p>
            <button type="submit" className="booking-link" disabled={!selectedSlot}>
              {submission.status === "saving" ? "Подтверждаем…" : "Подтвердить запись"}
            </button>
          </fieldset>
          {(submission.status === "error" ||
            submission.status === "refreshing" ||
            submission.status === "refresh-error") && <p role="alert">{submission.message}</p>}
        </form>
      )}
    </>
  );
}

export function BookingPage() {
  const [catalog, setCatalog] = useState<Catalog>({ status: "loading" });
  const [selectedType, setSelectedType] = useState<EventType>();
  const [calendar, setCalendar] = useState<Calendar>();
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    void listEventTypes({ signal: request.signal, throwOnError: true })
      .then(({ data }) => {
        if (!request.signal.aborted) {
          setCatalog({ status: "ready", eventTypes: data });
        }
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setCatalog({ status: "error" });
        }
      });

    return () => request.abort();
  }, []);

  useEffect(() => {
    if (!selectedType) {
      return;
    }

    const request = new AbortController();
    void listEventTypeSlots({
      path: { eventTypeId: selectedType.id },
      signal: request.signal,
      throwOnError: true,
    })
      .then(({ data }) => {
        if (!request.signal.aborted) {
          setCalendar({ eventType: selectedType, status: "ready", availability: data });
        }
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setCalendar({ eventType: selectedType, status: "error" });
        }
      });

    return () => request.abort();
  }, [selectedType]);

  const currentCalendar = calendar?.eventType === selectedType ? calendar : undefined;

  return (
    <div className="site-page">
      <SiteHeader showHomeLink />
      <main className="booking-page">
        <p className="eyebrow">Бронирование встречи</p>
        <h1>Запись на встречу</h1>
        <p className="page-lead">Выберите формат встречи и удобное свободное время.</p>
        {catalog.status === "loading" && <p role="status">Загружаем типы встреч…</p>}
        {catalog.status === "error" && (
          <p role="alert">Каталог пока недоступен. Попробуйте позже.</p>
        )}
        {catalog.status === "ready" && (
          catalog.eventTypes.length === 0 ? (
            <p className="empty-state">Пока нет доступных типов встреч.</p>
          ) : (
            <ul className="booking-type-list">
              {catalog.eventTypes.map((eventType) => (
                <li key={eventType.id}>
                  <h2>{eventType.title}</h2>
                  <p>{eventType.description}</p>
                  <p className="event-duration">Длительность: {eventType.durationMinutes} мин.</p>
                  <button
                    className="button-secondary"
                    type="button"
                    aria-label={`Выбрать тип встречи: ${eventType.title}`}
                    aria-pressed={selectedType === eventType}
                    disabled={confirming}
                    onClick={() => {
                      if (selectedType !== eventType) {
                        setSelectedType(eventType);
                        setCalendar(undefined);
                      }
                    }}
                  >
                    Выбрать тип встречи
                  </button>
                </li>
              ))}
            </ul>
          )
        )}
        {selectedType && (
          <section className="booking-calendar" aria-labelledby="booking-calendar-heading">
            <h2 id="booking-calendar-heading">Выбор времени: {selectedType.title}</h2>
            {!currentCalendar && <p role="status">Загружаем свободное время…</p>}
            {currentCalendar?.status === "error" && (
              <p role="alert">Свободное время пока недоступно. Попробуйте позже.</p>
            )}
            {currentCalendar?.status === "ready" && (
              <BookingCalendar
                key={selectedType.id}
                eventType={selectedType}
                initialAvailability={currentCalendar.availability}
                onConfirmingChange={setConfirming}
              />
            )}
          </section>
        )}
      </main>
    </div>
  );
}
