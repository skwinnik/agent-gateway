// Explicit registrations let the standalone bundle omit filesystem module discovery.
import { asClass, asFunction, createContainer } from "awilix/browser";
import { account } from "./local";
import { DaemonService } from "./daemon.service";

export function createCliContainer() {
  return createContainer({ strict: true }).register({
    host: asFunction(() => account()).singleton(),
    daemon: asClass(DaemonService).singleton(),
  });
}

export type CliServices = ReturnType<typeof createCliContainer>["cradle"];
