import { beforeEach, describe, expect, it } from "vitest";
import { DAY_MS, MINUTE_MS } from "@/lib/domain/schedule";
import { bookingAttendance } from "@/lib/inngest/functions/booking-attendance";
import { bookingBrief } from "@/lib/inngest/functions/booking-brief";
import { parseCallbackData } from "@/lib/telegram/messages";
import { emailText, recordingStep } from "../../../test/support/fakes";
import { createWorld, slot, type World } from "../../../test/support/world";
import { runBookingAttendance } from "./attendance";

describe("présence après l'appel", () => {
  let w: World;
  beforeEach(() => {
    w = createWorld();
  });

  /** Rendez-vous qualifié et confirmé, `ms` après l'horloge actuelle (30 min). */
  async function confirmedIn(ms: number, uid = "fx-presence-0001") {
    const start = new Date(w.db.clock.getTime() + ms);
    start.setUTCSeconds(0, 0);
    const booking = await w.book("qualified", slot(uid, start.toISOString()));
    expect(w.db.booking(booking.bookingId).status).toBe("accepted");
    return { ...booking, startAt: start, endAt: new Date(start.getTime() + 30 * MINUTE_MS) };
  }

  /** Le temps passe jusqu'au réveil ; `during` simule ce qui arrive pendant le sommeil. */
  function run(bookingId: string, during: (id: string) => Promise<unknown> | void = () => {}) {
    const recorded = recordingStep();
    const sleepUntil = recorded.step.sleepUntil;
    recorded.step.sleepUntil = async (id, at) => {
      await sleepUntil(id, at);
      w.db.setClock(at);
      await during(id);
    };
    const promise = runBookingAttendance({ bookingId }, { repo: w.db, telegram: w.telegram, now: () => w.db.clock }, recorded.step);
    return { promise, recorded };
  }

  /** Question posée : son id et son message. */
  function question() {
    const message = w.telegram.sent.at(-1)!;
    const action = parseCallbackData(message.buttons?.[0]?.[0]?.callbackData);
    if (action?.type !== "attendance") throw new Error("pas de question de présence");
    return { promptId: action.promptId, message };
  }

  const noShows = () => w.mail.sent.filter((email) => email.idempotencyKey.startsWith("no_show:"));

  it("à la fin du rendez-vous, trois boutons un par ligne", async () => {
    const { bookingId, endAt } = await confirmedIn(2 * DAY_MS);
    const { promise, recorded } = run(bookingId);
    expect(await promise).toMatchObject({ status: "asked" });
    expect(recorded.sleeps.at(-1)?.at).toEqual(endAt);
    const { message } = question();
    expect(message.text).toContain("Claire Moreau (Atelier Moreau)");
    expect(message.buttons?.map((row) => row.map((b) => b.text))).toEqual([
      ["🚫 Absent"],
      ["✅ Présent – pertinent"],
      ["➖ Présent – pas pertinent"],
    ]);
  });

  it("Absent → exactement un email pour reprogrammer, message mis à jour ; second clic « Déjà traité »", async () => {
    const { bookingId } = await confirmedIn(2 * DAY_MS);
    await run(bookingId).promise;
    const { promptId, message } = question();

    expect(await w.clickAttendance(promptId, "absent")).toMatchObject({ outcome: "recorded" });
    expect(w.db.booking(bookingId).attendance).toBe("absent");
    const [email] = noShows();
    expect(email?.idempotencyKey).toBe(`no_show:${bookingId}`);
    expect(emailText(email)).toContain("Choisir un nouveau créneau");
    expect(w.db.emailsOfKind("no_show")[0]).toMatchObject({ recipient: "prospect", bookingId });
    const edit = w.telegram.edits.find((e) => e.messageId === message.messageId);
    expect(edit?.text).toContain("<b>Absent</b>");
    expect(edit?.text).toContain("Email envoyé pour choisir un nouveau créneau.");
    expect(edit?.buttons).toBeUndefined();

    expect(await w.clickAttendance(promptId, "relevant")).toMatchObject({ outcome: "already_recorded", attendance: "absent" });
    await w.reconcile(w.db.booking(bookingId).inquiryId);
    expect(noShows()).toHaveLength(1);
    expect(w.db.booking(bookingId).attendance).toBe("absent");
  });

  it("Présent → aucun email, message mis à jour", async () => {
    const { bookingId } = await confirmedIn(2 * DAY_MS);
    await run(bookingId).promise;
    const { promptId, message } = question();
    await w.clickAttendance(promptId, "not_relevant");
    expect(noShows()).toHaveLength(0);
    expect(w.telegram.edits.find((e) => e.messageId === message.messageId)?.text).toContain("Présent – pas pertinent");
  });

  it("prospect désinscrit → question posée quand même, email refusé par la passerelle", async () => {
    const { bookingId, inquiryId } = await confirmedIn(2 * DAY_MS);
    await w.db.unsubscribeProspect(w.db.inquiry(inquiryId).prospectId);
    expect((await run(bookingId).promise).status).toBe("asked");
    const { promptId, message } = question();
    await w.clickAttendance(promptId, "absent");
    expect(noShows()).toHaveLength(0);
    expect(w.db.emailsOfKind("no_show")[0]).toMatchObject({ status: "refused", refusalReason: "unsubscribed" });
    expect(w.telegram.edits.find((e) => e.messageId === message.messageId)?.text).toContain("ne veut plus être contacté");
  });

  it("annulé avant la fin → aucune question", async () => {
    const { bookingId, uid } = await confirmedIn(2 * DAY_MS);
    const { promise } = run(bookingId, async () => {
      await w.change("cancelled", (p) => (p.uid = uid));
    });
    expect(await promise).toEqual({ status: "stopped", promptId: null });
    expect(w.telegram.sent.filter((m) => m.buttons)).toHaveLength(0);
  });

  it("rejoué → la question n'est pas reposée", async () => {
    const { bookingId } = await confirmedIn(2 * DAY_MS);
    await run(bookingId).promise;
    expect(await run(bookingId).promise).toMatchObject({ status: "already_asked" });
    expect(w.telegram.sent.filter((m) => m.buttons)).toHaveLength(1);
  });

  it("clic arrivé avant l'enregistrement de l'id du message → message mis à jour quand même", async () => {
    const { bookingId } = await confirmedIn(2 * DAY_MS);
    const send = w.telegram.sendMessage.getMockImplementation()!;
    w.telegram.sendMessage.mockImplementationOnce(async (message) => {
      const sent = await send(message);
      const action = parseCallbackData(message.buttons?.[0]?.[0]?.callbackData);
      if (action?.type === "attendance") await w.clickAttendance(action.promptId, "relevant");
      return sent;
    });
    const { promise, recorded } = run(bookingId);
    await promise;
    expect(w.telegram.edits).toHaveLength(0);
    await w.drain(recorded.events);
    expect(w.telegram.edits[0]?.text).toContain("Présent – pertinent");
  });

  it("fiche et présence : annulées par la fermeture de la réservation, pas par la désinscription", () => {
    for (const fn of [bookingBrief, bookingAttendance]) {
      expect(fn.opts.cancelOn).toEqual([
        expect.objectContaining({
          event: expect.objectContaining({ name: "scout/booking.closed" }),
          if: "async.data.bookingId == event.data.bookingId",
        }),
      ]);
    }
  });
});
