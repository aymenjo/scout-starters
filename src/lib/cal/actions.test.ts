import { describe, expect, it, vi } from "vitest";
import { applyCalAction } from "./actions";
import { CalApiError, type CalApi, type CalBooking } from "./api";

function fakeCal(lookup: CalBooking["status"] = "pending") {
  return {
    confirmBooking: vi.fn<CalApi["confirmBooking"]>(async () => ({ meetingUrl: "https://meet.example/x" })),
    declineBooking: vi.fn<CalApi["declineBooking"]>(async () => {}),
    cancelBooking: vi.fn<CalApi["cancelBooking"]>(async () => {}),
    getBooking: vi.fn<CalApi["getBooking"]>(async (uid) => ({ uid, status: lookup, startAt: null, meetingUrl: null })),
  };
}

const refused = () => new CalApiError("Cal.com 400 : booking already handled", 400);

describe("actions Cal.com", () => {
  it("succès : le statut visé, sans relecture", async () => {
    const cal = fakeCal();
    expect(await applyCalAction(cal, { type: "confirm", uid: "u" })).toEqual({
      status: "accepted",
      meetingUrl: "https://meet.example/x",
      fromLookup: false,
    });
    expect(await applyCalAction(cal, { type: "decline", uid: "u", reason: "r" })).toMatchObject({ status: "rejected" });
    expect(await applyCalAction(cal, { type: "cancel", uid: "u", reason: "r" })).toMatchObject({ status: "cancelled" });
    expect(cal.getBooking).not.toHaveBeenCalled();
  });

  it("déjà dans cet état : Cal.com refuse, la relecture fait foi", async () => {
    const cal = fakeCal("accepted");
    cal.confirmBooking.mockRejectedValue(refused());
    expect(await applyCalAction(cal, { type: "confirm", uid: "u" })).toEqual({
      status: "accepted",
      meetingUrl: null,
      fromLookup: true,
    });
  });

  it("le prospect a annulé entre-temps : la relecture le dit, l'action est considérée faite", async () => {
    const cal = fakeCal("cancelled");
    cal.declineBooking.mockRejectedValue(refused());
    expect(await applyCalAction(cal, { type: "decline", uid: "u", reason: "r" })).toMatchObject({
      status: "cancelled",
      fromLookup: true,
    });
  });

  it("refus de Cal.com alors que la réservation est toujours en attente : erreur définitive", async () => {
    const cal = fakeCal("pending");
    cal.confirmBooking.mockRejectedValue(refused());
    await expect(applyCalAction(cal, { type: "confirm", uid: "u" })).rejects.toBeInstanceOf(CalApiError);
  });

  it("annulation refusée sur une réservation en attente : repli sur un refus, même motif", async () => {
    const cal = fakeCal("pending");
    cal.cancelBooking.mockRejectedValue(refused());
    expect(await applyCalAction(cal, { type: "cancel", uid: "u", reason: "Remplacée" })).toMatchObject({
      status: "rejected",
      fromLookup: false,
    });
    expect(cal.declineBooking).toHaveBeenCalledWith("u", "Remplacée");
  });

  it("erreur passagère : remonte sans relecture", async () => {
    const cal = fakeCal("accepted");
    cal.confirmBooking.mockRejectedValue(new CalApiError("Cal.com 503", 503));
    await expect(applyCalAction(cal, { type: "confirm", uid: "u" })).rejects.toMatchObject({ status: 503 });
    expect(cal.getBooking).not.toHaveBeenCalled();
  });
});
