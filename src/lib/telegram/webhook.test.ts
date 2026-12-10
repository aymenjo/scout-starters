import { describe, expect, it } from "vitest";
import { parseCallbackClick, verifyTelegramSecret } from "./webhook";

describe("webhook Telegram", () => {
  it("secret comparé exactement", () => {
    expect(verifyTelegramSecret("abc", "abc")).toBe(true);
    expect(verifyTelegramSecret("abcd", "abc")).toBe(false);
    expect(verifyTelegramSecret(null, "abc")).toBe(false);
    expect(verifyTelegramSecret("", "")).toBe(false);
  });

  it("extrait le clic, la discussion et les données", () => {
    expect(
      parseCallbackClick({
        update_id: 1,
        callback_query: { id: "q1", from: { id: 7 }, message: { message_id: 3, chat: { id: -100 } }, data: "rv:a:x" },
      }),
    ).toEqual({ id: "q1", chatId: "-100", data: "rv:a:x" });
    expect(parseCallbackClick({ update_id: 1, callback_query: { id: "q1", from: { id: 7 } } })).toEqual({
      id: "q1",
      chatId: "7",
      data: null,
    });
    expect(parseCallbackClick({ update_id: 1, message: {} })).toBeNull();
  });
});
