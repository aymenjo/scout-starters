import { expect, test } from "vitest";
import { book } from "./support/cal";
import { inquiry } from "./support/db";
import { accepted, triaged } from "./support/flows";
import { calActions } from "./support/logs";
import { REVIEW_TIMEOUT_MS } from "./support/stack";
import { waitFor } from "./support/wait";

/**
 * P1-C6 : doute ou échec d'analyse → jamais de refus automatique, confirmé
 * par défaut (auteur `default`). Depuis la phase 2, le défaut tombe à
 * l'échéance de l'avis du consultant (ici 90 s, sans réponse).
 */
test("un échec d'analyse passe en avis puis est confirmé par défaut, jamais refusé", async () => {
  const sent = await book({ fixture: "analysisFailure" });
  const { booking, inquiry: inReview } = await triaged(sent.uid);
  expect(inReview).toMatchObject({ status: "in_review", decided_by: null });
  expect(inReview.reason).toMatch(/^Analyse impossible/);

  const decided = await waitFor(
    "demande confirmée par défaut",
    async () => {
      const current = await inquiry(booking.inquiry_id);
      return current.status === "qualified" ? current : null;
    },
    REVIEW_TIMEOUT_MS + 60_000,
  );
  expect(decided.decided_by).toBe("default");
  expect(decided.decided_at).not.toBeNull();
  await accepted(sent.uid);
  expect(calActions(sent.uid).map((action) => action.msg)).toEqual(["cal.fake.confirm"]);
});
