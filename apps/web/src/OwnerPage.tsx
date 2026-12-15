import { useEffect, useRef, useState, type FormEvent } from "react";
import { cancelBooking, createEventType, listBookings, listEventTypes, type Booking } from "./api/generated/index.js";
import { CalendarMonth, type CalendarDateState } from "./CalendarMonth.js";
import { SiteHeader } from "./SiteHeader.js";

type Submission =
  | { status: "idle" | "saving" }
  | { status: "saved"; title: string }
  | { status: "error"; message: string };

type UpcomingBookings =
  | { status: "loading" | "error" }
  | { status: "ready"; bookings: (Booking & { eventTypeTitle: string })[] };

type CancellationNotice = { status: "success" | "error"; message: string };

const timeZone = "Europe/Moscow";
const moscowDateKey = new Intl.DateTimeFormat("sv-SE", { timeZone });
const moscowDate = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone,
});
const moscowTime = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone,
});
const selectedDateLabel = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function getMoscowDateKey(date: Date) {
  return moscowDateKey.format(date);
}

export function OwnerPage() {
  const [submission, setSubmission] = useState<Submission>({ status: "idle" });
  const [upcoming, setUpcoming] = useState<UpcomingBookings>({ status: "loading" });
  const [todayDate] = useState(() => getMoscowDateKey(new Date()));
  const [selectedDate, setSelectedDate] = useState(todayDate);
  const [displayMonth, setDisplayMonth] = useState(todayDate.slice(0, 7));
  const [selectedBooking, setSelectedBooking] = useState<(Booking & { eventTypeTitle: string })>();
  const [cancelling, setCancelling] = useState(false);
  const [cancellationNotice, setCancellationNotice] = useState<CancellationNotice>();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancellationTriggerRef = useRef<HTMLButtonElement>(null);
  const keepMeetingButtonRef = useRef<HTMLButtonElement>(null);
  const selectedDateHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const request = new AbortController();
    const options = { signal: request.signal, throwOnError: true } as const;

    async function loadBookings() {
      try {
        const { data: bookings } = await listBookings(options);
        const eventTypes = bookings.length > 0 ? (await listEventTypes(options)).data : [];
        const titles = new Map(eventTypes.map(({ id, title }) => [id, title]));
        if (!request.signal.aborted) {
          setUpcoming({
            status: "ready",
            bookings: bookings.map((booking) => ({
              ...booking,
              eventTypeTitle: titles.get(booking.eventTypeId) ?? booking.eventTypeId,
            })),
          });
        }
      } catch {
        if (!request.signal.aborted) {
          setUpcoming({ status: "error" });
        }
      }
    }

    void loadBookings();
    return () => request.abort();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (selectedBooking && dialog && !dialog.open) {
      dialog.showModal();
      keepMeetingButtonRef.current?.focus();
    } else if (!selectedBooking && dialog?.open) {
      dialog.close();
    }
  }, [selectedBooking]);

  useEffect(() => {
    const trigger = cancellationTriggerRef.current;
    if (trigger && !trigger.isConnected) {
      selectedDateHeadingRef.current?.focus();
      cancellationTriggerRef.current = null;
    }
  }, [upcoming]);

  async function refreshUpcomingBookings() {
    try {
      const { data: bookings } = await listBookings({ throwOnError: true });
      const eventTypes = bookings.length > 0
        ? (await listEventTypes({ throwOnError: true })).data
        : [];
      const titles = new Map(eventTypes.map(({ id, title }) => [id, title]));
      setUpcoming({
        status: "ready",
        bookings: bookings.map((booking) => ({
          ...booking,
          eventTypeTitle: titles.get(booking.eventTypeId) ?? booking.eventTypeId,
        })),
      });
    } catch {
      setUpcoming({ status: "error" });
    }
  }

  async function confirmCancellation() {
    if (!selectedBooking || cancelling) {
      return;
    }
    setCancelling(true);
    setCancellationNotice(undefined);

    try {
      const { error } = await cancelBooking({ path: { bookingId: selectedBooking.id } });
      if (!error) {
        setUpcoming((current) => current.status === "ready"
          ? {
              status: "ready",
              bookings: current.bookings.filter(({ id }) => id !== selectedBooking.id),
            }
          : current);
        setCancellationNotice({ status: "success", message: "Встреча отменена." });
        dialogRef.current?.close();
        return;
      }

      if (error.code === "BOOKING_NOT_FOUND" || error.code === "BOOKING_NOT_CANCELLABLE") {
        setCancellationNotice({
          status: "error",
          message: "Эту встречу уже нельзя отменить.",
        });
        dialogRef.current?.close();
        void refreshUpcomingBookings();
        return;
      }

      setCancellationNotice({
        status: "error",
        message: "Не удалось отменить встречу. Попробуйте позже.",
      });
    } catch {
      setCancellationNotice({
        status: "error",
        message: "Не удалось отменить встречу. Попробуйте позже.",
      });
    } finally {
      setCancelling(false);
    }
  }

  async function submitEventType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setSubmission({ status: "saving" });

    const { data, error } = await createEventType({
      body: {
        id: String(fields.get("id") ?? ""),
        title: String(fields.get("title") ?? ""),
        description: String(fields.get("description") ?? ""),
        durationMinutes: Number(fields.get("durationMinutes")),
      },
    });

    if (data) {
      form.reset();
      setSubmission({ status: "saved", title: data.title });
      return;
    }

    const fieldMessages = Object.values(error?.fieldErrors ?? {}).join(" ");
    setSubmission({
      status: "error",
      message: error?.code
        ? fieldMessages || error.message
        : "Не удалось сохранить тип встречи. Попробуйте позже.",
    });
  }

  const bookingDateCounts = new Map<string, number>();
  if (upcoming.status === "ready") {
    for (const booking of upcoming.bookings) {
      const date = getMoscowDateKey(new Date(booking.startsAt));
      bookingDateCounts.set(date, (bookingDateCounts.get(date) ?? 0) + 1);
    }
  }
  const selectedBookings = upcoming.status === "ready"
    ? upcoming.bookings.filter((booking) => getMoscowDateKey(new Date(booking.startsAt)) === selectedDate)
    : [];
  const lastBookingDate = upcoming.status === "ready" && upcoming.bookings.length > 0
    ? getMoscowDateKey(new Date(upcoming.bookings.at(-1)!.startsAt))
    : todayDate;
  const lastNavigableMonth = lastBookingDate.slice(0, 7) > todayDate.slice(0, 7)
    ? lastBookingDate.slice(0, 7)
    : todayDate.slice(0, 7);
  const calendarDateStates = new Map<string, CalendarDateState>();
  const firstDayOfMonth = Date.parse(`${displayMonth}-01T00:00:00Z`);
  const daysInMonth = new Date(Date.UTC(
    Number(displayMonth.slice(0, 4)),
    Number(displayMonth.slice(5, 7)),
    0,
  )).getUTCDate();
  for (let offset = 0; offset < daysInMonth; offset += 1) {
    const date = new Date(firstDayOfMonth + offset * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const count = bookingDateCounts.get(date) ?? 0;
    const disabled = date < todayDate;
    calendarDateStates.set(date, {
      disabled,
      description: disabled ? "дата уже прошла" : count > 0 ? `${count} встреч` : "встреч нет",
      count: count > 0 ? count : undefined,
    });
  }

  return (
    <div className="site-page">
      <SiteHeader showHomeLink />
      <main className="owner-page">
        <p className="eyebrow">Управление календарём</p>
        <h1>Календарь владельца</h1>
        <p className="page-lead">Предстоящие встречи и доступные гостям форматы.</p>
        <section aria-labelledby="upcoming-bookings-heading">
          <h2 id="upcoming-bookings-heading">Предстоящие записи</h2>
          {cancellationNotice && (!selectedBooking || cancellationNotice.status === "success") && (
            <p role={cancellationNotice.status === "success" ? "status" : "alert"}>
              {cancellationNotice.message}
            </p>
          )}
          {upcoming.status === "loading" && <p role="status">Загружаем записи…</p>}
          {upcoming.status === "error" && (
            <p role="alert">Предстоящие записи пока недоступны. Попробуйте позже.</p>
          )}
          {upcoming.status === "ready" && (
            <div className="owner-calendar-layout">
              <CalendarMonth
                ariaLabel="Календарь предстоящих встреч"
                month={displayMonth}
                selectedDate={selectedDate}
                dateStates={calendarDateStates}
                canGoToPreviousMonth={displayMonth > todayDate.slice(0, 7)}
                canGoToNextMonth={displayMonth < lastNavigableMonth}
                onSelectDate={setSelectedDate}
                onChangeMonth={(month) => {
                  setDisplayMonth(month);
                  const firstDate = `${month}-01`;
                  setSelectedDate(firstDate < todayDate ? todayDate : firstDate);
                }}
              />
              <div className="owner-day-bookings" aria-live="polite">
                <h3 ref={selectedDateHeadingRef} tabIndex={-1}>
                  {selectedDateLabel.format(Date.parse(`${selectedDate}T00:00:00Z`))}
                </h3>
                {selectedBookings.length === 0 ? (
                  <p className="empty-state">На эту дату встреч нет.</p>
                ) : (
                  <ul className="owner-booking-list">
                    {selectedBookings.map((booking) => {
                      const start = new Date(booking.startsAt);
                      const end = new Date(booking.endsAt);
                      return (
                        <li key={booking.id}>
                          <h4>{booking.eventTypeTitle}</h4>
                          <p>{moscowDate.format(start)}, {moscowTime.format(start)}–{moscowTime.format(end)} МСК</p>
                          <p>{booking.guestName} · {booking.guestEmail}</p>
                          {booking.comment && <p>{booking.comment}</p>}
                          <button
                            type="button"
                            aria-label={`Отменить встречу ${booking.eventTypeTitle} с ${booking.guestName}, ${moscowDate.format(start)} ${moscowTime.format(start)} МСК`}
                            onClick={(event) => {
                              cancellationTriggerRef.current = event.currentTarget;
                              setCancellationNotice(undefined);
                              setSelectedBooking(booking);
                            }}
                          >
                            Отменить
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
        <section>
          <h2 id="create-event-type-heading">Создать тип встречи</h2>
          <form
            aria-labelledby="create-event-type-heading"
            onSubmit={(event) => void submitEventType(event)}
          >
            <fieldset className="event-type-fields" disabled={submission.status === "saving"}>
              <label>
                Идентификатор
                <input name="id" required />
              </label>
              <label>
                Название
                <input name="title" required />
              </label>
              <label>
                Описание
                <textarea name="description" rows={3} />
              </label>
              <label>
                Длительность (минуты)
                <input
                  name="durationMinutes"
                  type="number"
                  min={1}
                  max={Number.MAX_SAFE_INTEGER}
                  step={1}
                  required
                />
              </label>
              <button type="submit" className="booking-link">
                {submission.status === "saving" ? "Сохраняем…" : "Создать тип встречи"}
              </button>
            </fieldset>
            {submission.status === "error" && <p role="alert">{submission.message}</p>}
            {submission.status === "saved" && <p role="status">Тип встречи «{submission.title}» создан.</p>}
          </form>
          <p><a href="/booking">Посмотреть каталог встреч</a></p>
        </section>
        <dialog
          ref={dialogRef}
          aria-labelledby="cancel-booking-heading"
          aria-describedby="cancel-booking-details"
          onCancel={(event) => {
            if (cancelling) {
              event.preventDefault();
            }
          }}
          onClose={() => {
            setSelectedBooking(undefined);
            setCancelling(false);
            if (cancellationTriggerRef.current?.isConnected) {
              cancellationTriggerRef.current.focus();
            } else {
              selectedDateHeadingRef.current?.focus();
            }
          }}
        >
          {selectedBooking && (
            <>
              <h2 id="cancel-booking-heading">Отменить встречу?</h2>
              <div id="cancel-booking-details">
                <p>{selectedBooking.eventTypeTitle}</p>
                <p>
                  {moscowDate.format(new Date(selectedBooking.startsAt))},{" "}
                  {moscowTime.format(new Date(selectedBooking.startsAt))}–
                  {moscowTime.format(new Date(selectedBooking.endsAt))} МСК
                </p>
                <p>{selectedBooking.guestName}</p>
              </div>
              {cancellationNotice?.status === "error" && (
                <p role="alert">{cancellationNotice.message}</p>
              )}
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void confirmCancellation()}
              >
                {cancelling ? "Отменяем…" : "Да, отменить"}
              </button>
              <button
                type="button"
                ref={keepMeetingButtonRef}
                disabled={cancelling}
                onClick={() => dialogRef.current?.close()}
              >
                Нет, оставить
              </button>
            </>
          )}
        </dialog>
      </main>
    </div>
  );
}
