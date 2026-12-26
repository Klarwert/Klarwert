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

const { installUpdate, offerUpdate } = await import("./updater");

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  writesDone.mockImplementation(() => Promise.resolve(void calls.push("gespeichert")));
  invoke.mockImplementation((command: string) => Promise.resolve(void calls.push(command)));
});

describe("installUpdate", () => {
  it("wartet nach dem Laden auf laufendes Speichern und installiert erst dann", async () => {
    await installUpdate("0.3.0");
    expect(calls).toEqual(["update_download", "gespeichert", "update_install"]);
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
});
