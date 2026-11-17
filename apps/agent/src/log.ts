// One line per event, readable in a console window or a log file on an instrument PC:
//   2026-11-17T10:00:00Z info notarized run=run-42 leaf=ab12... files=3

export type Level = "info" | "warn" | "error";
export type Log = (level: Level, message: string, fields?: Record<string, unknown>) => void;

export function lineLog(write: (line: string) => void, now: () => number = Date.now): Log {
  return (level, message, fields = {}) => {
    const at = `${new Date(now()).toISOString().slice(0, 19)}Z`;
    const rest = Object.entries(fields)
      .map(([k, v]) => `${k}=${typeof v === "string" && !/\s/.test(v) ? v : JSON.stringify(v)}`)
      .join(" ");
    write(`${at} ${level} ${message}${rest ? ` ${rest}` : ""}`);
  };
}
