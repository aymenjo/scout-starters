import { describe, expect, it } from "vitest";
import { declineReason, replacedCancelReason } from "@/config/decline-reasons";
import type { ReconcileBooking, ReconcileReview, ReconcileState } from "@/lib/db/repo";
import { nextActions, type Action } from "./next-actions";

const NOW = "2026-11-23T10:15:00.000Z";
const LATER = "2026-11-30T14:00:00.000Z";
const EARLIER = "2026-11-20T14:00:00.000Z";

function booking(patch: Partial<ReconcileBooking> = {}): ReconcileBooking {
  return {
    id: "b1",
    calUid: "uid-1",
    startAt: LATER,
    status: "pending",
    closedReason: null,
    closedSignaledAt: null,
    remindersStartedAt: null,
    createdAt: NOW,
    ...patch,
  };
}

function review(patch: Partial<ReconcileReview> = {}): ReconcileReview {
  return {
    id: "p1",
    bookingId: "b1",
    messageId: 42,
    resolution: null,
    timerStartedAt: NOW,
    messageSyncedAt: null,
    ...patch,
  };
}

function state(patch: {
  status?: ReconcileState["inquiry"]["status"];
  alternative?: ReconcileState["inquiry"]["alternative"];
  consentAt?: string | null;
  unsubscribedAt?: string | null;
  bookings?: ReconcileBooking[];
  reviews?: ReconcileReview[];
  refusalEmail?: ReconcileState["refusalEmail"];
  replacementStartAt?: string | null;
}): ReconcileState {
  return {
    now: NOW,
    inquiry: {
      id: "inq-1",
      prospectId: "pros-1",
      status: patch.status ?? "pending",
      alternative: patch.alternative ?? null,
      receivedAt: NOW,
      verdictSentAt: null,
      consentAt: patch.consentAt === undefined ? NOW : patch.consentAt,
    },
    prospect: { unsubscribedAt: patch.unsubscribedAt ?? null },
    bookings: patch.bookings ?? [booking()],
    reviews: patch.reviews ?? [],
    refusalEmail: patch.refusalEmail ?? null,
    replacementStartAt: patch.replacementStartAt ?? null,
  };
}

const types = (actions: Action[]) => actions.map((action) => action.type);
const closed = (reason: ReconcileBooking["closedReason"], status: ReconcileBooking["status"], signaled = true) =>
  booking({ closedReason: reason, status, closedSignaledAt: signaled ? NOW : null });

