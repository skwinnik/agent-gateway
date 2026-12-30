import { control, type Control } from "./control";
import { launch } from "./launch";
import type { Host, LaunchOptions } from "./local";
import { setup } from "./setup";

export class DaemonService {
  private readonly host: Host;

  constructor({ host }: { host: Host }) {
    this.host = host;
  }

  control(action: Control) {
    return control(this.host, action);
  }

  setup(options: LaunchOptions) {
    return setup(this.host, options, import.meta.filename, new AbortController().signal);
  }

  async run(options: LaunchOptions, installation?: string) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    try {
      await launch(this.host, options, controller.signal, installation);
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
  }
}
