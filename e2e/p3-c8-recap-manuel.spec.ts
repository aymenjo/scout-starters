import { expect, test } from "vitest";
import { emailByKey } from "./support/db";
import { consultantMail } from "./support/flows";
import { runRecapScript } from "./support/recap";
import { holdsUntil } from "./support/wait";

/**
 * P3-C8 : le récap se déclenche à la main pour la démo. `npm run recap`
 * deux fois → deux récaps ; la même demande rejouée → un seul.
 */

test("npm run recap deux fois → deux récaps ; même requestId → un seul", async () => {
  const first = await runRecapScript();
  const second = await runRecapScript();
  expect(first).not.toBe(second);
  const [a, b] = await Promise.all([consultantMail(`recap:manual:${first}`), consultantMail(`recap:manual:${second}`)]);
  expect(a.row.id).not.toBe(b.row.id);
  expect(a.mail.Subject).toMatch(/^Récap Scout : semaine du /);

  const replayed = await runRecapScript(["--request-id", first]);
  expect(replayed).toBe(first);
  await holdsUntil("un seul récap pour la même demande", new Date(Date.now() + 5_000), async () => {
    const row = await emailByKey(`recap:manual:${first}`);
    return row?.id === a.row.id && row.attempts === 1;
  });
});
