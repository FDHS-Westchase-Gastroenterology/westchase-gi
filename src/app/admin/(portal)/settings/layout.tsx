import { SettingsTabs, SettingsTitle } from "@/portal/parts/shell/navigation/portal-nav";

import "@/portal/screens/settings/settings.css";

/* Settings (issue #352): one page, its panes as links under the title. The
   portal's index stays as it is on every other page; a pane renders its own
   command, which sits on the tabs' line. */

export default function SettingsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <section className="portal-page wgi-settings-page" aria-labelledby="settings-title">
      <header className="portal-page-head">
        <SettingsTitle id="settings-title" />
      </header>
      <SettingsTabs />
      {children}
    </section>
  );
}
