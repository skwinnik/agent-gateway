export async function readHiddenLink(): Promise<string> {
  if (!process.stdin.isTTY || !process.stdin.setRawMode || !process.stdout.isTTY)
    throw new Error("Interactive terminal required");
  return await new Promise<string>((resolve, reject) => {
    let value = "";
    let finished = false;
    let raw = false;
    const timer = setTimeout(() => finish(new Error("Input timed out")), 60_000);
    function finish(error?: Error): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      if (raw) {
        try {
          process.stdin.setRawMode(false);
        } catch {
          /* Terminal is already gone. */
        }
      }
      process.stdin.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    }
    function onEnd(): void {
      finish(new Error("Input unavailable"));
    }
    function onData(data: Buffer): void {
      for (const byte of data) {
        if (byte === 3 || byte === 4) {
          finish(new Error("Input cancelled"));
          return;
        }
        if (byte === 10 || byte === 13) {
          finish();
          return;
        }
        if (byte === 127 || byte === 8) {
          value = value.slice(0, -1);
          continue;
        }
        if (byte < 32 || byte > 126 || value.length >= 2048) {
          finish(new Error("Invalid input"));
          return;
        }
        value += String.fromCharCode(byte);
      }
    }
    try {
      process.stdin.setRawMode(true);
      raw = true;
      process.stdin.resume();
      process.stdin.on("data", onData);
      process.stdin.on("end", onEnd);
      process.stdout.write("Enrollment link: ");
    } catch {
      finish(new Error("Interactive terminal unavailable"));
    }
  });
}