describe("nextActions", () => {
  const cases: Array<[string, ReconcileState, Action["type"][]]> = [
    ["en attente de tri : rien", state({}), []],

    // Qualifiée
    ["qualifiée, réservation en attente → confirmer", state({ status: "qualified" }), ["cal_confirm"]],
    ["qualifiée, rendez-vous passé → rien", state({ status: "qualified", bookings: [booking({ startAt: EARLIER })] }), []],
    [
      "qualifiée, confirmée → démarrer les rappels",
      state({ status: "qualified", bookings: [booking({ status: "accepted" })] }),
      ["start_reminders"],
    ],
    [
      "qualifiée, rappels déjà démarrés → rien",
      state({ status: "qualified", bookings: [booking({ status: "accepted", remindersStartedAt: NOW })] }),
      [],
    ],
    [
      "qualifiée, prospect désinscrit → pas de rappels",
      state({ status: "qualified", unsubscribedAt: NOW, bookings: [booking({ status: "accepted" })] }),
      [],
    ],
    [
      "qualifiée, sans consentement → pas de rappels",
      state({ status: "qualified", consentAt: null, bookings: [booking({ status: "accepted" })] }),
      [],
    ],

    // Non qualifiée
    ["non qualifiée, en attente → refuser dans Cal.com", state({ status: "not_qualified" }), ["cal_decline"]],
    [
      "non qualifiée, déjà acceptée (décalage confirmé d'office) → annuler",
      state({ status: "not_qualified", bookings: [booking({ status: "accepted" })] }),
      ["cal_cancel"],
    ],
    [
      "non qualifiée, refusée par Scout → email de refus",
      state({ status: "not_qualified", bookings: [closed("declined", "rejected")] }),
      ["send_refusal"],
    ],
    [
      "non qualifiée, email de refus déjà envoyé → rien",
      state({ status: "not_qualified", bookings: [closed("declined", "rejected")], refusalEmail: "sent" }),
      [],
    ],
    [
      "non qualifiée, email refusé par la passerelle ou rejeté → jamais retenté",
      state({ status: "not_qualified", bookings: [closed("declined", "rejected")], refusalEmail: "rejected" }),
      [],
    ],
    [
      "non qualifiée, email en échec → nouvel essai",
      state({ status: "not_qualified", bookings: [closed("declined", "rejected")], refusalEmail: "failed" }),
      ["send_refusal"],
    ],
    [
      "non qualifiée, le prospect a annulé lui-même → aucun email de refus",
      state({ status: "not_qualified", bookings: [closed("cancelled", "cancelled")] }),
      [],
    ],

    // Doute
    ["doute, pas encore d'avis → ouvrir l'avis", state({ status: "in_review" }), ["open_review"]],
    ["doute, minuteur démarré → rien", state({ status: "in_review", reviews: [review()] }), []],
    [
      "doute, avis créé mais minuteur pas démarré → reprendre",
      state({ status: "in_review", reviews: [review({ timerStartedAt: null })] }),
      ["open_review"],
    ],
    [
      "doute, réservation annulée → clore l'avis, signaler la fermeture",
      state({ status: "in_review", bookings: [closed("cancelled", "cancelled", false)], reviews: [review()] }),
      ["cancel_review", "signal_closed"],
    ],
    [
      "doute décalé → clore l'ancien avis, en ouvrir un pour la nouvelle réservation",
      state({
        status: "in_review",
        bookings: [closed("rescheduled", "cancelled", false), booking({ id: "b2", calUid: "uid-2" })],
        reviews: [review()],
      }),
      ["cancel_review", "open_review", "signal_closed"],
    ],

    // Remplacée
    [
      "remplacée, rendez-vous confirmé à venir → annuler dans Cal.com, signaler",
      state({ status: "replaced", bookings: [closed("replaced", "accepted", false)], replacementStartAt: LATER }),
      ["cal_cancel", "signal_closed"],
    ],
    [
      "remplacée, déjà annulée et signalée → rien",
      state({ status: "replaced", bookings: [closed("replaced", "cancelled")] }),
      [],
    ],

    // Message Telegram
    [
      "avis accepté, confirmation pas encore faite → Cal.com d'abord, message ensuite",
      state({ status: "qualified", reviews: [review({ resolution: "accepted" })] }),
      ["cal_confirm"],
    ],
    [
      "avis accepté, tout est fait → mettre le message à jour",
      state({
        status: "qualified",
        bookings: [booking({ status: "accepted", remindersStartedAt: NOW })],
        reviews: [review({ resolution: "accepted" })],
      }),
      ["sync_prompt"],
    ],
    [
      "avis résolu avant la notification (pas de message) → rien à mettre à jour",
      state({
        status: "qualified",
        bookings: [booking({ status: "accepted", remindersStartedAt: NOW })],
        reviews: [review({ resolution: "accepted", messageId: null })],
      }),
      [],
    ],
    [
      "message déjà mis à jour → rien",
      state({
        status: "qualified",
        bookings: [booking({ status: "accepted", remindersStartedAt: NOW })],
        reviews: [review({ resolution: "default", messageSyncedAt: NOW })],
      }),
      [],
    ],
  ];

  it.each(cases)("%s", (_label, input, expected) => {
    expect(types(nextActions(input))).toEqual(expected);
  });

  it("refus : motif bienveillant selon l'alternative", () => {
    const [decline] = nextActions(state({ status: "not_qualified", alternative: "come_back_later" }));
    expect(decline).toEqual({ type: "cal_decline", bookingId: "b1", calUid: "uid-1", reason: declineReason("come_back_later") });
    const [cancel] = nextActions(state({ status: "not_qualified", bookings: [booking({ status: "accepted" })] }));
    expect(cancel).toMatchObject({ type: "cal_cancel", reason: declineReason("free_resources"), closedReason: "declined" });
  });

  it("remplacement : le motif d'annulation cite la nouvelle réservation", () => {
    const [cancel] = nextActions(
      state({ status: "replaced", bookings: [closed("replaced", "pending")], replacementStartAt: "2026-12-01T09:00:00.000Z" }),
    );
    expect(cancel).toEqual({
      type: "cal_cancel",
      bookingId: "b1",
      calUid: "uid-1",
      reason: replacedCancelReason(new Date("2026-12-01T09:00:00.000Z")),
      closedReason: "replaced",
    });
  });

  it("l'email de refus porte sur la réservation refusée", () => {
    const actions = nextActions(
      state({ status: "not_qualified", bookings: [closed("rescheduled", "cancelled"), booking({ id: "b2", ...{ closedReason: "declined", status: "rejected", closedSignaledAt: NOW } })] }),
    );
    expect(actions).toEqual([{ type: "send_refusal", bookingId: "b2" }]);
  });
});
