const metricCards = [0, 1, 2, 3];
const navigationItems = [0, 1, 2, 3, 4];

function Shimmer({ className = "" }) {
  return <span className={`workspace-skeleton-shimmer ${className}`.trim()} aria-hidden="true" />;
}

export function WorkspaceLoadingSkeleton({ variant = "dashboard" }) {
  const isClient = variant === "client";

  return (
    <div
      className="workspace-loading-overlay"
      role="status"
      aria-live="polite"
      aria-label="Loading workspace"
    >
      <span className="workspace-skeleton-announcement">Loading workspace data</span>
      {isClient ? (
        <div className="workspace-skeleton-client">
          <header>
            <div className="workspace-skeleton-client-identity">
              <Shimmer className="workspace-skeleton-line medium" />
              <Shimmer className="workspace-skeleton-line short" />
            </div>
            <Shimmer className="workspace-skeleton-button" />
          </header>
          <section className="workspace-skeleton-client-card">
            <Shimmer className="workspace-skeleton-line medium" />
            <Shimmer className="workspace-skeleton-line full" />
            <Shimmer className="workspace-skeleton-line full" />
          </section>
          <section className="workspace-skeleton-client-card">
            <Shimmer className="workspace-skeleton-line short" />
            <Shimmer className="workspace-skeleton-line medium" />
            <div className="workspace-skeleton-form-grid">
              <Shimmer className="workspace-skeleton-field" />
              <Shimmer className="workspace-skeleton-field" />
              <Shimmer className="workspace-skeleton-field" />
            </div>
            <Shimmer className="workspace-skeleton-line full" />
          </section>
        </div>
      ) : (
        <div className="workspace-skeleton-dashboard">
          <aside className="workspace-skeleton-sidebar">
            <Shimmer className="workspace-skeleton-brand" />
            <div className="workspace-skeleton-nav">
              {navigationItems.map((item) => (
                <Shimmer className="workspace-skeleton-nav-item" key={item} />
              ))}
            </div>
            <div className="workspace-skeleton-profile">
              <Shimmer className="workspace-skeleton-avatar" />
              <div>
                <Shimmer className="workspace-skeleton-line short" />
                <Shimmer className="workspace-skeleton-line tiny" />
              </div>
            </div>
          </aside>
          <main className="workspace-skeleton-main">
            <header className="workspace-skeleton-topbar">
              <Shimmer className="workspace-skeleton-line short" />
              <Shimmer className="workspace-skeleton-search" />
            </header>
            <div className="workspace-skeleton-content">
              <Shimmer className="workspace-skeleton-heading" />
              <Shimmer className="workspace-skeleton-line medium" />
              <div className="workspace-skeleton-metrics">
                {metricCards.map((item) => (
                  <div className="workspace-skeleton-card" key={item}>
                    <Shimmer className="workspace-skeleton-line short" />
                    <Shimmer className="workspace-skeleton-metric" />
                    <Shimmer className="workspace-skeleton-line tiny" />
                  </div>
                ))}
              </div>
              <div className="workspace-skeleton-panels">
                <div className="workspace-skeleton-card workspace-skeleton-chart">
                  <Shimmer className="workspace-skeleton-line medium" />
                  <Shimmer className="workspace-skeleton-chart-area" />
                </div>
                <div className="workspace-skeleton-card workspace-skeleton-activity">
                  <Shimmer className="workspace-skeleton-line medium" />
                  <Shimmer className="workspace-skeleton-line full" />
                  <Shimmer className="workspace-skeleton-line full" />
                  <Shimmer className="workspace-skeleton-line medium" />
                </div>
              </div>
            </div>
          </main>
        </div>
      )}
    </div>
  );
}
