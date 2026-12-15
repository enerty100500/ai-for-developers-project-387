import "@typespec/http";
import "@typespec/openapi3";

using TypeSpec.Http;

@service(#{
  title: "Календарь звонков API",
})
@server("/", "Same origin")
namespace Calendar;

@route("/health")
@get
op health(): {
  status: "ok";
};

model EventType {
  @minLength(1)
  id: string;
  @minLength(1)
  title: string;
  description: string;
  @minValue(1)
  @maxValue(9007199254740991)
  durationMinutes: integer;
}

model Error<Code extends string> {
  code: Code;
  message: string;
  fieldErrors?: Record<string>;
}

@error
model TemporaryUnavailable {
  @statusCode statusCode: 503;
  @body body: Error<"TEMPORARY_UNAVAILABLE">;
}

@route("/event-types")
@get
op listEventTypes(): EventType[] | TemporaryUnavailable;

@route("/event-types")
@post
op createEventType(@body eventType: EventType): {
  @statusCode statusCode: 201;
  @body body: EventType;
} | InvalidInput | EventTypeIdTaken | TemporaryUnavailable;

@error
model InvalidInput {
  @statusCode statusCode: 400;
  @body body: Error<"INVALID_INPUT">;
}

@error
model EventTypeIdTaken {
  @statusCode statusCode: 409;
  @body body: Error<"EVENT_TYPE_ID_TAKEN">;
}

model AvailableSlot {
  startsAt: utcDateTime;
  endsAt: utcDateTime;
}

model EventTypeAvailability {
  dateFrom: plainDate;
  dateTo: plainDate;
  timeZone: "Europe/Moscow";
  slots: AvailableSlot[];
}

@error
model EventTypeNotFound {
  @statusCode statusCode: 404;
  @body body: Error<"EVENT_TYPE_NOT_FOUND">;
}

@route("/event-types/{eventTypeId}/slots")
@get
op listEventTypeSlots(@path eventTypeId: string):
  EventTypeAvailability | EventTypeNotFound | TemporaryUnavailable;

model BookingInput {
  @minLength(1)
  eventTypeId: string;

  @doc("Start time in UTC with a Z suffix.")
  startsAt: utcDateTime;

  @minLength(1)
  guestName: string;

  @format("email")
  guestEmail: string;

  comment?: string;
}

model Booking extends BookingInput {
  id: string;

  @doc("End time computed by the server, in UTC with a Z suffix.")
  endsAt: utcDateTime;
}

@error
model InvalidSlot {
  @statusCode statusCode: 422;
  @body body: Error<"INVALID_SLOT">;
}

@error
model SlotTaken {
  @statusCode statusCode: 409;
  @body body: Error<"SLOT_TAKEN">;
}

@error
model BookingNotFound {
  @statusCode statusCode: 404;
  @body body: Error<"BOOKING_NOT_FOUND">;
}

@error
model BookingNotCancellable {
  @statusCode statusCode: 409;
  @body body: Error<"BOOKING_NOT_CANCELLABLE">;
}

@doc("Bookings of all event types starting after the current server time, ordered by start time.")
@route("/bookings")
@get
op listBookings(): Booking[] | TemporaryUnavailable;

@route("/bookings")
@post
op createBooking(@body booking: BookingInput): {
  @statusCode statusCode: 201;
  @body body: Booking;
} | InvalidInput | EventTypeNotFound | InvalidSlot | SlotTaken | TemporaryUnavailable;

@route("/bookings/{bookingId}/cancel")
@post
op cancelBooking(@path bookingId: string):
  { @statusCode statusCode: 204; } | BookingNotFound | BookingNotCancellable | TemporaryUnavailable;
