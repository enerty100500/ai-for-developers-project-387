export type CalendarDateState = {
  disabled: boolean;
  description: string;
  available?: boolean;
  count?: number;
};

type CalendarMonthProps = {
  ariaLabel: string;
  month: string;
  selectedDate: string;
  dateStates: ReadonlyMap<string, CalendarDateState>;
  canGoToPreviousMonth: boolean;
  canGoToNextMonth: boolean;
  onSelectDate: (date: string) => void;
  onChangeMonth: (month: string) => void;
};

const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const monthLabel = new Intl.DateTimeFormat("ru-RU", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dateLabel = new Intl.DateTimeFormat("ru-RU", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function getMonthDates(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const firstDay = new Date(Date.UTC(year, monthNumber - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const leadingDays = (firstDay.getUTCDay() + 6) % 7;
  const cellCount = Math.ceil((leadingDays + daysInMonth) / 7) * 7;

  return Array.from({ length: cellCount }, (_, index) => {
    const day = index - leadingDays + 1;
    if (day < 1 || day > daysInMonth) {
      return undefined;
    }

    return `${month}-${String(day).padStart(2, "0")}`;
  });
}

function changeMonth(month: string, difference: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  const changed = new Date(Date.UTC(year, monthNumber - 1 + difference, 1));
  return `${changed.getUTCFullYear()}-${String(changed.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function CalendarMonth({
  ariaLabel,
  month,
  selectedDate,
  dateStates,
  canGoToPreviousMonth,
  canGoToNextMonth,
  onSelectDate,
  onChangeMonth,
}: CalendarMonthProps) {
  const dates = getMonthDates(month);

  return (
    <div className="calendar-widget" role="group" aria-label={ariaLabel}>
      <div className="calendar-toolbar">
        <button
          className="calendar-nav"
          type="button"
          aria-label="Предыдущий месяц"
          disabled={!canGoToPreviousMonth}
          onClick={() => onChangeMonth(changeMonth(month, -1))}
        >
          ‹
        </button>
        <h3>{monthLabel.format(Date.parse(`${month}-01T00:00:00Z`))}</h3>
        <button
          className="calendar-nav"
          type="button"
          aria-label="Следующий месяц"
          disabled={!canGoToNextMonth}
          onClick={() => onChangeMonth(changeMonth(month, 1))}
        >
          ›
        </button>
      </div>
      <div className="calendar-weekdays" aria-hidden="true">
        {weekdays.map((weekday) => <span key={weekday}>{weekday}</span>)}
      </div>
      <div className="calendar-days">
        {dates.map((date, index) => {
          if (!date) {
            return <span className="calendar-day-placeholder" aria-hidden="true" key={`empty-${index}`} />;
          }

          const state = dateStates.get(date) ?? {
            disabled: true,
            description: "вне периода бронирования",
          };
          const isSelected = selectedDate === date;
          const className = [
            "calendar-date",
            state.disabled && "calendar-date--unavailable",
            state.available && "calendar-date--available",
            isSelected && "calendar-date--selected",
            state.count && "calendar-date--marked",
          ].filter(Boolean).join(" ");

          return (
            <button
              className={className}
              type="button"
              key={date}
              data-date={date}
              aria-label={`${dateLabel.format(Date.parse(`${date}T00:00:00Z`))} — ${state.description}`}
              aria-pressed={isSelected}
              disabled={state.disabled}
              onClick={() => onSelectDate(date)}
            >
              <span>{Number(date.slice(-2))}</span>
              {state.count ? <span className="calendar-date-count" aria-hidden="true">{state.count}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
