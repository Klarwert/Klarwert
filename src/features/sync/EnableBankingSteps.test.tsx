import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import { listBankConnections, type BankConnectionWithAccounts } from "@/db/repositories/bankConnections";
import type { HttpRequest } from "@/lib/sync/native";
import { EnableBankingSteps } from "./EnableBankingSteps";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/db/repositories/bankConnections", () => ({ listBankConnections: vi.fn() }));

const REDIRECT = "https://localhost/thesarium/callback";
const BANKS = [
  { name: "C24", country: "DE", auth_methods: [{ psu_type: "personal", approach: "DECOUPLED" }] },
  { name: "ING", country: "DE", auth_methods: [{ psu_type: "personal", approach: "REDIRECT" }] },
];
const account = { uid: "u1", identification_hash: "h1", name: "Giro", currency: "EUR" };

/** Das Anmeldefenster: `answer` entscheidet, womit es sich schließt. */
let answer: (value: string | null | Error) => void;
let accounts: unknown[];
let state = "";
const requests: string[] = [];
const onConnected = vi.fn();

function http({ method, url, body }: HttpRequest) {
  const path = new URL(url).pathname;
  requests.push(`${method} ${path}`);
  if (path === "/aspsps") return { aspsps: BANKS };
  if (path === "/auth") {
    state = (JSON.parse(body ?? "{}") as { state: string }).state;
    return { url: "https://auth.enablebanking.com/ais/start", authorization_id: "vorgang-1" };
  }
  return { session_id: "s1", accounts };
}

beforeEach(() => {
  requests.length = 0;
  accounts = [account];
  onConnected.mockReset();
  vi.mocked(listBankConnections).mockResolvedValue([]);
  invoke.mockReset().mockImplementation((command: string, args: { request: HttpRequest }) => {
    if (command === "vault_overview") return Promise.resolve({ enableBanking: { appId: "a", redirectUrl: REDIRECT } });
    if (command === "http_request") return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify(http(args.request)) });
    if (command === "open_bank_login") {
      return new Promise((resolve, reject) => {
        answer = (value) => (value instanceof Error ? reject(value) : resolve(value));
      });
    }
    if (command === "close_bank_login") answer?.(null);
    return Promise.resolve(null);
  });
});
afterEach(() => vi.useRealTimers());

const renderSteps = (bankName: string, renewing = false) => render(<EnableBankingSteps bankName={bankName} renewing={renewing} onConnected={onConnected} />);
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const paste = (address: string) => fireEvent.change(screen.getByLabelText("Zum Schluss: Adresse der letzten Seite"), { target: { value: address } });
/** Meldet sich im Browser an. */
const startLogin = async (bank: string) => {
  fireEvent.click(await screen.findByRole("button", { name: `Bei ${bank} anmelden` }));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_bank_page", { url: "https://auth.enablebanking.com/ais/start" }));
  await waitFor(() => expect(button("Seite noch einmal öffnen")).toBeEnabled());
};
const IN_WINDOW = "Klappt nicht? Im Thesarium-Fenster anmelden";
const startInWindow = async (bank: string) => {
  await startLogin(bank);
  fireEvent.click(button(IN_WINDOW));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_bank_login", expect.anything()));
};
const connected = () => vi.mocked(listBankConnections).mockResolvedValue([{ provider: "enable_banking", name: "C24" } as BankConnectionWithAccounts]);

