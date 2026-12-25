/** What went wrong with a change, said beside it. */
export function SettingsError({ message }: Readonly<{ message: string | null }>) {
  return message === null ? null : (
    <p role="alert" className="settings-notice">
      {message}
    </p>
  );
}
