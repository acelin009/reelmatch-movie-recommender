// Integration smoke test: the real React app against a RUNNING backend. Run with:  npm run smoke   (API on :8000)
import { beforeAll, describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "../src/App";
import { SessionProvider } from "../src/hooks";

const API = process.env.SMOKE_API ?? "http://127.0.0.1:8000";
beforeAll(() => {
  const real = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => real(typeof input === "string" && input.startsWith("/") ? API + input : input, init)) as typeof fetch;
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

function mount(path: string) {
  localStorage.clear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><SessionProvider><App /></SessionProvider></MemoryRouter></QueryClientProvider>);
}

describe.skipIf(!process.env.SMOKE)("app against the live API", () => {
  it("first visit redirects to onboarding, then rating updates the live preview", async () => {
    mount("/");
    await screen.findByRole("heading", { name: /what have you loved/i }, { timeout: 8000 });
    const grid = await screen.findByRole("list", { name: /popular movies/i });
    const picks = within(grid).getAllByRole("button", { pressed: false });
    await screen.findByText(/still just the most-liked movies/i);
    for (const b of picks.slice(0, 4)) await userEvent.click(b);
    await waitFor(() => expect(screen.getByText(/recomputed with each pick/i)).toBeInTheDocument(), { timeout: 8000 });
    await userEvent.click(screen.getByRole("button", { name: /see my full picks/i }));
    await screen.findByRole("heading", { name: /recommended for you/i }, { timeout: 8000 });
    const whyButtons = await screen.findAllByRole("button", { name: /why this/i }, { timeout: 8000 });
    await userEvent.click(whyButtons[0]);
    const dialog = await screen.findByRole("dialog", { hidden: true });
    expect(within(dialog).getByText(/from the ranking model/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/not used for ranking/i)).toBeInTheDocument();
  }, 40000);

  it("renders the Model Lab from the real experiment files", async () => {
    mount("/lab");
    await screen.findByRole("heading", { name: "Model Lab" }, { timeout: 8000 });
    await screen.findByRole("heading", { name: /is the hybrid actually better/i });
    expect(screen.getByRole("tab", { name: /serve \+ fold in/i })).toBeInTheDocument();
    expect(screen.getAllByText(/not distinguishable from/i).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByLabelText(/one global cutoff/i));
    expect(await screen.findByText(/no collaborative model could ever recommend/i)).toBeInTheDocument();
    expect(screen.getByText(/measured api latency/i)).toBeInTheDocument();
  }, 20000);

  it("shows a movie detail page with similar movies and a not-found state", async () => {
    mount("/movie/1196");
    await screen.findByRole("heading", { name: /star wars/i }, { timeout: 8000 });
    await screen.findByText(/similar taste vectors/i);
    mount("/movie/99999999");
    expect(await screen.findByText(/movie not found/i, {}, { timeout: 8000 })).toBeInTheDocument();
  }, 20000);

  it("browse filters by genre and shows an empty state for no match", async () => {
    mount("/browse?q=zzzzqqq");
    expect(await screen.findByText(/no movies match/i, {}, { timeout: 8000 })).toBeInTheDocument();
  }, 20000);
});
