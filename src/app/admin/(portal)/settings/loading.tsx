// Loading boundary for the Settings panes. The title and the tabs stay, so
// Choosing a pane commits at once while only the pane shows this placeholder.
// No recurring pulse on a route staff visit often.

export default function SettingsSectionLoading() {
  return (
    <div aria-busy="true" aria-live="polite" className="portal-loading">
      <span className="sr-only">Loading settings</span>
      <div className="portal-loading-workbench" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
