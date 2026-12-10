import { createEmailStore } from "@/lib/db/repo";
import { getEnv, isProduction } from "@/lib/env";
import { createGateway, type Gateway } from "./gateway";
import { getTransport } from "./transports";

let gateway: Gateway | undefined;

/** Passerelle configurée avec la base, le transport et l'environnement. */
export function getGateway(): Gateway {
  if (!gateway) {
    const env = getEnv();
    gateway = createGateway({
      store: createEmailStore(),
      transport: getTransport(),
      from: env.EMAIL_FROM,
      appUrl: env.APP_URL,
      tokenSecret: env.TOKEN_SECRET,
      production: isProduction(),
    });
  }
  return gateway;
}
