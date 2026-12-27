// Fixture: every page except `missing-marker` has a root marker; `ghost-marker` is stale.
export function Pages() {
  return (
    <main>
      <div data-harness-page="demo:missing-catalog" />
      <div data-harness-page="demo:missing-target" />
      <div data-harness-page="demo:label-drift" />
      <div data-harness-page="demo:order-drift" />
      <div data-harness-page="demo:keyless-target" />
      <div data-harness-page="demo:ghost-marker" />
    </main>
  )
}
