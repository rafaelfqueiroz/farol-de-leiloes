// #300: Playwright's request client keeps connections and reuses them. The web app closes an idle
// one a few seconds after the last answer, and a request that picks it up at that moment fails with
// `socket hang up`, typically in a clean-up after a test's UI steps. Requests sent with these
// headers leave no connection behind to reuse, so every request a spec in e2e/ sends
// itself does.
export const NO_REUSE = { Connection: 'close' } as const;