it("lässt eine neue Bank erst freischalten und startet vorher keine Anmeldung", async () => {
  renderSteps("C24");
  expect(await screen.findByText("C24 bei Enable Banking freischalten")).toBeVisible();
  expect(screen.getByText(/verlangt beim Einrichten zwei Anmeldungen/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Bei C24 anmelden" })).toBeNull();

  fireEvent.click(button("C24 ist freigeschaltet, weiter"));
  await startLogin("C24");
  expect(requests).toEqual(["GET /aspsps", "POST /auth"]);
  paste(`${REDIRECT}?code=c&state=${state}`);
  await waitFor(() => expect(onConnected).toHaveBeenCalledWith(expect.objectContaining({ name: "C24", sessionId: "s1" })));
});

it("macht nach dem Einfügen von selbst weiter, aber nur mit der Adresse dieser Anmeldung", async () => {
  connected();
  renderSteps("C24");
  await startLogin("C24");
  for (const wrong of ["https://localhost/thesarium", `${REDIRECT}?code=c&state=fremd`]) {
    paste(wrong);
    await act(() => Promise.resolve());
    expect(requests).not.toContain("POST /sessions");
  }
  fireEvent.click(button("Weiter"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Die Adresse gehört zu einer anderen Anmeldung");

  paste(`${REDIRECT}?code=c&state=${state}`);
  await waitFor(() => expect(onConnected).toHaveBeenCalledOnce());
  expect(requests.filter((r) => r === "POST /sessions")).toHaveLength(1);
});

it("fragt bei einer schon verbundenen Bank nicht noch einmal nach dem Freischalten", async () => {
  connected();
  renderSteps("C24", true);
  expect(await screen.findByRole("button", { name: "Bei C24 anmelden" })).toBeEnabled();
  expect(screen.queryByText(/freischalten/)).toBeNull();
});

it("führt zurück zum Freischalten, wenn keine Konten ankommen", async () => {
  connected();
  accounts = [];
  renderSteps("C24");
  await startLogin("C24");
  paste(`${REDIRECT}?code=c&state=${state}`);
  expect(await screen.findByRole("alert")).toHaveTextContent("gibt die Konten noch nicht heraus");
  expect(button("C24 ist freigeschaltet, weiter")).toBeEnabled();
  expect(onConnected).not.toHaveBeenCalled();
});

it("sagt, wer die Zugangsdaten bekommt: Enable Banking oder nur die Bank", async () => {
  const { unmount } = renderSteps("C24");
  fireEvent.click(await screen.findByRole("button", { name: "C24 ist freigeschaltet, weiter" }));
  expect(screen.getByText(/Enable Banking reicht sie an die Bank weiter/)).toBeVisible();
  unmount();
  renderSteps("ING");
  fireEvent.click(await screen.findByRole("button", { name: "ING ist freigeschaltet, weiter" }));
  expect(screen.getByText(/Deine Zugangsdaten gibst du nur dort ein/)).toBeVisible();
});

it("hilft nach einer Minute Warten, auch im Thesarium-Fenster, und lässt sich dort jederzeit abbrechen", async () => {
  connected();
  renderSteps("C24");
  await screen.findByRole("button", { name: "Bei C24 anmelden" });
  vi.useFakeTimers();
  fireEvent.click(button("Bei C24 anmelden"));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  for (const place of ["Browser", "Fenster"]) {
    if (place === "Fenster") {
      fireEvent.click(button(IN_WINDOW));
      await act(() => vi.advanceTimersByTimeAsync(1000));
    }
    expect(screen.getByRole("status")).toHaveTextContent("öffne deine Banking-App und bestätige die Anfrage");
    expect(screen.getByRole("status")).not.toHaveTextContent("wartet ohne Ende");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByRole("status")).toHaveTextContent("wartet ohne Ende");
  }

  fireEvent.click(button("Abbrechen"));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole("alert")).toHaveTextContent("Die Anmeldung wurde abgebrochen.");
  expect(button("Bei C24 anmelden")).toBeEnabled();
});

it("öffnet nach dem Abbrechen oder Schließen keine Anmeldeseite mehr, auch wenn die Bank erst dann antwortet", async () => {
  connected();
  const plain = invoke.getMockImplementation()!;
  let arrive = () => {};
  invoke.mockImplementation((command: string, args: { request: HttpRequest }) =>
    command === "http_request" && args.request.url.endsWith("/auth") ? new Promise((resolve) => (arrive = () => resolve(plain(command, args)))) : plain(command, args),
  );
  for (const leave of ["Abbrechen", "Schließen"]) {
    const { unmount } = renderSteps("C24");
    fireEvent.click(await screen.findByRole("button", { name: "Bei C24 anmelden" }));
    if (leave === "Abbrechen") {
      fireEvent.click(button("Abbrechen"));
      expect(screen.getByRole("alert")).toHaveTextContent("Die Anmeldung wurde abgebrochen.");
    } else unmount();
    await act(async () => {
      arrive();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(invoke).not.toHaveBeenCalledWith("open_bank_page", expect.anything());
    if (leave === "Abbrechen") unmount();
  }
});

it("nimmt im Thesarium-Fenster die Rückkehr zur Adresse von selbst an", async () => {
  connected();
  renderSteps("C24");
  await startInWindow("C24");
  act(() => answer(`${REDIRECT}?code=c&state=${state}`));
  await waitFor(() => expect(onConnected).toHaveBeenCalledWith(expect.objectContaining({ name: "C24", sessionId: "s1" })));
});

it("meldet eine abgelaufene Wartezeit im Thesarium-Fenster mit der Vorgangsnummer", async () => {
  connected();
  renderSteps("C24");
  await startInWindow("C24");
  act(() => answer(new Error("login_timeout")));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Nach zehn Minuten kam keine Bestätigung");
  expect(alert).toHaveTextContent("Vorgang bei Enable Banking: vorgang-1");
  expect(button(IN_WINDOW)).toBeEnabled();
});

it("schließt das Anmeldefenster mit dem Dialog", async () => {
  connected();
  const { unmount } = renderSteps("C24");
  await startInWindow("C24");
  unmount();
  expect(invoke).toHaveBeenLastCalledWith("close_bank_login");
});

describe("Schlüsseldatei", () => {
  const ID = "0a1b2c3d-0000-4000-8000-00000000abcd";
  const PEM = "-----BEGIN PRIVATE KEY-----";

  async function setUp() {
    const plain = invoke.getMockImplementation()!;
    invoke.mockImplementation((command: string, args: { request: HttpRequest }) => {
      if (command === "vault_overview") return Promise.resolve({ enableBanking: null });
      if (command === "pick_key_file") return Promise.resolve({ name: `${ID}.pem`, pem: PEM });
      if (command === "http_request" && args.request.url.endsWith("/application")) return Promise.resolve({ status: 200, headers: {}, body: JSON.stringify({ name: "Thesarium", active: true, redirect_urls: [REDIRECT] }) });
      return plain(command, args);
    });
    renderSteps("C24");
    fireEvent.click(await screen.findByRole("button", { name: "Datei auswählen" }));
    await screen.findByRole("button", { name: `${ID}.pem` });
    fireEvent.click(button("Zugang prüfen"));
    expect(await screen.findByText("Schlüssel gespeichert")).toBeVisible();
    expect(invoke).toHaveBeenCalledWith("vault_set_enable_banking", { access: { appId: ID, privateKeyPem: PEM, redirectUrl: REDIRECT } });
    expect(invoke).not.toHaveBeenCalledWith("trash_key_file", expect.anything());
  }

  it("landet erst auf Wunsch im Papierkorb", async () => {
    await setUp();
    fireEvent.click(button("In den Papierkorb legen"));
    expect(await screen.findByRole("button", { name: "Bei C24 anmelden" })).toBeEnabled();
    expect(invoke).toHaveBeenCalledWith("trash_key_file", {});
  });

  it("bleibt sonst liegen", async () => {
    await setUp();
    fireEvent.click(button("Behalten"));
    expect(await screen.findByRole("button", { name: "Bei C24 anmelden" })).toBeEnabled();
    expect(invoke).not.toHaveBeenCalledWith("trash_key_file", expect.anything());
  });
});
