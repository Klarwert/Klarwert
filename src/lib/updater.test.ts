import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const invoke = vi.hoisted(() => vi.fn());
const writesDone = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ loading: vi.fn(() => "hinweis"), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    constructor(public onmessage: (percent: number) => void) {}
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/db/client", () => ({ writesDone }));
vi.mock("sonner", () => ({ toast }));
const createAutoBackup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/backups", () => ({ createAutoBackup }));
const settings = vi.hoisted(() => new Map<string, string>());
vi.mock("@/db/repositories/settings", () => ({
  getSetting: (key: string) => Promise.resolve(settings.get(key) ?? ""),
  setSetting: (key: string, value: string) => Promise.resolve(void settings.set(key, value)),
}));

const { announceUpdate, installUpdate, offerUpdate, skipUpdate } = await import("./updater");

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  settings.clear();
  createAutoBackup.mockImplementation(() => Promise.resolve(void calls.push("Sicherung")));
  writesDone.mockImplementation(() => Promise.resolve(void calls.push("gespeichert")));
  invoke.mockImplementation((command: string) => Promise.resolve(void calls.push(command)));
});

describe("installUpdate", () => {
  it("legt nach dem Laden eine Sicherung an, wartet auf laufendes Speichern und installiert erst dann", async () => {
    await installUpdate("0.3.0");
    expect(calls).toEqual(["update_download", "Sicherung", "gespeichert", "update_install"]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("installiert nichts, wenn das Laden scheitert, und lässt einen neuen Versuch zu", async () => {
    invoke.mockRejectedValueOnce("Signatur passt nicht");
    await installUpdate("0.3.0");
    expect(calls).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ id: "hinweis", description: "Signatur passt nicht" }));
    await installUpdate("0.3.0");
    expect(calls).toContain("update_install");
  });

  it("installiert auch, wenn die Sicherung scheitert: Bei einer beschädigten Datenbank ist das Update die Hilfe", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    createAutoBackup.mockRejectedValueOnce("database disk image is malformed");
    await installUpdate("0.3.0");
    expect(calls).toEqual(["update_download", "gespeichert", "update_install"]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("startet nicht doppelt", async () => {
    await Promise.all([installUpdate("0.3.0"), installUpdate("0.3.0")]);
    expect(calls.filter((c) => c === "update_download")).toHaveLength(1);
  });
});

describe("offerUpdate", () => {
  it("zeigt nur einen Hinweis, auch nach mehrmaligem Entsperren, und keinen während des Updates", async () => {
    offerUpdate("0.3.0");
    offerUpdate("0.3.0");
    const ids = toast.info.mock.calls.map(([, options]) => (options as { id: string }).id);
    expect(new Set(ids).size).toBe(1);

    const update = installUpdate("0.3.0");
    expect(toast.dismiss).toHaveBeenCalledWith(ids[0]);
    offerUpdate("0.3.0");
    await update;
    expect(toast.info).toHaveBeenCalledTimes(2);
  });

  it("meldet eine übersprungene Version beim Start nicht noch einmal, die nächste schon", async () => {
    await announceUpdate("0.3.0");
    await skipUpdate("0.3.0");
    expect(toast.dismiss).toHaveBeenCalledOnce();
    await announceUpdate("0.3.0");
    expect(toast.info).toHaveBeenCalledOnce();
    await announceUpdate("0.3.1");
    expect(toast.info).toHaveBeenCalledTimes(2);
  });
});
