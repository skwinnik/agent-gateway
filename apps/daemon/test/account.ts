// Isolate subprocesses from the developer's real account without a production override.
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
const user = os.userInfo();
Object.assign(os, { userInfo: () => ({ ...user, homedir: process.env.HOME }) });
syncBuiltinESMExports();
