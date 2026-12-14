export type StoredBooking = {
  id: string;
  eventTypeId: string;
  startsAt: number;
  endsAt: number;
  guestName: string;
  guestEmail: string;
  comment: string | null;
};

export function serializeBooking({ startsAt, endsAt, comment, ...booking }: StoredBooking) {
  return {
    ...booking,
    startsAt: new Date(startsAt).toISOString(),
    endsAt: new Date(endsAt).toISOString(),
    comment: comment ?? undefined,
  };
}
