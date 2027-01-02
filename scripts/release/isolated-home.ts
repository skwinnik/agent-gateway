// The installed CLIs use the OS account, independent of HOME. Point only
// the two temporary smoke processes at the empty test home.
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
const user = os.userInfo();
Object.assign(os, { userInfo: () => ({ ...user, homedir: process.env.HOME }) });
syncBuiltinESMExports();
